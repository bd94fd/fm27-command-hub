/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ChangeEvent } from 'react';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  FM27_STORAGE_KEY,
  loadPersistedFmState,
  loadPersistedFmStateFromIndexedDb,
  loadTrackedScoutTargets,
  type FmHubPersistedState,
} from '../services/fmStorage';
import {
  buildFmStateBackupJson,
  commitFmStateBackup,
  exportFmStateBackupJson,
  parseFmStateBackupJson,
  type BackupImportErrorCode,
  type CommitFmStateBackupResult,
  type ParsedFmStateBackup,
} from '../services/fmBackup';
import {
  readCompanionStoresForBackup,
  readCurrentCompanionStoresSummary,
  summarizeCompanionStores,
  type CompanionStoresBackup,
  type CompanionStoresSummary,
} from '../services/companionStores';
import { resolvePersistentBrowserStorage } from '../utils/browserStorage';
import { emitFeedback } from '../utils/feedbackBus';
import { hasPersistableContent, isIndexedDbSnapshotNewer } from '../utils/persistedStateRecency';
import { captureEvent, captureException } from '../utils/telemetry';
import type { PersistableSnapshot } from './useSavePersistence';

export type { BackupImportErrorCode, CommitFmStateBackupResult, ParsedFmStateBackup };

export function backupFileName(saveDate: string): string {
  const trimmed = saveDate.trim();
  return trimmed ? `fm27-hub-backup-${trimmed.replace(/\//g, '-')}.json` : 'fm27-hub-backup.json';
}

export function resolveBackupSaveDate(json: string, fallbackSaveDate: string): string {
  try {
    const parsed = JSON.parse(json) as { saveDate?: unknown } | null;
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      typeof parsed.saveDate === 'string' &&
      parsed.saveDate.trim().length > 0
    ) {
      return parsed.saveDate.trim();
    }
  } catch {
    // Fall back to the provided saveDate if json is not parseable.
  }
  return fallbackSaveDate;
}

export function downloadBackupJsonFile(json: string, fileName: string): boolean {
  try {
    if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return false;
    }
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Revoking immediately can cancel the download in Safari, so give it a beat.
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  } catch {
    return false;
  }
}

export interface BackupComparisonSummary {
  clubName: string;
  saveDate: string;
  playerCount: number;
  matchCount: number;
  trackedTargetsCount: number;
  saveHistoryCount: number;
  chronicleChaptersCount?: number;
  companionSummary?: CompanionStoresSummary;
  backupFormatVersion?: number;
}

export interface PendingBackupRestore {
  backup: ParsedFmStateBackup;
  currentSummary: BackupComparisonSummary;
  incomingSummary: BackupComparisonSummary;
  replacesSavedDeviceCampaign?: boolean;
}

export function buildBackupComparisonSummary(input: {
  clubName?: string | null;
  saveDate?: string | null;
  playerCount: number;
  matchCount: number;
  trackedTargetsCount: number;
  saveHistoryCount: number;
  chronicleChaptersCount?: number;
  companionSummary?: CompanionStoresSummary;
  backupFormatVersion?: number;
  fallbackClubName?: string;
}): BackupComparisonSummary {
  const normalizedClub =
    typeof input.clubName === 'string' && input.clubName.trim().length > 0
      ? input.clubName.trim()
      : (input.fallbackClubName ?? 'Current Campaign');
  const normalizedDate =
    typeof input.saveDate === 'string' && input.saveDate.trim().length > 0
      ? input.saveDate.trim()
      : '--';
  return {
    clubName: normalizedClub,
    saveDate: normalizedDate,
    playerCount: input.playerCount,
    matchCount: input.matchCount,
    trackedTargetsCount: input.trackedTargetsCount,
    saveHistoryCount: input.saveHistoryCount,
    ...(input.chronicleChaptersCount !== undefined
      ? { chronicleChaptersCount: input.chronicleChaptersCount }
      : {}),
    ...(input.companionSummary !== undefined ? { companionSummary: input.companionSummary } : {}),
    ...(input.backupFormatVersion !== undefined
      ? { backupFormatVersion: input.backupFormatVersion }
      : {}),
  };
}

