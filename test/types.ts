/** Compile-time checks (`npm run typecheck`); never executed. */
import { createNavigationGuards, guardRouter, proceed, redirect } from '../src';

type RootStackParamList = {
  home: undefined;
  loan: { from?: string };
  'loan-status': { id: number };
};

const guards = createNavigationGuards<RootStackParamList>({
  canOpen: (path) => {
    const known: 'home' | 'loan' | 'loan-status' = path;
    return known !== 'home';
  },
});

guards.beforeEnter('loan', async ({ params, path, proceed, redirect, block }) => {
  const from: string | undefined = params.from;
  const self: 'loan' = path;
  // @ts-expect-error not a param of `loan`
  params.id;

  if (from) return redirect('loan-status', { id: 1 });
  if (self) return redirect('home');
  if (params) return redirect('loan', { from: 'x' });
  if (params) return block('no');

  // @ts-expect-error unknown screen
  redirect('nope');
  // @ts-expect-error `loan-status` requires params
  redirect('loan-status');
  // @ts-expect-error wrong param type
  redirect('loan-status', { id: '1' });
  // @ts-expect-error `home` takes no params
  redirect('home', { id: 1 });
  // @ts-expect-error not the params of `loan`
  proceed({ id: 1 });

  redirect('loan-status', { id: 1 }, { ifOpen: 'replace' });
  redirect('home', undefined, { ifOpen: ({ sameParams }) => (sameParams ? 'keep' : 'replace') });
  redirect('loan-status', { id: 1 }, {
    ifOpen: ({ params: next, openParams }) => (next.id === openParams.id ? 'keep' : undefined),
  });
  proceed(params, { ifOpen: ({ params: next }) => (next.from ? 'replace' : 'navigate') });
  // @ts-expect-error not an open mode
  redirect('loan-status', { id: 1 }, { ifOpen: 'reset' });
  // @ts-expect-error the params of `loan-status` have no `from`
  redirect('loan-status', { id: 1 }, { ifOpen: ({ params: next }) => (next.from ? 'keep' : 'replace') });
  // @ts-expect-error params are still required with options
  redirect('loan-status', undefined, { ifOpen: 'replace' });
  // @ts-expect-error `ifOpen` of `loan` gets the params of `loan`
  proceed(params, { ifOpen: ({ params: next }) => (next.id ? 'keep' : 'replace') });
  redirect('loan-status', { id: 1 }, {
    ifOpen: ({ focused, above }) => (focused ? 'update' : above.includes('home') ? 'push' : 'keep'),
  });
  const either = 'home' as 'home' | 'loan-status';
  // @ts-expect-error a union of paths: `loan-status` requires params
  redirect(either);

  return proceed({ from: 'check' });
});

guards.beforeEnter('home', ({ params, proceed }) => {
  const none: undefined = params;
  return proceed(none);
});

// @ts-expect-error unknown screen
guards.beforeEnter('nope', ({ proceed }) => proceed());

// @ts-expect-error the imported helpers are untyped: a typed guards takes the ones from the context
guards.beforeEnter('loan', () => redirect('nope'));

// Typed guards fit the navigation helpers.
guardRouter(guards);

// Without a param list everything stays loose, and the imported helpers still work.
const loose = createNavigationGuards();
loose.beforeEnter('anything', ({ params, redirect: to }) => (params?.id ? to('elsewhere', { id: params.id }) : proceed()));
loose.beforeEnter('other', () => redirect('anything'));

// --- Nested navigators: the root list is enough ---------------------------------------------

/** React Navigation 7's NavigatorScreenParams (the package has no dependency on it). */
type NavigatorScreenParams<ParamList extends {}> =
  | { screen?: never; params?: never; merge?: never; initial?: never; pop?: never; path?: string; state: object | undefined }
  | {
      [RouteName in keyof ParamList]: undefined extends ParamList[RouteName]
        ? { screen: RouteName; params?: ParamList[RouteName]; merge?: boolean; initial?: boolean; path?: string; pop?: boolean; state?: never }
        : { screen: RouteName; params: ParamList[RouteName]; merge?: boolean; initial?: boolean; path?: string; pop?: boolean; state?: never };
    }[keyof ParamList];

enum TabPaths { Home = 'home', Menu = 'menu' }
enum NonAuthPaths { Login = 'login' }
enum AuthPaths { Tabs = 'tabs', Profile = 'profile', Detail = 'detail' }
enum RootPaths { NonAuth = 'non-auth', Auth = 'auth' }

type TabParamList = { [TabPaths.Home]: undefined; [TabPaths.Menu]: { section?: string } | undefined };
type NonAuthParamList = { [NonAuthPaths.Login]: undefined };
type AuthParamList = {
  [AuthPaths.Tabs]: NavigatorScreenParams<TabParamList>;
  [AuthPaths.Profile]: undefined;
  [AuthPaths.Detail]: { id: number };
};
type RootParamList = {
  [RootPaths.NonAuth]: NavigatorScreenParams<NonAuthParamList>;
  [RootPaths.Auth]: NavigatorScreenParams<AuthParamList>;
};

const tree = createNavigationGuards<RootParamList>({
  canOpen: (path) => path !== NonAuthPaths.Login && path !== TabPaths.Home && path !== RootPaths.Auth,
});

// A leaf two navigators deep.
tree.beforeEnter(TabPaths.Menu, ({ params, proceed, redirect }) => {
  const section: string | undefined = params?.section;
  if (section) return redirect(AuthPaths.Detail, { id: 1 });
  if (params) return redirect(NonAuthPaths.Login);
  if (params) return redirect(TabPaths.Home);
  // @ts-expect-error `detail` requires params
  redirect(AuthPaths.Detail);
  // @ts-expect-error wrong param type
  redirect(AuthPaths.Detail, { id: '1' });
  // @ts-expect-error `profile` takes no params
  redirect(AuthPaths.Profile, { id: 1 });
  return proceed({ section: 'x' });
});

tree.beforeEnter(AuthPaths.Detail, ({ params, proceed }) => {
  const id: number = params.id;
  return proceed({ id });
});

tree.beforeEnter(TabPaths.Home, ({ params, proceed }) => {
  const none: undefined = params;
  return proceed(none);
});

// A navigator route can have a guard too (navigate('tabs') without a screen).
tree.beforeEnter(AuthPaths.Tabs, ({ redirect }) => redirect(AuthPaths.Profile));

// @ts-expect-error not a screen of the tree
tree.beforeEnter('nope', ({ proceed }) => proceed());

guardRouter(tree);

// --- navigationRef: a real container ref's shape fits -----------------------------------------

declare const navigationRef: {
  dispatch(action: import('@react-navigation/routers').NavigationAction | ((state: unknown) => unknown)): void;
  isReady(): boolean;
  getRootState(): import('@react-navigation/routers').NavigationState;
  reset(state: object): void;
};

createNavigationGuards<RootParamList>({
  navigationRef,
  navigate: (path, params) => {
    const known: RootPaths | AuthPaths | NonAuthPaths | TabPaths = path;
    navigationRef.dispatch({ type: 'NAVIGATE', payload: { name: known, params } });
  },
});
