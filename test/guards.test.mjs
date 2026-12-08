import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';
import pkg from '../dist/index.js';

const {
  block,
  createNavigationGuards,
  createNavigationCommitter,
  equalParams,
  guardRouter,
  holdLinkState,
  proceed,
  redirect,
  unguardedRouteIn,
  withNavigationGuards,
  withTargetParams,
} = pkg;

const flush = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
};

/** Minimal stack router: NAVIGATE / PUSH append a route, RESET replaces the state. */
const createStackRouter = () => ({
  getStateForAction(state, action) {
    if (action.type === 'RESET') {
      return action.payload;
    }
    if (action.type === 'NAVIGATE' || action.type === 'PUSH') {
      return { ...state, routes: [...state.routes, { name: action.payload.name, params: action.payload.params }] };
    }
    return null;
  },
});
const home = () => ({ index: 0, routes: [{ name: 'home' }] });
const names = (state) => state.routes.map((r) => r.name);

let guards, router, commits, events, session;

beforeEach(() => {
  mock.method(console, 'warn', () => undefined);
  commits = [];
  events = [];
  session = 'user-1';
  guards = createNavigationGuards({
    canOpen: (path) => path !== 'closed',
    getSessionKey: () => session,
    onBlocked: (info) => events.push(['blocked', info]),
    onDenied: (info) => events.push(['denied', info]),
    onFailed: (info) => events.push(['failed', info]),
  });
  guards.setCommitter((c) => commits.push(c));
  router = withNavigationGuards(guards, createStackRouter)({});
});

describe('router guard', () => {
  it('holds the action, then the replay with cleared params passes', async () => {
    let release;
    guards.beforeEnter('loan', () => new Promise((r) => (release = () => r(proceed({ offer: 1 })))));
    const state = home();
    const action = { type: 'PUSH', payload: { name: 'loan', params: { from: 'menu' } } };

    assert.equal(router.getStateForAction(state, action, {}), state);
    await flush();
    assert.deepEqual(guards.getPending(), { path: 'loan', source: 'navigation' });
    assert.equal(commits.length, 0);

    release();
    await flush();
    assert.equal(guards.getPending(), null);
    assert.equal(commits[0].path, 'loan');
    assert.equal(commits[0].redirected, false);

    const replay = withTargetParams(commits[0].action, commits[0].params, commits[0].path);
    assert.equal(replay.type, 'PUSH');
    const next = router.getStateForAction(state, replay, {});
    assert.deepEqual(names(next), ['home', 'loan']);
    assert.deepEqual(next.routes[1].params, { offer: 1 });
  });

  it('passes screens without a guard untouched', () => {
    const next = router.getStateForAction(home(), { type: 'NAVIGATE', payload: { name: 'about' } }, {});
    assert.deepEqual(names(next), ['home', 'about']);
  });

  it('starts one check per action object', async () => {
    const guard = mock.fn(() => proceed());
    guards.beforeEnter('loan', guard);
    const action = { type: 'NAVIGATE', payload: { name: 'loan' } };
    router.getStateForAction(home(), action, {});
    router.getStateForAction(home(), action, {});
    await flush();
    assert.equal(guard.mock.callCount(), 1);
  });

  it('looks at the innermost screen of a nested navigate', async () => {
    guards.beforeEnter('offers', () => proceed());
    const state = home();
    const action = { type: 'NAVIGATE', payload: { name: 'tabs', params: { screen: 'offers', params: { a: 1 } } } };
    assert.equal(router.getStateForAction(state, action, {}), state);
    await flush();
    const replay = withTargetParams(commits[0].action, commits[0].params, commits[0].path);
    assert.equal(replay.payload.params.screen, 'offers');
    assert.ok(guards.isCleared(replay.payload.params.params));
    assert.notEqual(router.getStateForAction(state, replay, {}), state);
  });

  it('refuses a RESET onto a guarded screen unless its params are cleared', () => {
    guards.beforeEnter('loan', () => proceed());
    const state = home();
    const reset = (params) => ({ type: 'RESET', payload: { index: 1, routes: [{ name: 'home' }, { name: 'loan', params }] } });
    assert.equal(router.getStateForAction(state, reset(), {}), state);
    assert.deepEqual(names(router.getStateForAction(state, reset(guards.clearedParams()), {})), ['home', 'loan']);
  });

  it('guardRouter gives the same guard as an UNSTABLE_router override', async () => {
    guards.beforeEnter('loan', () => proceed());
    const original = createStackRouter();
    const guarded = { ...original, ...guardRouter(guards)(original) };
    const state = home();
    assert.equal(guarded.getStateForAction(state, { type: 'NAVIGATE', payload: { name: 'loan' } }, {}), state);
    await flush();
    const replay = withTargetParams(commits[0].action, commits[0].params, commits[0].path);
    assert.deepEqual(names(guarded.getStateForAction(state, replay, {})), ['home', 'loan']);
    assert.deepEqual(names(guarded.getStateForAction(state, { type: 'NAVIGATE', payload: { name: 'about' } }, {})), ['home', 'about']);
  });

  it('drops PRELOAD without starting a check', async () => {
    const guard = mock.fn(() => proceed());
    guards.beforeEnter('loan', guard);
    const state = home();
    assert.equal(router.getStateForAction(state, { type: 'PRELOAD', payload: { name: 'loan' } }, {}), state);
    await flush();
    assert.equal(guard.mock.callCount(), 0);
  });
});