export interface BackupTransferOptions {
  snapshot: PersistableSnapshot;
  clubName?: string;
  isDemoMode?: boolean;
  trackedTargets?: RecruitmentTarget[];
  trackedTargetsCount?: number;
  pauseAutosave: () => void;
  cancelPendingRestore: () => void;
  resumeAutosave: () => void;
  onImport: (result: CommitFmStateBackupResult) => void;
  onExported: () => void;
  onImportFailed: (reason: BackupImportErrorCode) => void;
}

export interface BackupExportOptions {
  allowPersistedInDemo?: boolean;
}

export interface BackupTransfer {
  isExporting: boolean;
  isImporting: boolean;
  pendingRestore: PendingBackupRestore | null;
  exportBackup: (options?: BackupExportOptions) => Promise<void>;
  importBackup: (event: ChangeEvent<HTMLInputElement>) => void;
  importBackupFile: (file: File) => void;
  confirmPendingRestore: () => Promise<void>;
  cancelPendingRestore: () => void;
}

export interface BackupExportDeps {
  isDemoMode?: boolean;
  allowPersistedExportInDemoMode?: boolean;
  trackedTargets?: RecruitmentTarget[];
  exportStoredJson?: () => Promise<string | null>;
  loadSaveHistory?: () => Promise<
    Awaited<ReturnType<typeof import('../services/saveCache').listSaveHistoryPoints>>
  >;
  loadChronicleChapters?: () => Promise<
    Awaited<ReturnType<typeof import('../services/saveCache').listAllChronicleChapters>>
  >;
  buildJson?: typeof buildFmStateBackupJson;
  loadTrackedTargets?: typeof loadTrackedScoutTargets;
  loadCompanionStores?: () => CompanionStoresBackup;
  downloadFile?: (json: string, fileName: string) => unknown;
  notifyFeedback?: typeof emitFeedback;
  captureEvent?: typeof captureEvent;
  captureException?: typeof captureException;
}

