import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNavigationContainerRef } from '@react-navigation/native';
import { createStackNavigator } from '@react-navigation/stack';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { guardRouter } from 'react-navigation-guards';
import { createDemoApp } from '../shared';

const navigationRef = createNavigationContainerRef();

const Demo = createDemoApp({
  version: 'v6',
  connection: 'UNSTABLE_router (patched in)',
  containerRef: navigationRef,
  navigationRef,
  // React Navigation 6 has no router prop. patches/ adds it to @react-navigation/core
  // (written with the skill shipped in the package, applied by patch-package on
  // install), so the navigators are the stock ones with one prop on each.
  navigators: (guards) => {
    const UNSTABLE_router = guardRouter(guards); // created once, outside render
    return {
      createStackNavigator,
      createBottomTabNavigator,
      stackProps: { UNSTABLE_router },
      tabProps: { UNSTABLE_router, screenOptions: { headerShown: false } },
    };
  },
});

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Demo />
    </GestureHandlerRootView>
  );
}
