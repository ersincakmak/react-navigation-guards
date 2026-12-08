/**
 * A callback of the app (onDenied / onBlocked / onFailed, a committer) threw
 * while the guards ran it. It is logged and goes no further: rethrowing from a
 * timer would be a fatal error in a React Native release build, and nothing
 * the app shows a user depends on these callbacks returning.
 */
export const reportCallbackError = (error: unknown): void => {
  console.error('[navigation-guards] a callback threw:', error);
};