export async function runBackupExport(
  current: PersistableSnapshot,
  onExported: () => void,
  deps: BackupExportDeps = {},
): Promise<boolean> {
  const {
    isDemoMode = false,
    allowPersistedExportInDemoMode = false,
    trackedTargets,
    exportStoredJson = exportFmStateBackupJson,
    loadSaveHistory = () =>
      import('../services/saveCache')
        .then(({ listSaveHistoryPoints }) => listSaveHistoryPoints())
        .catch(() => []),
    loadChronicleChapters = () =>
      import('../services/saveCache')
        .then(({ listAllChronicleChapters }) => listAllChronicleChapters())
        .catch(() => []),
    buildJson,
    loadTrackedTargets = loadTrackedScoutTargets,
    loadCompanionStores,
    downloadFile = downloadBackupJsonFile,
    notifyFeedback = emitFeedback,
    captureEvent: emitEvent = captureEvent,
    captureException: reportException = captureException,
  } = deps;

  if (isDemoMode && !allowPersistedExportInDemoMode) {
    notifyFeedback({
      text: 'Demo Mode uses sample club data and cannot be backed up. Import your own save to export a backup.',
      tone: 'info',
    });
    return false;
  }

  try {
    let json: string | null = null;
    const useInMemoryCurrent = !isDemoMode && hasPersistableContent(current);
    if (useInMemoryCurrent) {
      const [saveHistory, chronicleChapters] = await Promise.all([
        Promise.resolve()
          .then(() => loadSaveHistory())
          .catch(() => []),
        Promise.resolve()
          .then(() => loadChronicleChapters())
          .catch(() => []),
      ]);
      const build = buildJson ?? buildFmStateBackupJson;
      const readCompanion = loadCompanionStores ?? readCompanionStoresForBackup;
      let resolvedTrackedTargets: RecruitmentTarget[];
      if (trackedTargets !== undefined) {
        resolvedTrackedTargets = trackedTargets;
      } else {
        try {
          resolvedTrackedTargets = loadTrackedTargets();
        } catch {
          resolvedTrackedTargets = [];
        }
      }
      let companionStores: CompanionStoresBackup;
      try {
        companionStores = readCompanion();
      } catch {
        companionStores = {};
      }
      json = build(
        { version: 1, lastSyncedAt: new Date().toISOString(), ...current },
        {
          trackedScoutTargets: resolvedTrackedTargets,
          saveHistory,
          chronicleChapters,
          companionStores,
        },
      );
    } else {
      json = await exportStoredJson();
    }
    const usedInMemoryDefaultBuild = useInMemoryCurrent && !buildJson;
    if (!json) {
      notifyFeedback({ text: 'No loaded save data to back up yet', tone: 'info' });
      return false;
    }
    const exportSaveDate = usedInMemoryDefaultBuild
      ? current.saveDate.trim() || current.saveDate
      : resolveBackupSaveDate(json, isDemoMode ? '' : current.saveDate);
    const downloaded = await downloadFile(json, backupFileName(exportSaveDate));
    if (downloaded === false) {
      emitEvent('campaign_backup_export_failed', { reason: 'download_failed' });
      reportException(new Error('Campaign backup download failed'), {
        scope: 'backup.export',
        stage: 'download_failed',
      });
      notifyFeedback({
        text: 'Could not export campaign backup. Please try again.',
        tone: 'error',
      });
      return false;
    }
    onExported();
    return true;
  } catch (err) {
    console.warn('Failed to export FM27 backup:', err);
    emitEvent('campaign_backup_export_failed', { reason: 'export_error' });
    reportException(err, {
      scope: 'backup.export',
      stage: 'export_error',
    });
    notifyFeedback({
      text: 'Could not export campaign backup. Please try again.',
      tone: 'error',
    });
    return false;
  }
}

export interface BackupFileReaderLike {
  onload:
    | ((event: { target: { result?: string | ArrayBuffer | null } | null }) => void | Promise<void>)
    | null;
  onerror: ((event: unknown) => void) | null;
  readAsText: (file: Blob) => void;
}

export interface BackupImportDeps {
  createReader?: () => BackupFileReaderLike;
  parseJson?: typeof parseFmStateBackupJson;
  commitBackup?: typeof commitFmStateBackup;
  scheduleResume?: (fn: () => void) => void;
}

export interface BackupCommitGuards {
  pauseAutosave: () => void;
  cancelPendingRestore: () => void;
  resumeAutosave: () => void;
}

export async function commitBackupWithGuards(
  backup: ParsedFmStateBackup,
  guards: BackupCommitGuards,
  onImport: (result: CommitFmStateBackupResult) => void,
  deps: Pick<BackupImportDeps, 'commitBackup' | 'scheduleResume'> & {
    onImportFailed?: (reason: BackupImportErrorCode) => void;
  } = {},
): Promise<CommitFmStateBackupResult> {
  const {
    commitBackup = commitFmStateBackup,
    scheduleResume = (fn) => {
      globalThis.setTimeout(fn, 0);
    },
    onImportFailed,
  } = deps;

  guards.pauseAutosave();
  guards.cancelPendingRestore();
  try {
    const result = await commitBackup(backup);
    if (result.ok && result.persisted) {
      onImport(result);
    } else {
      onImportFailed?.(result.error ?? 'storage_write_failed');
    }
    return result;
  } finally {
    scheduleResume(guards.resumeAutosave);
  }
}

