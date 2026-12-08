import { createScreenAccess, type ScreenAccess } from './access';
import { createNavigationCommitter } from './navigation';
import { block, proceed, redirect } from './outcomes';
import { reportCallbackError } from './report';
import type {
  AnyGuardParamList,
  GuardCommit,
  NavigationGuardsOptions,
  GuardOutcome,
  GuardParamList,
  ScreenParamList,
  GuardRequest,
  Guard,
  GuardOptions,
  GuardResult,
  NavigationSource,
  NavigationActionLike,
  NavigationRefLike,
  PendingGuard,
  IfOpen,
} from './types';

const isDev = (): boolean => typeof process === 'undefined' || process.env?.NODE_ENV !== 'production';
const warn = (message: string) => {
  if (isDev()) {
    console.warn(`[navigation-guards] ${message}`);
  }
};

class GuardTimeout extends Error {}

/** Resolver result, or a rejection as soon as the signal aborts / the timeout passes. */
function settle(
  run: () => GuardOutcome | Promise<GuardOutcome>,
  signal: AbortSignal,
  timeoutMs: number,
  onTimeout: () => void,
): Promise<GuardOutcome> {
  return new Promise<GuardOutcome>((resolve, reject) => {
    const finish = (end: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      end();
    };
    const onAbort = () => finish(() => reject(new Error('aborted')));
    const timer = setTimeout(
      () =>
        finish(() => {
          reject(new GuardTimeout());
          onTimeout();
        }),
      timeoutMs,
    );
    signal.addEventListener('abort', onAbort);
    Promise.resolve()
      .then(run)
      .then(
        (outcome) => finish(() => resolve(outcome)),
        (error) => finish(() => reject(error)),
      );
  });
}

interface Registered {
  guard: Guard<any, any>;
  options: GuardOptions;
}

export interface NavigationGuards<ParamList = AnyGuardParamList> {
  /**
   * The access map: which screens may open at all. Load it from your server
   * (`access.load` / `setScreens`), forget it on logout (`access.reset`), ask
   * it (`access.isAllowed`). Checked before any beforeEnter guard runs.
   */
  access: ScreenAccess;
  /** The container ref given to `createNavigationGuards` (undefined: you set a committer yourself). */
  navigationRef: NavigationRefLike | undefined;

  /**
   * Register the check that runs before `path` opens. One per path; returns an unregister function.
   * The guard gets the screen's typed `params` and typed `proceed` / `redirect` / `block`.
   */
  beforeEnter<Path extends keyof ParamList & string>(
    path: Path,
    guard: Guard<ParamList, Path>,
    options?: GuardOptions,
  ): () => void;
  has(path: string): boolean;
  /** Remove every guard (tests). */
  clear(): void;

  /**
   * Pure decision: runs the guard of `path`, follows redirects, and says
   * what should happen. Navigates nowhere, reports nothing, touches no pending state.
   */
  resolve(
    path: string,
    params: object | undefined,
    options: { source: NavigationSource; controller?: AbortController },
  ): Promise<GuardResult>;
  /**
   * Hold → resolve → commit. Sets the pending state (loader), drops stale
   * results, calls the committer or the on* callbacks. A newer request
   * supersedes the one in flight.
   */
  request(request: GuardRequest): Promise<void>;
  /** Router guard side: starts one deferred request per action object. */
  hold(path: string, params: object | undefined, action: NavigationActionLike): void;
  /** Cancel the request in flight (hardware back, logout). Nothing opens, nothing is reported. */
  cancel(): void;

  getPending(): PendingGuard | null;
  subscribe(listener: (pending: PendingGuard | null) => void): () => void;
  /**
   * What a resolved request turns into (dispatching the navigation). Not needed
   * when `navigationRef` was given; setting one replaces that behaviour.
   */
  setCommitter(committer: ((commit: GuardCommit) => void) | null): void;

  /**
   * A fresh params object that passes the router guard once it is dispatched.
   * Give `path` to clear it for that screen only (the guards always do);
   * without one it passes the guard of any screen.
   */
  clearedParams(params?: object | null, path?: string): Record<string, unknown>;
  /** If `from` is a cleared params object, `to` (a copy of it) becomes one for the same screen. */
  carryClearance(from: object, to: object): void;
  /** Is this a cleared params object (with `path`: cleared for that screen)? */
  isCleared(params: unknown, path?: string): boolean;
  /**
   * The `ifOpen` a guard gave for the screen opened with this cleared params
   * object (router guard side: applied when it arrives with a NAVIGATE).
   */
  ifOpenOf(params: unknown): IfOpen<any> | undefined;
  /** True when opening `path` with these params must first go through its guard. */
  needsCheck(path: string, params: unknown): boolean;
  /** Is `path` a navigator, according to the `registry`? `undefined`: no registry says. */
  isContainer(path: string): boolean | undefined;
}

