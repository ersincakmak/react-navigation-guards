import type { GuardOutcome, OpenOptions } from './types';

/**
 * Untyped outcome helpers, for guards created without a param list.
 * With typed guards (`createNavigationGuards<RootStackParamList>()`) use the ones the
 * guard receives: `guards.beforeEnter('loan', ({ proceed, redirect, block }) => …)`.
 */

const withIfOpen = (options?: OpenOptions<any>) => (options?.ifOpen ? { ifOpen: options.ifOpen } : null);

/**
 * Open the requested screen. `params` replaces the caller's params when given.
 * `ifOpen`: what to do when the screen is already open (see `OpenMode`).
 */
export const proceed = (params?: object, options?: OpenOptions<any>): GuardOutcome =>
  ({ kind: 'proceed', params, ...withIfOpen(options) }) as GuardOutcome;
/**
 * Open another screen instead of the requested one (its own guard runs too).
 * `ifOpen`: what to do when that screen is already open (see `OpenMode`).
 */
export const redirect = (path: string, params?: object, options?: OpenOptions<any>): GuardOutcome =>
  ({ kind: 'redirect', path, params, ...withIfOpen(options) }) as GuardOutcome;
/** Open nothing. `message` is handed to `onBlocked`. */
export const block = (message?: string): GuardOutcome => ({ kind: 'block', message });