export function readBackupFileText(
  file: Blob,
  createReader: () => BackupFileReaderLike = () =>
    new FileReader() as unknown as BackupFileReaderLike,
): Promise<{ ok: true; text: string } | { ok: false; reason: 'file_read_error' | 'empty_file' }> {
  return new Promise((resolve) => {
    const reader = createReader();
    reader.onerror = () => {
      resolve({ ok: false, reason: 'file_read_error' });
    };
    reader.onload = (loadEvent) => {
      const raw = loadEvent.target?.result;
      const text = typeof raw === 'string' ? raw : '';
      if (!text.trim()) {
        resolve({ ok: false, reason: 'empty_file' });
        return;
      }
      resolve({ ok: true, text });
    };
    try {
      reader.readAsText(file);
    } catch {
      resolve({ ok: false, reason: 'file_read_error' });
    }
  });
}

export interface PersistentCampaignProbeDeps {
  resolvePersistentStorage?: typeof resolvePersistentBrowserStorage;
  loadPersistedState?: typeof loadPersistedFmState;
  loadPersistedStateFromIndexedDb?: typeof loadPersistedFmStateFromIndexedDb;
  loadTrackedTargets?: typeof loadTrackedScoutTargets;
  readCompanionStores?: typeof readCompanionStoresForBackup;
  getSaveCacheRecordCounts?: () => Promise<
    Awaited<ReturnType<typeof import('../services/saveCache').getSaveCacheRecordCounts>>
  >;
}

export interface PersistentCampaignProbeResult {
  hasPersistedCampaign: boolean;
  snapshot: FmHubPersistedState | null;
  trackedTargetsCount: number;
  companionSummary: CompanionStoresSummary;
  saveHistoryCount: number;
  chronicleChaptersCount: number;
}

const EMPTY_PERSISTABLE_SNAPSHOT: PersistableSnapshot = {
  saveDate: '',
  nextFixture: '',
  leagueStandingSub: '',
  wageSpend: '',
  balance: '',
  players: [],
  matches: [],
  hydratedFmSave: null,
};

/**
 * Inspects real persistent browser storage (localStorage + IndexedDB) while
 * Demo Mode is active so returning users are prompted before overwriting their
 * saved campaign on this device. Propagates read errors so callers fail closed.
 */
export async function probePersistentCampaign(
  deps: PersistentCampaignProbeDeps = {},
): Promise<PersistentCampaignProbeResult> {
  const resolveStorage = deps.resolvePersistentStorage ?? resolvePersistentBrowserStorage;
  const loadLocalState = deps.loadPersistedState ?? loadPersistedFmState;
  const loadIdbState = deps.loadPersistedStateFromIndexedDb ?? loadPersistedFmStateFromIndexedDb;
  const loadTracked = deps.loadTrackedTargets ?? loadTrackedScoutTargets;
  const readCompanion = deps.readCompanionStores ?? readCompanionStoresForBackup;
  const loadRecordCounts =
    deps.getSaveCacheRecordCounts ??
    (() => import('../services/saveCache').then((m) => m.getSaveCacheRecordCounts()));

  const storage = resolveStorage();
  if (storage) {
    // Fail closed if persistent localStorage throws on read (e.g. blocked storage).
    storage.getItem(FM27_STORAGE_KEY);
  }

  const [indexedDbState, recordCounts] = await Promise.all([loadIdbState(), loadRecordCounts()]);
  const localState = loadLocalState();
  const snapshot = !localState
    ? indexedDbState
    : !indexedDbState
      ? localState
      : isIndexedDbSnapshotNewer(indexedDbState, localState)
        ? indexedDbState
        : localState;

  const trackedTargets = loadTracked(storage);
  const companionStores = readCompanion(storage);
  const companionSummary = summarizeCompanionStores(companionStores)!;
  const hasCompanionEntries = Object.keys(companionStores).length > 0;
  const saveHistoryCount = recordCounts.saveHistoryCount;
  const chronicleChaptersCount = recordCounts.chronicleChaptersCount;

  const hasPersistedCampaign =
    snapshot !== null ||
    trackedTargets.length > 0 ||
    hasCompanionEntries ||
    saveHistoryCount > 0 ||
    chronicleChaptersCount > 0;

  return {
    hasPersistedCampaign,
    snapshot,
    trackedTargetsCount: trackedTargets.length,
    companionSummary,
    saveHistoryCount,
    chronicleChaptersCount,
  };
}

