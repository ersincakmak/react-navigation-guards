import * as React from 'react';
import type { StateLike } from 'react-navigation-guards';
import type { DemoGuards } from './guards';
import { createStore } from './store';

/** What the screens need from the app: the guards, plus a few demo helpers. */
export interface Demo extends DemoGuards {
  /** "v7" */
  version: string;
  /** How this app connects the guards to its navigators, shown on every screen. */
  connection: string;
  /** Change what the server's access map says about a screen, then reload the map. */
  setServerAccess(screen: string, open: boolean): void;
  /** Back to the first screen with the initial settings. */
  resetDemo(): void;
}

export const DemoContext = React.createContext<Demo | null>(null);

export function useDemo(): Demo {
  const demo = React.useContext(DemoContext);
  if (!demo) throw new Error('DemoContext is missing');
  return demo;
}

/** The root navigation state, kept up to date by the NavigationContainer. */
export const rootState = createStore<StateLike | undefined>(undefined);

/** `Tabs(Home) › Form › Detail` */
export function describeStack(state: StateLike | undefined): string {
  if (!state) return '';
  return state.routes
    .map((route) => {
      const nested = route.state;
      const focused = nested?.routes[nested.index ?? nested.routes.length - 1];
      return focused ? `${route.name}(${focused.name})` : route.name;
    })
    .join(' › ');
}
