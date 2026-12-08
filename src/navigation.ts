import { reportCallbackError } from './report';
import type { GuardCommit, NavigationActionLike, OpenMode } from './types';
import type { NavigationGuards as TypedNavigationGuards } from './createNavigationGuards';

/** These helpers only read paths at runtime, so guards of any param list fit. */
type NavigationGuards = TypedNavigationGuards<any>;

/**
 * React Navigation glue. Works on plain action / state objects, so it has no
 * runtime dependency on @react-navigation/* and can be unit-tested in Node.
 */

type NestedParams = { screen?: string; params?: NestedParams };
interface RouteLike {
  name: string;
  key?: string;
  params?: object;
  state?: StateLike;
}
export interface StateLike {
  type?: string;
  index?: number;
  routes: readonly RouteLike[];
}

/** Actions that open a named route (React Navigation 6 and 7). */
const TARGETED = new Set(['NAVIGATE', 'NAVIGATE_DEPRECATED', 'PUSH', 'REPLACE', 'JUMP_TO', 'POP_TO', 'PRELOAD']);

/** navigate('tabs', { screen: 'home' }) → 'home' (innermost screen). */
export function targetPath(action: NavigationActionLike): string | undefined {
  if (!TARGETED.has(action.type)) {
    return undefined;
  }
  const payload = action.payload as { name?: string; params?: NestedParams } | undefined;
  let target = payload?.name;
  let params = payload?.params;
  while (params?.screen) {
    target = params.screen;
    params = params.params;
  }
  return target;
}

/** Params of the innermost screen an action opens. */
export function targetParams(action: NavigationActionLike): object | undefined {
  if (!TARGETED.has(action.type)) {
    return undefined;
  }
  let params = (action.payload as { params?: NestedParams } | undefined)?.params;
  while (params?.screen) {
    params = params.params;
  }
  return params;
}

/**
 * The same action with the target screen's params replaced (the `screen` chain is kept).
 * The target is `path` (pass `commit.path`): the first name of the chain that
 * equals it, or the innermost screen when none does. A guarded screen whose own
 * params carry a `screen` field is a target in the middle of the chain.
 * `rebuilt` is told about every object of the chain that had to be copied on the way.
 */
export function withTargetParams<A extends NavigationActionLike>(
  action: A,
  params: object,
  path: string,
  rebuilt?: (from: object, to: object) => void,
): A {
  const swap = (name: string | undefined, current?: NestedParams): object => {
    if (!current?.screen || name === path) {
      return params;
    }
    const next = { ...current, params: swap(current.screen, current.params) };
    rebuilt?.(current, next);
    return next;
  };
  const payload = action.payload as { name?: string; params?: NestedParams } | undefined;
  return { ...action, payload: { ...payload, params: swap(payload?.name, payload?.params) } };
}

/**
 * The screen an action is checked for, walking its `screen` chain from the
 * outside in (`auth > tabs > home`):
 * - a CLOSED name anywhere in the chain is the target: the action is refused
 *   before any guard runs;
 * - otherwise the first name whose guard has not run for its params. Once that
 *   one is cleared the replayed action is walked again, so every guard of the
 *   chain runs, outermost first, before anything opens;
 * - otherwise (nothing left to check) the last guarded name, or the innermost screen.
 * A screen whose own params happen to carry a `screen` field is therefore still
 * checked itself. With a registry (`guards.isContainer`) the chain is only
 * followed through navigators, and navigators are not looked up in the access
 * map; without one every name is, and a `screen` field is always followed.
 * A clearance already held by a route of `state` is spent: its guard runs again.
 */
function checkedTarget(
  guards: NavigationGuards,
  action: NavigationActionLike,
  state?: StateLike,
): { path?: string; params?: object } {
  if (!TARGETED.has(action.type)) {
    return {};
  }
  const payload = action.payload as { name?: string; params?: NestedParams } | undefined;
  let path = payload?.name;
  let params = payload?.params;
  let unchecked: { path: string; params?: object } | undefined;
  let lastGuarded: { path: string; params?: object } | undefined;
  while (path) {
    const container = guards.isContainer(path);
    if (!container && !guards.access.isAllowed(path)) {
      return { path, params };
    }
    if (guards.has(path)) {
      lastGuarded = { path, params };
      if (!unchecked && (guards.needsCheck(path, params) || spentIn(state, params))) {
        unchecked = lastGuarded;
      }
    }
    if (!params?.screen || container === false) {
      break;
    }
    path = params.screen;
    params = params.params;
  }
  return unchecked ?? lastGuarded ?? { path, params };
}