describe('outcomes', () => {
  const go = async (name = 'loan') => {
    router.getStateForAction(home(), { type: 'NAVIGATE', payload: { name } }, {});
    await flush();
  };

  it('redirect: commits the other path, running its guard too', async () => {
    guards.beforeEnter('loan', () => redirect('loan-status', { id: 7 }));
    guards.beforeEnter('loan-status', ({ params }) => proceed({ ...params, checked: true }));
    await go();
    assert.equal(commits[0].path, 'loan-status');
    assert.equal(commits[0].requestedPath, 'loan');
    assert.equal(commits[0].redirected, true);
    assert.deepEqual(commits[0].params, { id: 7, checked: true });
  });

  it('the guard context carries proceed / redirect / block', async () => {
    guards.beforeEnter('loan', (ctx) => ctx.redirect('loan-status', { id: 7 }));
    guards.beforeEnter('loan-status', ({ params, proceed: open }) => open({ ...params, checked: true }));
    guards.beforeEnter('card', (ctx) => ctx.block('no card'));
    await go();
    assert.equal(commits[0].path, 'loan-status');
    assert.deepEqual(commits[0].params, { id: 7, checked: true });
    await go('card');
    assert.deepEqual(events, [['blocked', { path: 'card', message: 'no card', source: 'navigation' }]]);
  });

  it('block: nothing opens, onBlocked gets the message', async () => {
    guards.beforeEnter('loan', () => block('not eligible'));
    await go();
    assert.equal(commits.length, 0);
    assert.deepEqual(events, [['blocked', { path: 'loan', message: 'not eligible', source: 'navigation' }]]);
  });

  it('redirect to a path canOpen refuses: onDenied', async () => {
    guards.beforeEnter('loan', () => redirect('closed'));
    await go();
    assert.equal(commits.length, 0);
    assert.deepEqual(events, [['denied', { path: 'closed', requestedPath: 'loan', source: 'navigation', cause: 'redirect' }]]);
  });

  it('a throwing guard fails closed with the error', async () => {
    const error = new Error('500');
    guards.beforeEnter('loan', async () => {
      throw error;
    });
    await go();
    assert.equal(commits.length, 0);
    assert.equal(events[0][0], 'failed');
    assert.equal(events[0][1].reason, 'error');
    assert.equal(events[0][1].error, error);
  });

  it('redirect loop and missing outcome fail', async () => {
    guards.beforeEnter('a', () => redirect('b'));
    guards.beforeEnter('b', () => redirect('a'));
    assert.equal((await guards.resolve('a', undefined, { source: 'navigation' })).reason, 'redirect-loop');
    guards.beforeEnter('c', () => undefined);
    assert.equal((await guards.resolve('c', undefined, { source: 'navigation' })).reason, 'no-outcome');
  });

  it('times out and aborts the guard signal', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    let signal;
    guards.beforeEnter('loan', (ctx) => ((signal = ctx.signal), new Promise(() => undefined)), { timeoutMs: 1000 });
    const result = guards.resolve('loan', undefined, { source: 'navigation' });
    await flush();
    mock.timers.tick(1001);
    assert.deepEqual(await result, { kind: 'failed', path: 'loan', reason: 'timeout' });
    assert.equal(signal.aborted, true);
    mock.timers.reset();
  });

  it('drops the result when the session changed meanwhile', async () => {
    let release;
    guards.beforeEnter('loan', () => new Promise((r) => (release = () => r(proceed()))));
    await go();
    session = 'user-2';
    release();
    await flush();
    assert.equal(commits.length, 0);
    assert.equal(guards.getPending(), null);
  });

  it('cancel: nothing opens, nothing is reported, the signal is aborted', async () => {
    let signal;
    guards.beforeEnter('loan', (ctx) => ((signal = ctx.signal), new Promise(() => undefined)));
    await go();
    guards.cancel();
    await flush();
    assert.equal(signal.aborted, true);
    assert.equal(guards.getPending(), null);
    assert.equal(commits.length + events.length, 0);
  });

  it('a newer request supersedes the one in flight', async () => {
    let releaseFirst;
    guards.beforeEnter('loan', () => new Promise((r) => (releaseFirst = () => r(proceed()))));
    guards.beforeEnter('card', () => proceed());
    await go('loan');
    await go('card');
    releaseFirst();
    await flush();
    assert.deepEqual(commits.map((c) => c.path), ['card']);
  });
});

