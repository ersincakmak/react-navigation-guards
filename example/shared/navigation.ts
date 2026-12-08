// The demo's navigation tree, typed once for every React Navigation version.
// Each app's tsconfig maps `@react-navigation/*` to its own node_modules, so
// this file is checked against version 5, 6 and 7 separately.
import type { NavigatorScreenParams } from '@react-navigation/native';
import type { ScreenParamList } from 'react-navigation-guards';

/** Bottom tabs, rendered inside the root stack's `Tabs` screen. */
export type TabParamList = {
  Home: undefined;
  Campaigns: undefined;
};

export type RootStackParamList = {
  Tabs: NavigatorScreenParams<TabParamList> | undefined;
  Reports: undefined;
  Loan: { amount: number; offer?: string };
  LoanStatus: { id: number };
  Form: { module: string };
  Detail: undefined;
};

/** Every screen of the tree by name, at any depth. This is how the guards see it. */
export type Screens = ScreenParamList<RootStackParamList>;
export type ScreenName = keyof Screens;

type NavigateArgs<Name extends ScreenName> = undefined extends Screens[Name]
  ? [name: Name, params?: Screens[Name]]
  : [name: Name, params: Screens[Name]];

/** The part of a `navigation` prop the demo screens use; the same on every version. */
export interface DemoNavigation {
  navigate<Name extends ScreenName>(...args: NavigateArgs<Name>): void;
  goBack(): void;
}

/** Props of a screen component: like `StackScreenProps`, without the version-specific parts. */
export interface ScreenProps<Name extends ScreenName> {
  navigation: DemoNavigation;
  route: { key: string; name: string } & (undefined extends Screens[Name]
    ? { params?: Screens[Name] }
    : { params: Screens[Name] });
}
