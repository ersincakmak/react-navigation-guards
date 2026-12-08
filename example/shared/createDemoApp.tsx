// The app: navigators, screens and the guards around them. App.tsx of each
// version passes in the pieces that differ between React Navigation versions.
import * as React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import type { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import type { createStackNavigator } from '@react-navigation/stack';
import type { NavigationRefLike } from 'react-navigation-guards';
import { useAllowedScreens, useRevokedRouteGuard } from 'react-navigation-guards/react';
import { GuardOverlay } from 'react-navigation-guards/react-native';
import { DemoContext, rootState, type Demo } from './demo';
import { clearEvents } from './events';
import { createDemoGuards, type DemoGuards } from './guards';
import type { RootStackParamList, TabParamList } from './navigation';
import { Campaigns, Detail, Form, Home, Loan, LoanStatus, Reports } from './screens';
import { resetSettings, settings } from './server';
import { resetInstances } from './ui';

export interface DemoConfig {
  /** Label shown on every screen, e.g. "v7". */
  version: string;
  /** How this app connects the guards to its navigators, e.g. "UNSTABLE_router prop". */
  connection: string;
  /** The `ref` of the NavigationContainer. */
  containerRef: React.Ref<any>;
  /** The same container as the guards use it: `dispatch`, `isReady`, `getRootState`. */
  navigationRef: NavigationRefLike;
  /**
   * The navigators, connected to the guards. Every navigator needs the guards
   * in its router; how that is done is the one thing that differs per version.
   */
  navigators(guards: DemoGuards['guards']): {
    createStackNavigator: typeof createStackNavigator;
    createBottomTabNavigator: typeof createBottomTabNavigator;
    /** Extra props for `Stack.Navigator` (the router prop, where the version has one). */
    stackProps?: Record<string, unknown>;
    /** Extra props for `Tab.Navigator`. */
    tabProps?: Record<string, unknown>;
  };
}

const HOME = { type: 'RESET', payload: { index: 0, routes: [{ name: 'Tabs' }] } };

export function createDemoApp(config: DemoConfig): React.ComponentType {
  const { navigationRef } = config;
  const demoGuards = createDemoGuards(navigationRef);
  const { guards, loadAccess } = demoGuards;
  // `LinkingOptions` takes different type arguments on each version; the object is the same.
  const linking: any = demoGuards.linking;
  const { createStackNavigator, createBottomTabNavigator, stackProps, tabProps } = config.navigators(guards);
  const Stack = createStackNavigator<RootStackParamList>();
  const Tab = createBottomTabNavigator<TabParamList>();

  const demo: Demo = {
    ...demoGuards,
    version: config.version,
    connection: config.connection,
    setServerAccess(screen, open) {
      const current = settings.get();
      settings.set({ ...current, access: { ...current.access, [screen]: open } });
      void loadAccess();
    },
    resetDemo() {
      guards.cancel();
      resetSettings();
      clearEvents();
      resetInstances();
      void loadAccess();
      navigationRef.dispatch(HOME);
    },
  };

  function Tabs() {
    // A closed tab is not rendered at all.
    const allowed = useAllowedScreens(guards);
    return (
      <Tab.Navigator {...tabProps}>
        <Tab.Screen name="Home" component={Home} />
        {allowed('Campaigns') && <Tab.Screen name="Campaigns" component={Campaigns} />}
      </Tab.Navigator>
    );
  }

  const syncRootState = () => rootState.set(navigationRef.getRootState());

  return function DemoApp() {
    // The map closed the screen the user is on: move them somewhere safe.
    useRevokedRouteGuard(guards, { onRevoked: () => navigationRef.dispatch(HOME) });

    // App start: fetch the access map.
    React.useEffect(() => {
      void loadAccess();
    }, []);

    return (
      <DemoContext.Provider value={demo}>
        <NavigationContainer ref={config.containerRef} linking={linking} onReady={syncRootState} onStateChange={syncRootState}>
          <Stack.Navigator {...stackProps} screenOptions={{ headerShown: false }}>
            <Stack.Screen name="Tabs" component={Tabs} />
            <Stack.Screen name="Reports" component={Reports} />
            <Stack.Screen name="Loan" component={Loan} />
            <Stack.Screen name="LoanStatus" component={LoanStatus} />
            <Stack.Screen name="Form" component={Form} />
            <Stack.Screen name="Detail" component={Detail} />
          </Stack.Navigator>
        </NavigationContainer>
        {/* Blocks touches while a check runs, and shows a spinner when it takes long. */}
        <GuardOverlay guards={guards} />
      </DemoContext.Provider>
    );
  };
}