export async function runBackupImportFile(
  file: Blob,
  callbacks: {
    hasActiveCampaign?: boolean;
    resolveHasActiveCampaign?: () => boolean | Promise<boolean>;
    pauseAutosave?: () => void;
    cancelPendingRestore?: () => void;
    resumeAutosave?: () => void;
    onNeedsConfirmation?: (backup: ParsedFmStateBackup) => void | Promise<void>;
    onImport: (result: CommitFmStateBackupResult) => void;
    onImportFailed: (reason: BackupImportErrorCode) => void;
  },
  deps: BackupImportDeps = {},
): Promise<void> {
  const {
    createReader = () => new FileReader() as unknown as BackupFileReaderLike,
    parseJson,
    commitBackup,
    scheduleResume,
  } = deps;

  const readResult = await readBackupFileText(file, createReader);
  if (!readResult.ok) {
    callbacks.onImportFailed(readResult.reason);
    return;
  }

  const parse: typeof parseFmStateBackupJson = parseJson ?? parseFmStateBackupJson;
  let parsed: ReturnType<typeof parseFmStateBackupJson>;
  try {
    parsed = parse(readResult.text);
  } catch (err) {
    console.warn('Failed to parse FM27 backup:', err);
    callbacks.onImportFailed('invalid_json');
    return;
  }

  if (!parsed.ok) {
    callbacks.onImportFailed(parsed.error);
    return;
  }

  let needsConfirmation = Boolean(callbacks.hasActiveCampaign);
  if (callbacks.resolveHasActiveCampaign) {
    try {
      needsConfirmation = await callbacks.resolveHasActiveCampaign();
    } catch (err) {
      console.warn('Failed to inspect persistent storage before FM27 backup restore:', err);
      callbacks.onImportFailed('storage_write_failed');
      return;
    }
  }

  if (needsConfirmation && callbacks.onNeedsConfirmation) {
    try {
      await callbacks.onNeedsConfirmation(parsed.backup);
    } catch (err) {
      console.warn('Failed to stage FM27 backup restore confirmation:', err);
      callbacks.onImportFailed('runtime_load_failed');
    }
    return;
  }

  try {
    await commitBackupWithGuards(
      parsed.backup,
      {
        pauseAutosave: callbacks.pauseAutosave ?? (() => {}),
        cancelPendingRestore: callbacks.cancelPendingRestore ?? (() => {}),
        resumeAutosave: callbacks.resumeAutosave ?? (() => {}),
      },
      callbacks.onImport,
      { commitBackup, scheduleResume, onImportFailed: callbacks.onImportFailed },
    );
  } catch (err) {
    console.warn('Failed to commit FM27 backup:', err);
    callbacks.onImportFailed('storage_write_failed');
  }
}

export function createGuardedAsyncRunner(
  onBusyChange: (busy: boolean) => void,
): <T>(task: () => Promise<T>) => Promise<T | undefined> {
  let active = false;
  return async <T>(task: () => Promise<T>): Promise<T | undefined> => {
    if (active) return undefined;
    active = true;
    onBusyChange(true);
    try {
      return await task();
    } finally {
      active = false;
      onBusyChange(false);
    }
  };
}