describe('deeplink and committer', () => {
  it('holdLinkState hands a guarded link to the guards', async () => {
    guards.beforeEnter('loan', ({ params }) => proceed({ ...params, ok: true }));
    const state = { routes: [{ name: 'tabs' }, { name: 'loan', params: { ref: 'push' } }] };
    assert.equal(holdLinkState(guards, state), true);
    assert.equal(holdLinkState(guards, { routes: [{ name: 'about' }] }), false);
    await flush();
    assert.equal(commits[0].source, 'deeplink');
    assert.deepEqual(commits[0].params, { ref: 'push', ok: true });
  });

  it('unguardedRouteIn only counts the focused tab', () => {
    guards.beforeEnter('offers', () => proceed());
    const tabs = (index) => ({ type: 'tab', index, routes: [{ name: 'home' }, { name: 'offers' }] });
    assert.equal(unguardedRouteIn(guards, { routes: [{ name: 'tabs', state: tabs(0) }] }), undefined);
    assert.equal(unguardedRouteIn(guards, { routes: [{ name: 'tabs', state: tabs(1) }] }), 'offers');
  });

  it('committer replays the held action, or navigates on redirect / deeplink', () => {
    const dispatched = [];
    const commit = createNavigationCommitter({ dispatch: (a) => dispatched.push(a) });
    const params = guards.clearedParams({ a: 1 });
    commit({ path: 'loan', params, redirected: false, requestedPath: 'loan', source: 'navigation',
             action: { type: 'REPLACE', payload: { name: 'loan' } } });
    commit({ path: 'status', params, redirected: true, requestedPath: 'loan', source: 'navigation',
             action: { type: 'REPLACE', payload: { name: 'loan' } } });
    assert.equal(dispatched[0].type, 'REPLACE');
    assert.equal(dispatched[0].payload.params, params);
    assert.deepEqual(dispatched[1], { type: 'NAVIGATE', payload: { name: 'status', params } });
  });

  it('committer waits until navigation is ready', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    let ready = false;
    const dispatched = [];
    const commit = createNavigationCommitter({ dispatch: (a) => dispatched.push(a), isReady: () => ready });
    commit({ path: 'loan', params: {}, redirected: false, requestedPath: 'loan', source: 'deeplink' });
    mock.timers.tick(120);
    assert.equal(dispatched.length, 0);
    ready = true;
    mock.timers.tick(60);
    assert.equal(dispatched.length, 1);
    mock.timers.reset();
  });
});

