/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight schema, pure normalizer, and storage-scoped same-tab notification
 * bus for Manager Action Radar per-save alert dismissals.
 *
 * Kept free of heavy radar engine imports so `companionStores.ts` and
 * `fmBackup.ts` stay within startup bundle budgets.
 */

import type { ReadonlyStorage } from './browserStorage';
import {
  notifyGovernanceStoreUpdated,
  subscribeGovernanceStoreUpdates,
} from './governanceStoreSync';
import { isRecord, isSafeRecordKey, readCleanString } from './storeSchemaGuards';

export const FM27_RADAR_DISMISSALS_KEY = 'fm27_manager_action_radar_dismissals_v1';
export const MAX_RADAR_DISMISSAL_CLUBS = 16;
export const MAX_RADAR_DISMISSAL_IDS = 32;

export interface ClubRadarDismissalEntry {
  saveDate: string;
  alertIds: string[];
}

export interface StoredRadarDismissals {
  v: 1;
  clubs: Record<string, ClubRadarDismissalEntry>;
}

export function normalizeRadarDismissalsStore(raw: unknown): StoredRadarDismissals {
  const clubs: Record<string, ClubRadarDismissalEntry> = {};
  if (!isRecord(raw) || !isRecord(raw.clubs)) return { v: 1, clubs };
  let count = 0;
  for (const [key, entry] of Object.entries(raw.clubs)) {
    if (
      !key ||
      key.length > 80 ||
      !isSafeRecordKey(key) ||
      !isSafeRecordKey(key.trim()) ||
      !isRecord(entry)
    ) {
      continue;
    }
    const saveDate = readCleanString(entry.saveDate);
    if (!saveDate || !Array.isArray(entry.alertIds)) continue;
    const seen = new Set<string>();
    for (const item of entry.alertIds) {
      const id = readCleanString(item, '', 80);
      if (id) seen.add(id);
      if (seen.size >= MAX_RADAR_DISMISSAL_IDS) break;
    }
    if (seen.size === 0) continue;
    clubs[key] = { saveDate, alertIds: [...seen] };
    if (++count >= MAX_RADAR_DISMISSAL_CLUBS) break;
  }
  return { v: 1, clubs };
}

export function parseRadarDismissalsStore(raw: string | null): StoredRadarDismissals {
  try {
    return normalizeRadarDismissalsStore(raw ? JSON.parse(raw) : null);
  } catch {
    return { v: 1, clubs: {} };
  }
}

export function notifyRadarDismissalsUpdated(storage?: ReadonlyStorage | null): void {
  notifyGovernanceStoreUpdated('radarDismissals', storage);
}

export function subscribeRadarDismissalsUpdates(
  listener: () => void,
  storage?: ReadonlyStorage | null,
): () => void {
  return subscribeGovernanceStoreUpdates(['radarDismissals'], listener, storage);
}
