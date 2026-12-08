# react-navigation-guards

Two checks for React Navigation screens, in one package:

- **Screen access (`guards.access`)**: a `{ screen: mayOpen }` map from your server. A closed screen never opens
  (navigate, reset, deeplink, tab, revoked while open).
- **Pre-open check (`guards.beforeEnter`)**: an asynchronous check that runs before a screen opens.

Both share one router wrapper, one deeplink hook and one `onDenied` report. Use only the one you need: with no map
loaded every screen is open, and with no `beforeEnter` registered nothing is held.

## Pre-open check

On the way to a screen (navigate, push, replace, deeplink…) one or more services run first. Depending on the result
the screen opens, **another screen opens instead**, or nothing opens. The target is **not mounted** before the check
decides: there is no "open → check → go back" and no `replace`, so the user never sees a screen in between.

```ts
const guards = createNavigationGuards<RootStackParamList>();

guards.beforeEnter('loan-application', async ({ params, signal, proceed, redirect, block }) => {
  const s = await loanApi.status({ signal });
  if (s.activeApplicationId) return redirect('loan-application-status', { id: s.activeApplicationId });
  if (!s.eligible) return block('You cannot apply right now.');
  return proceed({ ...params, offer: s.offer }); // the screen opens with the data the check fetched
});
```

`params`, `proceed` and `redirect` are typed from your param list: `redirect` only compiles for a screen that exists,
with that screen's params. Nothing has to be imported; the guard receives all of them.

Screens keep navigating the way they do: `navigation.navigate('loan-application')`, `push`, `replace` and
`Linking.openURL(...)` work unchanged. The check is caught in the router, so it cannot be skipped.

## How it works

A React Navigation router is synchronous; it cannot wait for a service. The package works around that with
**hold → resolve → replay**:

1. **Hold.** The router wrapper swallows an action whose target has a guard (it returns the same state). Nothing
   changes on screen.
2. **Resolve.** The guard runs. Meanwhile the overlay blocks touches and shows a loader if the check takes long.
3. **Replay.** On `proceed` the same action is dispatched again with a "cleared" params object, and this time it
   passes. On `redirect` the target screen is opened (its access and its own guard apply too). On `block` or an error
   nothing opens.

The access check is synchronous and runs **first**: a closed screen never starts its guard, so no service is called.

A clearance is not a flag but the **identity of the params object** (a `WeakMap` private to the guards). A URL or
hand-written params cannot forge it, and it also holds in nested navigators (`navigate('tabs', { screen, params })`)
because the same object is handed down.

## Installation

```sh
npm install react-navigation-guards
```

Requires React Navigation 5, 6 or 7 (see step 2 for versions without `UNSTABLE_router`). The core
(`react-navigation-guards`) is plain TypeScript with no dependency on React Native (it is tested in Node). The overlay
is a separate entry point, `react-navigation-guards/react-native`; the access hooks are in
`react-navigation-guards/react`.

## Integration (5 steps)

### 1. Create the guards

```ts
// src/navigation/guards.ts
import { createNavigationGuards } from 'react-navigation-guards';

export const guards = createNavigationGuards<RootStackParamList>({
  navigationRef,                                       // createNavigationContainerRef(); the guards navigate with it
  registry,                                            // createPathRegistry(...): the app's screens (below)
  // All optional:
  canOpen: (path) => featureFlags.isOn(path),          // an EXTRA condition for redirect targets
  getSessionKey: () => session.userId,                 // a pending result is dropped when it changes (logout, …)
  onBlocked: ({ message }) => message && toast.info(message),
  onDenied: ({ path }) => toast.info('You do not have access to this screen'),
  onFailed: ({ reason, error }) => toast.error('This cannot be done right now.'),
});
```

Pass your **root** param list. Screens of nested navigators are found through `NavigatorScreenParams`, so a screen at
any level of the tree is valid for `beforeEnter` and `redirect`:

