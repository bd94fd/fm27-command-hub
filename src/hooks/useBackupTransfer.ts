/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useRef, type ChangeEvent } from 'react';
import {
  buildFmStateBackupJson,
  exportFmStateBackupJson,
  importFmStateBackupJson,
  loadTrackedScoutTargets,
  type FmHubPersistedState,
} from '../services/fmStorage';
import { emitFeedback } from '../utils/feedbackBus';
import type { SaveHistoryPoint } from '../services/saveCache';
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
  exportBackup: () => Promise<void>;
  importBackup: (event: ChangeEvent<HTMLInputElement>) => void;
}

export interface BackupFileReaderLoadEventLike {
  target: { result: string | ArrayBuffer | null } | null;
}

export interface BackupFileReaderLike {
  onload: ((event: BackupFileReaderLoadEventLike) => void) | null;
  onerror: (() => void) | null;
  error?: unknown;
  readAsText: (file: Blob) => void;
}

export interface BackupExportDeps {
  exportStoredJson?: () => Promise<string | null>;
  loadSaveHistory?: () => Promise<SaveHistoryPoint[]>;
  buildBackupJson?: typeof buildFmStateBackupJson;
  loadScoutTargets?: typeof loadTrackedScoutTargets;
  triggerDownload?: (json: string, filename: string) => void;
  notifyFeedback?: typeof emitFeedback;
}

export interface BackupImportDeps {
  createFileReader?: () => BackupFileReaderLike;
  importBackupJson?: typeof importFmStateBackupJson;
}

function downloadJsonFile(json: string, filename: string): void {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function executeBackupExport(
  current: PersistableSnapshot,
  onExported: () => void,
  deps: BackupExportDeps = {}
): Promise<void> {
  const exportStoredJson = deps.exportStoredJson ?? exportFmStateBackupJson;
  const loadSaveHistory =
    deps.loadSaveHistory ??
    (() =>
      import('../services/saveCache')
        .then(({ listSaveHistoryPoints }) => listSaveHistoryPoints())
        .catch(() => []));
  const buildBackupJson = deps.buildBackupJson ?? buildFmStateBackupJson;
  const loadScoutTargets = deps.loadScoutTargets ?? loadTrackedScoutTargets;
  const triggerDownload = deps.triggerDownload ?? downloadJsonFile;
  const notifyFeedback = deps.notifyFeedback ?? emitFeedback;

  try {
    let json = await exportStoredJson();
    if (!json && hasPersistableContent(current)) {
      const saveHistory = await loadSaveHistory();
      json = buildBackupJson(
        { version: 1, lastSyncedAt: new Date().toISOString(), ...current },
        { trackedScoutTargets: loadScoutTargets(), saveHistory }
      );
    }
    if (!json) {
      notifyFeedback({ text: 'No loaded save data to back up yet', tone: 'info' });
      return;
    }
    triggerDownload(json, backupFileName(current.saveDate));
    onExported();
  } catch (err) {
    console.warn('Failed to export FM27 backup:', err);
    notifyFeedback({
      text: 'Could not export campaign backup. Please try again.',
      tone: 'error',
    });
  }
}

export function executeBackupImport(
  file: Blob,
  handlers: {
    onImport: (imported: FmHubPersistedState) => void;
    onImportFailed: () => void;
  },
  deps: BackupImportDeps = {}
): void {
  const createFileReader = deps.createFileReader ?? (() => new FileReader());
  const importBackupJson = deps.importBackupJson ?? importFmStateBackupJson;

  const reader = createFileReader();
  reader.onerror = () => {
    console.warn('Failed to read FM27 backup file:', reader.error);
    handlers.onImportFailed();
  };
  reader.onload = async (loadEvent: BackupFileReaderLoadEventLike) => {
    const rawResult = loadEvent.target?.result;
    const text = typeof rawResult === 'string' ? rawResult : '';
    if (!text.trim()) {
      handlers.onImportFailed();
      return;
    }
    try {
      const imported = await importBackupJson(text);
      if (imported) {
        handlers.onImport(imported);
      } else {
        handlers.onImportFailed();
      }
    } catch (err) {
      console.warn('Failed to import FM27 backup:', err);
      handlers.onImportFailed();
    }
  };
  reader.readAsText(file);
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
  const depsRef = useRef({ snapshot, onImport, onExported, onImportFailed });
  depsRef.current = { snapshot, onImport, onExported, onImportFailed };

  const exportBackup = useCallback(async () => {
    const { snapshot: current, onExported: notify } = depsRef.current;
    await executeBackupExport(current, notify);
  }, []);

  const importBackup = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    executeBackupImport(file, {
      onImport: (imported) => depsRef.current.onImport(imported),
      onImportFailed: () => depsRef.current.onImportFailed(),
    });
    event.target.value = '';
  }, []);

  return { exportBackup, importBackup };
}