/** A route of `state` holds this very params object: passing `route.params` on spends its clearance. */
const spentIn = (state: StateLike | undefined, params: object | undefined): boolean =>
  params !== undefined && !!state?.routes?.some((route) => route.params === params);

/**
 * User callbacks are deferred: a router / getStateFromPath can run while React
 * renders. What they throw is logged, not left as an unhandled rejection.
 */
const defer = (run: () => void | Promise<void>) => {
  Promise.resolve().then(run).catch(reportCallbackError);
};

const focusedRoute = (state: StateLike) => state.routes[state.index ?? state.routes.length - 1];

/** Innermost focused route of a (partial) state: `tabs > home` → the `home` route. */
export function focusedLeafRoute(state: StateLike): RouteLike | undefined {
  let route = focusedRoute(state);
  while (route?.state?.routes?.length) {
    route = focusedRoute(route.state);
  }
  return route;
}

/** Tab and drawer states list every screen; only the focused one is open. */
const listsEveryScreen = (state: StateLike) => state.type === 'tab' || state.type === 'drawer';

/**
 * Routes of a state that are actually open: a tab / drawer state lists every
 * screen, so only its focused one counts; a stack's routes all count. A partial
 * state without a `type` (a hand-written RESET payload, a deeplink state) is
 * read as a stack: every route it names counts.
 */
function openRoutes(state: StateLike): readonly RouteLike[] {
  if (listsEveryScreen(state) && state.routes.length > 0) {
    const index = Math.min(Math.max(state.index ?? 0, 0), state.routes.length - 1);
    return [state.routes[index]];
  }
  return state.routes;
}

/**
 * First open LEAF route whose guard has not run for these params. A state
 * that opens such a screen directly (RESET, deeplink state) would skip its check.
 */
export function unguardedRouteIn(guards: NavigationGuards, state?: StateLike): string | undefined {
  return unguardedRoute(guards, state)?.name;
}

interface CurrentRoutes {
  byKey: Map<string, RouteLike>;
  params: Set<object>;
}

const sameParams = (a?: object, b?: object): boolean => {
  if (a === b) {
    return true;
  }
  if (!a || !b) {
    return false;
  }
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  );
};

/**
 * `current`: the routes that are open already. One that is kept (same key,
 * name and params) is not entered again; a clearance one of them holds is spent.
 */
function unguardedRoute(guards: NavigationGuards, state?: StateLike, current?: CurrentRoutes): RouteLike | undefined {
  if (!state?.routes) {
    return undefined;
  }
  for (const route of openRoutes(state)) {
    if (route.state?.routes?.length) {
      const found = unguardedRoute(guards, route.state, current);
      if (found) {
        return found;
      }
      continue;
    }
    const existing = route.key !== undefined ? current?.byKey.get(route.key) : undefined;
    if (existing && existing.name === route.name && sameParams(existing.params, route.params)) {
      continue;
    }
    const spent = route.params !== undefined && !!current?.params.has(route.params);
    if (guards.needsCheck(route.name, route.params) || (spent && guards.has(route.name))) {
      return route;
    }
  }
  return undefined;
}

function currentRoutes(
  state?: StateLike,
  found: CurrentRoutes = { byKey: new Map(), params: new Set() },
): CurrentRoutes {
  state?.routes?.forEach((route) => {
    if (route.key !== undefined) {
      found.byKey.set(route.key, route);
    }
    if (route.params) {
      found.params.add(route.params);
    }
    currentRoutes(route.state, found);
  });
  return found;
}

/**
 * A link state without the screens whose guard has not run (and the navigators
 * left empty by that). The focused screen is not one of them: holdLinkState
 * takes those links.
 */
