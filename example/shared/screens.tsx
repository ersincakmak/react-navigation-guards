// The screens. They navigate the usual way (`navigation.navigate(...)`); none
// of them knows about the guards, except to show or change the demo settings.
import * as React from 'react';
import { useScreenAccess } from 'react-navigation-guards/react';
import { useDemo } from './demo';
import type { DemoNavigation, ScreenProps } from './navigation';
import { settings, type IfOpenChoice, type LoanAnswer } from './server';
import { Button, Choice, Frame, Line, Row, Section, Toggles } from './ui';

const SERVER_SCREENS = ['Reports', 'Campaigns', 'Loan'] as const;

const LOAN_ANSWERS: readonly LoanAnswer[] = ['eligible', 'active application', 'campaign only', 'rejected', 'error', 'slow'];

const LOAN_RESULT: Record<LoanAnswer, string> = {
  eligible: 'Loan opens with the offer the guard fetched',
  'active application': 'LoanStatus opens instead (redirect)',
  'campaign only': 'the Campaigns tab opens instead (redirect into a navigator; denied when that tab is closed)',
  rejected: 'nothing opens, the guard blocks with a message',
  error: 'nothing opens, the service throws (failed: error)',
  slow: 'nothing opens, the check takes too long (failed: timeout)',
};

const IF_OPEN: readonly IfOpenChoice[] = ['navigate', 'update', 'replace', 'keep', 'push', 'by case'];

const IF_OPEN_RESULT: Record<IfOpenChoice, string> = {
  navigate: "React Navigation's own navigate (versions differ when Form is further down)",
  update: 'back to the open Form, params swapped, same instance',
  replace: 'back to the open Form, mounted again: new instance',
  keep: 'back to the open Form, left exactly as it is',
  push: 'the open Form stays, a new one opens on top',
  'by case': 'further down: push. Focused: keep for the same params, replace for new ones',
};

export function Home({ navigation, route }: ScreenProps<'Home'>) {
  const { guards, loadAccess, openLink, setServerAccess } = useDemo();
  const { access, loanAnswer } = settings.use();
  const map = useScreenAccess(guards);
  const closed = Object.keys(map.screens).filter((screen) => !map.screens[screen]);

  return (
    <Frame navigation={navigation} route={route}>
      <Section
        title="1. Screen access"
        hint="The server sends a map of screens that may open. Tap a pill to change the server's answer: the app reloads the map and follows it. Log out forgets the map."
      >
        <Line
          testID="access-map"
          label="Map in the app"
          value={
            map.status === 'idle'
              ? 'not loaded, every screen is open'
              : closed.length
                ? `closed: ${closed.join(', ')}`
                : 'loaded, every screen is open'
          }
        />
        <Toggles
          testID="server"
          options={SERVER_SCREENS}
          isOpen={(screen) => access[screen]}
          onToggle={(screen) => setServerAccess(screen, !access[screen])}
        />
        <Row>
          <Button testID="btn-open-reports" title="Open Reports" onPress={() => navigation.navigate('Reports')} />
          <Button testID="btn-link-reports" title="Deeplink: reports" onPress={() => openLink('reports')} />
        </Row>
        <Row>
          <Button testID="btn-logout" title="Log out" onPress={() => guards.access.reset()} />
          <Button testID="btn-login" title="Log in" onPress={() => void loadAccess()} />
        </Row>
      </Section>

      <Section
        title="2. Pre-open check"
        hint="Before Loan opens, its guard asks the loan service. Choose what the service answers, then apply."
      >
        <Choice
          testID="loan-answer"
          options={LOAN_ANSWERS}
          value={loanAnswer}
          onChange={(value) => settings.set({ ...settings.get(), loanAnswer: value })}
        />
        <Line testID="loan-result" label="Result" lines={2} value={LOAN_RESULT[loanAnswer]} />
        <Row>
          <Button testID="btn-apply" title="Apply for a loan" onPress={() => navigation.navigate('Loan', { amount: 1000 })} />
          <Button testID="btn-link-loan" title="Deeplink: loan/2500" onPress={() => openLink('loan/2500')} />
        </Row>
      </Section>

      <Section
        title="3. Already open screen"
        hint="Open Form, then open it again from Form itself or from the Detail screen above it."
      >
        <Button testID="btn-open-form" title="Open Form" onPress={() => navigation.navigate('Form', { module: 'personal' })} />
      </Section>
    </Frame>
  );
}

