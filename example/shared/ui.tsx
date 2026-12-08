import * as React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { describeStack, rootState, useDemo } from './demo';
import { events } from './events';
import type { DemoNavigation } from './navigation';

export function Button(props: { testID: string; title: string; onPress: () => void }) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityLabel={props.testID}
      onPress={props.onPress}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Text style={styles.buttonText}>{props.title}</Text>
    </Pressable>
  );
}

/** Buttons side by side. */
export function Row(props: { children: React.ReactNode }) {
  return (
    <View style={styles.row}>
      {React.Children.map(props.children, (child) => (
        <View style={styles.cell}>{child}</View>
      ))}
    </View>
  );
}

function Pill(props: { testID: string; title: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityLabel={props.testID}
      onPress={props.onPress}
      style={[styles.pill, props.on && styles.pillOn]}
    >
      <Text style={[styles.pillText, props.on && styles.pillTextOn]}>{props.title}</Text>
    </Pressable>
  );
}

/** One of several values, as a row of pills. */
export function Choice<T extends string>(props: {
  testID: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View style={styles.pills}>
      {props.options.map((option) => (
        <Pill
          key={option}
          testID={`${props.testID}-${option.replace(/ /g, '-')}`}
          title={option}
          on={option === props.value}
          onPress={() => props.onChange(option)}
        />
      ))}
    </View>
  );
}

/** A row of open/closed pills. */
export function Toggles<T extends string>(props: {
  testID: string;
  options: readonly T[];
  isOpen: (option: T) => boolean;
  onToggle: (option: T) => void;
}) {
  return (
    <View style={styles.pills}>
      {props.options.map((option) => (
        <Pill
          key={option}
          testID={`${props.testID}-${option}`}
          title={`${option}: ${props.isOpen(option) ? 'open' : 'closed'}`}
          on={props.isOpen(option)}
          onPress={() => props.onToggle(option)}
        />
      ))}
    </View>
  );
}

/** `lines` reserves that many rows, so what is below does not move when the text changes. */
export function Line(props: { testID: string; label: string; value: string; lines?: number }) {
  return (
    <Text testID={props.testID} style={[styles.mono, props.lines ? { minHeight: props.lines * LINE_HEIGHT } : null]}>
      {props.label}: {props.value}
    </Text>
  );
}

export function Section(props: { title: string; hint: string; children?: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{props.title}</Text>
      <Text style={styles.hint}>{props.hint}</Text>
      {props.children}
    </View>
  );
}

let instances = 0;
export const resetInstances = () => {
  instances = 0;
};

/**
 * The shell of every screen: where we are, what the guards last reported, and
 * a number that only changes when the screen is really mounted again.
 */
export function Frame(props: {
  navigation: DemoNavigation;
  route: { name: string; params?: object };
  children?: React.ReactNode;
}) {
  const { navigation, route } = props;
  const demo = useDemo();
  const stack = describeStack(rootState.use());
  const log = events.use();
  const [instance] = React.useState(() => ++instances);
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text testID="version-label" style={styles.version}>
        React Navigation {demo.version}{'\n'}Guards through: {demo.connection}
      </Text>
      <Text testID="screen-name" style={styles.title}>
        {route.name}
      </Text>
      <Line testID="stack-readout" label="Stack" value={stack} />
      <Line testID="instance" label="This screen" value={`instance #${instance}, params ${JSON.stringify(route.params ?? {})}`} />
      <Text style={styles.mono}>Guards said:</Text>
      {[0, 1, 2].map((index) => (
        <Text key={index} testID={`event-${index}`} numberOfLines={1} style={styles.mono}>
          {`  ${log[index] ?? (index === 0 ? 'nothing yet' : '')}`}
        </Text>
      ))}
      {props.children}
      <View style={styles.section}>
        <Row>
          <Button testID="btn-back" title="Back" onPress={() => navigation.goBack()} />
          <Button testID="btn-reset" title="Reset demo" onPress={demo.resetDemo} />
        </Row>
      </View>
    </ScrollView>
  );
}

const LINE_HEIGHT = 16;

const styles = StyleSheet.create({
  container: { paddingTop: 60, paddingHorizontal: 20, paddingBottom: 40, gap: 4 },
  // The right margin keeps the label clear of Expo Go's floating tools button.
  version: { fontSize: 13, color: '#6b7280', fontWeight: '600', marginRight: 80, minHeight: 34 },
  title: { fontSize: 24, fontWeight: '700', marginBottom: 2 },
  mono: { fontFamily: 'Menlo', fontSize: 12, lineHeight: LINE_HEIGHT, color: '#111827' },
  section: { marginTop: 14, gap: 8 },
  sectionTitle: { fontSize: 17, fontWeight: '700' },
  hint: { fontSize: 13, color: '#4b5563' },
  row: { flexDirection: 'row', gap: 8 },
  cell: { flex: 1 },
  button: { backgroundColor: '#2563eb', borderRadius: 8, paddingVertical: 11, paddingHorizontal: 14 },
  pressed: { opacity: 0.6 },
  buttonText: { color: 'white', fontWeight: '600' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: { borderWidth: 1, borderColor: '#2563eb', borderRadius: 999, paddingVertical: 6, paddingHorizontal: 10 },
  pillOn: { backgroundColor: '#2563eb' },
  pillText: { color: '#2563eb', fontWeight: '600', fontSize: 13 },
  pillTextOn: { color: 'white' },
});
