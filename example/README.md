# Examples

Three small Expo apps, one per supported React Navigation major. They run the **same demo** (`shared/`); the only
thing that differs is how each version connects the guards to its navigators.

These apps are for trying the library by hand. They are not part of the published package (`files` in the root
`package.json` leaves `example/` out) and CI does not build them.

| App   | React Navigation | Expo SDK (React Native) | How the guards reach the routers                                                             |
| ----- | ---------------- | ----------------------- | -------------------------------------------------------------------------------------------- |
| `v7/` | 7                | 58 (0.88)               | `UNSTABLE_router={guardRouter(guards)}` on the stock navigators                              |
| `v6/` | 6                | 57 (0.86)               | The same prop, added to `@react-navigation/core` 6 by `patches/` (`patch-package`)           |
| `v5/` | 5                | 57 (0.86)               | No prop and no patch: navigators rebuilt around `withNavigationGuards(guards, StackRouter)` |

Everything else (guards, access map, deeplinks, hooks, overlay, screens) is identical and lives in `shared/`.

## Run

Each app is standalone and has its own lockfile. Use the Expo Go that matches the app's SDK (`npm run ios` installs
it on the simulator).

```sh
cd example/v7        # or v6, v5
npm install          # v6 applies patches/ here (postinstall)
npm run ios          # or: npm start, then open the app in Expo Go
npm run typecheck    # checks the app, shared/ and the library source against this version's types
```

Nothing has to be built first: the apps read the library straight from `../../src`.

## Layout

```
example/
├── shared/                 the demo, written once
│   ├── guards.ts           everything set up for react-navigation-guards: registry, guards, deeplinks, access map
│   ├── createDemoApp.tsx   navigators, hooks and the overlay around them
│   ├── screens.tsx         the screens; they call navigation.navigate(...) the usual way
│   ├── server.ts           a pretend backend whose answers the Home screen can change
│   ├── navigation.ts       the param lists, typed once for all three versions
│   ├── ui.tsx              buttons, pills and the frame every screen is drawn in
│   ├── decodeUriComponent.js  a wrapper Metro gives to query-string (v5, v6)
│   └── demo.ts, events.ts, store.ts
├── v7/App.tsx              stock navigators + UNSTABLE_router
├── v6/App.tsx              stock navigators + UNSTABLE_router (patched in), v6/patches/
└── v5/App.tsx              custom navigators + withNavigationGuards, a plain-ref adapter for the container
```

Start reading at `shared/guards.ts`, then the `App.tsx` of the version you use.

## How the library is consumed from source

- **Metro** (`metro.config.js`, the same file in each app) resolves `react-navigation-guards`,
  `react-navigation-guards/react` and `react-navigation-guards/react-native` to files in `../../src`, watches
  `src/` and `shared/`, and resolves every package from the app's own `node_modules`, so there is one copy of
  `react` and `react-native`. It also wraps one dependency of React Navigation 5 and 6 (see Known issues).
- **TypeScript** (`tsconfig.json`) maps the same three names with `paths`, and maps `@react-navigation/*` to the
  app's `node_modules`. `shared/` is therefore type-checked three times, once against each major.

## What every screen shows

The top of each screen is the same, so the effect of a tap can be read without leaving it:

| testID                     | Shows                                                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------- |
| `version-label`            | The React Navigation major and how the guards are connected                              |
| `screen-name`              | The focused screen                                                                       |
| `stack-readout`            | The root stack, e.g. `Tabs(Home) › Form › Detail`                                        |
| `instance`                 | A number that only changes when the screen is mounted again, and the screen's params     |
| `event-0` … `event-2`      | The last three things the guards reported (`onDenied`, `onBlocked`, `onFailed`), newest first |
| `btn-back`, `btn-reset`    | Go back; return to Home with the initial settings                                        |

## Scenarios

Tap **Reset demo** between scenarios. Results are the same on all three versions unless a row says otherwise.

### 1. Screen access (Home)