export interface StagePendingBackupRestoreDeps {
  getSaveCacheRecordCounts?: () => Promise<
    Awaited<ReturnType<typeof import('../services/saveCache').getSaveCacheRecordCounts>>
  >;
  listSaveHistoryPoints?: () => Promise<
    Awaited<ReturnType<typeof import('../services/saveCache').listSaveHistoryPoints>>
  >;
  listAllChronicleChapters?: () => Promise<
    Awaited<ReturnType<typeof import('../services/saveCache').listAllChronicleChapters>>
  >;
  readCurrentCompanionStoresSummary?: () => CompanionStoresSummary;
  summarizeCompanionStores?: (
    stores: CompanionStoresBackup | undefined,
  ) => CompanionStoresSummary | undefined;
}

export async function stagePendingBackupRestore(
  backup: ParsedFmStateBackup,
  current: PersistableSnapshot,
  options: {
    clubName?: string;
    trackedTargetsCount?: number;
    fallbackClubName?: string;
    replacesSavedDeviceCampaign?: boolean;
  } = {},
  deps: StagePendingBackupRestoreDeps = {},
): Promise<PendingBackupRestore> {
  const needsDefaultCounts =
    Boolean(deps.getSaveCacheRecordCounts) ||
    !deps.listSaveHistoryPoints ||
    !deps.listAllChronicleChapters;

  const [defaultCounts, overrideHistoryCount, overrideChronicleCount] = await Promise.all([
    needsDefaultCounts
      ? (
          deps.getSaveCacheRecordCounts ??
          (() => import('../services/saveCache').then((m) => m.getSaveCacheRecordCounts()))
        )().catch(() => ({ saveHistoryCount: 0, chronicleChaptersCount: 0 }))
      : Promise.resolve({ saveHistoryCount: 0, chronicleChaptersCount: 0 }),
    deps.listSaveHistoryPoints
      ? deps
          .listSaveHistoryPoints()
          .then((points) => points.length)
          .catch(() => 0)
      : Promise.resolve(null),
    deps.listAllChronicleChapters
      ? deps
          .listAllChronicleChapters()
          .then((chapters) => chapters.length)
          .catch(() => 0)
      : Promise.resolve(null),
  ]);

  const currentHistoryCount = overrideHistoryCount ?? defaultCounts.saveHistoryCount;
  const currentChronicleCount = overrideChronicleCount ?? defaultCounts.chronicleChaptersCount;

  const readCurrentSummary =
    deps.readCurrentCompanionStoresSummary ?? readCurrentCompanionStoresSummary;
  const summarizeIncoming = deps.summarizeCompanionStores ?? summarizeCompanionStores;

  const currentSummary = buildBackupComparisonSummary({
    clubName:
      options.clubName ||
      current.hydratedFmSave?.decodedPayload?.meta?.clubName ||
      current.clubName,
    saveDate: current.saveDate,
    playerCount: current.players.length,
    matchCount: current.matches.length,
    trackedTargetsCount: options.trackedTargetsCount ?? 0,
    saveHistoryCount: currentHistoryCount,
    chronicleChaptersCount: currentChronicleCount,
    companionSummary: readCurrentSummary(),
    fallbackClubName: options.fallbackClubName ?? 'Current Campaign',
  });

  const incomingSummary = buildBackupComparisonSummary({
    clubName: backup.state.hydratedFmSave?.decodedPayload?.meta?.clubName || backup.state.clubName,
    saveDate: backup.state.saveDate,
    playerCount: backup.state.players.length,
    matchCount: backup.state.matches.length,
    trackedTargetsCount: backup.trackedScoutTargets.length,
    saveHistoryCount: backup.saveHistory.length,
    chronicleChaptersCount: backup.chronicleChapters?.length ?? 0,
    companionSummary: summarizeIncoming(backup.companionStores),
    backupFormatVersion: backup.backupFormatVersion,
    fallbackClubName: 'Incoming Backup',
  });

  return {
    backup,
    currentSummary,
    incomingSummary,
    ...(options.replacesSavedDeviceCampaign ? { replacesSavedDeviceCampaign: true } : {}),
  };
}

