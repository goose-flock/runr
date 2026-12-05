// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Whether Repr and Nibbl are on this phone. Runr shows nothing about an app that is not there: no rows, no settings, no "send" buttons.
 * Without the native module (web, tests) neither is installed.
 */
import { flockLinkNative } from './flockLinkNative'
import { NIBBL_PACKAGE, REPR_PACKAGE } from './flockLinkTransport'

function installed(pkg: string): boolean {
  try {
    return flockLinkNative?.isInstalled?.(pkg) ?? false
  } catch {
    return false
  }
}

export const reprInstalled = (): boolean => installed(REPR_PACKAGE)
export const nibblInstalled = (): boolean => installed(NIBBL_PACKAGE)
