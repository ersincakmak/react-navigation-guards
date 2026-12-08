---
name: react-navigation-router-prop
description: Makes the `UNSTABLE_router` navigator prop available on whatever React Navigation version a project has installed, so `react-navigation-guards` (`guardRouter`, `layerRouters`) can be wired with one prop instead of copying every `createXNavigator`. First checks the installed `@react-navigation/core` - if it already ships the prop, no patch is written and the user is told so; otherwise the prop is backported by editing that version's own code and saving the result as a patch-package (or pnpm / yarn) patch. Use this whenever someone sets up react-navigation-guards, asks about `UNSTABLE_router`, sees "Property 'UNSTABLE_router' does not exist" or a guard that never fires, is on React Navigation 5 / 6 / early 7, wants to avoid `withNavigationGuards` navigator copies, or has just upgraded React Navigation and the existing patch no longer applies.
---

# `UNSTABLE_router` for any React Navigation version

`react-navigation-guards` decides whether a screen may open inside the
navigator's **router**. Recent React Navigation 7 releases let an app replace
parts of a router with a navigator prop:

```tsx
<Stack.Navigator UNSTABLE_router={guardRouter(guards)}>
```

Older releases have no such prop. The alternative there is
`withNavigationGuards`, which means re-implementing every `createXNavigator`
the app uses. This skill removes that need: it gives the installed version the
same prop, with the same semantics, by changing `@react-navigation/core` and
keeping the change as a patch file.

There is deliberately no ready-made patch in this skill. The code of
`@react-navigation/core` differs between versions, so a stored diff would apply
to one version only. What stays the same is the *idea*; you write it into the
code that is actually installed.

## Step 1 - find out whether anything has to be done

Run from the app's root (the script only reads):

```bash
node <this-skill>/scripts/inspect-core.js
```

It locates the installed `@react-navigation/core`, lists every build of it and
prints one of the statuses below. Add `--json` for machine-readable output.

| status | meaning | what to do |
| --- | --- | --- |
| `native` | the package ships `UNSTABLE_router` itself | **Write no patch.** Tell the user their React Navigation version already has the prop, show the usage line above, and stop. |
| `patched` | the backport is already in every build | Nothing to write. Check that a patch file exists and is applied on install (step 4), then stop. |
| `partial` | some builds have it, some do not | Finish the builds marked `TODO` (step 3). |
| `unpatched` | no support | Steps 2 to 5. |
| `unknown` (exit code 2) | the script found no `useNavigationBuilder` in the package, so it checked nothing | Not a result. Locate the navigator code in the installed package by hand, then decide as above. |

Do not decide this from the version number. Support arrived in the middle of
the 7.x line, and a fork or an already patched install changes the answer; the
script looks at the code instead.

If the status is `native` but the user reports a TypeScript error on the prop,
the app's navigator package is older than its core (mixed versions): align the
`@react-navigation/*` versions rather than patching.

## Step 2 - understand the change before making it

Three things have to become true. Read the installed
`createNavigatorFactory` and `useNavigationBuilder` (the script prints their
paths) and work out where each belongs in *that* code.

1. **The prop reaches the router.** A navigator component such as
   `NativeStackNavigator` picks named props and forwards only those to
   `useNavigationBuilder`, so an unknown prop is dropped on the way. Editing
   every navigator package would bring back the per-navigator work. Instead,
   carry the value around the navigator with a React context, all inside core:
   - a new module `RouterOverrideContext` (`React.createContext(undefined)`),
     placed next to `useNavigationBuilder` in each code build;
   - in `createNavigatorFactory`, hand out a wrapper component instead of the
     raw `Navigator`: it takes `UNSTABLE_router` off the props, renders
     `<RouterOverrideContext.Provider value={UNSTABLE_router}>` around
     `<Navigator {...rest} />`. Create the wrapper once per factory call, not
     per render, or the navigator remounts. Every object the factory returns
     must use the wrapper - some versions have a second `return` for a
     `config` argument (static configuration).

2. **The override is applied the way React Navigation 7 applies it.** In
   `useNavigationBuilder`, read the context and, where the router is created
   (`createRouter(...)`, usually inside a `useRef` or lazy initialiser), build

   ```js
   const original = createRouter(options);
   return override ? { ...original, ...override(original) } : original;
   ```

   The override is a function from the original router to the members to
   replace. Keep it inside the existing one-time initialisation: the router
   must not be rebuilt on every render.