export interface ConfirmPendingBackupRestoreDeps {
  commitBackup?: typeof commitFmStateBackup;
  scheduleResume?: (fn: () => void) => void;
  captureEvent?: typeof captureEvent;
  captureException?: typeof captureException;
}

export async function confirmPendingBackupRestore(
  activePending: PendingBackupRestore | null,
  guards: BackupCommitGuards,
  callbacks: {
    clearPendingRestore: () => void;
    onImport: (result: CommitFmStateBackupResult) => void;
    onImportFailed: (reason: BackupImportErrorCode) => void;
  },
  deps: ConfirmPendingBackupRestoreDeps = {},
): Promise<void> {
  if (!activePending) return;
  const emitEvent = deps.captureEvent ?? captureEvent;
  const reportException = deps.captureException ?? captureException;
  try {
    await commitBackupWithGuards(
      activePending.backup,
      guards,
      (result) => {
        callbacks.clearPendingRestore();
        callbacks.onImport(result);
      },
      {
        commitBackup: deps.commitBackup,
        scheduleResume: deps.scheduleResume,
        onImportFailed: (reason) => {
          callbacks.clearPendingRestore();
          emitEvent('campaign_backup_restore_failed', { reason });
          reportException(new Error(`Campaign backup restore failed: ${reason}`), {
            scope: 'backup.restore',
            stage: reason,
          });
          callbacks.onImportFailed(reason);
        },
      },
    );
  } catch (err) {
    console.warn('Failed to confirm FM27 backup restore:', err);
    callbacks.clearPendingRestore();
    emitEvent('campaign_backup_restore_failed', { reason: 'storage_write_failed' });
    reportException(err, {
      scope: 'backup.restore',
      stage: 'storage_write_failed',
    });
    callbacks.onImportFailed('storage_write_failed');
  }
}

export interface BackupTransferControllerState {
  snapshot: PersistableSnapshot;
  clubName?: string;
  isDemoMode?: boolean;
  trackedTargets?: RecruitmentTarget[];
  trackedTargetsCount: number;
  pauseAutosave: () => void;
  cancelPendingRestore: () => void;
  resumeAutosave: () => void;
  onImport: (result: CommitFmStateBackupResult) => void;
  onExported: () => void;
  onImportFailed: (reason: BackupImportErrorCode) => void;
  pendingRestore: PendingBackupRestore | null;
}

export interface BackupTransferControllerDeps {
  exportDeps?: BackupExportDeps;
  importDeps?: BackupImportDeps;
  probeDeps?: PersistentCampaignProbeDeps;
  stageDeps?: StagePendingBackupRestoreDeps;
  confirmDeps?: ConfirmPendingBackupRestoreDeps;
  captureEvent?: typeof captureEvent;
  captureException?: typeof captureException;
}

export function createBackupTransferController(
  depsRef: { current: BackupTransferControllerState },
  callbacks: {
    setIsExporting: (busy: boolean) => void;
    setIsImporting: (busy: boolean) => void;
    setPendingRestore: (next: PendingBackupRestore | null) => void;
  },
  deps: BackupTransferControllerDeps = {},
): Pick<
  BackupTransfer,
  | 'exportBackup'
  | 'importBackup'
  | 'importBackupFile'
  | 'confirmPendingRestore'
  | 'cancelPendingRestore'