```ts
type TabParamList = { home: undefined; offers: { id: number } };
type AuthParamList = { tabs: NavigatorScreenParams<TabParamList>; profile: undefined };
type RootParamList = { auth: NavigatorScreenParams<AuthParamList> };

const guards = createNavigationGuards<RootParamList>();
guards.beforeEnter('offers', ({ params, redirect }) => redirect('profile')); // params: { id: number }
```

Navigator routes can have a guard too. For a nested action such as
`navigate('auth', { screen: 'tabs', params: { screen: 'home' } })`, **every** guard of the chain runs, outermost
first and before anything opens (`tabs`, then `home`); if one blocks, nothing opens. A closed screen anywhere in the
chain is refused before any guard runs. The `params` a navigator guard receives carry the nested target
(`{ screen: 'home', params }`); keep the `screen` field if you replace them with `proceed(newParams)`.

When screen names are enum members (`TabPaths.Home`), `beforeEnter` and `redirect` expect the enum value. A name used
in two navigators gets the union of both params types. Without a param list the guards are untyped (any path, loose
params).

### 2. Connect the routers

Guards run in the navigator's router; the shortest way to connect them is the `UNSTABLE_router` navigator prop. First
check whether the installed React Navigation supports it (the script only reads):

```sh
node node_modules/react-navigation-guards/skills/react-navigation-router-prop/scripts/inspect-core.js
```

> The prop arrived in the middle of the 7.x line; early 7.x releases do not have it. Decide by the script's output,
> not by the version number (`native` / `patched`: the prop is there; `unpatched` / `partial`: missing or incomplete;
> `unknown`: the script found no navigator code and checked nothing).

**With the prop**, use it directly:

```tsx
import { guardRouter } from 'react-navigation-guards';

<Stack.Navigator UNSTABLE_router={guardRouter(guards)}>…</Stack.Navigator>
<Tab.Navigator UNSTABLE_router={guardRouter(guards)}>…</Tab.Navigator>
```

Add it to **every** navigator: the access check runs here as well, and a navigator without the prop is not guarded.
`UNSTABLE_router` is only read on mount; create the value once at module level.

If you have a router layer of your own (a session gate, …), combine them with `layerRouters`. The order is innermost
first; the **last** layer sees an action first:

```tsx
import { guardRouter, layerRouters } from 'react-navigation-guards';

const rootRouter = layerRouters(guardRouter(guards), sessionGate);
<Root.Navigator UNSTABLE_router={rootRouter}>…</Root.Navigator>
```

**Without the prop (React Navigation 5, 6 and early 7.x)** the recommended way is the agent skill shipped with this
package, `react-navigation-router-prop`. It backports the same prop into the code of the installed
`@react-navigation/core` and saves the change as a patch-package / pnpm / yarn patch; usage is then the same as above.
If the prop is already there the skill writes no patch and says so.

To get the skill, copy its folder into your project's skills directory:

```sh
mkdir -p .claude/skills
cp -R node_modules/react-navigation-guards/skills/react-navigation-router-prop .claude/skills/
```

Then ask your coding agent to "add UNSTABLE_router".

Alternatively, wrap the router factory without a patch. This means rebuilding every `createXNavigator` you use with
the wrapped router:

```ts
import { withNavigationGuards } from 'react-navigation-guards';

const GuardedStackRouter = withNavigationGuards(guards, StackRouter);
```

### 3. Connect the result to navigation

With `navigationRef` there is nothing to do: once a check has decided, the guards dispatch the action again through
the ref (push stays push, replace stays replace) and wait for the container on a cold-start deeplink.

Where there is no held action to replay (a redirect target, a deeplink) the screen is opened through the `registry`:
it tells the guards which navigators a screen sits in, and they build the nested route themselves
(`home` → `auth > tabs > home`). Without a `registry`, `NAVIGATE(path, params)` is dispatched, which only reaches
screens of the root navigator.

```ts
export const registry = createPathRegistry({
  root: [RootPaths],
  nested: [
    { container: RootPaths.Auth, paths: AuthPaths },
    { container: RootPaths.NonAuth, paths: NonAuthPaths },
    { container: AuthPaths.Tabs, paths: TabPaths },
  ],
  containers: [RootPaths.Auth, RootPaths.NonAuth, AuthPaths.Tabs],  // navigators; never in the access map
});
```

