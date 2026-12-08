# Worked example: @react-navigation/core 6.4.17

The change as it was made for one concrete version. Use it to see the shape of
the result, not as text to paste: line numbers, surrounding code and the
compiled output differ between versions. `lib/commonjs` got the same edits as
`lib/module`, written with `require` / `_interopRequireDefault`.

## `src/RouterOverrideContext.tsx`

```diff
diff --git a/src/RouterOverrideContext.tsx b/src/RouterOverrideContext.tsx
new file mode 100644
index 0000000..77f79fc
--- /dev/null
+++ b/src/RouterOverrideContext.tsx
@@ -0,0 +1,12 @@
+import * as React from 'react';
+
+/**
+ * [patch] Backport of React Navigation 7's `UNSTABLE_router` navigator prop.
+ * Holds the override given to the nearest navigator (createNavigatorFactory
+ * provides it, useNavigationBuilder consumes it and clears it for its screens).
+ */
+const RouterOverrideContext = React.createContext<
+  ((original: any) => any) | undefined
+>(undefined);
+
+export default RouterOverrideContext;
```

## `src/createNavigatorFactory.tsx`

```diff
diff --git a/src/createNavigatorFactory.tsx b/src/createNavigatorFactory.tsx
index e367956..42ec75e 100644
--- a/src/createNavigatorFactory.tsx
+++ b/src/createNavigatorFactory.tsx
@@ -1,7 +1,8 @@
 import type { NavigationState, ParamListBase } from '@react-navigation/routers';
-import type * as React from 'react';
+import * as React from 'react';
 
 import Group from './Group';
+import RouterOverrideContext from './RouterOverrideContext';
 import Screen from './Screen';
 import type { EventMapBase, TypedNavigator } from './types';
 
@@ -18,6 +19,16 @@ export default function createNavigatorFactory<
   EventMap extends EventMapBase,
   NavigatorComponent extends React.ComponentType<any>
 >(Navigator: NavigatorComponent) {
+  // [patch] Backport of React Navigation 7's `UNSTABLE_router` navigator prop.
+  // Every navigator made by this factory takes the prop; it reaches the
+  // navigator's useNavigationBuilder through context, so the navigator
+  // components themselves are not touched.
+  const NavigatorWithRouter = ({ UNSTABLE_router, ...rest }: any) => (
+    <RouterOverrideContext.Provider value={UNSTABLE_router}>
+      <Navigator {...rest} />
+    </RouterOverrideContext.Provider>
+  );
+
   return function <ParamList extends ParamListBase>(): TypedNavigator<
     ParamList,
     State,
@@ -32,7 +43,7 @@ export default function createNavigatorFactory<
     }
 
     return {
-      Navigator,
+      Navigator: NavigatorWithRouter as unknown as typeof Navigator,
       Group,
       Screen,
     };
```

## `src/useNavigationBuilder.tsx`