describe('navigationRef', () => {
  const createRef = (ready = true) => {
    const ref = { dispatched: [], ready, dispatch: (a) => ref.dispatched.push(a), isReady: () => ref.ready, getRootState: () => home() };
    return ref;
  };

  it('replays the held action through the ref, no committer needed', async () => {
    const ref = createRef();
    const own = createNavigationGuards({ navigationRef: ref });
    own.beforeEnter('loan', ({ proceed: open }) => open({ offer: 1 }));
    const guarded = withNavigationGuards(own, createStackRouter)({});
    const state = home();
    guarded.getStateForAction(state, { type: 'PUSH', payload: { name: 'loan' } }, {});
    await flush();
    assert.equal(ref.dispatched.length, 1);
    assert.equal(ref.dispatched[0].type, 'PUSH');
    assert.deepEqual(names(guarded.getStateForAction(state, ref.dispatched[0], {})), ['home', 'loan']);
  });

  it('opens a redirect target with `navigate`, or NAVIGATE by default', async () => {
    const ref = createRef();
    const opened = [];
    const own = createNavigationGuards({ navigationRef: ref, navigate: (path, params) => opened.push([path, params]) });
    own.beforeEnter('loan', (ctx) => ctx.redirect('status', { id: 7 }));
    await own.request({ path: 'loan', source: 'deeplink' });
    assert.deepEqual(opened, [['status', { id: 7 }]]);
    assert.ok(own.isCleared(opened[0][1]));

    const plain = createNavigationGuards({ navigationRef: ref });
    plain.beforeEnter('loan', (ctx) => ctx.redirect('status'));
    await plain.request({ path: 'loan', source: 'deeplink' });
    assert.equal(ref.dispatched[0].type, 'NAVIGATE');
    assert.equal(ref.dispatched[0].payload.name, 'status');
  });

  it('waits until the container is ready', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const ref = createRef(false);
    const own = createNavigationGuards({ navigationRef: ref });
    own.beforeEnter('loan', ({ proceed: open }) => open());
    await own.request({ path: 'loan', source: 'deeplink' });
    assert.equal(ref.dispatched.length, 0);
    ref.ready = true;
    mock.timers.tick(60);
    assert.equal(ref.dispatched.length, 1);
    mock.timers.reset();
  });
});