**Keep the registry complete.** With a registry, the chain of a nested action (`navigate('a', { screen: 'b' })`) is
only followed through the names the registry calls navigators (`containers` and `nested[].container`). A screen
behind a name that is not registered as a navigator is not checked for that action; if that navigator is not mounted
yet, the screen opens without its pre-open check. When you add a navigator, add it to the registry. Navigator names
are not looked up in the access map for actions; do not put navigator names in the map.

To open screens differently, pass `navigate: (path, params, commit) => …` (`params` is the cleared object: pass it on
as the innermost params unchanged).

To wire it by hand without the ref:
`guards.setCommitter(createNavigationCommitter({ dispatch, isReady, navigate, guards }))`.

### 4. Check deeplinks

`guardLinkState` does both checks: a link to a closed screen is refused (`onDenied`, `cause: 'deeplink'`), and a link
to a guarded screen is handed to the guards (`getStateFromPath` is synchronous, so it cannot be answered there). In
both cases it returns `undefined` and the current screen stays; the guards open the target once the check has decided.

```ts
import { getStateFromPath } from '@react-navigation/native';
import { guardLinkState } from 'react-navigation-guards';

const linking = {
  prefixes: ['myapp://'],
  config,
  getStateFromPath(path, options) {
    return guardLinkState(guards, getStateFromPath(path, options));
  },
};
```

To put a step of your own in between (keeping a link until after login, …), use the parts separately:
`allowLinkState(guards, state)` (access; `true` means the link may open) and `holdLinkState(guards, state)` (pre-open
check; `true` means it was handed over).

### 5. Add the overlay

```tsx
import { GuardOverlay } from 'react-navigation-guards/react-native';

<NavigationContainer ref={navigationRef} linking={linking}>…</NavigationContainer>
<GuardOverlay guards={guards} indicatorColor="#1D4ED8" />
```

Touches are blocked at once; the dim and the spinner only appear when the check takes longer than `spinnerDelayMs`
(200 ms). The Android back button cancels the check. Use `renderIndicator` for your own loader, or
`useGuardPending(guards)` for a component that is entirely yours.

Cancel a pending check on logout: `guards.cancel()`.

## Screen access

`guards.access` holds the `{ [screen]: boolean }` map from your server. The router and deeplink wiring is already done
in steps 2 and 4; what is left is loading the map.

```ts
// Login / app start / return to foreground
await guards.access.load(async () => {
  const res = await api.get('/navigation/access');
  return res.data.screens;                              // { [screen]: boolean }
});

guards.access.reset();   // logout: forget the map
```

`load` resolves with `'updated' | 'unchanged' | 'stale'`. A response is dropped (`'stale'`) when `reset()` or
`bumpGeneration()` (login, client version change) ran in the meantime, or when a `load` that started later has
already stored its map. If you fetched the map yourself: `guards.access.setScreens(screens)`; responses of `load`
calls in flight at that moment are dropped.

When the fetcher returns nothing the current map is kept (`'unchanged'`). How "not modified" is asked (ETag /
`If-None-Match`, a version number in the body, …) is yours to implement; the package keeps no such value:

```ts
let etag: string | undefined;

await guards.access.load(async () => {
  const res = await api.get('/navigation/access', { headers: etag ? { 'If-None-Match': etag } : {} });
  if (res.status === 304) return;                       // not modified
  etag = res.headers.etag;
  return res.data.screens;
});

// logout
guards.access.reset();
etag = undefined;        // otherwise the next user is told "not modified" and no map is loaded
```

**Decision rule (`guards.access.isAllowed(path)`):**

| Case | Result |
| --- | --- |
| The screen is in the map | The map's value |
| A map is loaded, the screen is not in it, `access.isKnown(path)` is true | **Closed** |
| No map loaded yet, or a name the app does not register | Open |

Without `isKnown`, every screen missing from the map is open (only those set to `false` are closed).
`createPathRegistry({ root, nested, containers })` keeps your screen names in one place (`isKnown`, `containerOf`,
`toRoute`).

