/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useRef, useState, type ChangeEvent } from 'react';
import {
  buildFmStateBackupJson,
  exportFmStateBackupJson,
  importFmStateBackupJson,
  loadTrackedScoutTargets,
  type FmHubPersistedState,
} from '../services/fmStorage';
import { emitFeedback } from '../utils/feedbackBus';
import { hasPersistableContent, type PersistableSnapshot } from './useSavePersistence';

export function backupFileName(saveDate: string): string {
  return `fm27-hub-backup-${saveDate.replace(/\//g, '-')}.json`;
}

export interface BackupTransferOptions {
  snapshot: PersistableSnapshot;
  onImport: (imported: FmHubPersistedState) => void;
  onExported: () => void;
  onImportFailed: () => void;
}

export interface BackupTransfer {
  isExporting: boolean;
  exportBackup: () => Promise<void>;
  importBackup: (event: ChangeEvent<HTMLInputElement>) => void;
}

export interface BackupExportDeps {
  exportStoredJson?: () => Promise<string | null>;
  loadSaveHistory?: () => Promise<
    Awaited<ReturnType<typeof import('../services/saveCache').listSaveHistoryPoints>>
  >;
  buildJson?: typeof buildFmStateBackupJson;
  loadTrackedTargets?: typeof loadTrackedScoutTargets;
  downloadFile?: (json: string, fileName: string) => unknown;
  notifyFeedback?: typeof emitFeedback;
}

export async function runBackupExport(
  current: PersistableSnapshot,
  onExported: () => void,
  deps: BackupExportDeps = {},
): Promise<boolean> {
  const {
    exportStoredJson = exportFmStateBackupJson,
    loadSaveHistory = () =>
      import('../services/saveCache')
        .then(({ listSaveHistoryPoints }) => listSaveHistoryPoints())
        .catch(() => []),
    buildJson = buildFmStateBackupJson,
    loadTrackedTargets = loadTrackedScoutTargets,
    downloadFile = async (json: string, fileName: string) => {
      const { downloadTextFile } = await import('../utils/reportDelivery');
      return downloadTextFile(fileName, json, 'application/json');
    },
    notifyFeedback = emitFeedback,
  } = deps;

  try {
    let json = await exportStoredJson();
    if (!json && hasPersistableContent(current)) {
      const saveHistory = await loadSaveHistory();
      json = buildJson(
        { version: 1, lastSyncedAt: new Date().toISOString(), ...current },
        { trackedScoutTargets: loadTrackedTargets(), saveHistory },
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
  importJson?: typeof importFmStateBackupJson;
}

export function runBackupImportFile(
  file: Blob,
  callbacks: {
    onImport: (imported: FmHubPersistedState) => void;
    onImportFailed: () => void;
  },
  deps: BackupImportDeps = {},
): void {
  const {
    createReader = () => new FileReader() as unknown as BackupFileReaderLike,
    importJson = importFmStateBackupJson,
  } = deps;

  const reader = createReader();
  reader.onerror = () => {
    callbacks.onImportFailed();
  };
  reader.onload = async (loadEvent) => {
    const raw = loadEvent.target?.result;
    const text = typeof raw === 'string' ? raw : '';
    if (!text.trim()) {
      callbacks.onImportFailed();
      return;
    }
    try {
      const imported = await importJson(text);
      if (imported) {
        callbacks.onImport(imported);
      } else {
        callbacks.onImportFailed();
      }
    } catch (err) {
      console.warn('Failed to import FM27 backup:', err);
      callbacks.onImportFailed();
    }
  };
  reader.readAsText(file);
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
 * Campaign backup out and back in. The export reads stored state first and only
 * falls back to the live snapshot when a large save lives in IndexedDB alone.
 */
export function useBackupTransfer({
  snapshot,
  onImport,
  onExported,
  onImportFailed,
}: BackupTransferOptions): BackupTransfer {
  const [isExporting, setIsExporting] = useState(false);
  const runGuardedExportRef = useRef<ReturnType<typeof createGuardedAsyncRunner> | null>(null);
  if (runGuardedExportRef.current === null) {
    runGuardedExportRef.current = createGuardedAsyncRunner(setIsExporting);
  }
  const depsRef = useRef({ snapshot, onImport, onExported, onImportFailed });
  depsRef.current = { snapshot, onImport, onExported, onImportFailed };

  const exportBackup = useCallback(async () => {
    await runGuardedExportRef.current?.(async () => {
      const { snapshot: current, onExported: notify } = depsRef.current;
      await runBackupExport(current, notify);
    });
  }, []);

  const importBackup = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    runBackupImportFile(file, {
      onImport: (imported) => depsRef.current.onImport(imported),
      onImportFailed: () => depsRef.current.onImportFailed(),
    });
    event.target.value = '';
  }, []);

  return { isExporting, exportBackup, importBackup };
}