export function Campaigns({ navigation, route }: ScreenProps<'Campaigns'>) {
  return (
    <Frame navigation={navigation} route={route}>
      <Section
        title="A tab in the access map"
        hint="Close Campaigns on the Home tab: this tab is no longer rendered (useAllowedScreens), and if you are on it you are moved to Home (useRevokedRouteGuard)."
      />
    </Frame>
  );
}

export function Reports({ navigation, route }: ScreenProps<'Reports'>) {
  const { setServerAccess } = useDemo();
  return (
    <Frame navigation={navigation} route={route}>
      <Section
        title="Access taken away while the screen is open"
        hint="The server closes Reports, the app reloads the map, and useRevokedRouteGuard moves you to Home."
      >
        <Button testID="btn-revoke" title="Server: close Reports now" onPress={() => setServerAccess('Reports', false)} />
      </Section>
    </Frame>
  );
}

export function Loan({ navigation, route }: ScreenProps<'Loan'>) {
  return (
    <Frame navigation={navigation} route={route}>
      <Section title="The check passed" hint="The guard added the offer to the params before the screen was mounted.">
        <Line testID="loan-amount" label="Amount" value={String(route.params.amount)} />
        <Line testID="loan-offer" label="Offer from the guard" value={route.params.offer ?? 'none'} />
      </Section>
    </Frame>
  );
}

export function LoanStatus({ navigation, route }: ScreenProps<'LoanStatus'>) {
  return (
    <Frame navigation={navigation} route={route}>
      <Section
        title="Opened by a redirect"
        hint="You asked for Loan. Its guard found an active application and sent you here; Loan was never mounted."
      >
        <Line testID="status-id" label="Application" value={String(route.params.id)} />
      </Section>
    </Frame>
  );
}

/** Opens Form while a Form is already open: focused (from Form) or further down (from Detail). */
function OpenFormAgain({ navigation }: { navigation: DemoNavigation }) {
  const { openLink } = useDemo();
  const { ifOpen } = settings.use();
  return (
    <>
      <Choice
        testID="if-open"
        options={IF_OPEN}
        value={ifOpen}
        onChange={(value) => settings.set({ ...settings.get(), ifOpen: value })}
      />
      <Line testID="if-open-result" label="Result" lines={2} value={IF_OPEN_RESULT[ifOpen]} />
      <Row>
        <Button testID="btn-form-personal" title="Open Form: personal" onPress={() => navigation.navigate('Form', { module: 'personal' })} />
        <Button testID="btn-form-edu" title="Open Form: edu" onPress={() => navigation.navigate('Form', { module: 'edu' })} />
      </Row>
      <Button testID="btn-link-form" title="Deeplink: form/car" onPress={() => openLink('form/car')} />
    </>
  );
}

export function Form({ navigation, route }: ScreenProps<'Form'>) {
  return (
    <Frame navigation={navigation} route={route}>
      <Section
        title="This screen is open and focused"
        hint="Form's guard answers proceed(params, { ifOpen }). Pick the ifOpen, open Form again, and watch the stack, the instance number and the params above."
      >
        <OpenFormAgain navigation={navigation} />
        <Button testID="btn-detail" title="Put Detail on top of this Form" onPress={() => navigation.navigate('Detail')} />
      </Section>
    </Frame>
  );
}

export function Detail({ navigation, route }: ScreenProps<'Detail'>) {
  return (
    <Frame navigation={navigation} route={route}>
      <Section
        title="Form is open further down the stack"
        hint="Open Form from here. Going back to it closes this screen; push leaves the stack as it is."
      >
        <OpenFormAgain navigation={navigation} />
      </Section>
    </Frame>
  );
}