**Where it applies:**

- **Actions** (navigate, push, replace, jumpTo, popTo, preload): a closed target is refused, the state does not change.
- **`reset`**: a state that contains a closed screen is refused.
- **Deeplinks**: `guardLinkState` / `allowLinkState`.
- **Initial / rehydrated state of a tab or drawer navigator**: if the focused screen is closed, focus moves to the
  first open one.
- **The tab bar, and a screen closed while it is open**: with the hooks (below).

An error thrown inside `onDenied`, `onBlocked`, `onFailed` or a committer is written with `console.error` and goes no
further; later navigations are not affected.

Every refused attempt is reported in one place:

```ts
onDenied: ({ path, cause, reason, requestedPath, source }) => toast.info('You do not have access to this screen'),
```

`cause`: `'navigation' | 'reset' | 'deeplink' | 'redirect' | 'revoked' | 'server'`. When the server refuses a request
for access reasons (403), raise the same report yourself: `guards.access.denied(path, 'server', reason)`.

### Hooks (`react-navigation-guards/react`)

```tsx
import { useAllowedScreens, useRevokedRouteGuard, useScreenAccess } from 'react-navigation-guards/react';

// Do not render a closed tab at all
const allowed = useAllowedScreens(guards);
{allowed('campaigns') && <Tab.Screen name="campaigns" component={Campaigns} />}

// A refreshed map closed the screen the user is on: move them somewhere safe
// (the current state is read from the navigationRef given to createNavigationGuards)
useRevokedRouteGuard(guards, {
  onRevoked: (route) => navigationRef.reset({ index: 0, routes: [{ name: 'home' }] }),
});

// Subscribe to the map
const ready = useScreenAccess(guards, (s) => s.status === 'ready');
```

## Writing a guard

```ts
const off = guards.beforeEnter(path, guard, { timeoutMs? });   // off() removes it
```

The context a guard receives:

| Field | Description |
| --- | --- |
| `path` | The screen being checked (in a redirect chain: the current target) |
| `params` | The params sent to that screen; typed as `ParamList[path]` |
| `source` | `'navigation'` or `'deeplink'` |
| `requestedPath` | The screen that was originally requested |
| `signal` | `AbortSignal`: aborted on timeout, cancel or a newer request; pass it to your service calls |
| `proceed`, `redirect`, `block` | Functions that produce the outcome, typed for this screen (below) |

What it returns (using the functions from the context):

| Outcome | Effect |
| --- | --- |
| `proceed(params?, { ifOpen? })` | The screen opens. Given `params`, it opens with them (data the check fetched); typed as this screen's params. `ifOpen`: what to do when it is already open (below) |
| `redirect(path, params?, { ifOpen? })` | Another screen opens instead; `canOpen` and the target's own guard apply too. `path` must be a screen of the list and `params` that screen's params (required when the screen requires them). `ifOpen`: what to do when that screen is already open (below) |
| `block(message?)` | Nothing opens; `onBlocked` is called |

```ts
guards.beforeEnter('loan-application', ({ redirect }) => {
  redirect('loan-application-status', { id: 7 });   // ✓
  redirect('loan-aplication-status', { id: 7 });    // ✗ no such screen
  redirect('loan-application-status');              // ✗ params are required
  redirect('loan-application-status', { id: '7' }); // ✗ id: number
});
```

The type of `params` is a declaration, like `route.params`: values that come from a deeplink are not validated at
runtime.

A thrown error, a timeout (default 15 s), a redirect loop (default: at most 5 redirects) or no returned outcome all
fail **closed**: nothing opens and `onFailed({ reason })` is called
(`'error' | 'timeout' | 'redirect-loop' | 'no-outcome'`).

### When the screen is already open

The screen a guard opens may already be open in its stack: as the focused screen (a deeplink to the screen the user
is on, with other params) or further down. Left to React Navigation's `navigate`, the open screen is not mounted
again, so whatever it built from the old params on mount (a form, a title, a request) stays. What happens to a screen
further down also differs between versions. `ifOpen` lets the guard decide, for this one outcome:

