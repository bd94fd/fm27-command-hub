/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { DecodeTarget } from './decodeTarget';
import type { FmSaveErrorCode } from './saveImportErrorCopy';

export type FmImportFallbackMode = 'local' | 'fast_sync';
export type StructuredExportDestination = 'managed_squad' | 'recruitment_shortlist';

export type NonFmImportFailureKind =
  | 'unsupported_file'
  | 'squad_view_format'
  | 'squad_view_parse'
  | 'shortlist_quota'
  | 'fmf_file'
  | 'invalid_backup_json';

export interface FailedNonFmImportState {
  kind: NonFmImportFailureKind;
  file?: File;
  exportDestination?: StructuredExportDestination;
  showExportGuide: boolean;
  canRetrySameFile: boolean;
}

export interface FailedFmImportState {
  file: File;
  decodeTarget: DecodeTarget;
  errorCode: FmSaveErrorCode;
  message: string;
  technicalDetail?: string;
  fallbackModes: FmImportFallbackMode[];
}

export const NON_FALLBACK_FM_ERROR_CODES: ReadonlySet<FmSaveErrorCode> = new Set([
  'not_fm_save',
  'unsupported_game',
  'corrupt_save',
]);

export type WorkspaceAlert =
  | {
      kind: 'fm_import';
      message: string;
      technicalDetail?: string;
      failure: FailedFmImportState;
    }
  | {
      kind: 'non_fm_import';
      message: string;
      failure: FailedNonFmImportState;
    }
  | {
      kind: 'analyst_dispatch';
      message: string;
    }
  | {
      kind: 'composer_notice';
      message: string;
    };

export type WorkspaceAlertPrimaryAction =
  | { kind: 'choose_another_file'; label: 'Choose another file' }
  | { kind: 'retry_fm_import'; label: 'Retry import'; file: File }
  | { kind: 'decode_on_device'; label: 'Decode on this device'; file: File }
  | {
      kind: 'retry_non_fm_import';
      label: 'Retry import';
      file: File;
      exportDestination?: StructuredExportDestination;
    }
  | { kind: 'retry_analyst_dispatch'; label: 'Retry' };

export type WorkspaceAlertSecondaryAction =
  | { kind: 'decode_on_device'; label: 'Decode on this device'; file: File }
  | { kind: 'try_fast_sync'; label: 'Try Fast Sync'; file: File }
  | { kind: 'choose_another_file'; label: 'Choose another file' }
  | { kind: 'view_export_guide'; label: 'View export guide' };

export interface WorkspaceAlertBannerConfig {
  message: string;
  technicalDetail?: string;
  primaryAction?: WorkspaceAlertPrimaryAction;
  secondaryAction?: WorkspaceAlertSecondaryAction;
}

export interface ResolveWorkspaceAlertBannerOptions {
  isDeviceOnline: boolean;
  canRetryFailedDispatch: boolean;
  hasWarningAttachedFmExport?: boolean;
}

/**
 * Pure resolver mapping a typed `WorkspaceAlert` to the exact primary and
 * secondary actions shown by `InlineAiErrorBanner`.
 *
 * - `composer_notice`: never attaches a retry or file-picker CTA.
 * - `analyst_dispatch`: attaches `Retry` only when a failed dispatch can be retried.
 * - `fm_import`: promotes `Decode on this device` to the primary CTA when
 *   `server_unreachable` occurs offline with a `'local'` fallback (omitting
 *   the failing `Retry import` button and avoiding duplicate secondary CTAs).
 * - `non_fm_import`: attaches same-file retry or file-picker + optional export guide.
 */
const L_CHOOSE = 'Choose another file' as const;
const L_RETRY_IMPORT = 'Retry import' as const;
const L_DECODE_LOCAL = 'Decode on this device' as const;
const L_FAST_SYNC = 'Try Fast Sync' as const;

export function resolveWorkspaceAlertBannerConfig(
  alert: WorkspaceAlert | null,
  options: ResolveWorkspaceAlertBannerOptions,
): WorkspaceAlertBannerConfig | null {
  if (!alert) return null;
  if (alert.kind === 'composer_notice') return { message: alert.message };
  if (alert.kind === 'analyst_dispatch') {
    return options.canRetryFailedDispatch
      ? {
          message: alert.message,
          primaryAction: { kind: 'retry_analyst_dispatch', label: 'Retry' },
        }
      : { message: alert.message };
  }
  if (alert.kind === 'non_fm_import') {
    const f = alert.failure;
    if (f.canRetrySameFile && f.file) {
      return {
        message: alert.message,
        primaryAction: {
          kind: 'retry_non_fm_import',
          label: L_RETRY_IMPORT,
          file: f.file,
          exportDestination: f.exportDestination,
        },
        secondaryAction: { kind: 'choose_another_file', label: L_CHOOSE },
      };
    }
    const showGuide = f.showExportGuide || options.hasWarningAttachedFmExport;
    return {
      message: alert.message,
      primaryAction: { kind: 'choose_another_file', label: L_CHOOSE },
      ...(showGuide
        ? { secondaryAction: { kind: 'view_export_guide', label: 'View export guide' } }
        : {}),
    };
  }
  const f = alert.failure;
  const technicalDetail = alert.technicalDetail ?? f.technicalDetail;
  if (NON_FALLBACK_FM_ERROR_CODES.has(f.errorCode)) {
    return {
      message: alert.message,
      technicalDetail,
      primaryAction: { kind: 'choose_another_file', label: L_CHOOSE },
    };
  }
  const hasLocal = f.fallbackModes.includes('local');
  const hasFastSync = f.fallbackModes.includes('fast_sync');
  const fastSyncAction: WorkspaceAlertSecondaryAction | undefined = hasFastSync
    ? { kind: 'try_fast_sync', label: L_FAST_SYNC, file: f.file }
    : undefined;
  if (f.errorCode === 'server_unreachable' && !options.isDeviceOnline && hasLocal) {
    return {
      message: alert.message,
      technicalDetail,
      primaryAction: { kind: 'decode_on_device', label: L_DECODE_LOCAL, file: f.file },
      ...(fastSyncAction ? { secondaryAction: fastSyncAction } : {}),
    };
  }
  const secondaryAction: WorkspaceAlertSecondaryAction | undefined = hasLocal
    ? { kind: 'decode_on_device', label: L_DECODE_LOCAL, file: f.file }
    : fastSyncAction;
  return {
    message: alert.message,
    technicalDetail,
    primaryAction: { kind: 'retry_fm_import', label: L_RETRY_IMPORT, file: f.file },
    ...(secondaryAction ? { secondaryAction } : {}),
  };
}