function withoutUnguarded<S extends StateLike>(guards: NavigationGuards, state: S): S {
  const focused = focusedRoute(state);
  const routes: RouteLike[] = [];
  let index: number | undefined;
  for (const route of state.routes) {
    let kept: RouteLike | undefined = route;
    if (route.state?.routes?.length) {
      const inner = withoutUnguarded(guards, route.state);
      kept = inner === route.state ? route : inner.routes.length > 0 ? { ...route, state: inner } : undefined;
    } else if (guards.needsCheck(route.name, route.params)) {
      kept = undefined;
    }
    if (kept) {
      if (route === focused) {
        index = routes.length;
      }
      routes.push(kept);
    }
  }
  if (routes.length === state.routes.length && routes.every((route, i) => route === state.routes[i])) {
    return state;
  }
  return {
    ...state,
    routes,
    ...(state.index === undefined ? {} : { index: index ?? Math.max(routes.length - 1, 0) }),
  };
}

/** First open route (depth-first) in the state tree that the access map closes. */
export function deniedRouteIn(guards: NavigationGuards, state?: StateLike): string | undefined {
  if (!state?.routes) {
    return undefined;
  }
  for (const route of openRoutes(state)) {
    if (!guards.access.isAllowed(route.name)) {
      return route.name;
    }
    const nested = deniedRouteIn(guards, route.state);
    if (nested) {
      return nested;
    }
  }
  return undefined;
}

/**
 * Initial / rehydrated states are built without an action, so the action guard
 * never sees them (e.g. the first tab focused right after login). For a tab
 * or drawer state whose focused route is closed, focus the first allowed one
 * instead. Stack states are left alone.
 */
export function focusFirstAllowed<S extends StateLike>(guards: NavigationGuards, state: S): S {
  if (!state || !listsEveryScreen(state) || state.routes.length === 0) {
    return state;
  }
  const focused = state.routes[state.index ?? 0];
  if (!focused || guards.access.isAllowed(focused.name)) {
    return state;
  }
  const next = state.routes.findIndex((r) => guards.access.isAllowed(r.name));
  if (next < 0) {
    return state; // nothing allowed: the app decides (useRevokedRouteGuard, logout, …)
  }
  // Entries that are not routes (a drawer's `{ type: 'drawer', status }`) are kept.
  const history = (state as { history?: { type: string }[] }).history ?? [];
  return {
    ...state,
    index: next,
    history: [{ type: 'route', key: state.routes[next].key }, ...history.filter((entry) => entry.type !== 'route')],
  };
}

interface RouterLike {
  getStateForAction(state: any, action: any, options: any): any;
  getInitialState?(options: any): any;
  getRehydratedState?(partialState: any, options: any): any;
}

/**
 * True ⇒ the action must not reach the router now. In order:
 * 1. access: the target screen (or a screen a RESET opens) is closed ⇒ refused, reported to onDenied;
 * 2. beforeEnter: the target has a guard that has not run ⇒ held for its check.
 * A closed screen therefore never starts a check.
 */
function intercept(guards: NavigationGuards, action: NavigationActionLike, state?: StateLike): boolean {
  const { path, params } = checkedTarget(guards, action, state);
  const resetState = action.type === 'RESET' && action.payload ? (action.payload as StateLike) : undefined;
  if (path && !guards.isContainer(path) && !guards.access.isAllowed(path)) {
    defer(() => guards.access.denied(path, 'navigation'));
    return true;
  }
  if (resetState) {
    const denied = deniedRouteIn(guards, resetState);
    if (denied) {
      defer(() => guards.access.denied(denied, 'reset'));
      return true;
    }
  }
  if (path) {
    if (guards.needsCheck(path, params) || (guards.has(path) && spentIn(state, params))) {
      // PRELOAD would mount the screen before its check: just dropped.
      if (action.type !== 'PRELOAD') {
        guards.hold(path, params, action);
      }
      return true;
    }
  }
  if (resetState) {
    const unresolved = unguardedRoute(guards, resetState, currentRoutes(state))?.name;
    if (unresolved) {
      if (typeof process === 'undefined' || process.env?.NODE_ENV !== 'production') {
        console.warn(`[navigation-guards] RESET onto "${unresolved}" skips its guard; use navigate instead.`);
      }
      return true;
    }
  }
  return false;
}