describe('review fixes: guards', () => {
  const open = async (state, action) => {
    router.getStateForAction(state, action, {});
    await flush();
    const commit = commits.pop();
    return router.getStateForAction(state, withTargetParams(commit.action, commit.params, commit.path), {});
  };

  it('a clearance is for its own screen, and is spent once a route holds it', async () => {
    guards.beforeEnter('loan', () => proceed());
    guards.beforeEnter('loan-details', () => proceed());
    const opened = await open(home(), { type: 'PUSH', payload: { name: 'loan' } });
    const { params } = opened.routes[1];
    assert.equal(guards.isCleared(params, 'loan'), true);
    assert.equal(guards.isCleared(params, 'loan-details'), false);
    // route.params handed to another screen, and to the same screen again: both are held
    assert.equal(router.getStateForAction(opened, { type: 'PUSH', payload: { name: 'loan-details', params } }, {}), opened);
    assert.equal(router.getStateForAction(opened, { type: 'PUSH', payload: { name: 'loan', params } }, {}), opened);
  });

  it('a guarded screen whose params carry a `screen` field is checked itself', async () => {
    const guard = mock.fn(() => proceed());
    guards.beforeEnter('loan', guard);
    const state = home();
    const next = await open(state, { type: 'NAVIGATE', payload: { name: 'loan', params: { screen: 'summary' } } });
    assert.equal(guard.mock.callCount(), 1);
    assert.deepEqual(names(next), ['home', 'loan']);
    assert.deepEqual(next.routes[1].params, { screen: 'summary' });
  });

  it('a RESET may keep a guarded route that is already open', () => {
    guards.beforeEnter('loan', () => proceed());
    const state = { index: 1, routes: [{ name: 'home', key: 'home-1' }, { name: 'loan', key: 'loan-1', params: { a: 1 } }] };
    const keep = { type: 'RESET', payload: { index: 0, routes: [state.routes[1]] } };
    assert.deepEqual(names(router.getStateForAction(state, keep, {})), ['loan']);
    const fresh = { type: 'RESET', payload: { index: 0, routes: [{ name: 'loan', key: 'loan-2' }] } };
    assert.equal(router.getStateForAction(state, fresh, {}), state);
  });

  it('the same action object can be dispatched again after its check settled', async () => {
    const guard = mock.fn(() => block());
    guards.beforeEnter('loan', guard);
    const action = { type: 'NAVIGATE', payload: { name: 'loan' } };
    router.getStateForAction(home(), action, {});
    await flush();
    router.getStateForAction(home(), action, {});
    await flush();
    assert.equal(guard.mock.callCount(), 2);
  });

  it('a throwing canOpen fails closed and clears the pending state', async () => {
    const error = new Error('store gone');
    const own = createNavigationGuards({
      canOpen: () => {
        throw error;
      },
      onFailed: (info) => events.push(['failed', info]),
    });
    own.beforeEnter('loan', () => redirect('kyc'));
    await own.request({ path: 'loan', source: 'navigation' });
    assert.equal(own.getPending(), null);
    assert.deepEqual(events, [['failed', { path: 'loan', reason: 'error', error, source: 'navigation' }]]);
  });

  it('maxRedirects counts redirects, guarded final screen or not', async () => {
    const own = createNavigationGuards({ maxRedirects: 2 });
    own.beforeEnter('a', () => redirect('b'));
    own.beforeEnter('b', () => redirect('c'));
    own.beforeEnter('c', () => proceed());
    assert.equal((await own.resolve('a', undefined, { source: 'navigation' })).kind, 'open');
    own.beforeEnter('c', () => redirect('d'));
    assert.equal((await own.resolve('a', undefined, { source: 'navigation' })).reason, 'redirect-loop');
  });

  it('a link state keeps its focused screen; a guarded screen under it is left out', async () => {
    guards.beforeEnter('home', () => proceed());
    const state = { routes: [{ name: 'home' }, { name: 'about' }] };
    assert.equal(holdLinkState(guards, state), false);
    assert.deepEqual(pkg.guardLinkState(guards, state), { routes: [{ name: 'about' }] });
    const nested = { index: 1, routes: [{ name: 'tabs', state: { routes: [{ name: 'home' }] } }, { name: 'about' }] };
    assert.deepEqual(pkg.guardLinkState(guards, nested), { index: 0, routes: [{ name: 'about' }] });
    const plain = { routes: [{ name: 'faq' }, { name: 'about' }] };
    assert.equal(pkg.guardLinkState(guards, plain), plain);
    await flush();
    assert.equal(commits.length, 0);
  });

  it('withTargetParams puts the clearance on the held screen, also in the middle of a chain', async () => {
    const guard = mock.fn(() => proceed());
    guards.beforeEnter('loan', guard);
    const state = home();
    router.getStateForAction(state, { type: 'NAVIGATE', payload: { name: 'loan', params: { screen: 'summary' } } }, {});
    await flush();
    const replay = withTargetParams(commits[0].action, commits[0].params, commits[0].path);
    assert.equal(replay.payload.params, commits[0].params);
    assert.deepEqual(names(router.getStateForAction(state, replay, {})), ['home', 'loan']);
    await flush();
    assert.equal(guard.mock.callCount(), 1);
  });

  it('a RESET cannot reuse a spent clearance, nor change the params of a kept route', async () => {
    guards.beforeEnter('loan', () => proceed());
    const opened = await open({ index: 0, routes: [{ name: 'home', key: 'home-1' }] }, { type: 'PUSH', payload: { name: 'loan' } });
    const loan = { ...opened.routes[1], key: 'loan-1' };
    const state = { ...opened, routes: [opened.routes[0], loan] };
    const reset = (route) => ({ type: 'RESET', payload: { index: 0, routes: [route] } });
    assert.deepEqual(names(router.getStateForAction(state, reset(loan), {})), ['loan']);
    assert.equal(router.getStateForAction(state, reset({ name: 'loan', params: loan.params }), {}), state);
    assert.equal(router.getStateForAction(state, reset({ ...loan, params: { id: 2 } }), {}), state);
  });

  it('a throwing callback is logged: no thrown error, no unhandled rejection, later navigations work', async () => {
    const logged = mock.method(console, 'error', () => undefined);
    const own = createNavigationGuards({
      onDenied: () => {
        throw new Error('toast broke');
      },
    });
    let broken = true;
    const opened = [];
    own.setCommitter((commit) => {
      if (broken) {
        throw new Error('committer broke');
      }
      opened.push(commit.path);
    });
    own.beforeEnter('loan', () => proceed());
    const guarded = withNavigationGuards(own, createStackRouter)({});
    const state = home();

    guarded.getStateForAction(state, { type: 'NAVIGATE', payload: { name: 'loan' } }, {});
    await flush();
    own.access.setScreens({ closed: false });
    guarded.getStateForAction(state, { type: 'NAVIGATE', payload: { name: 'closed' } }, {});
    await flush();
    assert.deepEqual(logged.mock.calls.map((call) => call.arguments[1].message), ['committer broke', 'toast broke']);
    assert.equal(own.getPending(), null);

    broken = false;
    guarded.getStateForAction(state, { type: 'NAVIGATE', payload: { name: 'loan' } }, {});
    await flush();
    assert.deepEqual(opened, ['loan']);
  });
});

