import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { CommonActions, StackActions, StackRouter, TabActions, TabRouter } from '@react-navigation/routers';
import pkg from '../dist/index.js';

const {
  allowLinkState,
  createNavigationGuards,
  createPathRegistry,
  deniedRouteIn,
  guardLinkState,
  guardRouter,
  layerRouters,
  targetPath,
  withNavigationGuards,
  withTargetParams,
} = pkg;

const flush = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
};

const registry = createPathRegistry({
  root: [{ Tabs: 'tabs', Settings: 'settings', Documents: 'documents', Campaigns: 'campaigns' }],
  nested: [{ container: 'tabs', paths: { Home: 'home', Transfers: 'transfers', Profile: 'profile' } }],
  containers: ['tabs'],
});

const stackOptions = {
  routeNames: ['tabs', 'settings', 'documents', 'campaigns', 'unregistered'],
  routeParamList: {},
  routeGetIdList: {},
};
const tabOptions = { routeNames: ['home', 'transfers', 'profile'], routeParamList: {}, routeGetIdList: {} };
const names = (state) => state.routes.map((r) => r.name);

let guards, access, denials;

beforeEach(() => {
  denials = [];
  guards = createNavigationGuards({ access: { isKnown: registry.isKnown }, onDenied: (info) => denials.push(info) });
  access = guards.access;
});

describe('isAllowed', () => {
  it('opens everything until a map is loaded', () => {
    assert.equal(access.getState().status, 'idle');
    assert.equal(access.isAllowed('settings'), true);
  });

  it('follows the map; a known path missing from it is closed, an unknown one stays open', () => {
    access.setScreens({ settings: false, documents: true });
    assert.equal(access.isAllowed('settings'), false);
    assert.equal(access.isAllowed('documents'), true);
    assert.equal(access.isAllowed('campaigns'), false); // registered, not in the map
    assert.equal(access.isAllowed('unregistered'), true);
  });

  it('without isKnown only an explicit false closes a screen', () => {
    const loose = createNavigationGuards().access;
    loose.setScreens({ settings: false });
    assert.equal(loose.isAllowed('settings'), false);
    assert.equal(loose.isAllowed('campaigns'), true);
  });

  it('reset forgets the map and bumps the generation', () => {
    access.setScreens({ settings: false }, '"v1"');
    const seen = [];
    access.subscribe((state, previous) => seen.push([previous.status, state.status]));
    access.reset();
    assert.deepEqual(seen, [['ready', 'idle']]);
    assert.deepEqual(access.getState(), { status: 'idle', screens: {}, generation: 1 });
    assert.equal(access.isAllowed('settings'), true);
  });
});

describe('load', () => {
  it('stores the map the fetcher returns; nothing returned keeps the current one', async () => {
    assert.equal(await access.load(async () => ({ settings: false })), 'updated');
    const screens = access.getState().screens;
    assert.equal(await access.load(async () => undefined), 'unchanged');
    assert.equal(await access.load(async () => null), 'unchanged');
    assert.equal(access.getState().screens, screens);
    assert.equal(access.isAllowed('settings'), false);
    assert.equal(await access.load(async () => ({ settings: true })), 'updated');
    assert.equal(access.isAllowed('settings'), true);
  });

  it('drops a response that arrives after reset / bumpGeneration', async () => {
    let release;
    const result = access.load(() => new Promise((r) => (release = () => r({ settings: false }))));
    access.bumpGeneration();
    release();
    assert.equal(await result, 'stale');
    assert.equal(access.getState().status, 'idle');
  });

  it('throws fetch errors to the caller', async () => {
    await assert.rejects(access.load(async () => { throw new Error('offline'); }), /offline/);
  });
});

