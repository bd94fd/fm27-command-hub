/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useRef, useState, type ChangeEvent } from 'react';
import { emitFeedback } from '../utils/feedbackBus';
import { captureEvent, captureException, reportWorkflowFailure } from '../utils/telemetry';
import type {
  BackupComparisonSummary,
  BackupCommitGuards,
  BackupExportDeps,
  BackupExportOptions,
  BackupFileReaderLike,
  BackupImportDeps,
  BackupImportErrorCode,
  BackupTransfer,
  BackupTransferControllerDeps,
  BackupTransferControllerState,
  BackupTransferOptions,
  CommitFmStateBackupResult,
  ConfirmPendingBackupRestoreDeps,
  ParsedFmStateBackup,
  PendingBackupRestore,
  PersistentCampaignProbeDeps,
  PersistentCampaignProbeResult,
  StagePendingBackupRestoreDeps,
} from './backupTransferRuntime';

export type {
  BackupComparisonSummary,
  BackupCommitGuards,
  BackupExportDeps,
  BackupExportOptions,
  BackupFileReaderLike,
  BackupImportDeps,
  BackupImportErrorCode,
  BackupTransfer,
  BackupTransferControllerDeps,
  BackupTransferControllerState,
  BackupTransferOptions,
  CommitFmStateBackupResult,
  ConfirmPendingBackupRestoreDeps,
  ParsedFmStateBackup,
  PendingBackupRestore,
  PersistentCampaignProbeDeps,
  PersistentCampaignProbeResult,
  StagePendingBackupRestoreDeps,
};

export const BACKUP_IMPORT_ERROR_MESSAGES: Record<BackupImportErrorCode, string> = {
  file_read_error: 'Could not read the selected backup file. Please check the file and try again.',
  empty_file: 'The selected backup file is empty.',
  invalid_json: 'This file is not valid JSON. Choose an FM27 Command Hub backup file.',
  invalid_schema: 'This file does not match the FM27 Command Hub backup format.',
  storage_write_failed:
    'Could not restore campaign because browser storage is full or blocked. Your previous campaign remains intact.',
  runtime_load_failed: 'Could not load the backup tools. Check your connection and try again.',
};

export function getBackupImportErrorMessage(reason: BackupImportErrorCode): string {
  return BACKUP_IMPORT_ERROR_MESSAGES[reason];
}

export type LazyBackupController = Pick<
  BackupTransfer,
  'exportBackup' | 'importBackup' | 'confirmPendingRestore' | 'cancelPendingRestore'
> & {
  importBackupFile?: (file: File) => void;
};

export interface LazyBackupControllerBridgeDeps {
  loadController: () => Promise<LazyBackupController>;
  onImportFailed: () => (reason: BackupImportErrorCode) => void;
  notifyFeedback?: typeof emitFeedback;
  captureException?: typeof captureException;
  captureEvent?: typeof captureEvent;
}

/**
 * Caches the lazy backup runtime controller for the session while evicting
 * rejected chunk-load promises so later attempts can retry cleanly.
 */