The server answers with a map of screens that may open. The pills `server-Reports`, `server-Campaigns` and
`server-Loan` change the server's answer and reload the map (`guards.access.load`).

| # | Steps                                                         | Expected                                                                                  |
| - | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1 | Start the app                                                 | `access-map`: `loaded, every screen is open`                                              |
| 2 | Close `server-Reports`, tap `btn-open-reports`                | `access-map`: `closed: Reports`. Home stays; `event-0`: `denied: Reports (navigation)`     |
| 3 | With Reports closed, tap `btn-link-reports`                   | Home stays; `event-0`: `denied: Reports (deeplink)`                                       |
| 4 | Open `server-Reports` again, tap `btn-link-reports`           | Reports opens                                                                             |
| 5 | On Reports, tap `btn-revoke`                                  | The map closes the screen you are on: back on Home (`useRevokedRouteGuard`)               |
| 6 | Close `server-Campaigns`                                      | The Campaigns tab disappears from the tab bar (`useAllowedScreens`)                       |
| 7 | Tap `btn-logout`                                              | `access-map`: `not loaded, every screen is open`; the Campaigns tab is back               |
| 8 | Tap `btn-login`                                               | The map is fetched again and the closed screens close again                               |

### 2. Pre-open check (Home)

`Loan` has a guard that asks the loan service before the screen opens. `loan-answer-*` picks what the service
answers; `btn-apply` navigates to `Loan`, `btn-link-loan` opens the deeplink `loan/2500`.

| #  | Service answer         | Expected after `btn-apply`                                                                    |
| -- | ---------------------- | --------------------------------------------------------------------------------------------- |
| 9  | `eligible`             | Loan opens; `loan-offer` shows the offer the guard added with `proceed({ ...params, offer })` |
| 10 | `active application`   | LoanStatus opens instead (`redirect`), `status-id`: `7`; Loan is never mounted                |
| 11 | `campaign only`        | The Campaigns tab opens instead: a redirect into a navigator, resolved through the registry  |
| 12 | `campaign only`, with `server-Campaigns` closed | Nothing opens; `event-0`: `denied: Campaigns (redirect)`             |
| 13 | `rejected`             | Nothing opens; `event-0`: `blocked: Loan - You cannot apply right now.`                       |
| 14 | `error`                | Nothing opens; `event-0`: `failed: Loan (error)`                                              |
| 15 | `slow`                 | The overlay shows a spinner, then `event-0`: `failed: Loan (timeout)` (`timeoutMs: 2000`)     |
| 16 | `eligible`, tap `btn-link-loan` instead | Loan opens with `amount` 2500 and the offer: a deeplink runs the same guard    |
| 17 | any, with `server-Loan` closed, tap `btn-link-loan` | `event-0`: `denied: Loan (deeplink)`; the guard does not run        |

While a check runs, `GuardOverlay` blocks touches; `event-0` shows `check started: Loan (navigation)` or
`(deeplink)`.

### 3. Already open screen (Form, Detail)

`Form`'s guard answers `proceed(params, { ifOpen })`. `if-open-*` picks the `ifOpen`; `btn-form-personal` and
`btn-form-edu` navigate to `Form` with those params, `btn-link-form` opens the deeplink `form/car`. Watch
`stack-readout` and `instance`.

Tap `btn-open-form` on Home first: Form opens with `{"module":"personal"}`.

**Form is focused** (stack `Tabs › Form`):

| #  | `ifOpen`   | Tap                 | Expected                                                           |
| -- | ---------- | ------------------- | ------------------------------------------------------------------ |
| 18 | `navigate` | `btn-form-edu`      | Same instance, params `edu`                                        |
| 19 | `update`   | `btn-form-personal` | Same instance, params `personal`                                   |
| 20 | `replace`  | `btn-form-edu`      | New instance, params `edu`; the stack is still `Tabs › Form`       |
| 21 | `keep`     | `btn-form-personal` | Nothing changes: same instance, params still `edu`                 |
| 22 | `push`     | `btn-form-personal` | `Tabs › Form › Form`, a new instance on top                        |
| 23 | `by case`  | same params as shown | Nothing changes (the function returns `keep`)                     |
| 24 | `by case`  | different params    | New instance in place (the function returns `replace`)             |
| 25 | `update`   | `btn-link-form`     | Same instance, params `car`: a deeplink follows the same `ifOpen`  |

