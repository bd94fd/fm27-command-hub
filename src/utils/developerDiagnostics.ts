/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Opt-in Developer Mode preference for save verification cards, extraction
 * coverage manifests, Hub diagnostics, and the FM27 Binary Calibration Lab.
 * Defaults to false; can be enabled for the current session via `?dev=1`.
 */

import { resolveDevicePreferenceStorage, type StorageLike } from './browserStorage';
import { createBooleanPreferenceChannel } from './preferenceChannel';

export const DEVELOPER_DIAGNOSTICS_STORAGE_KEY = 'fm27_developer_diagnostics_v1';

export type DeveloperDiagnosticsStorage = StorageLike;

const preferenceChannel = createBooleanPreferenceChannel('fm27-developer-diagnostics-preference');
let sessionOverride: boolean | null = null;

function browserSearch(): string {
  if (typeof window === 'undefined' || !window.location) return '';
  return window.location.search || '';
}

export function hasDeveloperDiagnosticsQueryParam(search: string = browserSearch()): boolean {
  if (!search) return false;
  const params = new URLSearchParams(search);
  return (params.get('dev') || '').trim() === '1';
}

export function isDeveloperDiagnosticsEnabled(
  storage: DeveloperDiagnosticsStorage | null = resolveDevicePreferenceStorage(),
  search: string = browserSearch(),
): boolean {
  if (sessionOverride !== null) return sessionOverride;
  if (hasDeveloperDiagnosticsQueryParam(search)) return true;
  if (!storage) return false;
  try {
    return storage.getItem(DEVELOPER_DIAGNOSTICS_STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

export function setDeveloperDiagnosticsEnabled(
  enabled: boolean,
  storage: DeveloperDiagnosticsStorage | null = resolveDevicePreferenceStorage(),
): void {
  sessionOverride = enabled;
  try {
    storage?.setItem(DEVELOPER_DIAGNOSTICS_STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Blocked localStorage still respects the in-memory session override.
  }
  preferenceChannel.emit(enabled);
}

export function subscribeDeveloperDiagnosticsPreference(listener: () => void): () => void {
  return preferenceChannel.subscribe(listener);
}

/** Resets in-memory session override between unit tests. */
export function resetDeveloperDiagnosticsSessionForTests(): void {
  sessionOverride = null;
}