/**
 * Deep equality of params as values: plain objects and arrays by content
 * (keys holding `undefined` count as absent), dates by time, anything else
 * with Object.is. `undefined` params equal `{}`.
 */
export function equalParams(a: unknown, b: unknown): boolean {
  return equalValues(a ?? {}, b ?? {}, 0);
}

function equalValues(a: unknown, b: unknown, depth: number): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (depth > 32) {
    return false;
  }
  if (a instanceof Date && b instanceof Date) {
    return a.getTime() === b.getTime();
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => equalValues(item, b[i], depth + 1))
    );
  }
  if (!isPlainObject(a) || !isPlainObject(b)) {
    return false;
  }
  const keysOf = (o: Record<string, unknown>) => Object.keys(o).filter((k) => o[k] !== undefined);
  const keys = keysOf(a);
  return (
    keys.length === keysOf(b).length &&
    keys.every((k) => Object.prototype.hasOwnProperty.call(b, k) && equalValues(a[k], b[k], depth + 1))
  );
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

interface StackStateLike extends StateLike {
  key?: string;
  routeNames?: readonly string[];
  routes: readonly (RouteLike & { key: string; path?: string })[];
}

interface RouterOptionsLike {
  routeNames?: readonly string[];
  routeParamList?: Record<string, object | undefined>;
  routeGetIdList?: Record<string, ((options: { params?: object }) => string | undefined) | undefined>;
}

