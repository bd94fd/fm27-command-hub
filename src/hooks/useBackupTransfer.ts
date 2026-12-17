/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useRef, useState, type ChangeEvent } from 'react';
import type {
  BackupComparisonSummary,
  BackupCommitGuards,
  BackupExportDeps,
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
  StagePendingBackupRestoreDeps,
} from './backupTransferRuntime';

export type {
  BackupComparisonSummary,
  BackupCommitGuards,
  BackupExportDeps,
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
  StagePendingBackupRestoreDeps,
};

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

type LazyBackupController = Pick<
  BackupTransfer,
  'exportBackup' | 'importBackup' | 'confirmPendingRestore' | 'cancelPendingRestore'
>;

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

  const controllerPromiseRef = useRef<Promise<LazyBackupController> | null>(null);
  const ensureController = useCallback(() => {
    if (!controllerPromiseRef.current) {
      controllerPromiseRef.current = import('./backupTransferRuntime').then(
        ({ createBackupTransferController }) =>
          createBackupTransferController(depsRef, {
            setIsExporting,
            setIsImporting,
            setPendingRestore,
          }),
      );
    }
    return controllerPromiseRef.current;
  }, []);

  const exportBackup = useCallback(async () => {
    const controller = await ensureController();
    await controller.exportBackup();
  }, [ensureController]);

  const importBackup = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      const syntheticEvent = {
        target: { files: [file], value: '' },
      } as unknown as ChangeEvent<HTMLInputElement>;
      void ensureController().then((controller) => controller.importBackup(syntheticEvent));
    },
    [ensureController],
  );

  const confirmPendingRestore = useCallback(async () => {
    const controller = await ensureController();
    await controller.confirmPendingRestore();
  }, [ensureController]);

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
