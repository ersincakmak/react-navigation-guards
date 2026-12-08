import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { NavigationGuards as TypedNavigationGuards } from '../createNavigationGuards';
import type { PendingGuard } from '../types';

type NavigationGuards = TypedNavigationGuards<any>;

/** The request in flight (or null). Re-renders when it changes. */
export function useGuardPending(guards: NavigationGuards): PendingGuard | null {
  return useSyncExternalStore(guards.subscribe, guards.getPending, guards.getPending);
}

export interface GuardOverlayProps {
  guards: NavigationGuards;
  /** Checks faster than this never show the loader (no flash). Default 200. */
  spinnerDelayMs?: number;
  /** Your own indicator instead of the default spinner box. */
  renderIndicator?: (pending: PendingGuard) => ReactNode;
  /** Color of the default spinner. Ignored when `renderIndicator` is given. */
  indicatorColor?: string;
  /** Backdrop while the indicator is visible. */
  dimStyle?: StyleProp<ViewStyle>;
  /** Android hardware back cancels the check. Default true. */
  cancelOnHardwareBack?: boolean;
  accessibilityLabel?: string;
}

/**
 * Mount once, above your NavigationContainer's content. While a check runs
 * the user keeps seeing the current screen: touches are blocked at once, the
 * dim + indicator appear only after `spinnerDelayMs`.
 */
export function GuardOverlay({
  guards,
  spinnerDelayMs = 200,
  renderIndicator,
  indicatorColor,
  dimStyle,
  cancelOnHardwareBack = true,
  accessibilityLabel = 'Loading',
}: GuardOverlayProps) {
  const pending = useGuardPending(guards);
  const [spinner, setSpinner] = useState(false);
  const active = pending !== null;

  useEffect(() => {
    if (!active) {
      setSpinner(false);
      return undefined;
    }
    const timer = setTimeout(() => setSpinner(true), spinnerDelayMs);
    const back = cancelOnHardwareBack
      ? BackHandler.addEventListener('hardwareBackPress', () => {
          guards.cancel();
          return true;
        })
      : undefined;
    return () => {
      clearTimeout(timer);
      back?.remove();
    };
  }, [active, cancelOnHardwareBack, guards, spinnerDelayMs]);

  if (!pending) {
    return null;
  }
  return (
    <View
      style={[styles.fill, spinner && (dimStyle ?? styles.dim)]}
      accessibilityViewIsModal
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}>
      {spinner
        ? renderIndicator?.(pending) ?? (
            <View style={styles.box}>
              <ActivityIndicator size="large" color={indicatorColor} />
            </View>
          )
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 900,
    elevation: 5,
  },
  dim: { backgroundColor: 'rgba(17, 24, 39, 0.25)' },
  box: {
    width: 88,
    height: 88,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
});