describe('guards along a nested chain', () => {
  const chain = (params) => ({
    type: 'NAVIGATE',
    payload: { name: 'auth', params: { screen: 'tabs', params: { screen: 'home', params } } },
  });
  const setup = (options = {}) => {
    const dispatched = [];
    const ref = { dispatch: (a) => dispatched.push(a), isReady: () => true, getRootState: () => undefined };
    const own = createNavigationGuards({ navigationRef: ref, ...options });
    const guarded = withNavigationGuards(own, createStackRouter)({});
    return { own, guarded, dispatched };
  };

  it('runs every guard of the chain, outermost first and once each, before anything opens', async () => {
    const { own, guarded, dispatched } = setup();
    const ran = [];
    own.beforeEnter('tabs', (ctx) => (ran.push('tabs'), ctx.proceed()));
    own.beforeEnter('home', (ctx) => (ran.push('home'), ctx.proceed({ ...ctx.params, checked: true })));
    const state = home();

    assert.equal(guarded.getStateForAction(state, chain({ a: 1 }), {}), state);
    await flush();
    assert.deepEqual(ran, ['tabs']);
    // The replay is held again: the inner screen has not been checked yet.
    assert.equal(guarded.getStateForAction(state, dispatched[0], {}), state);
    await flush();
    assert.deepEqual(ran, ['tabs', 'home']);
    assert.equal(dispatched.length, 2);

    const final = dispatched[1];
    assert.equal(final.payload.params.screen, 'tabs');
    assert.deepEqual(final.payload.params.params.params, { a: 1, checked: true });
    assert.notEqual(guarded.getStateForAction(state, final, {}), state);
    await flush();
    assert.deepEqual(ran, ['tabs', 'home']);
    assert.equal(dispatched.length, 2);
  });

  it('a block further in opens nothing', async () => {
    const { own, guarded, dispatched } = setup();
    own.beforeEnter('tabs', (ctx) => ctx.proceed());
    own.beforeEnter('home', (ctx) => ctx.block('no'));
    const state = home();
    guarded.getStateForAction(state, chain(), {});
    await flush();
    assert.equal(guarded.getStateForAction(state, dispatched[0], {}), state);
    await flush();
    assert.equal(dispatched.length, 1);
  });

  it('a closed screen behind a guarded navigator is refused before any guard runs', async () => {
    const denials = [];
    const { own, guarded, dispatched } = setup({ onDenied: (info) => denials.push(info.path) });
    let ran = 0;
    own.beforeEnter('tabs', (ctx) => (ran++, ctx.proceed()));
    own.access.setScreens({ home: false });
    const state = home();
    assert.equal(guarded.getStateForAction(state, chain(), {}), state);
    await flush();
    assert.equal(ran, 0);
    assert.deepEqual(denials, ['home']);
    assert.equal(dispatched.length, 0);
  });

  it('a hand-wired committer without `guards` still ends, running the outer guard again', async () => {
    const dispatched = [];
    const own = createNavigationGuards();
    own.setCommitter(createNavigationCommitter({ dispatch: (a) => dispatched.push(a) }));
    const guarded = withNavigationGuards(own, createStackRouter)({});
    const ran = [];
    own.beforeEnter('tabs', (ctx) => (ran.push('tabs'), ctx.proceed()));
    own.beforeEnter('home', (ctx) => (ran.push('home'), ctx.proceed()));
    const state = home();
    let action = chain();
    for (let i = 0; i < 6 && guarded.getStateForAction(state, action, {}) === state; i++) {
      await flush();
      action = dispatched[dispatched.length - 1];
    }
    assert.notEqual(guarded.getStateForAction(state, action, {}), state);
    assert.deepEqual(ran, ['tabs', 'home', 'tabs']);
  });
});

