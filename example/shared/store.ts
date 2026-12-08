import { useSyncExternalStore } from 'react';

/** A value components can subscribe to. The demo's only state management. */
export function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  const get = () => value;
  return {
    get,
    set(next: T) {
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    use: () => useSyncExternalStore((listener) => (listeners.add(listener), () => void listeners.delete(listener)), get, get),
  };
}
