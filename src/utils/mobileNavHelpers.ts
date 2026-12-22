/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SaveCacheStats } from '../services/saveCache';
import { isDemoSessionStorageActive } from './browserStorage';
import { getStoragePersistenceStatus, type StoragePersistenceStatus } from './persistentStorage';

export type { StoragePersistenceStatus };

export type PrimaryMobileTabId = 'sync' | 'squad' | 'tactics' | 'recruitment';
export type SecondaryMobileTabId = 'matches' | 'staff';
export type AppActiveTabId = PrimaryMobileTabId | SecondaryMobileTabId | 'setpieces';

/**
 * Formats byte counts cleanly for Local Cache Status display.
 */
export function formatCacheBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export interface LocalCacheStatusInput {
  hasLoadedSave: boolean;
  clubName: string;
  saveDate: string;
  playersCount: number;
  matchesCount: number;
  staffCount: number;
  isOnline: boolean;
  isRestoredFromMemory: boolean;
  isDemoMode?: boolean;
  cacheStats: SaveCacheStats;
  storageUsageBytes: number | null;
  storageQuotaBytes: number | null;
  storagePersistence?: StoragePersistenceStatus;
}

export interface LocalCacheStatusSummary {
  headline: string;
  subline: string;
  storageLabel: string;
  savesLabel: string;
  compactSummary: string;
  snapshotsLabel: string;
  storagePersistence: StoragePersistenceStatus;
  storageProtectionLabel: string;
  offlineNote: string;
  hasLocalData: boolean;
}

/**
 * Formats persistent-storage status into a plain-English label for Storage & Privacy.
 */
export function formatStorageProtectionLabel(status: StoragePersistenceStatus): string {
  if (status === 'persisted') {
    return 'Protected from browser cleanup';
  }
  if (status === 'best-effort') {
    return 'Standard browser storage';
  }
  return 'Browser-managed storage';
}

/**
 * Builds a plain-English summary of what is stored locally on the phone.
 * Respects Zero Fake Data: when no save is loaded, displays "Awaiting .fm Save".
 */
