/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Coarse, privacy-safe return-signal buckets for cookieless PostHog.
 * Stores only UTC calendar dates (first visit day, last visit day) and an
 * integer save-sync count in localStorage while usage signals are enabled.
 * Raw dates and counts never leave the browser.
 */

import {
  resolveDevicePreferenceStorage,
  resolveTabSessionStorage,
  type StorageLike,
} from './browserStorage';
import { captureEvent } from './telemetry';
import {
  clearReturnSignals,
  isUsageSignalsEnabled,
  RETURN_SIGNAL_STORAGE_KEY,
  SESSION_STARTED_STORAGE_KEY,
} from './usageSignals';

export { clearReturnSignals, RETURN_SIGNAL_STORAGE_KEY, SESSION_STARTED_STORAGE_KEY };

export type DaysSinceVisitBucket =
  'first_visit' | '0d' | '1d' | '2_3d' | '4_7d' | '8_14d' | '15_30d' | '31d_plus';

export type SaveSyncCountBucket = '0' | '1' | '2_3' | '4_9' | '10_plus';

let sessionStartedTracked = false;

const DAY_RECORD_RE = /^(\d{4}-\d{2}-\d{2})\|(\d{4}-\d{2}-\d{2})\|(\d+)$/;

const daysBetween = (fromDay: string, toDay: string): number => {
  const diff = Date.parse(toDay) - Date.parse(fromDay);
  return diff > 0 ? Math.floor(diff / 86_400_000) : 0;
};

export function bucketDaysSince(days: number | null): DaysSinceVisitBucket {
  return days === null
    ? 'first_visit'
    : days <= 0
      ? '0d'
      : days === 1
        ? '1d'
        : days <= 3
          ? '2_3d'
          : days <= 7
            ? '4_7d'
            : days <= 14
              ? '8_14d'
              : days <= 30
                ? '15_30d'
                : '31d_plus';
}

export function bucketSaveSyncCount(count: number): SaveSyncCountBucket {
  return count <= 0 ? '0' : count === 1 ? '1' : count <= 3 ? '2_3' : count <= 9 ? '4_9' : '10_plus';
}

function touchReturnSignals(
  inc: boolean,
  now?: Date,
  storage?: StorageLike | null,
): [string, string | null, string | null, number] | null {
  const targetStorage = storage === undefined ? resolveDevicePreferenceStorage() : storage;
  if (
    (typeof window !== 'undefined' &&
      Boolean(new URLSearchParams(window.location?.search).get('share')?.trim())) ||
    !isUsageSignalsEnabled(targetStorage)
  ) {
    return null;
  }
  const today = (now ?? new Date()).toISOString().slice(0, 10);
  let first: string | null = null;
  let last: string | null = null;
  let count = 0;
  try {
    const m = DAY_RECORD_RE.exec(targetStorage?.getItem(RETURN_SIGNAL_STORAGE_KEY) ?? '');
    if (m && Number.isFinite(Date.parse(m[1])) && Number.isFinite(Date.parse(m[2]))) {
      first = m[1];
      last = m[2];
      count = Number(m[3]);
    }
  } catch {
    // Ignore malformed or blocked storage entries.
  }
  try {
    targetStorage?.setItem(
      RETURN_SIGNAL_STORAGE_KEY,
      `${first ?? today}|${today}|${count + (inc ? 1 : 0)}`,
    );
  } catch {
    // Blocked or full storage must never interrupt session or import flow.
  }
  return [today, first, last, count];
}

export type SquadViewFormat = 'csv' | 'html' | 'htm' | 'rtf' | 'txt';
export type SquadViewDestination = 'managed_squad' | 'recruitment_shortlist';

export function resolveSquadViewFileFormat(fileName: string): SquadViewFormat {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.html')) return 'html';
  if (lower.endsWith('.htm')) return 'htm';
  if (lower.endsWith('.rtf')) return 'rtf';
  return 'txt';
}

function detectPwaStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav =
    typeof navigator !== 'undefined' ? (navigator as Navigator & { standalone?: boolean }) : null;
  const mediaStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return Boolean(mediaStandalone || nav?.standalone);
}

export function trackSessionStarted(options: {
  hasExistingSave: boolean;
  isPwaStandalone?: boolean;
  now?: Date;
  storage?: StorageLike | null;
  tabStorage?: StorageLike | null;
}): boolean {
  if (sessionStartedTracked) return false;
  const tabStore =
    options.tabStorage === undefined ? resolveTabSessionStorage() : options.tabStorage;
  try {
    if (tabStore?.getItem(SESSION_STARTED_STORAGE_KEY) === '1') {
      sessionStartedTracked = true;
      return false;
    }
  } catch {
    // Fall back to the in-memory guard when tab sessionStorage is blocked.
  }
  const t = touchReturnSignals(false, options.now, options.storage);
  if (!t) return false;
  const [today, first, last, count] = t;
  const isPwaStandalone =
    typeof options.isPwaStandalone === 'boolean' ? options.isPwaStandalone : detectPwaStandalone();
  sessionStartedTracked = true;
  try {
    tabStore?.setItem(SESSION_STARTED_STORAGE_KEY, '1');
  } catch {
    // Blocked or full tab storage must never interrupt cold-start flow.
  }
  captureEvent('session_started', {
    is_returning_user: first !== null,
    has_existing_save: Boolean(options.hasExistingSave),
    days_since_last_visit_bucket: bucketDaysSince(last ? daysBetween(last, today) : null),
    days_since_first_visit_bucket: bucketDaysSince(first ? daysBetween(first, today) : 0),
    save_sync_count_bucket: bucketSaveSyncCount(count),
    is_pwa_standalone: isPwaStandalone,
  });
  return true;
}

export function trackFmSaveImported(options: {
  transport: 'phone' | 'server';
  warningCount: number;
  isCacheHit: boolean;
  fromDemo: boolean;
  now?: Date;
  storage?: StorageLike | null;
}): boolean {
  const t = touchReturnSignals(true, options.now, options.storage);
  if (!t) return false;
  captureEvent('fm_save_imported', {
    transport: options.transport,
    warning_count: options.warningCount,
    is_repeat_sync: t[3] > 0 || options.isCacheHit,
    is_cache_hit: options.isCacheHit,
    from_demo: options.fromDemo,
  });
  return true;
}

export function trackSquadViewImported(options: {
  fileFormat: SquadViewFormat;
  playerCount: number;
  attributeCoverageCount: number;
  hasWages: boolean;
  fromDemo: boolean;
  destination: SquadViewDestination;
  now?: Date;
  storage?: StorageLike | null;
}): boolean {
  const t = touchReturnSignals(
    options.destination !== 'recruitment_shortlist',
    options.now,
    options.storage,
  );
  if (!t) return false;
  captureEvent('squad_view_imported', {
    file_format: options.fileFormat,
    player_count: options.playerCount,
    attribute_coverage_count: options.attributeCoverageCount,
    has_wages: options.hasWages,
    is_repeat_sync: t[3] > 0,
    from_demo: options.fromDemo,
    destination: options.destination,
  });
  return true;
}

export function resetReturnSignalsStateForTests(options?: { preserveTabStorage?: boolean }): void {
  sessionStartedTracked = false;
  if (!options?.preserveTabStorage) {
    try {
      resolveTabSessionStorage()?.removeItem(SESSION_STARTED_STORAGE_KEY);
    } catch {
      // Ignore blocked storage in tests.
    }
  }
}