/**
 * Give it your root param list to get typed guards. Screens of nested
 * navigators (`NavigatorScreenParams`) are included:
 *
 *   const guards = createNavigationGuards<RootParamList>();
 *   guards.beforeEnter('loan', ({ params, redirect, proceed }) =>
 *     params.id ? redirect('loan-status', { id: params.id }) : proceed());
 */
export function createNavigationGuards<ParamList extends GuardParamList<ParamList> = AnyGuardParamList>(
  options: NavigationGuardsOptions<ScreenParamList<ParamList>> = {},
): NavigationGuards<ScreenParamList<ParamList>> {
  // The types above are the public contract; inside, paths and params are plain runtime values.
  const {
    access: accessOptions,
    navigationRef,
    registry,
    navigate = registry &&
      ((path, params) => navigationRef?.dispatch({ type: 'NAVIGATE', payload: registry.toRoute(path, params) })),
    canOpen = () => true,
    getSessionKey = () => undefined,
    onBlocked,
    onDenied,
    onFailed,
    defaultTimeoutMs = 15_000,
    maxRedirects = 5,
  } = options as NavigationGuardsOptions;

  const guardsByPath = new Map<string, Registered>();
  // Clearance is the params object's identity: nothing leaks into route.params,
  // a URL cannot forge it, and it survives nested `{ screen, params }` hand-down.
  // The value is the path it was cleared for (undefined: any path).
  const cleared = new WeakMap<object, string | undefined>();
  // `ifOpen` of a guard outcome, on the same params object as its clearance.
  const ifOpenByParams = new WeakMap<object, IfOpen<any>>();
  const held = new WeakSet<object>();
  const carryClearance = (from: object, to: object) => {
    if (cleared.has(from)) {
      cleared.set(to, cleared.get(from));
    }
    const ifOpen = ifOpenByParams.get(from);
    if (ifOpen) {
      ifOpenByParams.set(to, ifOpen);
    }
  };
  const listeners = new Set<(pending: PendingGuard | null) => void>();
  let committer: ((commit: GuardCommit) => void) | null = navigationRef
    ? createNavigationCommitter({
        dispatch: (action) => navigationRef.dispatch(action),
        isReady: () => navigationRef.isReady(),
        navigate,
        guards: { carryClearance },
      })
    : null;
  let pending: PendingGuard | null = null;
  let active: AbortController | null = null;

  const access = createScreenAccess({
    isKnown: accessOptions?.isKnown ?? (registry && ((path) => registry.isKnown(path))),
    onDenied: ({ path, cause, reason }) =>
      onDenied?.({
        path,
        requestedPath: path,
        source: cause === 'deeplink' ? 'deeplink' : 'navigation',
        cause,
        reason,
      }),
  });
  /** Caller's session + access generation: a result for another session / user is dropped. */
  const sessionStamp = () => ({ key: getSessionKey(), generation: access.getState().generation });

  const setPending = (next: PendingGuard | null) => {
    pending = next;
    listeners.forEach((l) => l(next));
  };

  const guards: NavigationGuards = {
    access,
    beforeEnter(path, guard, guardOptions = {}) {
      if (guardsByPath.has(path)) {
        warn(`"${path}" already has a guard; it is replaced.`);
      }
      const entry: Registered = { guard, options: guardOptions };
      guardsByPath.set(path, entry);
      return () => {
        if (guardsByPath.get(path) === entry) {
          guardsByPath.delete(path);
        }
      };
    },
    has: (path) => guardsByPath.has(path),
    clear: () => guardsByPath.clear(),

    async resolve(path, params, { source, controller = new AbortController() }) {
      const { signal } = controller;
      // `ifOpen`: from the redirect that led to `current` (a proceed may give its own).
      let current: { path: string; params: object | undefined; ifOpen?: IfOpen<any> } = { path, params };
      const visited = new Set<string>();
      let redirects = 0;

      for (;;) {
        if (signal.aborted) {
          return { kind: 'cancelled' };
        }
        const entry = guardsByPath.get(current.path);
        if (!entry) {
          return {
            kind: 'open',
            path: current.path,
            params: current.params,
            redirected: current.path !== path,
            ...(current.ifOpen ? { ifOpen: current.ifOpen } : null),
          };
        }
        if (visited.has(current.path)) {
          warn(`redirect loop: ${[...visited, current.path].join(' → ')}`);
          return { kind: 'failed', path: current.path, reason: 'redirect-loop' };
        }
        visited.add(current.path);

        let outcome: GuardOutcome;
        try {
          const context = {
            path: current.path,
            params: current.params as Record<string, unknown> | undefined,
            source,
            requestedPath: path,
            signal,
            proceed,
            redirect,
            block,
          };
          outcome = await settle(
            () => entry.guard(context),
            signal,
            entry.options.timeoutMs ?? defaultTimeoutMs,
            () => controller.abort(),
          );
        } catch (error) {
          if (error instanceof GuardTimeout) {
            return { kind: 'failed', path: current.path, reason: 'timeout' };
          }
          if (signal.aborted) {
            return { kind: 'cancelled' };
          }
          return { kind: 'failed', path: current.path, reason: 'error', error };
        }
        if (signal.aborted) {
          return { kind: 'cancelled' };
        }

        switch (outcome?.kind) {
          case 'proceed': {
            const ifOpen = outcome.ifOpen ?? current.ifOpen;
            return {
              kind: 'open',
              path: current.path,
              params: outcome.params ?? current.params,
              redirected: current.path !== path,
              ...(ifOpen ? { ifOpen } : null),
            };
          }
          case 'redirect':
            if (!access.isAllowed(outcome.path) || !canOpen(outcome.path)) {
              return { kind: 'denied', path: outcome.path };
            }
            redirects += 1;
            if (redirects > maxRedirects) {
              warn(`more than ${maxRedirects} redirects: ${[...visited, outcome.path].join(' → ')}`);
              return { kind: 'failed', path: outcome.path, reason: 'redirect-loop' };
            }
            current = { path: outcome.path, params: outcome.params, ifOpen: outcome.ifOpen };
            break;
          case 'block':
            return { kind: 'blocked', path: current.path, message: outcome.message };
          default:
            warn(`guard of "${current.path}" returned no outcome (use proceed / redirect / block).`);
            return { kind: 'failed', path: current.path, reason: 'no-outcome' };
        }
      }
    },

    async request({ path, params, source, action }) {
      active?.abort();
      const controller = new AbortController();
      active = controller;
      const stamp = sessionStamp();
      setPending({ path, source });

      let result: GuardResult;
      try {
        result = await guards.resolve(path, params, { source, controller });
      } catch (error) {
        // canOpen / isKnown threw: fail closed, and still clear `pending` below.
        result = { kind: 'failed', path, reason: 'error', error };
      }

      if (active !== controller) {
        return; // superseded or cancelled: the newer request owns `pending`
      }
      active = null;
      setPending(null);
      const now = sessionStamp();
      if (!Object.is(stamp.key, now.key) || stamp.generation !== now.generation) {
        return; // another session meanwhile
      }

      switch (result.kind) {
        case 'open': {
          const committed = guards.clearedParams(result.params, result.path);
          if (result.ifOpen) {
            ifOpenByParams.set(committed, result.ifOpen);
          }
          committer?.({
            path: result.path,
            params: committed,
            redirected: result.redirected,
            ...(result.ifOpen ? { ifOpen: result.ifOpen } : null),
            requestedPath: path,
            source,
            action,
          });
          return;
        }
        case 'blocked':
          onBlocked?.({ path: result.path, message: result.message, source });
          return;
        case 'denied':
          onDenied?.({ path: result.path, requestedPath: path, source, cause: 'redirect' });
          return;
        case 'failed':
          onFailed?.({ path: result.path, reason: result.reason, error: result.error, source });
          return;
        case 'cancelled':
          return;
      }
    },

    hold(path, params, action) {
      if (held.has(action)) {
        return;
      }
      held.add(action);
      // Deferred: a router can run while React renders.
      Promise.resolve()
        .then(() => guards.request({ path, params, source: 'navigation', action }))
        .finally(() => held.delete(action))
        .catch(reportCallbackError);
    },

    cancel() {
      active?.abort();
      active = null;
      if (pending) {
        setPending(null);
      }
    },

    navigationRef,
    getPending: () => pending,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setCommitter(next) {
      committer = next;
    },

    clearedParams(params, path) {
      const copy = { ...(params ?? {}) } as Record<string, unknown>;
      cleared.set(copy, path);
      return copy;
    },
    carryClearance,
    isCleared(params, path) {
      if (typeof params !== 'object' || params === null || !cleared.has(params)) {
        return false;
      }
      const clearedFor = cleared.get(params);
      return path === undefined || clearedFor === undefined || clearedFor === path;
    },
    ifOpenOf: (params) =>
      typeof params === 'object' && params !== null ? ifOpenByParams.get(params) : undefined,
    needsCheck: (path, params) => guardsByPath.has(path) && !guards.isCleared(params, path),
    isContainer: (path) => registry?.isContainer?.(path),
  };

  return guards as unknown as NavigationGuards<ScreenParamList<ParamList>>;
}
