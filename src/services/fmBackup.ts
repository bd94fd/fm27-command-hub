/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Portable v3 campaign backup export, pure parsing, and atomic commit/rollback.
 * Re-exported from fmStorage.ts for backwards compatibility and dynamically
 * imported by useBackupTransfer.ts so backup + companion store normalizers stay
 * out of the initial startup JS bundle.
 */

import type { RecruitmentTarget } from '../types/fmSave';
import { isIndexedDbSnapshotNewer } from '../utils/persistedStateRecency';
import type { SaveHistoryPoint } from './saveCache';
import {
  COMPANION_STORE_REGISTRY,
  normalizeCompanionStoresBackup,
  readCompanionStoresForBackup,
  replaceCompanionStores,
  type CompanionStoresBackup,
} from './companionStores';
import {
  clearPersistedFmStateFromIndexedDb,
  FM27_STORAGE_KEY,
  FM27_TRACKED_TARGETS_KEY,
  loadPersistedFmState,
  loadPersistedFmStateFromIndexedDb,
  loadTrackedScoutTargets,
  migratePersistedState,
  savePersistedFmState,
  savePersistedFmStateToIndexedDb,
  saveTrackedScoutTargets,
  type FmHubPersistedState,
} from './fmStorage';

export const BACKUP_FORMAT_VERSION = 3;

function normalizeTrackedScoutTargets(raw: unknown): RecruitmentTarget[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.filter(
    (item): item is RecruitmentTarget =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as RecruitmentTarget).name === 'string',
  );
}

function normalizeSaveHistoryPoints(raw: unknown): SaveHistoryPoint[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is SaveHistoryPoint => {
    if (!item || typeof item !== 'object') return false;
    const point = item as Partial<SaveHistoryPoint>;
    return typeof point.cacheKey === 'string' && Array.isArray(point.players);
  });
}

async function readSaveHistoryForBackup(): Promise<SaveHistoryPoint[]> {
  try {
    const { listSaveHistoryPoints } = await import('./saveCache');
    return await listSaveHistoryPoints();
  } catch (err) {
    console.warn('Failed to read save history for backup:', err);
    return [];
  }
}

export type BackupImportErrorCode =
  'file_read_error' | 'empty_file' | 'invalid_json' | 'invalid_schema' | 'storage_write_failed';

export interface ParsedFmStateBackup {
  state: FmHubPersistedState;
  trackedScoutTargets: RecruitmentTarget[];
  saveHistory: SaveHistoryPoint[];
  companionStores?: CompanionStoresBackup;
  backupFormatVersion?: number;
  exportedAt?: string;
}

export type ParseFmStateBackupResult =
  | { ok: true; backup: ParsedFmStateBackup }
  | { ok: false; error: 'empty_file' | 'invalid_json' | 'invalid_schema' };

export interface CommitFmStateBackupResult {
  ok: boolean;
  state: FmHubPersistedState;
  trackedScoutTargets: RecruitmentTarget[];
  saveHistory: SaveHistoryPoint[];
  companionStores?: CompanionStoresBackup;
  persisted: boolean;
  error?: 'storage_write_failed';
}

function makeFailedCommitResult(backup: ParsedFmStateBackup): CommitFmStateBackupResult {
  return {
    ok: false,
    state: backup.state,
    trackedScoutTargets: backup.trackedScoutTargets,
    saveHistory: backup.saveHistory,
    companionStores: backup.companionStores,
    persisted: false,
    error: 'storage_write_failed',
  };
}

function resolveLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? (window.localStorage ?? null) : null;
  } catch {
    return null;
  }
}

function restoreLocalStorageKey(
  storage: Storage | null,
  key: string,
  previousValue: string | null,
): void {
  if (!storage) return;
  try {
    if (previousValue !== null) {
      storage.setItem(key, previousValue);
    } else {
      storage.removeItem(key);
    }
  } catch (err) {
    console.warn(`Failed to roll back localStorage key "${key}":`, err);
  }
}

export function buildFmStateBackupJson(
  state: FmHubPersistedState,
  extras: {
    trackedScoutTargets?: RecruitmentTarget[];
    saveHistory?: SaveHistoryPoint[];
    companionStores?: CompanionStoresBackup;
  } = {},
): string {
  return JSON.stringify(
    {
      ...state,
      backupFormatVersion: BACKUP_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      trackedScoutTargets: Array.isArray(extras.trackedScoutTargets)
        ? extras.trackedScoutTargets
        : [],
      saveHistory: Array.isArray(extras.saveHistory) ? extras.saveHistory : [],
      companionStores:
        extras.companionStores !== undefined
          ? normalizeCompanionStoresBackup(extras.companionStores)
          : {},
    },
    null,
    2,
  );
}

/**
 * Export the fullest available state as a portable JSON backup string.
 * Prefers IndexedDB when localStorage had to be quota-compacted, and includes
 * tracked targets, save history, and all eight companion stores so a
 * clean-profile restore brings back the same campaign.
 */
export async function exportFmStateBackupJson(): Promise<string | null> {
  const local = loadPersistedFmState();
  const indexedDb = await loadPersistedFmStateFromIndexedDb();
  const state = !local
    ? indexedDb
    : !indexedDb
      ? local
      : isIndexedDbSnapshotNewer(indexedDb, local)
        ? indexedDb
        : local;
  if (!state) return null;

  return buildFmStateBackupJson(state, {
    trackedScoutTargets: loadTrackedScoutTargets(),
    saveHistory: await readSaveHistoryForBackup(),
    companionStores: readCompanionStoresForBackup(),
  });
}

/**
 * Purely parse, validate, and migrate a portable JSON backup without mutating
 * localStorage, IndexedDB, or React state.
 */
