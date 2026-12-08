import type { DeniedCause } from './access';

export type NavigationSource = 'navigation' | 'deeplink';

/** The part of a React Navigation action this package reads. Any NavigationAction fits. */
export interface NavigationActionLike {
  type: string;
  payload?: object;
  source?: string;
  target?: string;
}

/**
 * Screen name → params, the way React Navigation param lists are written
 * (`type RootStackParamList = { home: undefined; loan: { from?: string } }`).
 * Pass your ROOT list: screens of nested navigators are found through
 * `NavigatorScreenParams` (see `ScreenParamList`).
 */
export type GuardParamList<ParamList = any> = { [Path in keyof ParamList]: object | undefined };

/** Screens reachable through a `NavigatorScreenParams<…>` value, at any depth, as `{ name, params }`. */
type NestedScreens<Params> = Params extends { screen: infer Name; params?: infer Inner }
  ? Name extends string
    ? string extends Name
      ? never // a screen whose own params happen to have a `screen: string` field
      : { name: Name; params: Inner } | NestedScreens<Inner>
    : never
  : never;

type AllScreens<ParamList> = {
  [Path in keyof ParamList & string]: { name: Path; params: ParamList[Path] } | NestedScreens<ParamList[Path]>;
}[keyof ParamList & string];

/**
 * Every screen of a navigation tree in one flat list, which is how the guards
 * see it (they work on screen names, whatever the nesting):
 *
 *   type Root = { auth: NavigatorScreenParams<{ tabs: NavigatorScreenParams<{ home: undefined }>; profile: { id: string } }> }
 *   ScreenParamList<Root> = { auth: …; tabs: …; home: undefined; profile: { id: string } }
 *
 * A flat list stays as it is. A name used in two navigators gets both params types.
 */
export type ScreenParamList<ParamList> = {
  [Screen in AllScreens<ParamList> as Screen['name']]: Screen['params'];
};

/** Param list of guards created without one: any path, loose params. */
export type AnyGuardParamList = Record<string, Record<string, unknown> | undefined>;

type PathOf<ParamList> = keyof ParamList & string;

/**
 * What happens when the screen a guard opens is already open in the stack
 * navigator that holds it (focused, or further down the stack):
 * - `navigate`: left to React Navigation's NAVIGATE. The default. Focused:
 *   its params are swapped, it is not mounted again. Further down: version 6
 *   goes back to it (closing the screens above) and swaps its params; version
 *   7 leaves the stack as it is and opens a new one on top.
 * - `update`: go back to it and swap its params; it is not mounted again.
 * - `replace`: go back to it, then replace it with a new route (new key): the
 *   screen mounts again with the new params.
 * - `keep`: go back to it and leave it as it is (params unchanged). When it
 *   is the focused screen, nothing changes at all.
 * - `push`: leave it (and the screens above it) alone and open a new one on top.
 *
 * "Go back to it" closes the screens above it. Every mode but `navigate`
 * gives the same result on React Navigation 6 and 7.
 */
export type OpenMode = 'navigate' | 'update' | 'replace' | 'keep' | 'push';

/** What `ifOpen` is told when the screen is already open. */
export interface OpenScreen<Params = Record<string, unknown> | undefined> {
  /** The screen (route name). */
  path: string;
  /** Params it is being opened with (merged over its `initialParams`, as the router would). */
  params: Params;
  /** Params of the route that is open. */
  openParams: Params;
  /** `params` and `openParams` hold the same values (deep, `undefined` values ignored). */
  sameParams: boolean;
  /** The open route is the focused one of its stack (false: it is further down). */
  focused: boolean;
  /**
   * Names of the screens above it, bottom to top (empty when `focused`):
   * `update`, `replace` and `keep` close them, `push` keeps them.
   */
  above: readonly string[];
}

/** A fixed mode, or one chosen from the open route (e.g. `replace` only when the params changed). */
export type IfOpen<Params = Record<string, unknown> | undefined> =
  | OpenMode
  | ((screen: OpenScreen<Params>) => OpenMode | undefined);

export interface OpenOptions<Params = Record<string, unknown> | undefined> {
  /** Applies only when the screen is already open in its stack navigator. Default: `navigate`. */
  ifOpen?: IfOpen<Params>;
}

