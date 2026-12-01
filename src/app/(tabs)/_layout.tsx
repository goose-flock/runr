// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Tabs } from 'expo-router'
import { TabBar } from '@goose/ui-native'

// Three label-only tabs; the kit uppercases the labels (RUN, RUNS, YOU).
const TITLES: Record<string, string> = { index: 'Run', runs: 'Runs', you: 'You' }

export default function TabsLayout() {
  return (
    <Tabs tabBar={(props) => <TabBar titles={TITLES} {...props} />} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" options={{ title: 'Run' }} />
      <Tabs.Screen name="runs" options={{ title: 'Runs' }} />
      <Tabs.Screen name="you" options={{ title: 'You' }} />
    </Tabs>
  )
}