```diff
diff --git a/src/useNavigationBuilder.tsx b/src/useNavigationBuilder.tsx
index b1971ba..08b7789 100644
--- a/src/useNavigationBuilder.tsx
+++ b/src/useNavigationBuilder.tsx
@@ -20,6 +20,7 @@ import NavigationHelpersContext from './NavigationHelpersContext';
 import NavigationRouteContext from './NavigationRouteContext';
 import NavigationStateContext from './NavigationStateContext';
 import PreventRemoveProvider from './PreventRemoveProvider';
+import RouterOverrideContext from './RouterOverrideContext';
 import Screen from './Screen';
 import {
   DefaultNavigatorOptions,
@@ -245,6 +246,13 @@ const getRouteConfigsFromChildren = <
   return configs;
 };
 
+// [patch] Backport of React Navigation 7's `UNSTABLE_router` navigator prop.
+// The override gets the navigator's router and returns the methods to replace.
+const applyRouterOverride = <T extends object>(
+  original: T,
+  override: ((original: any) => any) | undefined
+): T => (override ? { ...original, ...override(original) } : original);
+
 /**
  * Hook for building navigators.
  *
@@ -276,16 +284,20 @@ export default function useNavigationBuilder<
     | undefined;
 
   const { children, screenListeners, ...rest } = options;
+  const routerOverride = React.useContext(RouterOverrideContext);
   const { current: router } = React.useRef<Router<State, any>>(
-    createRouter({
-      ...(rest as unknown as RouterOptions),
-      ...(route?.params &&
-      route.params.state == null &&
-      route.params.initial !== false &&
-      typeof route.params.screen === 'string'
-        ? { initialRouteName: route.params.screen }
-        : null),
-    })
+    applyRouterOverride(
+      createRouter({
+        ...(rest as unknown as RouterOptions),
+        ...(route?.params &&
+        route.params.state == null &&
+        route.params.initial !== false &&
+        typeof route.params.screen === 'string'
+          ? { initialRouteName: route.params.screen }
+          : null),
+      }),
+      routerOverride
+    )
   );
 
   const routeConfigs = getRouteConfigsFromChildren<
@@ -714,9 +726,11 @@ export default function useNavigationBuilder<
   });
 
   const NavigationContent = useComponent((children: React.ReactNode) => (
-    <NavigationHelpersContext.Provider value={navigation}>
-      <PreventRemoveProvider>{children}</PreventRemoveProvider>
-    </NavigationHelpersContext.Provider>
+    <RouterOverrideContext.Provider value={undefined}>
+      <NavigationHelpersContext.Provider value={navigation}>
+        <PreventRemoveProvider>{children}</PreventRemoveProvider>
+      </NavigationHelpersContext.Provider>
+    </RouterOverrideContext.Provider>
   ));
 
   return {
```

## `src/types.tsx`

```diff
diff --git a/src/types.tsx b/src/types.tsx
index a00bfcb..e6365a0 100644
--- a/src/types.tsx
+++ b/src/types.tsx
@@ -52,6 +52,12 @@ export type DefaultNavigatorOptions<
         route: RouteProp<ParamList>;
         navigation: any;
       }) => ScreenOptions);
+  /**
+   * [patch] Backport of React Navigation 7's `UNSTABLE_router` navigator prop.
+   * Gets the navigator's router and returns the methods to override.
+   * Read once, when the navigator mounts.
+   */
+  UNSTABLE_router?: (original: any) => object;
 };
 
 export type EventMapBase = Record<
```

## `lib/module/createNavigatorFactory.js`

```diff
diff --git a/lib/module/createNavigatorFactory.js b/lib/module/createNavigatorFactory.js
index f6f02ca..c5d556a 100644
--- a/lib/module/createNavigatorFactory.js
+++ b/lib/module/createNavigatorFactory.js
@@ -1,4 +1,6 @@
+import * as React from 'react';
 import Group from './Group';
+import RouterOverrideContext from './RouterOverrideContext';
 import Screen from './Screen';
 /**
  * Higher order component to create a `Navigator` and `Screen` pair.
@@ -8,12 +10,22 @@ import Screen from './Screen';
  * @returns Factory method to create a `Navigator` and `Screen` pair.
  */
 export default function createNavigatorFactory(Navigator) {
+  // [patch] Backport of React Navigation 7's `UNSTABLE_router` navigator prop.
+  // Every navigator made by this factory takes the prop; it reaches the
+  // navigator's useNavigationBuilder through context, so the navigator
+  // components themselves are not touched.
+  const NavigatorWithRouter = ({
+    UNSTABLE_router,
+    ...rest
+  }) => /*#__PURE__*/React.createElement(RouterOverrideContext.Provider, {
+    value: UNSTABLE_router
+  }, /*#__PURE__*/React.createElement(Navigator, rest));
   return function () {
     if (arguments[0] !== undefined) {
       throw new Error("Creating a navigator doesn't take an argument. Maybe you are trying to use React Navigation 4 API? See https://reactnavigation.org/docs/hello-react-navigation for the latest API and guides.");
     }
     return {
-      Navigator,
+      Navigator: NavigatorWithRouter,
       Group,
       Screen
     };
```