```ts
guards.beforeEnter('loan-application', ({ params, redirect }) =>
  redirect('loan-form', { module: params.module }, {
    ifOpen: ({ focused, sameParams }) => {
      if (!focused) return 'push';            // leave the stack alone, open a new one on top
      return sameParams ? 'keep' : 'replace'; // on it already: mount it again only for new params
    },
  }),
);
```

| `ifOpen` | It is the focused screen | It is further down the stack |
| --- | --- | --- |
| `'navigate'` _(default)_ | Params swapped, not mounted again | React Navigation 6: gone back to, params swapped. React Navigation 7: stays where it is, a new one opens on top |
| `'update'` | Params swapped, not mounted again | Gone back to, params swapped, not mounted again |
| `'replace'` | Replaced by a new route (new key): mounts again with the new params | Gone back to, then replaced: mounts again with the new params |
| `'keep'` | Nothing happens at all | Gone back to and left as it is (params unchanged) |
| `'push'` | Stays, a second one opens on top | Stays where it is, a new one opens on top |

"Gone back to" closes the screens above it. Every mode but `'navigate'` gives the same result on React Navigation 6
and 7; `'navigate'` is whatever your version's `navigate` does.

Instead of a fixed mode, `ifOpen` can be a function that chooses per case (return `undefined` for `'navigate'`). It
is told about the open screen:

