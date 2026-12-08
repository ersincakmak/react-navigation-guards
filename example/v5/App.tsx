import * as React from 'react';
import { BottomTabView, type createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import {
  createNavigatorFactory,
  StackRouter,
  TabRouter,
  useNavigationBuilder,
  type NavigationContainerRef,
} from '@react-navigation/native';
import { StackView, type createStackNavigator } from '@react-navigation/stack';
import { Dimensions, Keyboard } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { withNavigationGuards, type NavigationGuards, type NavigationRefLike } from 'react-navigation-guards';
import { createDemoApp } from '../shared';

// The tab bar of @react-navigation/bottom-tabs 5 removes its listeners with two
// methods React Native no longer has: without these it throws when it unmounts.
const legacy = { Keyboard, Dimensions } as unknown as {
  Keyboard: { removeListener?: () => void };
  Dimensions: { removeEventListener?: () => void };
};
legacy.Keyboard.removeListener ??= () => {};
legacy.Dimensions.removeEventListener ??= () => {};

// React Navigation 5 has no `createNavigationContainerRef`: the guards get the
// three methods they need from a plain ref.
const containerRef = React.createRef<NavigationContainerRef>();
const navigationRef: NavigationRefLike = {
  dispatch: (action) => containerRef.current?.dispatch(action),
  isReady: () => containerRef.current?.getRootState() !== undefined,
  getRootState: () => containerRef.current?.getRootState(),
};

/**
 * React Navigation 5 has no router prop, and this app uses no patch: each
 * navigator is rebuilt around a router wrapped with `withNavigationGuards`.
 * These are the stock navigators of `@react-navigation/stack` and
 * `@react-navigation/bottom-tabs` with one line changed (the router).
 */
function guardedNavigators(guards: NavigationGuards<any>) {
  const GuardedStackRouter = withNavigationGuards(guards, StackRouter);
  const GuardedTabRouter = withNavigationGuards(guards, TabRouter);

  function StackNavigator({ initialRouteName, children, screenOptions, ...rest }: any) {
    const { state, descriptors, navigation } = useNavigationBuilder(GuardedStackRouter, {
      initialRouteName,
      children,
      screenOptions,
    });
    return <StackView {...rest} state={state} descriptors={descriptors} navigation={navigation} />;
  }

  function TabNavigator({ initialRouteName, backBehavior, children, screenOptions, ...rest }: any) {
    const { state, descriptors, navigation } = useNavigationBuilder(GuardedTabRouter, {
      initialRouteName,
      backBehavior,
      children,
      screenOptions,
    });
    return <BottomTabView {...rest} state={state} descriptors={descriptors} navigation={navigation} />;
  }

  return {
    createStackNavigator: createNavigatorFactory(StackNavigator) as typeof createStackNavigator,
    createBottomTabNavigator: createNavigatorFactory(TabNavigator) as typeof createBottomTabNavigator,
  };
}

const Demo = createDemoApp({
  version: 'v5',
  connection: 'withNavigationGuards',
  containerRef,
  navigationRef,
  navigators: guardedNavigators,
});

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Demo />
    </GestureHandlerRootView>
  );
}
