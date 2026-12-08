/**
 * The access map: which screens may open at all (authorization). Synchronous,
 * decided from a server-driven `{ path: boolean }` map. Every set of guards
 * has one (`guards.access`); until a map is loaded everything is open.
 */

/** Where a denial was detected. */
export type DeniedCause =
  /** A navigation action (navigate, push, replace, jumpTo, popTo, preload). */
  | 'navigation'
  /** A RESET whose target state opens a closed screen. */
  | 'reset'
  /** A deeplink state (allowLinkState / guardLinkState). */
  | 'deeplink'
  /** A guard redirected to a screen that may not open. */
  | 'redirect'
  /** A screen that is open right now was closed by a refreshed map (useRevokedRouteGuard). */
  | 'revoked'
  /** Reported by the app, e.g. from a 403 of a business API (access.denied). */
  | 'server';

export interface DeniedInfo {
  path: string;
  cause: DeniedCause;
  /** Whatever the reporter knows (a message key from the server, …). */
  reason?: string | null;
}

export interface ScreenAccessState {
  /** `idle` until the first map is set; `ready` afterwards (until reset). */
  status: 'idle' | 'ready';
  /** path → may it open? As the server sent it. */
  screens: Readonly<Record<string, boolean>>;
  /**
   * Bumped by reset() and bumpGeneration() — call them on logout, login and
   * anything else that makes in-flight responses stale. load() drops a
   * response whose generation has moved on.
   */
  generation: number;
}

export interface ScreenAccessOptions {
  /**
   * Is this a screen the app registers? Once a map is loaded, a KNOWN path
   * that is missing from it is closed (the server leaves out what this
   * platform / version must not open); an UNKNOWN path stays open.
   * Default: nothing is known ⇒ only an explicit `false` closes a screen.
   * Pass `() => true` to close everything the map does not list — container
   * navigators included, unless the guards have a `registry` that names them.
   */
  isKnown?: (path: string) => boolean;
  /** A screen was refused. Show your "no access" message here. */
  onDenied?: (info: DeniedInfo) => void;
}

/**
 * Fetches the map: resolves with `{ path: mayOpen }`, or with nothing when the
 * server says it has not changed. How that is asked (ETag, a version in the
 * body, …) is the app's business: keep such a token yourself, and forget it
 * together with the map (logout), or the next user is told "not modified".
 */
export type AccessFetcher = () => Promise<Record<string, boolean> | null | undefined | void>;

export type LoadResult =
  /** A new map was stored. */
  | 'updated'
  /** The fetcher returned no map (not modified): the current one is kept. */
  | 'unchanged'
  /** reset() / bumpGeneration() ran, or a later load() stored its map, while the request was in flight: the response was dropped. */
  | 'stale';

type Listener = (state: ScreenAccessState, previous: ScreenAccessState) => void;

export interface ScreenAccess {
  getState(): ScreenAccessState;
  subscribe(listener: Listener): () => void;
  /**
   * May this screen open?
   * - listed in the map → the map's decision
   * - not listed, map loaded, `isKnown(path)` → closed
   * - otherwise (map not loaded yet, or a path the app does not register) → open
   * The client check is for UX; the server must enforce access as well.
   */
  isAllowed(path: string): boolean;
  /** Store a map (status becomes `ready`). */
  setScreens(screens: Record<string, boolean>): void;
  /** Logout: forget the map (status `idle`, everything open again) and bump the generation. */
  reset(): void;
  /** Make in-flight load() calls stale without touching the map (login, client-version change). */
  bumpGeneration(): void;
  /**
   * Fetch and store the map. A response that is out of date by the time it
   * arrives is dropped (`stale`). Fetch errors are thrown to the caller.
   */
  load(fetcher: AccessFetcher): Promise<LoadResult>;
  /** Report a denial to `onDenied` (the guards call this; apps use it for server-side refusals). */
  denied(path: string, cause: DeniedCause, reason?: string | null): void;
}

const EMPTY: Readonly<Record<string, boolean>> = Object.freeze({});

export function createScreenAccess({ isKnown = () => false, onDenied }: ScreenAccessOptions = {}): ScreenAccess {
  let state: ScreenAccessState = { status: 'idle', screens: EMPTY, generation: 0 };
  const listeners = new Set<Listener>();
  // load() calls are numbered: a response older than the one already stored is dropped.
  let started = 0;
  let stored = 0;

  const set = (next: ScreenAccessState) => {
    const previous = state;
    state = next;
    listeners.forEach((l) => l(next, previous));
  };

  const store = (screens: Record<string, boolean>) => set({ ...state, status: 'ready', screens });
  const setScreens: ScreenAccess['setScreens'] = (screens) => {
    stored = started + 1; // newer than every load() in flight: their responses are dropped
    store(screens);
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isAllowed(path) {
      const decision = state.screens[path];
      if (decision !== undefined) {
        return decision;
      }
      return !(state.status === 'ready' && isKnown(path));
    },
    setScreens,
    reset: () => set({ status: 'idle', screens: EMPTY, generation: state.generation + 1 }),
    bumpGeneration: () => set({ ...state, generation: state.generation + 1 }),
    async load(fetcher) {
      const { generation } = state;
      const order = ++started;
      const screens = await fetcher();
      if (generation !== state.generation || order < stored) {
        return 'stale';
      }
      if (!screens) {
        return 'unchanged';
      }
      stored = order;
      store(screens);
      return 'updated';
    },
    denied: (path, cause, reason) => onDenied?.({ path, cause, reason }),
  };
}