export function parseFmStateBackupJson(jsonString: string): ParseFmStateBackupResult {
  if (!jsonString.trim()) {
    return { ok: false, error: 'empty_file' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    return { ok: false, error: 'invalid_json' };
  }

  const migrated = migratePersistedState(parsed);
  if (!migrated) {
    return { ok: false, error: 'invalid_schema' };
  }

  const obj =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  const trackedScoutTargets = normalizeTrackedScoutTargets(obj.trackedScoutTargets) ?? [];
  const saveHistory = normalizeSaveHistoryPoints(obj.saveHistory);
  const exportedAt = typeof obj.exportedAt === 'string' ? obj.exportedAt : undefined;
  const backupFormatVersion =
    typeof obj.backupFormatVersion === 'number' && Number.isFinite(obj.backupFormatVersion)
      ? obj.backupFormatVersion
      : 1;
  const hasCompanionStores =
    obj.companionStores !== undefined &&
    obj.companionStores !== null &&
    typeof obj.companionStores === 'object' &&
    !Array.isArray(obj.companionStores);
  const companionStores = hasCompanionStores
    ? normalizeCompanionStoresBackup(obj.companionStores)
    : undefined;

  return {
    ok: true,
    backup: {
      state: migrated,
      trackedScoutTargets,
      saveHistory,
      companionStores,
      backupFormatVersion,
      exportedAt,
    },
  };
}

/**
 * Commit a previously parsed backup to browser storage with full cross-store
 * pre-write snapshotting and best-effort rollback on any persistence failure.
 */
export async function commitFmStateBackup(
  backup: ParsedFmStateBackup,
): Promise<CommitFmStateBackupResult> {
  const storage = resolveLocalStorage();
  let previousCoreLocalRaw: string | null = null;
  let previousTrackedRaw: string | null = null;
  const previousCompanionRaw = new Map<string, string | null>();

  if (storage) {
    try {
      previousCoreLocalRaw = storage.getItem(FM27_STORAGE_KEY);
      previousTrackedRaw = storage.getItem(FM27_TRACKED_TARGETS_KEY);
      for (const entry of COMPANION_STORE_REGISTRY) {
        previousCompanionRaw.set(entry.storageKey, storage.getItem(entry.storageKey));
      }
    } catch {
      return makeFailedCommitResult(backup);
    }
  }

  let previousCoreIdb: FmHubPersistedState | null = null;
  try {
    previousCoreIdb = await loadPersistedFmStateFromIndexedDb();
  } catch {
    previousCoreIdb = null;
  }

  let previousSaveHistory: SaveHistoryPoint[] = [];
  if (backup.saveHistory.length === 0) {
    previousSaveHistory = await readSaveHistoryForBackup();
  }

  const rollbackCoreState = async (): Promise<void> => {
    restoreLocalStorageKey(storage, FM27_STORAGE_KEY, previousCoreLocalRaw);
    try {
      if (previousCoreIdb !== null) {
        await savePersistedFmStateToIndexedDb(previousCoreIdb);
      } else {
        await clearPersistedFmStateFromIndexedDb();
      }
    } catch (err) {
      console.warn('Failed to roll back core IndexedDB state:', err);
    }
  };

  const rollbackCompanionStores = (): void => {
    if (!storage) return;
    for (const entry of COMPANION_STORE_REGISTRY) {
      restoreLocalStorageKey(
        storage,
        entry.storageKey,
        previousCompanionRaw.get(entry.storageKey) ?? null,
      );
    }
  };

  let persisted = false;
  try {
    persisted = await savePersistedFmState(backup.state, { force: true });
  } catch (err) {
    console.warn('Failed to persist core state during backup restore:', err);
    persisted = false;
  }
  if (!persisted) {
    return makeFailedCommitResult(backup);
  }

  if (storage) {
    const trackedOk = saveTrackedScoutTargets(backup.trackedScoutTargets);
    if (!trackedOk) {
      restoreLocalStorageKey(storage, FM27_TRACKED_TARGETS_KEY, previousTrackedRaw);
      await rollbackCoreState();
      return makeFailedCommitResult(backup);
    }

    const companionOk = replaceCompanionStores(backup.companionStores);
    if (!companionOk) {
      restoreLocalStorageKey(storage, FM27_TRACKED_TARGETS_KEY, previousTrackedRaw);
      await rollbackCoreState();
      return makeFailedCommitResult(backup);
    }
  }

  const historyWriteRequired = backup.saveHistory.length > 0 || previousSaveHistory.length > 0;
  if (historyWriteRequired) {
    let historyOk = false;
    try {
      const { replaceSaveHistoryPoints } = await import('./saveCache');
      historyOk = await replaceSaveHistoryPoints(backup.saveHistory);
    } catch (err) {
      console.warn('Failed to restore save history from backup:', err);
      historyOk = false;
    }

    if (!historyOk) {
      rollbackCompanionStores();
      restoreLocalStorageKey(storage, FM27_TRACKED_TARGETS_KEY, previousTrackedRaw);
      await rollbackCoreState();
      if (previousSaveHistory.length > 0) {
        try {
          const { replaceSaveHistoryPoints } = await import('./saveCache');
          await replaceSaveHistoryPoints(previousSaveHistory);
        } catch (err) {
          console.warn('Failed to roll back save history:', err);
        }
      }
      return makeFailedCommitResult(backup);
    }
  }

  return {
    ok: true,
    state: backup.state,
    trackedScoutTargets: backup.trackedScoutTargets,
    saveHistory: backup.saveHistory,
    companionStores: backup.companionStores,
    persisted: true,
  };
}
