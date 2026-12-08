import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { ScreenAccessState } from './access';
import type { NavigationGuards as TypedNavigationGuards } from './createNavigationGuards';
import { deniedRouteIn, type StateLike } from './navigation';

type NavigationGuards = TypedNavigationGuards<any>;

/** Subscribe a component to the access state. The selector must return a stored value (no new objects). */
export function useScreenAccess(guards: NavigationGuards): ScreenAccessState;
export function useScreenAccess<T>(guards: NavigationGuards, selector: (state: ScreenAccessState) => T): T;
export function useScreenAccess<T>(guards: NavigationGuards, selector?: (state: ScreenAccessState) => T) {
  const { access } = guards;
  const get = () => (selector ? selector(access.getState()) : access.getState());
  return useSyncExternalStore(access.subscribe, get, get);
}

/**
 * `isShown(routeName)`, re-rendering when the map changes. For UI that cannot
 * be guarded by the router alone — native tab bars cannot hide one button, so
 * a closed tab is simply not rendered:
 *
 *   {isShown('transfers') && <Tab.Screen name="transfers" … />}
 */
export function useAllowedScreens(guards: NavigationGuards): (routeName: string) => boolean {
  const { access } = guards;
  const screens = useScreenAccess(guards, (s) => s.screens);
  const status = useScreenAccess(guards, (s) => s.status);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- screens / status are what isAllowed reads
  return useCallback((routeName: string) => access.isAllowed(routeName), [access, screens, status]);
}

export interface RevokedRouteGuardOptions {
  /** Default: the root state of the `navigationRef` given to `createNavigationGuards`. */
  getRootState?: () => StateLike | undefined;
  /** Default: `isReady` of that `navigationRef`. */
  isReady?: () => boolean;
  /** Move the user somewhere safe (reset to the home screen, log out, …). */
  onRevoked: (path: string) => void;
}

/**
 * Mid-session revocation: when a refreshed map closes a screen that is open
 * right now, report it (onDenied, cause `revoked`) and call `onRevoked`.
 * Reads the current state from the `navigationRef` given to
 * `createNavigationGuards`; without one, pass `getRootState` (and `isReady`).
 */
export function useRevokedRouteGuard(guards: NavigationGuards, options: RevokedRouteGuardOptions): void {
  const { access } = guards;
  const latest = useRef(options);
  latest.current = options;
  const warned = useRef(false);
  useEffect(
    () =>
      access.subscribe((state, previous) => {
        const ref = guards.navigationRef;
        const { onRevoked } = latest.current;
        const getRootState = latest.current.getRootState ?? (ref && (() => ref.getRootState()));
        const isReady = latest.current.isReady ?? (ref && (() => ref.isReady()));
        if (!getRootState) {
          if (!warned.current && (typeof process === 'undefined' || process.env?.NODE_ENV !== 'production')) {
            warned.current = true;
            console.warn(
              '[navigation-guards] useRevokedRouteGuard needs the navigation state: give `navigationRef` to createNavigationGuards, or pass `getRootState`.',
            );
          }
          return;
        }
        if (state.screens === previous.screens || (isReady && !isReady())) {
          return;
        }
        const denied = deniedRouteIn(guards, getRootState());
        if (denied) {
          access.denied(denied, 'revoked');
          onRevoked(denied);
        }
      }),
    [access, guards],
  );
}
