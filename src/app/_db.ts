// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * App bootstrap data: opens the on-device database once, migrates it, and hands the repositories to every screen through context.
 * Same names as Repr's file: `bootstrapData()`, `DataProvider`, `useRepos()`, `useDb()`.
 *
 * Lives in src/app because the spec says so; the default export only keeps Expo Router (which treats every file here as a route)
 * from warning about a missing component. Nobody navigates to it.
 */
import { createContext, createElement, useContext, type ReactNode } from 'react'
import { Redirect } from 'expo-router'
import { bootstrapData, type AppData } from '../data/boot'
import type { Db } from '../data/db'
import type { Repos } from '../data/repo'

export { bootstrapData }
export type { AppData }

const DataContext = createContext<AppData | null>(null)

export function DataProvider({ value, children }: { value: AppData; children?: ReactNode }) {
  return createElement(DataContext.Provider, { value }, children)
}

function useData(): AppData {
  const v = useContext(DataContext)
  if (!v) throw new Error('useRepos/useDb used outside the data provider (src/app/_layout.tsx)')
  return v
}

/** The repositories. Never null: the root layout keeps the splash up until the database is ready. */
export function useRepos(): Repos {
  return useData().repos
}

export function useDb(): Db {
  return useData().db
}

export default function NotARoute() {
  return createElement(Redirect, { href: '/' })
}