## `lib/module/useNavigationBuilder.js`

```diff
diff --git a/lib/module/useNavigationBuilder.js b/lib/module/useNavigationBuilder.js
index 051520b..70ba7c7 100644
--- a/lib/module/useNavigationBuilder.js
+++ b/lib/module/useNavigationBuilder.js
@@ -8,6 +8,7 @@ import NavigationHelpersContext from './NavigationHelpersContext';
 import NavigationRouteContext from './NavigationRouteContext';
 import NavigationStateContext from './NavigationStateContext';
 import PreventRemoveProvider from './PreventRemoveProvider';
+import RouterOverrideContext from './RouterOverrideContext';
 import Screen from './Screen';
 import { PrivateValueStore } from './types';
 import useChildListeners from './useChildListeners';
@@ -114,6 +115,11 @@ const getRouteConfigsFromChildren = (children, groupKey, groupOptions) => {
   return configs;
 };
 
+// [patch] Backport of React Navigation 7's `UNSTABLE_router` navigator prop.
+// The override gets the navigator's router and returns the methods to replace.
+const applyRouterOverride = (original, override) =>
+  override ? { ...original, ...override(original) } : original;
+
 /**
  * Hook for building navigators.
  *
@@ -129,14 +135,15 @@ export default function useNavigationBuilder(createRouter, options) {
     screenListeners,
     ...rest
   } = options;
+  const routerOverride = React.useContext(RouterOverrideContext);
   const {
     current: router
-  } = React.useRef(createRouter({
+  } = React.useRef(applyRouterOverride(createRouter({
     ...rest,
     ...(route !== null && route !== void 0 && route.params && route.params.state == null && route.params.initial !== false && typeof route.params.screen === 'string' ? {
       initialRouteName: route.params.screen
     } : null)
-  }));
+  }), routerOverride));
   const routeConfigs = getRouteConfigsFromChildren(children);
   const screens = routeConfigs.reduce((acc, config) => {
     if (config.props.name in acc) {
@@ -436,9 +443,11 @@ export default function useNavigationBuilder(createRouter, options) {
     navigation,
     descriptors
   });
-  const NavigationContent = useComponent(children => /*#__PURE__*/React.createElement(NavigationHelpersContext.Provider, {
+  const NavigationContent = useComponent(children => /*#__PURE__*/React.createElement(RouterOverrideContext.Provider, {
+    value: undefined
+  }, /*#__PURE__*/React.createElement(NavigationHelpersContext.Provider, {
     value: navigation
-  }, /*#__PURE__*/React.createElement(PreventRemoveProvider, null, children)));
+  }, /*#__PURE__*/React.createElement(PreventRemoveProvider, null, children))));
   return {
     state,
     navigation,
```

## `lib/typescript/src/types.d.ts`

```diff
diff --git a/lib/typescript/src/types.d.ts b/lib/typescript/src/types.d.ts
index e9dac63..4b27c38 100644
--- a/lib/typescript/src/types.d.ts
+++ b/lib/typescript/src/types.d.ts
@@ -31,6 +31,12 @@ export type DefaultNavigatorOptions<ParamList extends ParamListBase, State exten
         route: RouteProp<ParamList>;
         navigation: any;
     }) => ScreenOptions);
+    /**
+     * [patch] Backport of React Navigation 7's `UNSTABLE_router` navigator prop.
+     * Gets the navigator's router and returns the methods to override.
+     * Read once, when the navigator mounts.
+     */
+    UNSTABLE_router?: (original: any) => object;
 };
 export type EventMapBase = Record<string, {
     data?: any;
```