/**
 * `[path, params, options]` of every screen; `params` is required exactly when
 * the screen requires them.
 */
export type RedirectArgs<ParamList> = {
  [Path in PathOf<ParamList>]: RedirectArgsFor<ParamList, Path>;
}[PathOf<ParamList>];

/**
 * `[path, params, options]` of one screen (`redirect` is generic over it, so
 * `ifOpen` gets typed params). Distributes over a union of paths: each member
 * keeps its own params, so a required one cannot be left out.
 */
export type RedirectArgsFor<ParamList, Path extends PathOf<ParamList>> = Path extends unknown
  ? undefined extends ParamList[Path]
    ? [path: Path, params?: ParamList[Path], options?: OpenOptions<ParamList[Path]>]
    : [path: Path, params: ParamList[Path], options?: OpenOptions<ParamList[Path]>]
  : never;

export type GuardOutcome<ParamList = AnyGuardParamList, Path extends keyof ParamList = keyof ParamList> =
  | { kind: 'proceed'; params?: ParamList[Path]; ifOpen?: IfOpen<ParamList[Path]> }
  | {
      [Target in PathOf<ParamList>]: {
        kind: 'redirect';
        path: Target;
        params?: ParamList[Target];
        ifOpen?: IfOpen<ParamList[Target]>;
      };
    }[PathOf<ParamList>]
  | { kind: 'block'; message?: string };

export interface GuardContext<ParamList = AnyGuardParamList, Path extends keyof ParamList = keyof ParamList> {
  /** Path (route name) this guard is registered for. */
  path: Path;
  /**
   * Params the caller / URL passed (after an earlier redirect: the redirect's params).
   * Typed from the param list; like `route.params`, a deeplink is not validated against it.
   */
  params: ParamList[Path];
  source: NavigationSource;
  /** Path originally requested (differs from `path` after a redirect). */
  requestedPath: string;
  /** Aborted when the request is cancelled, superseded or timed out. Pass it to your HTTP calls. */
  signal: AbortSignal;

  /**
   * Open this screen. `params` replaces the caller's params when given.
   * `ifOpen`: what to do when the screen is already open (see `OpenMode`).
   */
  proceed(params?: ParamList[Path], options?: OpenOptions<ParamList[Path]>): GuardOutcome<ParamList, Path>;
  /**
   * Open another screen instead (its own guard runs too). Path and params are
   * checked against the param list. `ifOpen`: what to do when that screen is
   * already open (see `OpenMode`).
   */
  redirect<Target extends PathOf<ParamList>>(...args: RedirectArgsFor<ParamList, Target>): GuardOutcome<ParamList, Path>;
  /** Open nothing. `message` is handed to `onBlocked`. */
  block(message?: string): GuardOutcome<ParamList, Path>;
}

export type Guard<ParamList = AnyGuardParamList, Path extends keyof ParamList = keyof ParamList> = (
  context: GuardContext<ParamList, Path>,
) => GuardOutcome<ParamList, Path> | Promise<GuardOutcome<ParamList, Path>>;

export interface GuardOptions {
  /** Fail (nothing opens) when the check takes longer. Default: the `defaultTimeoutMs` of the guards. */
  timeoutMs?: number;
}

export type GuardFailureReason = 'error' | 'timeout' | 'redirect-loop' | 'no-outcome';

export type GuardResult =
  /**
   * Open `path` with `params`. `redirected` ⇒ it is not the path that was
   * requested. `ifOpen` ⇒ what to do when it is already open.
   */
  | { kind: 'open'; path: string; params: object | undefined; redirected: boolean; ifOpen?: IfOpen<any> }
  /** A guard said no. */
  | { kind: 'blocked'; path: string; message?: string }
  /** A redirect pointed at a screen `canOpen` refuses. */
  | { kind: 'denied'; path: string }
  /** The check threw, timed out, looped or returned nothing: nothing opens (fail closed). */
  | { kind: 'failed'; path: string; reason: GuardFailureReason; error?: unknown }
  /** Cancelled or superseded: nothing opens, nothing is reported. */
  | { kind: 'cancelled' };

export interface GuardRequest {
  path: string;
  params?: object;
  source: NavigationSource;
  /** The held router action (`source: 'navigation'`). */
  action?: NavigationActionLike;
}