describe('access on a StackRouter', () => {
  let router, state;
  beforeEach(() => {
    access.setScreens({ settings: false, documents: true, home: true, transfers: true, profile: false });
    router = withNavigationGuards(guards, StackRouter)({});
    state = router.getInitialState(stackOptions);
  });

  it('swallows navigate / push / replace / popTo to a closed screen and reports it', async () => {
    for (const action of [
      CommonActions.navigate('settings'),
      StackActions.push('settings'),
      StackActions.replace('settings'),
      StackActions.popTo('settings'),
      CommonActions.preload('settings'),
    ]) {
      assert.equal(router.getStateForAction(state, action, stackOptions), state, action.type);
    }
    await flush(); // onDenied is deferred: a router can run while React renders
    assert.equal(denials.length, 5);
    assert.deepEqual(denials[0], { path: 'settings', requestedPath: 'settings', source: 'navigation', cause: 'navigation', reason: undefined });
  });

  it('lets an allowed screen through', () => {
    const next = router.getStateForAction(state, StackActions.push('documents'), stackOptions);
    assert.deepEqual(names(next), ['tabs', 'documents']);
    assert.equal(denials.length, 0);
  });

  it('checks the innermost screen of a nested navigate', async () => {
    const action = CommonActions.navigate('tabs', { screen: 'profile' });
    assert.equal(targetPath(action), 'profile');
    assert.equal(router.getStateForAction(state, action, stackOptions), state);
    await flush();
    assert.equal(denials[0].path, 'profile');
  });

  it('swallows a RESET that opens a closed screen', async () => {
    const closed = CommonActions.reset({ index: 1, routes: [{ name: 'tabs' }, { name: 'settings' }] });
    assert.equal(router.getStateForAction(state, closed, stackOptions), state);
    await flush();
    assert.deepEqual(denials[0], { path: 'settings', requestedPath: 'settings', source: 'navigation', cause: 'reset', reason: undefined });
    const open = CommonActions.reset({ index: 1, routes: [{ name: 'tabs' }, { name: 'documents' }] });
    assert.deepEqual(names(router.getStateForAction(state, open, stackOptions)), ['tabs', 'documents']);
  });

  it('does not touch untargeted actions', () => {
    const pushed = router.getStateForAction(state, StackActions.push('documents'), stackOptions);
    assert.deepEqual(names(router.getStateForAction(pushed, StackActions.pop(), stackOptions)), ['tabs']);
  });
});

describe('access on a TabRouter', () => {
  it('blocks jumpTo a closed tab', () => {
    access.setScreens({ home: true, transfers: true, profile: false });
    const router = withNavigationGuards(guards, TabRouter)({});
    const state = router.getInitialState(tabOptions);
    assert.equal(router.getStateForAction(state, TabActions.jumpTo('profile'), tabOptions), state);
    assert.equal(router.getStateForAction(state, TabActions.jumpTo('transfers'), tabOptions).index, 1);
  });

  it('moves the initial and the rehydrated state off a closed tab', () => {
    access.setScreens({ home: false, transfers: true, profile: true });
    const router = withNavigationGuards(guards, TabRouter)({});
    const initial = router.getInitialState(tabOptions);
    assert.equal(initial.routes[initial.index].name, 'transfers');
    const rehydrated = router.getRehydratedState({ index: 0, routes: [{ name: 'home' }, { name: 'transfers' }] }, tabOptions);
    assert.equal(rehydrated.routes[rehydrated.index].name, 'transfers');
  });
});

describe('guardRouter (UNSTABLE_router)', () => {
  it('gives the same guard as overrides of a stock router', () => {
    access.setScreens({ settings: false, documents: true, home: true });
    const original = StackRouter({});
    const router = { ...original, ...guardRouter(guards)(original) };
    const state = router.getInitialState(stackOptions);
    assert.equal(router.getStateForAction(state, StackActions.push('settings'), stackOptions), state);
    assert.deepEqual(names(router.getStateForAction(state, StackActions.push('documents'), stackOptions)), ['tabs', 'documents']);
  });
});

describe('states', () => {
  beforeEach(() => access.setScreens({ settings: false, documents: true, home: true, transfers: true, profile: false }));

  it('deniedRouteIn counts every stack route but only the focused tab', () => {
    const tabs = (index) => ({ type: 'tab', index, routes: [{ name: 'home' }, { name: 'transfers' }, { name: 'profile' }] });
    assert.equal(deniedRouteIn(guards, { type: 'stack', index: 0, routes: [{ name: 'tabs', state: tabs(0) }] }), undefined);
    assert.equal(deniedRouteIn(guards, { type: 'stack', index: 0, routes: [{ name: 'tabs', state: tabs(2) }] }), 'profile');
    assert.equal(deniedRouteIn(guards, { routes: [{ name: 'settings' }, { name: 'documents' }] }), 'settings');
  });

  it('allowLinkState refuses a deeplink state that opens a closed screen', async () => {
    assert.equal(allowLinkState(guards, { routes: [{ name: 'documents' }] }), true);
    assert.equal(allowLinkState(guards, undefined), true);
    assert.equal(allowLinkState(guards, { routes: [{ name: 'tabs', state: { routes: [{ name: 'profile' }] } }] }), false);
    await flush();
    assert.deepEqual(denials, [{ path: 'profile', requestedPath: 'profile', source: 'deeplink', cause: 'deeplink', reason: undefined }]);
  });
});

