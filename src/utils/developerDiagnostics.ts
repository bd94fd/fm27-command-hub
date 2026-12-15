/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Opt-in Developer Mode preference for save verification cards, extraction
 * coverage manifests, Hub diagnostics, and the FM27 Binary Calibration Lab.
 * Defaults to false; can be enabled for the current session via `?dev=1`.
 */

export const DEVELOPER_DIAGNOSTICS_STORAGE_KEY = 'fm27_developer_diagnostics_v1';

export interface DeveloperDiagnosticsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const preferenceListeners = new Set<() => void>();
let sessionOverride: boolean | null = null;

function browserStorage(): DeveloperDiagnosticsStorage | null {
  if (typeof localStorage === 'undefined') return null;
  return localStorage;
}

function browserSearch(): string {
  if (typeof window === 'undefined' || !window.location) return '';
  return window.location.search || '';
}

export function hasDeveloperDiagnosticsQueryParam(
  search: string = browserSearch()
): boolean {
  if (!search) return false;
  const params = new URLSearchParams(search);
  return (params.get('dev') || '').trim() === '1';
}

export function isDeveloperDiagnosticsEnabled(
  storage: DeveloperDiagnosticsStorage | null = browserStorage(),
  search: string = browserSearch()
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

function notifyPreferenceListeners(): void {
  for (const listener of preferenceListeners) listener();
}

export function setDeveloperDiagnosticsEnabled(
  enabled: boolean,
  storage: DeveloperDiagnosticsStorage | null = browserStorage()
): void {
  sessionOverride = enabled;
  try {
    storage?.setItem(DEVELOPER_DIAGNOSTICS_STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Blocked localStorage still respects the in-memory session override.
  }
  notifyPreferenceListeners();
  if (
    typeof window !== 'undefined' &&
    typeof window.dispatchEvent === 'function' &&
    typeof CustomEvent !== 'undefined'
  ) {
    window.dispatchEvent(
      new CustomEvent('fm27-developer-diagnostics-preference', {
        detail: { enabled },
      })
    );
  }
}

export function subscribeDeveloperDiagnosticsPreference(
  listener: () => void
): () => void {
  preferenceListeners.add(listener);
  return () => preferenceListeners.delete(listener);
}

/** Resets in-memory session override between unit tests. */
export function resetDeveloperDiagnosticsSessionForTests(): void {
  sessionOverride = null;
}
