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
import { resolvePersistentBrowserStorage, type StorageLike } from '../utils/browserStorage';
import { isIndexedDbSnapshotNewer } from '../utils/persistedStateRecency';
import type { ChronicleChapter, SaveHistoryPoint } from './saveCache';
import {
  COMPANION_STORE_REGISTRY,
  normalizeCompanionStoresBackup,
  notifySameTabCompanionStores,
  readCompanionStoresForBackup,
  replaceCompanionStores,
  type CompanionStoresBackup,
} from './companionStores';
import { publishCrossTabUpdate, type CrossTabStoreId } from './crossTabSync';
import {
  clearPersistedFmStateFromIndexedDb,
  FM27_STORAGE_KEY,
  FM27_STORAGE_META_KEY,
  FM27_TRACKED_TARGETS_KEY,
  loadPersistedFmState,
  loadPersistedFmStateFromIndexedDb,
  loadTrackedScoutTargets,
  migratePersistedState,
  readLatestStoredCampaignRevision,
  readStoredCampaignRevision,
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
    return (
      typeof point.cacheKey === 'string' &&
      typeof point.capturedAt === 'string' &&
      Array.isArray(point.players)
    );
  });
}

function normalizeBackupChronicleClubScope(raw: unknown): string {
  if (typeof raw !== 'string') return 'default_club';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'default_club';
}

