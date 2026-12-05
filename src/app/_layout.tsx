// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useState } from 'react'
import { AppState, Text, View, useColorScheme } from 'react-native'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import * as SplashScreen from 'expo-splash-screen'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { AppProvider, ThemeProvider, useAppFonts } from '@goose/ui-native'
import { fontFamily, paper } from '@goose/tokens'
// The location task must be registered at module scope, before anything renders: a headless start (the OS starts the app only for
// the task) goes through this file. On web this is a no-op module.
import '@/run/headless'
import { setAttached } from '@/run/attached'
import { controller } from '@/run/controller'
import { getTransport, reportPending } from '@/flock/outbox'
import { LOOK_KEY, parseLook } from '@/theme/look'
import { applyLook } from '@/theme/applyLook'
import { DataProvider, bootstrapData, type AppData } from './_db'

// A link straight into a screen still has the tabs underneath, so Back goes somewhere.
export const unstable_settings = { initialRouteName: '(tabs)' }

void SplashScreen.preventAutoHideAsync().catch(() => {})

/**
 * Root: fonts and the database come up behind the splash. Only when both are ready do screens mount, so every screen can call
 * useRepos() and get a repository, never null. Then the run controller attaches (a run that was alive, or interrupted, is found
 * here) and the report worker runs on start and whenever the app comes to the front.
 */
export default function Layout() {
  const [fontsLoaded, fontError] = useAppFonts()
  const [data, setData] = useState<AppData | null>(null)
  const [bootError, setBootError] = useState<Error | null>(null)
  // Behind the screens: black on a dark phone, paper on a light one (Running paints its own black).
  const ground = useColorScheme() === 'light' ? paper : '#000'

  useEffect(() => {
    let live = true
    bootstrapData()
      .then(async (d) => {
        // The Look is pinned before the first screen paints: Black unless the person chose another.
        // A Look that cannot be read or applied never keeps the app from opening.
        try {
          applyLook(parseLook(await d.repos.local.get<unknown>(LOOK_KEY, null).catch(() => null)))
        } catch {
          /* the phone's own scheme stays */
        }
        if (live) setData(d)
      })
      .catch((e) => live && setBootError(e instanceof Error ? e : new Error(String(e))))
    return () => {
      live = false
    }
  }, [])

  const repos = data?.repos
  useEffect(() => {
    if (!repos) return
    void controller.attach({ repos }).then(setAttached)
    const report = () => void reportPending(repos, getTransport(), Date.now()).catch(() => {})
    report()
    const sub = AppState.addEventListener('change', (s) => s === 'active' && report())
    return () => sub.remove()
  }, [repos])

  // Fonts failing is survivable (system fonts); the database failing is not.
  const ready = (fontsLoaded || fontError !== null) && (data !== null || bootError !== null)
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => {})
  }, [ready])
  if (!ready) return null

  if (!data) {
    return (
      <View style={{ flex: 1, backgroundColor: '#000', justifyContent: 'center', padding: 24 }}>
        <StatusBar style="light" />
        <Text style={{ color: '#fff', fontSize: 20, fontFamily: fontsLoaded ? fontFamily.wordMedium : undefined }}>Runr could not open its data.</Text>
        <Text selectable style={{ color: 'rgba(255,255,255,0.62)', marginTop: 12, fontFamily: fontsLoaded ? fontFamily.wordRegular : undefined }}>
          {bootError?.message ?? 'Unknown error'}
        </Text>
      </View>
    )
  }

  return (
    <AppProvider app="runr">
      {/* One provider at the root, following the phone: a component that reads useTheme() above its own <Screen> gets the palette the Screen
          will paint. Running (and any Screen with mode="black") still forces black for what is below it. */}
      <ThemeProvider mode="theme">
        <GestureHandlerRootView style={{ flex: 1, backgroundColor: ground }}>
          <DataProvider value={data}>
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: ground } }}>
              <Stack.Screen name="(tabs)" />
              {/* Running: Android back does nothing destructive (the screen shows "Hold Pause, then Finish run to end it"). */}
              <Stack.Screen name="run" options={{ gestureEnabled: false }} />
              {/* Finishing replaces Running; swiping back would reopen a finished run. */}
              <Stack.Screen name="finish/[id]" options={{ gestureEnabled: false }} />
              <Stack.Screen name="runs/[id]" />
              <Stack.Screen name="runs/add" options={{ presentation: 'modal' }} />
              <Stack.Screen name="shoes/index" />
              <Stack.Screen name="shoes/[id]" />
              <Stack.Screen name="plan" options={{ presentation: 'modal' }} />
              <Stack.Screen name="voice" />
              <Stack.Screen name="app-icon" />
            </Stack>
          </DataProvider>
        </GestureHandlerRootView>
      </ThemeProvider>
    </AppProvider>
  )
}