describe('createPathRegistry', () => {
  it('knows screens but not containers, and nests routes under their container', () => {
    assert.equal(registry.isKnown('home'), true);
    assert.equal(registry.isKnown('tabs'), false);
    assert.deepEqual(registry.toRoute('home', { a: 1 }), { name: 'tabs', params: { screen: 'home', params: { a: 1 } } });
    assert.deepEqual(registry.toRoute('settings'), { name: 'settings', params: undefined });
  });

  it('nests through every container level', () => {
    const deep = createPathRegistry({
      root: [{ Auth: 'auth', NonAuth: 'non-auth' }],
      nested: [
        { container: 'auth', paths: { Tabs: 'tabs', Profile: 'profile' } },
        { container: 'tabs', paths: { Home: 'home' } },
        { container: 'non-auth', paths: { Login: 'login' } },
      ],
      containers: ['auth', 'non-auth', 'tabs'],
    });
    const params = { a: 1 };
    const route = deep.toRoute('home', params);
    assert.deepEqual(route, { name: 'auth', params: { screen: 'tabs', params: { screen: 'home', params } } });
    assert.equal(route.params.params.params, params);
    assert.deepEqual(deep.toRoute('profile'), { name: 'auth', params: { screen: 'profile', params: undefined } });
    assert.deepEqual([...deep.known].sort(), ['home', 'login', 'profile']);
  });

  it('as the `registry` option: supplies isKnown and how a redirect target opens', async () => {
    const dispatched = [];
    const ref = { dispatch: (a) => dispatched.push(a), isReady: () => true, getRootState: () => undefined };
    const own = createNavigationGuards({ navigationRef: ref, registry });
    own.access.setScreens({ home: true });
    assert.equal(own.access.isAllowed('settings'), false); // known, not in the map
    assert.equal(own.access.isAllowed('somewhere-else'), true);

    own.beforeEnter('documents', (ctx) => ctx.redirect('home', { a: 1 }));
    await own.request({ path: 'documents', source: 'deeplink' });
    assert.equal(dispatched[0].type, 'NAVIGATE');
    assert.equal(dispatched[0].payload.name, 'tabs');
    assert.equal(dispatched[0].payload.params.screen, 'home');
    assert.ok(own.isCleared(dispatched[0].payload.params.params));
    assert.deepEqual(dispatched[0].payload.params.params, { a: 1 });
  });
});

describe('access and beforeEnter together', () => {
  let router, state, commits;
  beforeEach(() => {
    access.setScreens({ settings: false, documents: true, campaigns: true, home: true });
    commits = [];
    guards.setCommitter((c) => commits.push(c));
    router = withNavigationGuards(guards, StackRouter)({});
    state = router.getInitialState(stackOptions);
  });

  it('a closed screen never starts its check', async () => {
    let ran = 0;
    guards.beforeEnter('settings', ({ proceed }) => (ran++, proceed()));
    assert.equal(router.getStateForAction(state, StackActions.push('settings'), stackOptions), state);
    await flush();
    assert.equal(ran, 0);
    assert.equal(guards.getPending(), null);
    assert.equal(denials[0].cause, 'navigation');
  });

  it('an allowed screen is held, checked, then opens on replay', async () => {
    guards.beforeEnter('documents', ({ proceed }) => proceed({ checked: true }));
    const action = StackActions.push('documents');
    assert.equal(router.getStateForAction(state, action, stackOptions), state);
    await flush();
    const next = router.getStateForAction(state, withTargetParams(commits[0].action, commits[0].params, commits[0].path), stackOptions);
    assert.deepEqual(names(next), ['tabs', 'documents']);
    assert.deepEqual(next.routes[1].params, { checked: true });
  });

  it('a redirect to a screen the access map closes is denied, with no canOpen', async () => {
    guards.beforeEnter('documents', ({ redirect }) => redirect('settings'));
    router.getStateForAction(state, StackActions.push('documents'), stackOptions);
    await flush();
    assert.equal(commits.length, 0);
    assert.deepEqual(denials, [{ path: 'settings', requestedPath: 'documents', source: 'navigation', cause: 'redirect' }]);
  });

  it('drops a result when access.reset() ran meanwhile (logout)', async () => {
    let release;
    guards.beforeEnter('documents', ({ proceed }) => new Promise((r) => (release = () => r(proceed()))));
    router.getStateForAction(state, StackActions.push('documents'), stackOptions);
    await flush();
    access.reset();
    release();
    await flush();
    assert.equal(commits.length, 0);
    assert.equal(guards.getPending(), null);
  });

  it('guardLinkState: closed ⇒ ignored, guarded ⇒ handed to the check, plain ⇒ passes', async () => {
    guards.beforeEnter('documents', ({ proceed }) => proceed());
    const plain = { routes: [{ name: 'campaigns' }] };
    assert.equal(guardLinkState(guards, plain), plain);
    assert.equal(guardLinkState(guards, { routes: [{ name: 'settings' }] }), undefined);
    await flush();
    assert.equal(denials[0].cause, 'deeplink');
    assert.equal(guardLinkState(guards, { routes: [{ name: 'documents' }] }), undefined);
    await Promise.resolve(); // the request is deferred too
    assert.deepEqual(guards.getPending(), { path: 'documents', source: 'deeplink' });
    await flush();
    assert.equal(commits[0].path, 'documents');
  });

  it('layerRouters: the last layer sees the action first, the guards still apply', async () => {
    const seen = [];
    const outer = (original) => ({
      getStateForAction: (s, a, o) => (seen.push(a.type), original.getStateForAction(s, a, o)),
    });
    const original = StackRouter({});
    const layered = { ...original, ...layerRouters(guardRouter(guards), outer)(original) };
    const initial = layered.getInitialState(stackOptions);
    assert.equal(layered.getStateForAction(initial, StackActions.push('settings'), stackOptions), initial);
    assert.deepEqual(seen, ['PUSH']);
    await flush();
    assert.equal(denials[0].path, 'settings');
  });
});