export interface GuardCommit {
  /** Final path to open (the requested one, or the redirect target). */
  path: string;
  /** Final params, already cleared for the router guard. Dispatch this very object. */
  params: Record<string, unknown>;
  redirected: boolean;
  /**
   * What to do when `path` is already open. Kept on `params` too: the router
   * guard of the stack that holds the screen applies it when this very params
   * object arrives with a NAVIGATE.
   */
  ifOpen?: IfOpen<any>;
  requestedPath: string;
  source: NavigationSource;
  /** The held router action, to be replayed as it was. */
  action?: NavigationActionLike;
}

export interface PendingGuard {
  path: string;
  source: NavigationSource;
}

/**
 * The part of a navigation container ref the guards use. The value of
 * `createNavigationContainerRef()` / `useNavigationContainerRef()` fits.
 */
export interface NavigationRefLike {
  dispatch(action: any): void;
  isReady(): boolean;
  getRootState(): { routes: readonly any[]; index?: number; type?: string } | undefined;
}

export interface NavigationGuardsOptions<ParamList = AnyGuardParamList> {
  /**
   * Your navigation container ref (`createNavigationContainerRef()`). With it
   * the guards navigate by themselves once a check has decided (no
   * `setCommitter` needed), wait for the container on a cold-start deeplink,
   * and `useRevokedRouteGuard` reads the current state from it.
   */
  navigationRef?: NavigationRefLike;
  /**
   * The app's screens (`createPathRegistry(...)`). Supplies two defaults:
   * `access.isKnown` (a registered path missing from a loaded access map is
   * closed) and, with `navigationRef`, how a redirect target / deeplink opens
   * (through its container navigators). Give `access.isKnown` or `navigate`
   * only to do something else.
   */
  registry?: {
    isKnown(path: string): boolean;
    /**
     * Is this route name a navigator? With it, a navigate's `screen` chain is
     * only followed through navigators, and navigators are not looked up in the access map.
     */
    isContainer?(path: string): boolean;
    toRoute(path: string, params?: object): { name: string; params?: object };
  };
  /**
   * With `navigationRef`: how to open a path that has no held action to
   * replay (a redirect target, a deeplink). `params` is the cleared object:
   * pass it on as the innermost params. Default: NAVIGATE to
   * `registry.toRoute(path, params)`; without a registry NAVIGATE(path, params),
   * which only reaches screens of the root navigator.
   */
  navigate?: (path: keyof ParamList & string, params: Record<string, unknown>, commit: GuardCommit) => void;
  /**
   * The access map (`guards.access`): which screens may open at all.
   * `isKnown` says which paths the app registers: once a map is loaded, a
   * KNOWN path missing from it is closed, an unknown one stays open.
   * Default: `registry.isKnown`; without a registry nothing is known ⇒ only
   * an explicit `false` closes a screen.
   */
  access?: { isKnown?: (path: string) => boolean };
  /**
   * An extra condition for redirect targets, on top of the access map.
   * Default: every path.
   */
  canOpen?: (path: keyof ParamList & string) => boolean;
  /**
   * Identity of the current session (user id, token generation, …). A result
   * that arrives after it changed is dropped. Compared with Object.is.
   * `guards.access.reset()` / `bumpGeneration()` drop it as well.
   */
  getSessionKey?: () => unknown;
  /** A guard answered block(). Show `message` if you want to. */
  onBlocked?: (info: { path: string; message?: string; source: NavigationSource }) => void;
  /**
   * A screen was refused: by the access map (`cause` navigation / reset /
   * deeplink / revoked), as a redirect target (`redirect`, also when `canOpen`
   * refuses it), or reported by the app (`server`). Show your "no access"
   * message here. `requestedPath` differs from `path` only for a redirect.
   */
  onDenied?: (info: {
    path: string;
    requestedPath: string;
    source: NavigationSource;
    cause: DeniedCause;
    reason?: string | null;
  }) => void;
  /** The check failed (threw, timed out, redirect loop, no outcome). Nothing opened. */
  onFailed?: (info: {
    path: string;
    reason: GuardFailureReason;
    error?: unknown;
    source: NavigationSource;
  }) => void;
  /** Default 15 000. */
  defaultTimeoutMs?: number;
  /** A redirect chain longer than this fails as a loop. Default 5. */
  maxRedirects?: number;
}