| Field | |
| --- | --- |
| `path` | The screen |
| `params` | The params it is being opened with (merged over the screen's `initialParams`, as the router would) |
| `openParams` | The params of the route that is open |
| `sameParams` | `params` and `openParams` hold the same values |
| `focused` | It is the focused screen of its stack; `false`: it is further down |
| `above` | Names of the screens above it, bottom to top (empty when `focused`): `'update'`, `'replace'` and `'keep'` close them |

- **`sameParams`** compares the values, not the objects: plain objects and arrays deeply, dates by time, anything
  else with `Object.is`; keys holding `undefined` count as absent. The same comparison is exported as
  `equalParams(a, b)`.
- **Which route is "the open one":** the one matching the screen's `getId` when it has one, else the focused route
  when it is this screen, else the last route of this screen in the stack. When the screen is not open, it opens as
  usual and `ifOpen` is not consulted.
- **`focused`** is about the stack that holds the screen, not about the whole app: the stack itself may sit in a tab
  that is not selected.
- `proceed` uses its own `ifOpen`; without one, the `ifOpen` of the redirect that led to this screen applies. A
  further redirect uses its own.
- It applies when the screen is opened with `navigate`: redirect targets, deeplinks and replayed `navigate` calls.
  A replayed `push` / `replace` stays as it was. It is applied by the **stack** navigator that holds the screen; on a
  tab or drawer navigator (every screen is always there) the router's own behaviour stays. The choice travels on the
  params object the guards dispatch, so a custom `navigate` option keeps it as long as it passes that object on as
  the innermost params (as it should).
- An `ifOpen` function runs inside the router: keep it fast and pure. If it throws, the error is logged and
  `'navigate'` applies.

## API

`react-navigation-guards`

| Export | What it does |
| --- | --- |
| `createNavigationGuards<ParamList>(options?)` | The guards; `ParamList` types the guard functions. Options: `navigationRef`, `registry`, `navigate`, `access: { isKnown }`, `canOpen`, `getSessionKey`, `onBlocked`, `onDenied`, `onFailed`, `defaultTimeoutMs`, `maxRedirects` |
| `proceed`, `redirect`, `block` | Untyped outcome functions, only for guards created without a param list. They do not compile with typed guards; use the ones from the context |
| `guardRouter(guards)` | The `UNSTABLE_router` value for stock navigators (backported by the skill where the prop is missing): access + pre-open check |
| `layerRouters(...layers)` | Stacks several `UNSTABLE_router` layers into one value (the last layer is outermost) |
| `withNavigationGuards(guards, createRouter)` | Wraps a router factory (custom navigators, no `UNSTABLE_router`) |
| `guardLinkState(guards, state)` | Deeplink: access + pre-open check; returns the state if it may open, otherwise `undefined` |
| `allowLinkState(guards, state)` | Refuses a deeplink state that opens a closed screen (`onDenied`) and returns `false` |
| `holdLinkState(guards, state)` | Hands a deeplink state to the guards when it goes to a guarded screen and returns `true` |
| `deniedRouteIn(guards, state)` | The first closed screen in a state |
| `focusFirstAllowed(guards, state)` | Moves the focus of a tab / drawer state to the first open screen |
| `createPathRegistry(config)` | The registry of screen names for the `registry` option: `isKnown`, `isContainer`, `containerOf`, `toRoute` (a nested route at any depth) |
| `createNavigationCommitter(options)` | A committer that dispatches the resolved result; only for wiring by hand without `navigationRef` |
| `unguardedRouteIn(guards, state)` | The first guarded screen in a state whose check has not run |
| `targetPath`, `targetParams`, `withTargetParams`, `focusedLeafRoute` | Action / state helpers |
| `equalParams(a, b)` | The value comparison behind `sameParams` of `ifOpen` |

The guards object: `access`, `navigationRef`, `beforeEnter`, `has`, `clear`, `request`, `resolve`, `cancel`,
`getPending`, `subscribe`, `setCommitter`, `clearedParams`, `carryClearance`, `isCleared`, `ifOpenOf`, `needsCheck`,
`isContainer`, `hold`.

`guards.access`: `isAllowed`, `load`, `setScreens`, `reset`, `bumpGeneration`, `denied`, `getState`, `subscribe`.

`react-navigation-guards/react`: `useScreenAccess`, `useAllowedScreens`, `useRevokedRouteGuard`.

`react-navigation-guards/react-native`: `GuardOverlay`, `useGuardPending`.

## Good to know

- **`reset` cannot go straight to a guarded screen** (it is refused, with a warning in development); the check would
  be skipped. Use `navigate`. If you ran the check yourself, create cleared params for that screen with
  `guards.clearedParams(params, path)` and put them in the reset state. Routes a reset keeps (same `key`, name and
  params as a route that is already open) are not checked again. Putting the `route.params` of a guarded screen into
  a reset without its `key` is refused: that clearance is spent.
- **A clearance is single-use and belongs to one screen:** once a route holds the cleared params object, passing that
  same object (`route.params`) to another navigation runs the guard again.
- **Do not make a guarded screen the first screen of a navigator:** an initial route and a rehydrated state are not
  opened by an action, so the pre-open check does not run (the access map still applies to tabs and drawers).
- **A guarded screen under the focused one in a deeplink** (a screen added by `initialRouteName`, a parent screen) is
  taken out of the state by `guardLinkState`: the link opens its real target and the guarded screen is not in the
  back stack. With `allowLinkState` + `holdLinkState` used separately this does not happen; that screen is mounted
  unchecked.
- **`popTo` runs the guard of the screen it returns to.** `goBack` / `pop` name no target, so they do not.
- **A guard on a tab screen is not recommended with a native tab bar:** the native selection changes before
  JavaScript runs. Put the guarded flow on a stack screen.
- **One check at a time:** a new request cancels the one in flight (the overlay already blocks touches; in practice
  this is a deeplink arriving in between).
- **Session stamp:** a pending pre-open result is dropped when `getSessionKey` changes, or when the access map is
  renewed with `reset()` / `bumpGeneration()`.
- **Cold-start deeplink:** the app opens its initial screen first, the check runs under the loader, then the target
  opens.
- **`preload` is ignored for a guarded screen** (it would mount the screen before its check).
- The checks run on the client and are for user experience; enforce authorization on the server as well.

## Examples

[`example/`](example) holds three small Expo apps, one each for React Navigation 5, 6 and 7, that run the same demo:
a server-driven access map, a guard with every outcome, deeplinks, and every `ifOpen` mode. See
[example/README.md](example/README.md).

## Development

```sh
npm install
npm test        # type-checks, builds (tsc → dist) and runs the tests with node:test
npm pack        # creates a .tgz for a local install
```

## License

[MIT](LICENSE)