export function buildLocalCacheStatusSummary(
  input: LocalCacheStatusInput,
): LocalCacheStatusSummary {
  const {
    hasLoadedSave,
    clubName,
    saveDate,
    playersCount,
    matchesCount,
    staffCount,
    isOnline,
    isDemoMode = false,
    cacheStats,
    storageUsageBytes,
    storageQuotaBytes,
    storagePersistence = 'unsupported',
  } = input;

  if (isDemoMode) {
    const cleanDate = saveDate && saveDate !== '--' ? saveDate : null;
    const headline = hasLoadedSave
      ? `${clubName || 'Demo Club'}${cleanDate ? ` · ${cleanDate}` : ''}`
      : 'Demo Mode';
    return {
      headline,
      subline: 'Demo Mode runs in temporary memory — your real saved campaign is untouched.',
      storageLabel: 'Temporary Demo Mode session (not saved to device)',
      savesLabel: 'Demo Mode — real saves untouched',
      compactSummary: 'Demo Mode · Temporary session',
      snapshotsLabel: '0 demo snapshots',
      storagePersistence: 'unsupported',
      storageProtectionLabel: 'Temporary session',
      offlineNote:
        'Demo Mode runs in temporary memory — exit Demo Mode to return to your saved campaign.',
      hasLocalData: false,
    };
  }

  const hasLocalData =
    hasLoadedSave ||
    playersCount > 0 ||
    cacheStats.cachedSavesCount > 0 ||
    cacheStats.snapshotPointsCount > 0;

  const cleanDate = saveDate && saveDate !== '--' ? saveDate : null;
  const headline = hasLoadedSave
    ? `${clubName || 'Loaded Save'}${cleanDate ? ` · ${cleanDate}` : ''}`
    : 'Awaiting .fm Save';

  const subline = hasLoadedSave
    ? `${playersCount} players · ${matchesCount} matches · ${staffCount} staff stored locally`
    : 'No club loaded yet — upload a .fm save or restore a backup to save data on this device.';

  const savesLabel =
    cacheStats.cachedSavesCount === 1
      ? '1 cached .fm save'
      : `${cacheStats.cachedSavesCount} cached .fm saves`;

  const snapshotsLabel =
    cacheStats.snapshotPointsCount === 1
      ? '1 journey snapshot'
      : `${cacheStats.snapshotPointsCount} journey snapshots`;

  let storageLabel = cacheStats.indexedDbAvailable ? 'Saved on device' : 'Browser storage limited';
  let compactStorage = cacheStats.indexedDbAvailable ? 'On device' : 'Limited';
  if (typeof storageUsageBytes === 'number' && Number.isFinite(storageUsageBytes)) {
    const usedText = formatCacheBytes(storageUsageBytes);
    compactStorage = usedText;
    if (
      typeof storageQuotaBytes === 'number' &&
      Number.isFinite(storageQuotaBytes) &&
      storageQuotaBytes > 0
    ) {
      storageLabel = `${usedText} used of ${formatCacheBytes(storageQuotaBytes)}`;
    } else {
      storageLabel = `${usedText} stored on device`;
    }
  }

  const compactSaves =
    cacheStats.cachedSavesCount === 1 ? '1 save' : `${cacheStats.cachedSavesCount} saves`;
  const compactSummary = `${compactSaves} · ${compactStorage}`;

  const offlineNote = isOnline
    ? hasLoadedSave
      ? 'Ready for offline use — your squad, tactics, and journey snapshots stay saved on this device.'
      : 'App shell is cached for offline use. Once you sync a .fm save, it stays available offline.'
    : hasLoadedSave
      ? 'You are offline — reading your locally cached save data directly from this device.'
      : 'You are offline — cached screens still open, and you can decode a local .fm save on this device.';

  return {
    headline,
    subline,
    storageLabel,
    savesLabel,
    compactSummary,
    snapshotsLabel,
    storagePersistence,
    storageProtectionLabel: formatStorageProtectionLabel(storagePersistence),
    offlineNote,
    hasLocalData,
  };
}

/**
 * Reads lightweight local IndexedDB counts plus StorageManager byte estimates
 * and persistent-storage status.
 */
export async function readLocalCacheDiagnostics(options?: { isDemoMode?: boolean }): Promise<{
  cacheStats: SaveCacheStats;
  storageUsageBytes: number | null;
  storageQuotaBytes: number | null;
  storagePersistence: StoragePersistenceStatus;
}> {
  if (options?.isDemoMode || isDemoSessionStorageActive()) {
    return {
      cacheStats: {
        cachedSavesCount: 0,
        cachedBriefingsCount: 0,
        snapshotPointsCount: 0,
        indexedDbAvailable: false,
      },
      storageUsageBytes: null,
      storageQuotaBytes: null,
      storagePersistence: 'unsupported',
    };
  }
  const [cacheStats, estimate, storagePersistence] = await Promise.all([
    import('../services/saveCache')
      .then(({ getSaveCacheStats }) => getSaveCacheStats())
      .catch(() => ({
        cachedSavesCount: 0,
        cachedBriefingsCount: 0,
        snapshotPointsCount: 0,
        indexedDbAvailable: false,
      })),
    (async () => {
      try {
        if (
          typeof navigator !== 'undefined' &&
          navigator.storage &&
          typeof navigator.storage.estimate === 'function'
        ) {
          return await navigator.storage.estimate();
        }
      } catch {
        // ignore StorageManager permission/unsupported errors
      }
      return null;
    })(),
    getStoragePersistenceStatus(),
  ]);

  return {
    cacheStats,
    storageUsageBytes:
      typeof estimate?.usage === 'number' && Number.isFinite(estimate.usage)
        ? estimate.usage
        : null,
    storageQuotaBytes:
      typeof estimate?.quota === 'number' && Number.isFinite(estimate.quota)
        ? estimate.quota
        : null,
    storagePersistence,
  };
}