describe('review fixes: access', () => {
  it('a drawer state only counts its focused screen', () => {
    access.setScreens({ home: true, transfers: false });
    const drawer = (index) => ({ type: 'drawer', index, routes: [{ name: 'home' }, { name: 'transfers' }] });
    assert.equal(deniedRouteIn(guards, { type: 'stack', index: 0, routes: [{ name: 'menu', state: drawer(0) }] }), undefined);
    assert.equal(deniedRouteIn(guards, { type: 'stack', index: 0, routes: [{ name: 'menu', state: drawer(1) }] }), 'transfers');
  });

  it('a closed screen whose params carry a `screen` field is still refused', async () => {
    access.setScreens({ settings: false, documents: true, home: true });
    const router = withNavigationGuards(guards, StackRouter)({});
    const state = router.getInitialState(stackOptions);
    const action = CommonActions.navigate('settings', { screen: 'summary' });
    assert.equal(router.getStateForAction(state, action, stackOptions), state);
    await flush();
    assert.equal(denials[0].path, 'settings');
  });

  it('an older load() does not overwrite the map a later one stored', async () => {
    let releaseOld;
    const old = access.load(() => new Promise((r) => (releaseOld = () => r({ transfers: true }))));
    assert.equal(await access.load(async () => ({ transfers: false })), 'updated');
    releaseOld();
    assert.equal(await old, 'stale');
    assert.equal(access.isAllowed('transfers'), false);
  });
});

describe('second review fixes: access', () => {
  const withRegistry = () =>
    createNavigationGuards({ registry, access: { isKnown: () => true }, onDenied: (info) => denials.push(info) });

  it('a registry container is not looked up in the access map', async () => {
    const own = withRegistry();
    own.access.setScreens({ home: true });
    assert.equal(own.isContainer('tabs'), true);
    assert.equal(own.isContainer('home'), false);
    const router = withNavigationGuards(own, StackRouter)({});
    const state = router.getInitialState(stackOptions);
    const next = router.getStateForAction(state, CommonActions.navigate('tabs', { screen: 'home' }), stackOptions);
    assert.notEqual(next, null);
    await flush();
    assert.equal(denials.length, 0);
  });

  it('with a registry, a `screen` field of a plain screen is not read as a route name', async () => {
    const own = withRegistry();
    own.access.setScreens({ documents: true, settings: false, home: true });
    const router = withNavigationGuards(own, StackRouter)({});
    const state = router.getInitialState(stackOptions);
    const next = router.getStateForAction(state, StackActions.push('documents', { screen: 'settings' }), stackOptions);
    assert.deepEqual(names(next), ['tabs', 'documents']);
    await flush();
    assert.equal(denials.length, 0);
  });

  it('setScreens during a load() makes that load stale', async () => {
    let release;
    const old = access.load(() => new Promise((r) => (release = () => r({ transfers: true }))));
    access.setScreens({ transfers: false });
    release();
    assert.equal(await old, 'stale');
    assert.equal(access.isAllowed('transfers'), false);
    assert.equal(await access.load(async () => ({ transfers: true })), 'updated');
  });

  it('focusFirstAllowed keeps the drawer status entry of the history', () => {
    access.setScreens({ home: false, transfers: true });
    const state = {
      type: 'drawer',
      index: 0,
      routes: [{ name: 'home', key: 'a' }, { name: 'transfers', key: 'b' }],
      history: [{ type: 'route', key: 'a' }, { type: 'drawer', status: 'open' }],
    };
    const next = pkg.focusFirstAllowed(guards, state);
    assert.equal(next.index, 1);
    assert.deepEqual(next.history, [{ type: 'route', key: 'b' }, { type: 'drawer', status: 'open' }]);
  });
});
