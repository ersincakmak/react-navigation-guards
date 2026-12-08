// Everything the app sets up for react-navigation-guards, in one file.
import { getStateFromPath } from '@react-navigation/native';
import {
  createNavigationGuards,
  createPathRegistry,
  guardLinkState,
  type IfOpen,
  type NavigationRefLike,
} from 'react-navigation-guards';
import { logEvent } from './events';
import type { RootStackParamList } from './navigation';
import { server, settings } from './server';

/**
 * The `ifOpen` the `Form` guard uses for the "by case" choice: decide from
 * where the open screen is and whether the params changed.
 */
const byCase: IfOpen<RootStackParamList['Form']> = ({ focused, sameParams }) => {
  if (!focused) return 'push'; // further down the stack: leave it, open a new one on top
  return sameParams ? 'keep' : 'replace'; // on it already: mount it again only for new params
};

export function createDemoGuards(navigationRef: NavigationRefLike) {
  // Which screens exist and which navigator holds them. With it the guards can
  // open a screen inside a navigator (`Campaigns` → `Tabs > Campaigns`), and a
  // screen missing from a loaded access map counts as closed.
  const registry = createPathRegistry({
    root: [{ Reports: 'Reports', Loan: 'Loan', LoanStatus: 'LoanStatus', Form: 'Form', Detail: 'Detail' }],
    nested: [{ container: 'Tabs', paths: { Home: 'Home', Campaigns: 'Campaigns' } }],
    containers: ['Tabs'],
  });

  const guards = createNavigationGuards<RootStackParamList>({
    navigationRef,
    registry,
    onDenied: ({ path, cause }) => logEvent(`denied: ${path} (${cause})`),
    onBlocked: ({ path, message }) => logEvent(`blocked: ${path} - ${message}`),
    onFailed: ({ path, reason }) => logEvent(`failed: ${path} (${reason})`),
  });

  // Pre-open check: ask the loan service before the screen opens.
  guards.beforeEnter(
    'Loan',
    async ({ params, source, signal, proceed, redirect, block }) => {
      logEvent(`check started: Loan (${source})`);
      const status = await server.loanStatus(signal);
      if (status.activeApplicationId) return redirect('LoanStatus', { id: status.activeApplicationId });
      if (status.campaignOnly) return redirect('Campaigns'); // a tab: opened through the registry
      if (!status.eligible) return block('You cannot apply right now.');
      return proceed({ ...params, offer: status.offer }); // the screen opens with the fetched offer
    },
    { timeoutMs: 2000 },
  );

  // Already open screen: the guard says what happens to it.
  guards.beforeEnter('Form', ({ params, proceed }) => {
    const choice = settings.get().ifOpen;
    return proceed(params, { ifOpen: choice === 'by case' ? byCase : choice });
  });

  // Deeplinks go through the same two checks. The demo delivers links itself
  // (`openLink`) instead of going through the operating system.
  let deliver: ((url: string) => void) | undefined;
  const linking = {
    prefixes: ['guardsdemo://'],
    config: {
      screens: {
        Tabs: { screens: { Campaigns: 'campaigns' } },
        Reports: 'reports',
        Loan: { path: 'loan/:amount', parse: { amount: Number } },
        Form: 'form/:module',
      },
    },
    getStateFromPath: (path: string, options?: Parameters<typeof getStateFromPath>[1]) =>
      guardLinkState(guards, getStateFromPath(path, options)),
    getInitialURL: async () => null,
    subscribe(listener: (url: string) => void) {
      deliver = listener;
      return () => {
        deliver = undefined;
      };
    },
  };
  const openLink = (path: string) => deliver?.(`guardsdemo://${path}`);

  /** Fetch the access map from the server, as an app does on login or on return to the foreground. */
  const loadAccess = () => guards.access.load(server.fetchAccess);

  return { guards, linking, openLink, loadAccess };
}

export type DemoGuards = ReturnType<typeof createDemoGuards>;
