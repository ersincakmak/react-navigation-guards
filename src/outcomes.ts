import type { GuardOutcome } from './types';

/**
 * Untyped outcome helpers, for guards created without a param list.
 * With typed guards (`createNavigationGuards<RootStackParamList>()`) use the ones the
 * guard receives: `guards.beforeEnter('loan', ({ proceed, redirect, block }) => …)`.
 */

/** Open the requested screen. `params` replaces the caller's params when given. */
export const proceed = (params?: object): GuardOutcome =>
  ({ kind: 'proceed', params }) as GuardOutcome;
/** Open another screen instead of the requested one (its own guard runs too). */
export const redirect = (path: string, params?: object): GuardOutcome =>
  ({ kind: 'redirect', path, params }) as GuardOutcome;
/** Open nothing. `message` is handed to `onBlocked`. */
export const block = (message?: string): GuardOutcome => ({ kind: 'block', message });