> {
  const runGuardedExport = createGuardedAsyncRunner(callbacks.setIsExporting);
  const runGuardedImport = createGuardedAsyncRunner(callbacks.setIsImporting);
  const emitEvent = deps.captureEvent ?? captureEvent;
  const reportException = deps.captureException ?? captureException;

  const exportBackup = async (options?: BackupExportOptions) => {
    await runGuardedExport(async () => {
      const d = depsRef.current;
      await runBackupExport(d.snapshot, d.onExported, {
        ...deps.exportDeps,
        isDemoMode: deps.exportDeps?.isDemoMode ?? d.isDemoMode,
        allowPersistedExportInDemoMode:
          options?.allowPersistedInDemo ?? deps.exportDeps?.allowPersistedExportInDemoMode,
        trackedTargets: deps.exportDeps?.trackedTargets ?? d.trackedTargets,
      });
    });
  };

  const importBackupFile = (file: File) => {
    void runGuardedImport(async () => {
      const d = depsRef.current;
      let probeResult: PersistentCampaignProbeResult | null = null;
      await runBackupImportFile(
        file,
        {
          hasActiveCampaign: !d.isDemoMode && hasPersistableContent(d.snapshot),
          resolveHasActiveCampaign:
            d.isDemoMode || !hasPersistableContent(d.snapshot)
              ? async () => {
                  probeResult = await probePersistentCampaign(deps.probeDeps);
                  return probeResult.hasPersistedCampaign;
                }
              : undefined,
          pauseAutosave: d.pauseAutosave,
          cancelPendingRestore: d.cancelPendingRestore,
          resumeAutosave: d.resumeAutosave,
          onNeedsConfirmation: async (backup) => {
            if (probeResult) {
              const probe = probeResult;
              const probedSnapshot = probe.snapshot ?? EMPTY_PERSISTABLE_SNAPSHOT;
              callbacks.setPendingRestore(
                await stagePendingBackupRestore(
                  backup,
                  probedSnapshot,
                  {
                    clubName:
                      probe.snapshot?.hydratedFmSave?.decodedPayload?.meta?.clubName ||
                      probe.snapshot?.clubName,
                    trackedTargetsCount: probe.trackedTargetsCount,
                    fallbackClubName: d.isDemoMode
                      ? 'Saved Campaign on This Device'
                      : 'Current Campaign',
                    replacesSavedDeviceCampaign: Boolean(d.isDemoMode),
                  },
                  {
                    ...deps.stageDeps,
                    getSaveCacheRecordCounts: async () => ({
                      saveHistoryCount: probe.saveHistoryCount,
                      chronicleChaptersCount: probe.chronicleChaptersCount,
                    }),
                    listSaveHistoryPoints: undefined,
                    listAllChronicleChapters: undefined,
                    readCurrentCompanionStoresSummary: () => probe.companionSummary,
                  },
                ),
              );
              return;
            }
            callbacks.setPendingRestore(
              await stagePendingBackupRestore(
                backup,
                d.snapshot,
                { clubName: d.clubName, trackedTargetsCount: d.trackedTargetsCount },
                deps.stageDeps,
              ),
            );
          },
          onImport: d.onImport,
          onImportFailed: (reason) => {
            emitEvent('campaign_backup_restore_failed', { reason });
            reportException(new Error(`Campaign backup restore failed: ${reason}`), {
              scope: 'backup.restore',
              stage: reason,
            });
            d.onImportFailed(reason);
          },
        },
        deps.importDeps,
      );
    }).catch((err) => {
      console.warn('Unexpected FM27 backup import failure:', err);
      emitEvent('campaign_backup_restore_failed', { reason: 'runtime_load_failed' });
      reportException(err, {
        scope: 'backup.restore',
        stage: 'runtime_load_failed',
      });
      depsRef.current.onImportFailed('runtime_load_failed');
    });
  };

  const importBackup = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    importBackupFile(file);
  };

  const confirmPendingRestore = async () => {
    await runGuardedImport(async () => {
      const d = depsRef.current;
      await confirmPendingBackupRestore(
        d.pendingRestore,
        d,
        {
          clearPendingRestore: () => callbacks.setPendingRestore(null),
          onImport: d.onImport,
          onImportFailed: d.onImportFailed,
        },
        deps.confirmDeps,
      );
    });
  };

  const cancelPendingRestore = () => {
    callbacks.setPendingRestore(null);
  };

  return {
    exportBackup,
    importBackup,
    importBackupFile,
    confirmPendingRestore,
    cancelPendingRestore,
  };
}
