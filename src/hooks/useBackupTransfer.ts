/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useRef, useState, type ChangeEvent } from 'react';
import { loadTrackedScoutTargets } from '../services/fmStorage';
import type {
  BackupImportErrorCode,
  buildFmStateBackupJson,
  commitFmStateBackup,
  CommitFmStateBackupResult,
  ParsedFmStateBackup,
  parseFmStateBackupJson,
} from '../services/fmBackup';
import type { CompanionStoresBackup, CompanionStoresSummary } from '../services/companionStores';
import { emitFeedback } from '../utils/feedbackBus';
import { captureEvent } from '../utils/telemetry';
import { hasPersistableContent, type PersistableSnapshot } from './useSavePersistence';

export type { BackupImportErrorCode, CommitFmStateBackupResult, ParsedFmStateBackup };

export const BACKUP_IMPORT_ERROR_MESSAGES: Record<BackupImportErrorCode, string> = {
  file_read_error: 'Could not read the selected backup file. Please check the file and try again.',
  empty_file: 'The selected backup file is empty.',
  invalid_json: 'This file is not valid JSON. Choose an FM27 Command Hub backup file.',
  invalid_schema: 'This file does not match the FM27 Command Hub backup format.',
  storage_write_failed:
    'Could not restore campaign because browser storage is full or blocked. Your previous campaign remains intact.',
};

export function getBackupImportErrorMessage(reason: BackupImportErrorCode): string {
  return BACKUP_IMPORT_ERROR_MESSAGES[reason];
}

export function backupFileName(saveDate: string): string {
  return `fm27-hub-backup-${saveDate.replace(/\//g, '-')}.json`;
}

export interface BackupComparisonSummary {
  clubName: string;
  saveDate: string;
  playerCount: number;
  matchCount: number;
  trackedTargetsCount: number;
  saveHistoryCount: number;
  companionSummary?: CompanionStoresSummary;
  backupFormatVersion?: number;
}

export interface PendingBackupRestore {
  backup: ParsedFmStateBackup;
  currentSummary: BackupComparisonSummary;
  incomingSummary: BackupComparisonSummary;
}

export function buildBackupComparisonSummary(input: {
  clubName?: string | null;
  saveDate?: string | null;
  playerCount: number;
  matchCount: number;
  trackedTargetsCount: number;
  saveHistoryCount: number;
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
    ...(input.companionSummary !== undefined ? { companionSummary: input.companionSummary } : {}),
    ...(input.backupFormatVersion !== undefined
      ? { backupFormatVersion: input.backupFormatVersion }
      : {}),
  };
}

export interface BackupTransferOptions {
  snapshot: PersistableSnapshot;
  clubName?: string;
  trackedTargetsCount?: number;
  pauseAutosave: () => void;
  cancelPendingRestore: () => void;
  resumeAutosave: () => void;
  onImport: (result: CommitFmStateBackupResult) => void;
  onExported: () => void;
  onImportFailed: (reason: BackupImportErrorCode) => void;
}

export interface BackupTransfer {
  isExporting: boolean;
  isImporting: boolean;
  pendingRestore: PendingBackupRestore | null;
  exportBackup: () => Promise<void>;
  importBackup: (event: ChangeEvent<HTMLInputElement>) => void;
  confirmPendingRestore: () => Promise<void>;
  cancelPendingRestore: () => void;
}

export interface BackupExportDeps {
  exportStoredJson?: () => Promise<string | null>;
  loadSaveHistory?: () => Promise<
    Awaited<ReturnType<typeof import('../services/saveCache').listSaveHistoryPoints>>
  >;
  buildJson?: typeof buildFmStateBackupJson;
  loadTrackedTargets?: typeof loadTrackedScoutTargets;
  loadCompanionStores?: () => CompanionStoresBackup;
  downloadFile?: (json: string, fileName: string) => unknown;
  notifyFeedback?: typeof emitFeedback;
}

