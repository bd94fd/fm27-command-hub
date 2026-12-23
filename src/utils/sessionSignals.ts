/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Minimal cold-start session-signal helper loaded on Hub boot so
 * `session_started` fires synchronously before initial `section_viewed`
 * without pulling import-only return-signal helpers into Hub boot.
 */

import {
  resolveDevicePreferenceStorage,
  resolveTabSessionStorage,
  type StorageLike,
} from './browserStorage';
import { captureEvent } from './telemetry';
import {
  isUsageSignalsEnabled,
  RETURN_SIGNAL_STORAGE_KEY,
  SESSION_STARTED_STORAGE_KEY,
} from './usageSignals';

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

export function touchReturnSignals(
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

export function trackSessionStarted(options: {
  hasExistingSave: boolean;
  isPwaStandalone?: boolean;
  now?: Date;
  storage?: StorageLike | null;
  tabStorage?: StorageLike | null;
}): boolean {
  if (sessionStartedTracked) return false;
  const tabStore =
    options.tabStorage !== undefined ? options.tabStorage : resolveTabSessionStorage();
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
    options.isPwaStandalone ??
    (typeof window !== 'undefined' &&
      Boolean(
        window.matchMedia?.('(display-mode: standalone)').matches ||
        (typeof navigator !== 'undefined' &&
          (navigator as Navigator & { standalone?: boolean }).standalone),
      ));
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