describe('ifOpen: the screen is already open', () => {
  /** StackRouter of React Navigation 6, reduced: NAVIGATE goes back to the last route of that name and swaps its params, or pushes. */
  const v6Stack = () => ({
    getStateForAction(state, action) {
      const { name, params } = action.payload ?? {};
      const push = () => {
        const routes = [...state.routes, { key: `${name}-pushed`, name, params }];
        return { ...state, routes, index: routes.length - 1 };
      };
      if (action.type === 'NAVIGATE') {
        const i = state.routes.map((r) => r.name).lastIndexOf(name);
        return i === -1
          ? push()
          : { ...state, index: i, routes: [...state.routes.slice(0, i), { ...state.routes[i], params }] };
      }
      return action.type === 'PUSH' ? push() : null;
    },
  });
  const stack = (...routes) => ({
    type: 'stack',
    key: 'stack-1',
    routeNames: ['home', 'loan', 'form', 'status'],
    index: routes.length - 1,
    routes: routes.map(([name, params], i) => ({ key: `${name}-${i}`, name, params })),
  });

  let own, guarded, dispatched;
  beforeEach(() => {
    dispatched = [];
    own = createNavigationGuards();
    own.setCommitter(createNavigationCommitter({ dispatch: (a) => dispatched.push(a) }));
    guarded = withNavigationGuards(own, v6Stack)({});
  });

  /** Dispatch `type` to `name` on `state`: it is held, the guard decides, the committed action runs on `state`. */
  const open = async (state, name, params, options = {}, type = 'NAVIGATE') => {
    assert.equal(guarded.getStateForAction(state, { type, payload: { name, params } }, options), state);
    await flush();
    return guarded.getStateForAction(state, dispatched.at(-1), options);
  };

  it('replace: the focused screen is mounted again with the new params', async () => {
    own.beforeEnter('loan', ({ redirect: to }) => to('form', { m: 'edu' }, { ifOpen: 'replace' }));
    const state = stack(['home'], ['form', { m: 'personal' }]);
    const next = await open(state, 'loan');
    assert.deepEqual(names(next), ['home', 'form']);
    assert.equal(next.index, 1);
    assert.equal(next.routes[0], state.routes[0]);
    assert.notEqual(next.routes[1].key, 'form-1');
    assert.deepEqual(next.routes[1].params, { m: 'edu' });
  });

  it('replace: an open screen further down the stack is gone back to first', async () => {
    own.beforeEnter('loan', ({ redirect: to }) => to('form', { m: 'edu' }, { ifOpen: 'replace' }));
    const state = stack(['home'], ['form', { m: 'personal' }], ['status', { id: 1 }]);
    const next = await open(state, 'loan');
    assert.deepEqual(names(next), ['home', 'form']);
    assert.equal(next.index, 1);
    assert.notEqual(next.routes[1].key, 'form-1');
    assert.deepEqual(next.routes[1].params, { m: 'edu' });
  });

  it('keep: the open screen stays as it is (nothing changes when it is focused)', async () => {
    own.beforeEnter('loan', ({ redirect: to }) => to('form', { m: 'edu' }, { ifOpen: 'keep' }));
    const focused = stack(['home'], ['form', { m: 'personal' }]);
    assert.equal(await open(focused, 'loan'), focused);
    const below = stack(['home'], ['form', { m: 'personal' }], ['status', { id: 1 }]);
    const next = await open(below, 'loan');
    assert.deepEqual(names(next), ['home', 'form']);
    assert.equal(next.index, 1);
    assert.equal(next.routes[1], below.routes[1]);
  });

  it('a function chooses from the open route: keep the same params, replace new ones', async () => {
    const seen = [];
    const ifOpen = (screen) => (seen.push(screen), screen.sameParams ? 'keep' : 'replace');
    own.beforeEnter('loan', ({ params, redirect: to }) => to('form', { m: params.m }, { ifOpen }));
    const state = stack(['home'], ['form', { m: 'edu', note: undefined }]);
    assert.equal(await open(state, 'loan', { m: 'edu' }), state);
    assert.equal(seen[0].path, 'form');
    assert.equal(seen[0].sameParams, true);
    assert.equal(seen[0].openParams, state.routes[1].params);
    assert.deepEqual(seen[0].params, { m: 'edu' });
    const next = await open(state, 'loan', { m: 'car' });
    assert.equal(seen[1].sameParams, false);
    assert.notEqual(next.routes[1].key, 'form-1');
    assert.deepEqual(next.routes[1].params, { m: 'car' });
  });

  it('navigate (the default) leaves it to the router', async () => {
    for (const options of [undefined, { ifOpen: 'navigate' }, { ifOpen: () => undefined }]) {
      own.beforeEnter('loan', ({ redirect: to }) => to('form', { m: 'edu' }, options));
      const state = stack(['home'], ['form', { m: 'personal' }]);
      const next = await open(state, 'loan');
      assert.equal(next.routes[1].key, 'form-1');
      assert.deepEqual(next.routes[1].params, { m: 'edu' });
    }
  });

  it('proceed: its own ifOpen, else the one of the redirect that led to it', async () => {
    const resolve = () => own.resolve('loan', undefined, { source: 'navigation' });
    own.beforeEnter('loan', ({ redirect: to }) => to('form', { m: 1 }, { ifOpen: 'replace' }));
    own.beforeEnter('form', ({ proceed: go }) => go());
    assert.equal((await resolve()).ifOpen, 'replace');
    own.beforeEnter('form', ({ params, proceed: go }) => go(params, { ifOpen: 'keep' }));
    assert.equal((await resolve()).ifOpen, 'keep');
    own.beforeEnter('form', ({ redirect: to }) => to('status', { id: 1 }));
    assert.equal('ifOpen' in (await resolve()), false);
  });

  it('proceed with ifOpen, for a navigate to the guarded screen that is open', async () => {
    own.beforeEnter('form', ({ params, proceed: go }) => go(params, { ifOpen: 'replace' }));
    const state = stack(['home'], ['form', { m: 'personal' }]);
    const next = await open(state, 'form', { m: 'edu' });
    assert.deepEqual(names(next), ['home', 'form']);
    assert.notEqual(next.routes[1].key, 'form-1');
    assert.deepEqual(next.routes[1].params, { m: 'edu' });
  });

  it('initialParams are part of the comparison; getId picks the open route', async () => {
    const ifOpen = ({ sameParams }) => (sameParams ? 'keep' : 'replace');
    own.beforeEnter('loan', ({ redirect: to }) => to('form', { m: 'edu' }, { ifOpen }));
    const withInitial = stack(['home'], ['form', { tab: 'a', m: 'edu' }]);
    assert.equal(await open(withInitial, 'loan', undefined, { routeParamList: { form: { tab: 'a' } } }), withInitial);

    own.beforeEnter('loan', ({ redirect: to }) => to('form', { m: 'edu' }, { ifOpen: 'replace' }));
    const byId = stack(['home'], ['form', { m: 'edu' }], ['form', { m: 'car' }]);
    const next = await open(byId, 'loan', undefined, { routeGetIdList: { form: ({ params }) => params?.m } });
    assert.deepEqual(names(next), ['home', 'form']);
    assert.equal(next.index, 1);
    assert.notEqual(next.routes[1].key, 'form-1');
  });

  it('only a NAVIGATE on a stack: a PUSH and a tab state go to the router', async () => {
    own.beforeEnter('form', ({ params, proceed: go }) => go(params, { ifOpen: 'replace' }));
    const state = stack(['home'], ['form', { m: 'personal' }]);
    assert.deepEqual(names(await open(state, 'form', { m: 'edu' }, {}, 'PUSH')), ['home', 'form', 'form']);
    const tabs = { ...stack(['home'], ['form', { m: 'personal' }]), type: 'tab' };
    assert.equal((await open(tabs, 'form', { m: 'edu' })).routes[1].key, 'form-1');
  });

  it('an ifOpen that throws is reported, and the router decides', async () => {
    const errors = mock.method(console, 'error', () => undefined);
    own.beforeEnter('loan', ({ redirect: to }) =>
      to('form', { m: 'edu' }, { ifOpen: () => { throw new Error('boom'); } }),
    );
    const next = await open(stack(['home'], ['form', { m: 'personal' }]), 'loan');
    assert.equal(next.routes[1].key, 'form-1');
    assert.equal(errors.mock.callCount(), 1);
  });

  it('the commit carries ifOpen, and so does its params object', async () => {
    guards.beforeEnter('loan', () => redirect('form', { m: 1 }, { ifOpen: 'replace' }));
    router.getStateForAction(home(), { type: 'NAVIGATE', payload: { name: 'loan' } }, {});
    await flush();
    assert.equal(commits[0].ifOpen, 'replace');
    assert.equal(guards.ifOpenOf(commits[0].params), 'replace');
    assert.equal(guards.ifOpenOf({ m: 1 }), undefined);
  });

  it('equalParams compares values', () => {
    assert.equal(equalParams(undefined, {}), true);
    assert.equal(equalParams({ a: 1, b: undefined }, { a: 1 }), true);
    assert.equal(equalParams({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), true);
    assert.equal(equalParams({ d: new Date(5) }, { d: new Date(5) }), true);
    assert.equal(equalParams({ a: 1 }, { a: '1' }), false);
    assert.equal(equalParams({ a: [1] }, { a: [1, 2] }), false);
    class Box { constructor(v) { this.v = v; } }
    assert.equal(equalParams({ x: new Box(1) }, { x: new Box(1) }), false);
  });
});