3. **Nested navigators do not inherit it.** A context reaches everything
   below it, including a tab navigator rendered inside a stack screen. Without
   a reset, the stack's override would also be applied to the tabs. Reset the
   context where the navigator renders its screens: `useNavigationBuilder`
   returns a `NavigationContent` component that wraps the children; put
   `<RouterOverrideContext.Provider value={undefined}>` around those children.
   If the installed version has no such component, find the outermost element
   the hook provides around the screens and reset there. This is the one part
   that relies on an internal detail, so verify it in step 5 with a nested
   navigator.

Finally the **type**: add `UNSTABLE_router?: (original: Router<...>) => Partial<Router<...>>`
(or `(original: any) => object` if the generics are not in scope) to the
navigator props type, `DefaultNavigatorOptions` in the versions seen so far.

`references/worked-example-6.4.17.md` shows the finished change for one
version. Read it to see the shape of the result. Do not copy it: line numbers,
surrounding code and the compiled output differ in other versions.

## Step 3 - write it into every build

A published package contains the same code several times, and different tools
read different copies. Patching only `src` gives an app that works in Metro
and fails in Jest, or the reverse. The script prints, per build, who reads it:

| build (typical) | read by | edit |
| --- | --- | --- |
| `src/*.tsx` | Metro (`react-native` / `source` field) | context file, factory, builder, types |
| `lib/commonjs/*.js` | Jest, Node | context file, factory, builder |
| `lib/module/*.js` | web bundlers | context file, factory, builder |
| `lib/typescript/**/types.d.ts` | TypeScript | the prop type |

The directory names vary by version (some have `lib/typescript/commonjs/src`
and `lib/typescript/module/src`); follow the script's list, not this table.

In compiled builds, match the style of the surrounding file: the JSX there is
already `React.createElement` or `_jsx` calls, CommonJS files use `require`
and the interop helpers the file already defines, ES module files keep their
import extension convention (`./X` or `./X.js`). Skip `.map` files; a stale
source map only affects stepping through the debugger.

Edit the files in `node_modules/@react-navigation/core` directly. If the
package manager keeps more than one copy of core (the script reports the path
it resolved), the app must end up using the patched one.

Re-run the script until it reports `patched`:

```bash
node <this-skill>/scripts/inspect-core.js --verify
```

## Step 4 - keep the change as a patch file

`node_modules` is rebuilt on every install, so the edits have to be recorded.
Use what fits the project's package manager:

- **npm, yarn classic** - `patch-package`: add it as a dev dependency, add
  `"postinstall": "patch-package"` to `scripts` (append with `&&` if a
  postinstall already exists), then `npx patch-package @react-navigation/core`.
  The result is `patches/@react-navigation+core+<version>.patch`.
- **pnpm** - `pnpm patch @react-navigation/core` *before* editing, make the
  edits in the directory it prints, then `pnpm patch-commit <dir>`.
- **yarn berry** - `yarn patch @react-navigation/core`, edit in the printed
  directory, then `yarn patch-commit -s <dir>`.

Ask before adding a dependency or a `postinstall` script if the user did not
request it; both change how every install of the project behaves. Commit the
patch file together with the lockfile.

Pin the core version the patch was written for (an exact version, or an
`overrides` / `resolutions` entry). The patch belongs to one version; when
React Navigation is upgraded, patch-package will report that it no longer
applies. Then run this skill again: either the new version is `native` and the
patch file can be deleted, or the change is rewritten for the new code.

## Step 5 - prove it works

1. `node <this-skill>/scripts/inspect-core.js --verify` exits 0.
2. The project's type check passes with `UNSTABLE_router={...}` on a navigator.
3. The project's tests pass (this exercises the CommonJS build).
4. A clean install reproduces it: remove `node_modules`, install, run the
   verify command again.
5. At runtime, with a guard registered on some screen: navigating there calls
   the guard; navigating to an unguarded screen of a navigator *nested inside*
   the guarded one behaves normally and, if that navigator has its own
   override, only its own is used.

Report which of these were actually run. If the app cannot be started here,
say that the runtime check is still open instead of implying it passed.

## Using the prop afterwards

```tsx
import { guardRouter } from 'react-navigation-guards';

const guardedRouter = guardRouter(guards); // create once, outside render

<Stack.Navigator UNSTABLE_router={guardedRouter}>...</Stack.Navigator>
<Tab.Navigator UNSTABLE_router={guardedRouter}>...</Tab.Navigator>
```

Each navigator that should be guarded gets the prop; it is not inherited.
Navigator copies made with `withNavigationGuards` can then be removed.

## Things to tell the user

- The patch touches a private part of a third-party package. It is small and
  mirrors the upstream feature, but it is the project's responsibility until
  React Navigation is upgraded to a version that ships the prop.
- The prop is called `UNSTABLE_` upstream as well; its shape may change in a
  future major version.
- Other navigation behaviour differs between majors (for example what
  `navigate` does with an existing route). That is outside this skill.