export async function runBackupExport(
  current: PersistableSnapshot,
  onExported: () => void,
  deps: BackupExportDeps = {},
): Promise<boolean> {
  const {
    exportStoredJson = () =>
      import('../services/fmBackup').then(({ exportFmStateBackupJson }) =>
        exportFmStateBackupJson(),
      ),
    loadSaveHistory = () =>
      import('../services/saveCache')
        .then(({ listSaveHistoryPoints }) => listSaveHistoryPoints())
        .catch(() => []),
    buildJson,
    loadTrackedTargets = loadTrackedScoutTargets,
    loadCompanionStores,
    downloadFile = async (json: string, fileName: string) => {
      const { downloadTextFile } = await import('../utils/reportDelivery');
      return downloadTextFile(fileName, json, 'application/json');
    },
    notifyFeedback = emitFeedback,
  } = deps;

  try {
    let json = await exportStoredJson();
    if (!json && hasPersistableContent(current)) {
      const [saveHistory, fmBackupMod, companionMod] = await Promise.all([
        loadSaveHistory(),
        buildJson ? Promise.resolve(null) : import('../services/fmBackup'),
        loadCompanionStores ? Promise.resolve(null) : import('../services/companionStores'),
      ]);
      const build = buildJson ?? fmBackupMod!.buildFmStateBackupJson;
      const readCompanion = loadCompanionStores ?? companionMod!.readCompanionStoresForBackup;
      json = build(
        { version: 1, lastSyncedAt: new Date().toISOString(), ...current },
        {
          trackedScoutTargets: loadTrackedTargets(),
          saveHistory,
          companionStores: readCompanion(),
        },
      );
    }
    if (!json) {
      notifyFeedback({ text: 'No loaded save data to back up yet', tone: 'info' });
      return false;
    }
    const downloaded = await downloadFile(json, backupFileName(current.saveDate));
    if (downloaded === false) {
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
    commitBackup = (item) =>
      import('../services/fmBackup').then(({ commitFmStateBackup }) => commitFmStateBackup(item)),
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

export async function runBackupImportFile(
  file: Blob,
  callbacks: {
    hasActiveCampaign?: boolean;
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

  const parse: typeof parseFmStateBackupJson =
    parseJson ?? (await import('../services/fmBackup')).parseFmStateBackupJson;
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

  if (callbacks.hasActiveCampaign && callbacks.onNeedsConfirmation) {
    await callbacks.onNeedsConfirmation(parsed.backup);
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

/**
 * Campaign backup out and back in. Export reads stored state first and falls
 * back to the live snapshot when a large save lives in IndexedDB alone. Import
 * parses purely in memory, prompts for confirmation when an active campaign is
 * loaded, and commits atomically with autosave paused.
 */
export function useBackupTransfer({
  snapshot,
  clubName,
  trackedTargetsCount = 0,
  pauseAutosave,
  cancelPendingRestore,
  resumeAutosave,
  onImport,
  onExported,
  onImportFailed,
}: BackupTransferOptions): BackupTransfer {
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<PendingBackupRestore | null>(null);

  const runGuardedExportRef = useRef<ReturnType<typeof createGuardedAsyncRunner> | null>(null);
  if (runGuardedExportRef.current === null) {
    runGuardedExportRef.current = createGuardedAsyncRunner(setIsExporting);
  }

  const runGuardedImportRef = useRef<ReturnType<typeof createGuardedAsyncRunner> | null>(null);
  if (runGuardedImportRef.current === null) {
    runGuardedImportRef.current = createGuardedAsyncRunner(setIsImporting);
  }

  const depsRef = useRef({
    snapshot,
    clubName,
    trackedTargetsCount,
    pauseAutosave,
    cancelPendingRestore,
    resumeAutosave,
    onImport,
    onExported,
    onImportFailed,
    pendingRestore,
  });
  depsRef.current = {
    snapshot,
    clubName,
    trackedTargetsCount,
    pauseAutosave,
    cancelPendingRestore,
    resumeAutosave,
    onImport,
    onExported,
    onImportFailed,
    pendingRestore,
  };

  const exportBackup = useCallback(async () => {
    await runGuardedExportRef.current?.(async () => {
      const { snapshot: current, onExported: notify } = depsRef.current;
      await runBackupExport(current, notify);
    });
  }, []);

  const importBackup = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    void runGuardedImportRef.current?.(async () => {
      const {
        snapshot: current,
        clubName: currentClubName,
        trackedTargetsCount: currentTrackedCount,
        pauseAutosave: pause,
        cancelPendingRestore: cancelRestore,
        resumeAutosave: resume,
        onImport: handleImported,
        onImportFailed: handleFailed,
      } = depsRef.current;

      await runBackupImportFile(file, {
        hasActiveCampaign: hasPersistableContent(current),
        pauseAutosave: pause,
        cancelPendingRestore: cancelRestore,
        resumeAutosave: resume,
        onNeedsConfirmation: async (backup) => {
          const [currentHistoryCount, companionMod] = await Promise.all([
            import('../services/saveCache')
              .then(({ listSaveHistoryPoints }) => listSaveHistoryPoints())
              .then((points) => points.length)
              .catch(() => 0),
            import('../services/companionStores'),
          ]);

          const currentSummary = buildBackupComparisonSummary({
            clubName:
              currentClubName ||
              current.hydratedFmSave?.decodedPayload?.meta?.clubName ||
              current.clubName,
            saveDate: current.saveDate,
            playerCount: current.players.length,
            matchCount: current.matches.length,
            trackedTargetsCount: currentTrackedCount,
            saveHistoryCount: currentHistoryCount,
            companionSummary: companionMod.readCurrentCompanionStoresSummary(),
            fallbackClubName: 'Current Campaign',
          });

          const incomingSummary = buildBackupComparisonSummary({
            clubName:
              backup.state.hydratedFmSave?.decodedPayload?.meta?.clubName || backup.state.clubName,
            saveDate: backup.state.saveDate,
            playerCount: backup.state.players.length,
            matchCount: backup.state.matches.length,
            trackedTargetsCount: backup.trackedScoutTargets.length,
            saveHistoryCount: backup.saveHistory.length,
            companionSummary: companionMod.summarizeCompanionStores(backup.companionStores),
            backupFormatVersion: backup.backupFormatVersion,
            fallbackClubName: 'Incoming Backup',
          });

          setPendingRestore({
            backup,
            currentSummary,
            incomingSummary,
          });
        },
        onImport: (result) => handleImported(result),
        onImportFailed: (reason) => {
          captureEvent('campaign_backup_restore_failed');
          handleFailed(reason);
        },
      });
    });
  }, []);

  const confirmPendingRestore = useCallback(async () => {
    await runGuardedImportRef.current?.(async () => {
      const {
        pendingRestore: activePending,
        pauseAutosave: pause,
        cancelPendingRestore: cancelRestore,
        resumeAutosave: resume,
        onImport: handleImported,
        onImportFailed: handleFailed,
      } = depsRef.current;
      if (!activePending) return;
      try {
        await commitBackupWithGuards(
          activePending.backup,
          {
            pauseAutosave: pause,
            cancelPendingRestore: cancelRestore,
            resumeAutosave: resume,
          },
          (result) => {
            setPendingRestore(null);
            handleImported(result);
          },
          {
            onImportFailed: (reason) => {
              setPendingRestore(null);
              captureEvent('campaign_backup_restore_failed');
              handleFailed(reason);
            },
          },
        );
      } catch (err) {
        console.warn('Failed to confirm FM27 backup restore:', err);
        setPendingRestore(null);
        captureEvent('campaign_backup_restore_failed');
        handleFailed('storage_write_failed');
      }
    });
  }, []);

  const cancelPendingRestoreModal = useCallback(() => {
    setPendingRestore(null);
  }, []);

  return {
    isExporting,
    isImporting,
    pendingRestore,
    exportBackup,
    importBackup,
    confirmPendingRestore,
    cancelPendingRestore: cancelPendingRestoreModal,
  };
}