export function createLazyBackupControllerBridge({
  loadController,
  onImportFailed,
  notifyFeedback = emitFeedback,
  captureException: captureExceptionFn = captureException,
  captureEvent: captureEventFn = captureEvent,
}: LazyBackupControllerBridgeDeps) {
  let controllerPromise: Promise<LazyBackupController> | null = null;

  const ensureController = (): Promise<LazyBackupController> => {
    if (!controllerPromise) {
      const pending = Promise.resolve()
        .then(() => loadController())
        .catch((err) => {
          if (controllerPromise === pending) {
            controllerPromise = null;
          }
          throw err;
        });
      controllerPromise = pending;
    }
    return controllerPromise;
  };

  const reportLoadFailure = (
    scope: 'backup.export' | 'backup.restore',
    eventName: 'campaign_backup_export_failed' | 'campaign_backup_restore_failed',
    error: unknown,
  ) =>
    reportWorkflowFailure({
      scope,
      stage: 'runtime_load_failed',
      error,
      event: { name: eventName, properties: { reason: 'runtime_load_failed' } },
      captureExceptionFn,
      captureEventFn,
    });

  const exportBackup = async (options?: BackupExportOptions): Promise<void> => {
    let controller: LazyBackupController;
    try {
      controller = await ensureController();
    } catch (err) {
      console.warn('Failed to load FM27 backup runtime for export:', err);
      reportLoadFailure('backup.export', 'campaign_backup_export_failed', err);
      notifyFeedback({
        text: 'Could not export campaign backup. Please try again.',
        tone: 'error',
      });
      return;
    }
    await controller.exportBackup(options);
  };

  const importBackupFile = (file: File): void => {
    const syntheticEvent = {
      target: { files: [file], value: '' },
    } as unknown as ChangeEvent<HTMLInputElement>;
    void ensureController().then(
      (controller) =>
        controller.importBackupFile
          ? controller.importBackupFile(file)
          : controller.importBackup(syntheticEvent),
      (err) => {
        console.warn('Failed to load FM27 backup runtime for import:', err);
        reportLoadFailure('backup.restore', 'campaign_backup_restore_failed', err);
        onImportFailed()('runtime_load_failed');
      },
    );
  };

  const importBackup = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    importBackupFile(file);
  };

  const confirmPendingRestore = async (): Promise<void> => {
    let controller: LazyBackupController;
    try {
      controller = await ensureController();
    } catch (err) {
      console.warn('Failed to load FM27 backup runtime for restore:', err);
      reportLoadFailure('backup.restore', 'campaign_backup_restore_failed', err);
      onImportFailed()('runtime_load_failed');
      return;
    }
    await controller.confirmPendingRestore();
  };

  return {
    ensureController,
    exportBackup,
    importBackup,
    importBackupFile,
    confirmPendingRestore,
  };
}

/**
 * Campaign backup out and back in. Defers loading the backup transfer runtime
 * until the user triggers an export or selects a backup file to import.
 */
export function useBackupTransfer({
  snapshot,
  clubName,
  isDemoMode = false,
  trackedTargets,
  trackedTargetsCount = trackedTargets?.length ?? 0,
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

  const depsRef = useRef<BackupTransferControllerState>({
    snapshot,
    clubName,
    isDemoMode,
    trackedTargets,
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
    isDemoMode,
    trackedTargets,
    trackedTargetsCount,
    pauseAutosave,
    cancelPendingRestore,
    resumeAutosave,
    onImport,
    onExported,
    onImportFailed,
    pendingRestore,
  };

  const [bridge] = useState(() =>
    createLazyBackupControllerBridge({
      loadController: () =>
        import('./backupTransferRuntime').then(({ createBackupTransferController }) =>
          createBackupTransferController(depsRef, {
            setIsExporting,
            setIsImporting,
            setPendingRestore,
          }),
        ),
      onImportFailed: () => depsRef.current.onImportFailed,
    }),
  );

  const exportBackup = useCallback(
    async (options?: BackupExportOptions) => {
      await bridge.exportBackup(options);
    },
    [bridge],
  );

  const importBackup = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      bridge.importBackup(event);
    },
    [bridge],
  );

  const importBackupFile = useCallback(
    (file: File) => {
      bridge.importBackupFile(file);
    },
    [bridge],
  );

  const confirmPendingRestore = useCallback(async () => {
    await bridge.confirmPendingRestore();
  }, [bridge]);

  const cancelPendingRestoreModal = useCallback(() => {
    setPendingRestore(null);
  }, []);

  return {
    isExporting,
    isImporting,
    pendingRestore,
    exportBackup,
    importBackup,
    importBackupFile,
    confirmPendingRestore,
    cancelPendingRestore: cancelPendingRestoreModal,
  };
}
