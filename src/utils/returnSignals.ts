/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Coarse, privacy-safe return-signal buckets for cookieless PostHog.
 * Stores only UTC calendar dates (first visit day, last visit day) and an
 * integer save-sync count in localStorage while usage signals are enabled.
 * Raw dates and counts never leave the browser.
 */

import type { StorageLike } from './browserStorage';
import {
  bucketDaysSince,
  bucketSaveSyncCount,
  resetReturnSignalsStateForTests,
  touchReturnSignals,
  trackSessionStarted,
  type DaysSinceVisitBucket,
  type SaveSyncCountBucket,
} from './sessionSignals';
import { captureEvent } from './telemetry';
import {
  clearReturnSignals,
  RETURN_SIGNAL_STORAGE_KEY,
  SESSION_STARTED_STORAGE_KEY,
} from './usageSignals';

export {
  bucketDaysSince,
  bucketSaveSyncCount,
  clearReturnSignals,
  resetReturnSignalsStateForTests,
  RETURN_SIGNAL_STORAGE_KEY,
  SESSION_STARTED_STORAGE_KEY,
  trackSessionStarted,
  type DaysSinceVisitBucket,
  type SaveSyncCountBucket,
};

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