let routeSeq = 0;
const newRouteKey = (name: string) => `${name}-guard-${(routeSeq++).toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/**
 * Index of the open route of `name` in this stack: the one matching `getId`
 * when the screen has one, else the focused route when it has that name, else
 * the last route with that name. -1: not open. (React Navigation 7's own
 * NAVIGATE only looks at the focused route; `ifOpen` is told which case it is.)
 */
function openRouteIndex(state: StackStateLike, name: string, params: object | undefined, options?: RouterOptionsLike): number {
  const getId = options?.routeGetIdList?.[name];
  const id = getId?.({ params });
  if (id) {
    return state.routes.findIndex((route) => route.name === name && getId!({ params: route.params }) === id);
  }
  const index = state.index ?? state.routes.length - 1;
  if (state.routes[index]?.name === name) {
    return index;
  }
  for (let i = state.routes.length - 1; i >= 0; i--) {
    if (state.routes[i].name === name) {
      return i;
    }
  }
  return -1;
}

/**
 * `ifOpen` of a guard outcome, applied by the stack navigator that holds the
 * screen: a NAVIGATE carrying the cleared params object the guards committed,
 * to a screen that is already open in this stack. Returns the next state, or
 * `undefined` to let the router handle the action as usual (`navigate`, the
 * screen is not open here, not a stack, no `ifOpen`).
 *
 * The state is built here instead of dispatching POP_TO / REPLACE, so every
 * mode but `navigate` gives the same result on React Navigation 6 and 7.
 */
function openExisting(
  guards: NavigationGuards,
  router: RouterLike,
  state: StackStateLike | undefined,
  action: NavigationActionLike,
  options?: RouterOptionsLike,
): StackStateLike | undefined {
  if (action.type !== 'NAVIGATE' || state?.type !== 'stack') {
    return undefined;
  }
  const payload = action.payload as { name?: string; key?: string; params?: object; path?: string } | undefined;
  const name = payload?.name;
  const ifOpen = guards.ifOpenOf(payload?.params);
  if (!ifOpen || !name || payload.key !== undefined) {
    return undefined;
  }
  if (!(state.routeNames ?? options?.routeNames)?.includes(name)) {
    return undefined;
  }
  const index = openRouteIndex(state, name, payload.params, options);
  if (index === -1) {
    return undefined;
  }
  const route = state.routes[index];
  const focusedIndex = state.index ?? state.routes.length - 1;
  const initialParams = options?.routeParamList?.[name];
  const params = initialParams !== undefined ? { ...initialParams, ...payload.params } : payload.params;

  let mode: OpenMode | undefined;
  try {
    mode =
      typeof ifOpen === 'function'
        ? ifOpen({
            path: name,
            params,
            openParams: route.params,
            sameParams: equalParams(params, route.params),
            focused: index === focusedIndex,
            above: state.routes.slice(index + 1).map((r) => r.name),
          })
        : ifOpen;
  } catch (error) {
    reportCallbackError(error);
    mode = undefined;
  }

  const below = state.routes.slice(0, index);
  const path = payload.path !== undefined ? { path: payload.path } : null;
  switch (mode) {
    case 'keep':
      return focusedIndex === index && state.routes.length === index + 1
        ? state
        : { ...state, index, routes: [...below, route] };
    case 'update':
      return { ...state, index, routes: [...below, { ...route, params, ...path }] };
    case 'replace':
      return { ...state, index, routes: [...below, { key: newRouteKey(name), name, params, ...path }] };
    case 'push':
      return (
        router.getStateForAction(state, { type: 'PUSH', payload: { name, params: payload.params } }, options) ??
        undefined
      );
    default:
      return undefined;
  }
}

function overridesOf(guards: NavigationGuards, router: RouterLike): RouterLike {
  const overrides: RouterLike = {
    // Same state ⇒ "handled, nothing changed": the action does not bubble to
    // the parent navigator (returning null would).
    getStateForAction: (state, action, options) =>
      intercept(guards, action, state)
        ? state
        : (openExisting(guards, router, state, action, options) ?? router.getStateForAction(state, action, options)),
  };
  if (router.getInitialState) {
    overrides.getInitialState = (options) => focusFirstAllowed(guards, router.getInitialState!(options));
  }
  if (router.getRehydratedState) {
    overrides.getRehydratedState = (partialState, options) =>
      focusFirstAllowed(guards, router.getRehydratedState!(partialState, options));
  }
  return overrides;
}

/**
 * Wraps a router factory (StackRouter, TabRouter, DrawerRouter, …).
 *
 * - Access: an action (or RESET) that opens a screen the access map closes is
 *   swallowed and reported; initial / rehydrated tab states move off a closed tab.
 * - beforeEnter: an action that opens a path with a guard is HELD: the same
 *   state is returned (handled, does not bubble, nothing changes on screen)
 *   and the check runs. The navigation is then dispatched again with cleared
 *   params; only that passes. A RESET straight onto such a screen is refused,
 *   and PRELOAD is dropped (it would mount the screen before its check).
 *
 * beforeEnter covers ACTIONS (and deeplinks, through guardLinkState). A screen
 * that opens without an action of its own — the initial route of a navigator,
 * a rehydrated state — is mounted without its check: do not make a guarded
 * screen the first screen of a navigator.
 */
export function withNavigationGuards<F extends (options: any) => RouterLike>(guards: NavigationGuards, createRouter: F): F {
  return ((options: any) => {
    const router = createRouter(options);
    return { ...router, ...overridesOf(guards, router) };
  }) as F;
}

/**
 * The same guards for a STOCK navigator, through React Navigation 7's
 * `UNSTABLE_router` prop — no custom navigator needed:
 *
 *   <Stack.Navigator UNSTABLE_router={guardRouter(guards)}>
 *
 * Put it on EVERY navigator: one without it is not guarded.
 */
export function guardRouter(guards: NavigationGuards) {
  return (original: RouterLike): RouterLike => overridesOf(guards, original);
}

/**
 * `UNSTABLE_router` takes ONE function. This stacks several overrides into
 * one, innermost first: each layer wraps the router as the previous layers
 * left it, so the LAST layer sees an action first.
 *
 *   <Root.Navigator UNSTABLE_router={layerRouters(guardRouter(guards), sessionGate)}>
 */
export function layerRouters(...layers: Array<(original: any) => object>) {
  return (original: any): any => {
    let router = original;
    let overrides = {};
    for (const layer of layers) {
      const next = layer(router);
      overrides = { ...overrides, ...next };
      router = { ...router, ...next };
    }
    return overrides;
  };
}

/**
 * Deeplink side, access only: false ⇒ the state opens a screen the access map
 * closes (reported to onDenied, cause `deeplink`). No state ⇒ true.
 */
export function allowLinkState(guards: NavigationGuards, state: StateLike | undefined): boolean {
  const denied = deniedRouteIn(guards, state);
  if (denied) {
    defer(() => guards.access.denied(denied, 'deeplink'));
    return false;
  }
  return true;
}

/**
 * Deeplink side, for your `linking.getStateFromPath`. If the state's focused
 * screen has a guard, the link is handed to the guards and `true` is
 * returned: return `undefined` from getStateFromPath (the URL is ignored for
 * now; the guards navigate once the check has decided). Only the focused
 * screen is looked at: a guarded screen UNDER it is taken out of the state
 * by guardLinkState.
 *
 *   getStateFromPath(path, options) {
 *     const state = getStateFromPath(path, options);
 *     return state && holdLinkState(guards, state) ? undefined : state;
 *   }
 */
export function holdLinkState(guards: NavigationGuards, state: StateLike | undefined): boolean {
  const target = state && focusedLeafRoute(state);
  if (!target || !guards.needsCheck(target.name, target.params)) {
    return false;
  }
  defer(() => guards.request({ path: target.name, params: target.params, source: 'deeplink' }));
  return true;
}

/**
 * Both deeplink checks in one, for your `linking.getStateFromPath`:
 *
 *   getStateFromPath(path, options) {
 *     return guardLinkState(guards, getStateFromPath(path, options));
 *   }
 *
 * `undefined` ⇒ ignore the URL: the screen is closed (onDenied), or it has a
 * beforeEnter guard and was handed to it (the guards navigate once it decides).
 * A guarded screen UNDER the focused one (a linking `initialRouteName`, a
 * parent screen) would be mounted unchecked: it is left out of the returned state.
 */
export function guardLinkState<S extends StateLike>(guards: NavigationGuards, state: S | undefined): S | undefined {
  if (!allowLinkState(guards, state) || holdLinkState(guards, state)) {
    return undefined;
  }
  return state && withoutUnguarded(guards, state);
}

export interface NavigationCommitterOptions {
  /** `navigationRef.dispatch`. */
  dispatch: (action: any) => void;
  /** `navigationRef.isReady`. A cold-start link can resolve before the container mounts. */
  isReady?: () => boolean;
  /**
   * How to open a path that has no held action to replay (redirect target,
   * deeplink). `params` is the cleared object: pass it on as the innermost
   * params. Default: dispatch NAVIGATE(path, params).
   */
  navigate?: (path: string, params: Record<string, unknown>, commit: GuardCommit) => void;
  readyPollMs?: number;
  readyTimeoutMs?: number;
  /**
   * The guards this committer serves. Needed when a guarded navigator contains
   * a guarded screen: the navigator's clearance is kept while the action is
   * rebuilt for the screen (without it the navigator's guard runs twice).
   */
  guards?: Pick<NavigationGuards, 'carryClearance'>;
}

/**
 * The usual committer: replay the held action when the requested screen opens
 * (push stays push, replace stays replace), otherwise navigate to the final path.
 *
 * Only for wiring it by hand: `createNavigationGuards({ navigationRef })` does this for you.
 *
 *   guards.setCommitter(createNavigationCommitter({
 *     dispatch: (a) => navigationRef.dispatch(a),
 *     isReady: () => navigationRef.isReady(),
 *     guards,
 *   }));
 */
export function createNavigationCommitter({
  dispatch,
  isReady = () => true,
  navigate = (path, params) => dispatch({ type: 'NAVIGATE', payload: { name: path, params } }),
  readyPollMs = 50,
  readyTimeoutMs = 10_000,
  guards,
}: NavigationCommitterOptions): (commit: GuardCommit) => void {
  const whenReady = (run: () => void, waited = 0): void => {
    if (isReady()) {
      run();
    } else if (waited < readyTimeoutMs) {
      setTimeout(() => whenReady(run, waited + readyPollMs), readyPollMs);
    }
  };
  return (commit) =>
    whenReady(() => {
      if (commit.action && !commit.redirected) {
        dispatch(withTargetParams(commit.action, commit.params, commit.path, guards?.carryClearance));
      } else {
        navigate(commit.path, commit.params, commit);
      }
    });
}