**Form is further down** (tap `btn-detail` first: stack `Tabs › Form › Detail`):

| #  | `ifOpen`   | Expected                                                                                          |
| -- | ---------- | ------------------------------------------------------------------------------------------------- |
| 26 | `navigate` | v5, v6: back to the open Form (`Tabs › Form`), same instance, new params. v7: a new Form on top (`Tabs › Form › Detail › Form`) |
| 27 | `update`   | Back to the open Form, same instance, new params; Detail is closed                               |
| 28 | `replace`  | Back to the open Form's place with a new instance; Detail is closed                              |
| 29 | `keep`     | Back to the open Form exactly as it was; Detail is closed                                        |
| 30 | `push`     | `Tabs › Form › Detail › Form`: nothing is closed                                                 |
| 31 | `by case`  | The same as `push` (the function returns `push` when the open screen is not focused)             |

Row 26 is the difference `ifOpen` exists for: `navigate` is whatever React Navigation's own `navigate` does on that
major, the other modes behave the same everywhere.

## Known issues

- **Edit the guards, then reload the app.** The guards are created once at module level. Fast Refresh evaluates
  that module again and leaves a second instance behind, and the demo misbehaves until the app is reloaded.
- **`v5/` and `v6/` stay on Expo SDK 57.** React Navigation 5 and 6 are not maintained for newer React Native
  versions; these two apps exist to show that the guards work there, not as a recommended setup.
- **`v5/` patches two listener methods at startup.** The tab bar of `@react-navigation/bottom-tabs` 5 calls
  `Keyboard.removeListener` and `Dimensions.removeEventListener`, which React Native no longer has; without the
  two no-ops at the top of `v5/App.tsx` it throws when the tab bar unmounts.
- **Warnings that can be ignored:** `InteractionManager has been deprecated` (v5, v6) and react-native-screens'
  note about an old react-navigation version (v5).
- **`v6/patches/` is tied to `@react-navigation/core` 6.4.17**, which is why that version is pinned in
  `v6/package.json`. The patch was written by following the skill shipped in the package (`skills/`).
- **`overrides` in each `package.json` close security advisories without changing React Navigation.**
  `minimatch` (Expo's build tooling, all three apps) is raised to a patched release. In `v5/` and `v6/`,
  `decode-uri-component` is raised too: React Navigation 5 and 6 reach it through `query-string` 6 / 7, which
  loads it with `require()`, while the patched releases are ES modules. `shared/decodeUriComponent.js` hands
  `query-string` the function, and `metro.config.js` points the import at that file.
- **Deeplinks are delivered in-app.** The `Deeplink: …` buttons hand the URL to React Navigation's `linking`
  through a custom `subscribe`, so the scenarios do not depend on the operating system's URL handling.

## Verification log

Run by hand on the iOS simulator (iPhone 18 Pro Max) in Expo Go, 2026-12-08. Every scenario above was driven by
taps and checked against the stack, instance, params and reported events.

| App   | Expo Go | Type-check | Scenarios 1–31                                                 |
| ----- | ------- | ---------- | -------------------------------------------------------------- |
| `v7/` | 58.0.7  | pass       | pass                                                           |
| `v6/` | 57.0.9  | pass       | pass                                                           |
| `v5/` | 57.0.9  | pass       | pass, after the listener no-ops described under Known issues   |

Row 8 (`btn-login`) was checked on `v5/` only; it runs the same `loadAccess()` as app start on every version.

Not covered: Android, a real device, and links delivered by the operating system.