export function normalizeChronicleChapters(raw: unknown): ChronicleChapter[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, ChronicleChapter>();
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Partial<ChronicleChapter>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!id) continue;
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    const createdAt = str(rec.createdAt);
    const updatedAt = str(rec.updatedAt) || createdAt;
    byId.set(id, {
      id,
      clubScope: normalizeBackupChronicleClubScope(rec.clubScope),
      title: str(rec.title),
      kicker: str(rec.kicker),
      pullQuote: str(rec.pullQuote),
      body: str(rec.body),
      startDate: str(rec.startDate),
      endDate: str(rec.endDate),
      sortOrder:
        typeof rec.sortOrder === 'number' && Number.isFinite(rec.sortOrder) ? rec.sortOrder : index,
      createdAt,
      updatedAt,
    });
  }
  return Array.from(byId.values()).sort(
    (a, b) =>
      a.clubScope.localeCompare(b.clubScope) ||
      a.sortOrder - b.sortOrder ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

async function readSaveCacheListForBackup<T>(
  read: (mod: typeof import('./saveCache')) => Promise<T[]>,
  label: string,
): Promise<T[]> {
  try {
    return await read(await import('./saveCache'));
  } catch (err) {
    console.warn(`Failed to read ${label} for backup:`, err);
    return [];
  }
}

export type BackupImportErrorCode =
  | 'file_read_error'
  | 'empty_file'
  | 'invalid_json'
  | 'invalid_schema'
  | 'storage_write_failed'
  | 'runtime_load_failed';

export interface ParsedFmStateBackup {
  state: FmHubPersistedState;
  trackedScoutTargets: RecruitmentTarget[];
  saveHistory: SaveHistoryPoint[];
  chronicleChapters?: ChronicleChapter[];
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
  chronicleChapters?: ChronicleChapter[];
  companionStores?: CompanionStoresBackup;
  persisted: boolean;
  committedRevision?: number;
  error?: 'storage_write_failed';
}

function makeFailedCommitResult(backup: ParsedFmStateBackup): CommitFmStateBackupResult {
  return {
    ok: false,
    state: backup.state,
    trackedScoutTargets: backup.trackedScoutTargets,
    saveHistory: backup.saveHistory,
    chronicleChapters: normalizeChronicleChapters(backup.chronicleChapters),
    companionStores: backup.companionStores,
    persisted: false,
    error: 'storage_write_failed',
  };
}

function rollbackLocalStorageKeys(
  storage: StorageLike | null,
  entries: ReadonlyArray<{ key: string; previousValue: string | null }>,
): void {
  if (!storage) return;
  // Phase 1: remove newly created keys and clear mutated keys first so tight
  // localStorage quota is freed before writing previous values back, without
  // deleting keys whose current value already matches their pre-restore value.
  const keysToRestore: Array<{ key: string; previousValue: string }> = [];
  for (const { key, previousValue } of entries) {
    let currentValue: string | null | undefined;
    try {
      currentValue = storage.getItem(key);
    } catch {
      currentValue = undefined;
    }
    if (currentValue === previousValue) continue;
    if (currentValue !== null) {
      try {
        storage.removeItem(key);
      } catch (err) {
        console.warn(`Failed to clear localStorage key "${key}" during rollback:`, err);
      }
    }
    if (previousValue !== null) {
      keysToRestore.push({ key, previousValue });
    }
  }
  // Phase 2: restore prior values after freeing space occupied by incoming data.
  for (const { key, previousValue } of keysToRestore) {
    try {
      storage.setItem(key, previousValue);
    } catch (err) {
      console.warn(`Failed to roll back localStorage key "${key}":`, err);
    }
  }
}

export function buildFmStateBackupJson(
  state: FmHubPersistedState,
  extras: {
    trackedScoutTargets?: RecruitmentTarget[];
    saveHistory?: SaveHistoryPoint[];
    chronicleChapters?: ChronicleChapter[];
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
      chronicleChapters: Array.isArray(extras.chronicleChapters)
        ? normalizeChronicleChapters(extras.chronicleChapters)
        : [],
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
 * tracked targets, save history, Save Chronicle chapters, and all companion
 * stores so a clean-profile restore brings back the same campaign.
 */
export async function exportFmStateBackupJson(): Promise<string | null> {
  const storage = resolvePersistentBrowserStorage();
  const local = loadPersistedFmState();
  let indexedDb: FmHubPersistedState | null = null;
  try {
    indexedDb = await loadPersistedFmStateFromIndexedDb();
  } catch {
    indexedDb = null;
  }
  const state = !local
    ? indexedDb
    : !indexedDb
      ? local
      : isIndexedDbSnapshotNewer(indexedDb, local)
        ? indexedDb
        : local;

  const [saveHistory, chronicleChapters] = await Promise.all([
    readSaveCacheListForBackup((m) => m.listSaveHistoryPoints(), 'save history'),
    readSaveCacheListForBackup((m) => m.listAllChronicleChapters(), 'chronicle chapters'),
  ]);
  const trackedScoutTargets = loadTrackedScoutTargets(storage);
  const companionStores = readCompanionStoresForBackup(storage);

  if (!state) {
    const hasSecondaryData =
      trackedScoutTargets.length > 0 ||
      Object.keys(companionStores).length > 0 ||
      saveHistory.length > 0 ||
      chronicleChapters.length > 0;
    if (!hasSecondaryData) return null;
  }

  const stateToExport: FmHubPersistedState = state ?? {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: new Date().toISOString(),
    saveDate: '',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    players: [],
    matches: [],
    hydratedFmSave: null,
  };

  return buildFmStateBackupJson(stateToExport, {
    trackedScoutTargets,
    saveHistory,
    chronicleChapters,
    companionStores,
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
  const chronicleChapters = normalizeChronicleChapters(obj.chronicleChapters);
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
      chronicleChapters,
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
  const storage = resolvePersistentBrowserStorage();
  const hasLocalStorageExtras =
    backup.trackedScoutTargets.length > 0 ||
    (backup.companionStores !== undefined && Object.keys(backup.companionStores).length > 0);
  if (!storage && hasLocalStorageExtras) {
    return makeFailedCommitResult(backup);
  }

  const normalizedChapters = normalizeChronicleChapters(backup.chronicleChapters);
  const allCompanionStoreIds: CrossTabStoreId[] = COMPANION_STORE_REGISTRY.map((entry) => entry.id);
  let previousCoreLocalRaw: string | null = null;
  let previousCoreMetaRaw: string | null = null;
  let previousTrackedRaw: string | null = null;
  let previousCoreRevision = 0;
  let previousCoreSyncedAt: string | null = null;
  const previousCompanionRaw = new Map<string, string | null>();

  if (storage) {
    try {
      previousCoreLocalRaw = storage.getItem(FM27_STORAGE_KEY);
      previousCoreMetaRaw = storage.getItem(FM27_STORAGE_META_KEY);
      previousTrackedRaw = storage.getItem(FM27_TRACKED_TARGETS_KEY);
      const previousCoreMeta = readStoredCampaignRevision(storage);
      previousCoreRevision = previousCoreMeta.revision;
      previousCoreSyncedAt = previousCoreMeta.syncedAt;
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

  if (previousCoreRevision === 0 && previousCoreIdb) {
    const idbRev = previousCoreIdb.syncRevision;
    if (typeof idbRev === 'number' && Number.isInteger(idbRev) && idbRev > 0) {
      previousCoreRevision = idbRev;
    }
    if (!previousCoreSyncedAt && typeof previousCoreIdb.lastSyncedAt === 'string') {
      previousCoreSyncedAt = previousCoreIdb.lastSyncedAt;
    }
  }

  const coreRollbackEntries = (): Array<{ key: string; previousValue: string | null }> => [
    { key: FM27_STORAGE_KEY, previousValue: previousCoreLocalRaw },
    { key: FM27_STORAGE_META_KEY, previousValue: previousCoreMetaRaw },
  ];

  const companionRollbackEntries = (): Array<{ key: string; previousValue: string | null }> =>
    COMPANION_STORE_REGISTRY.map((entry) => ({
      key: entry.storageKey,
      previousValue: previousCompanionRaw.get(entry.storageKey) ?? null,
    }));

  const rollbackCoreIdb = async (): Promise<void> => {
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

  const publishRollbackInvalidations = (mutatedStores: ReadonlyArray<CrossTabStoreId>): void => {
    for (const storeId of mutatedStores) {
      if (storeId === 'campaign') {
        if (previousCoreLocalRaw === null && previousCoreIdb === null) {
          publishCrossTabUpdate('campaign', { revision: 0, action: 'clear' });
        } else {
          publishCrossTabUpdate('campaign', {
            revision: previousCoreRevision,
            syncedAt: previousCoreSyncedAt ?? undefined,
            action: 'rollback',
          });
        }
      } else {
        publishCrossTabUpdate(storeId);
      }
    }
  };

  const failWithRollback = async (
    entries: ReadonlyArray<{ key: string; previousValue: string | null }>,
    mutatedStores: ReadonlyArray<CrossTabStoreId>,
  ): Promise<CommitFmStateBackupResult> => {
    rollbackLocalStorageKeys(storage, entries);
    await rollbackCoreIdb();
    notifySameTabCompanionStores(storage, mutatedStores);
    publishRollbackInvalidations(mutatedStores);
    return makeFailedCommitResult(backup);
  };

  let persisted = false;
  try {
    persisted = await savePersistedFmState(backup.state, { force: true, silentCrossTab: true });
  } catch (err) {
    console.warn('Failed to persist core state during backup restore:', err);
    persisted = false;
  }
  if (!persisted) {
    return failWithRollback(coreRollbackEntries(), ['campaign']);
  }

  const coreAndTrackedEntries = () => [
    ...coreRollbackEntries(),
    { key: FM27_TRACKED_TARGETS_KEY, previousValue: previousTrackedRaw },
  ];

  if (storage) {
    const trackedOk = saveTrackedScoutTargets(backup.trackedScoutTargets, storage, {
      silentCrossTab: true,
    });
    if (!trackedOk) {
      return failWithRollback(coreAndTrackedEntries(), ['campaign', 'trackedTargets']);
    }

    const companionOk = replaceCompanionStores(backup.companionStores, storage, {
      silentCrossTab: true,
      silentSameTab: true,
    });
    if (!companionOk) {
      return failWithRollback(
        [...coreAndTrackedEntries(), ...companionRollbackEntries()],
        ['campaign', 'trackedTargets', ...allCompanionStoreIds],
      );
    }
  }

  let idbExtrasOk = false;
  try {
    const { replaceSaveHistoryAndChronicleChapters } = await import('./saveCache');
    idbExtrasOk = await replaceSaveHistoryAndChronicleChapters(
      backup.saveHistory,
      normalizedChapters,
      { silentCrossTab: true },
    );
  } catch (err) {
    console.warn('Failed to restore save history and chronicle chapters from backup:', err);
    idbExtrasOk = false;
  }

  if (!idbExtrasOk) {
    return failWithRollback(
      [...coreAndTrackedEntries(), ...companionRollbackEntries()],
      storage
        ? [
            'campaign',
            'trackedTargets',
            ...allCompanionStoreIds,
            'snapshotHistory',
            'chronicleChapters',
          ]
        : ['campaign', 'snapshotHistory', 'chronicleChapters'],
    );
  }

  notifySameTabCompanionStores(storage);
  const committedMeta = await readLatestStoredCampaignRevision(storage);
  publishCrossTabUpdate(
    'campaign',
    committedMeta.revision > 0
      ? { revision: committedMeta.revision, syncedAt: committedMeta.syncedAt ?? undefined }
      : undefined,
  );
  for (const storeId of [
    'trackedTargets',
    ...allCompanionStoreIds,
    'snapshotHistory',
    'chronicleChapters',
  ] as const) {
    publishCrossTabUpdate(storeId);
  }

  return {
    ok: true,
    state: backup.state,
    trackedScoutTargets: backup.trackedScoutTargets,
    saveHistory: backup.saveHistory,
    chronicleChapters: normalizedChapters,
    companionStores: backup.companionStores,
    persisted: true,
    ...(committedMeta.revision > 0 ? { committedRevision: committedMeta.revision } : {}),
  };
}
