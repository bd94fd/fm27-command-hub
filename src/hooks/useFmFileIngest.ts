/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The file intake: a dropped or pasted save, screenshot or export is read,
 * decoded and published to the screens and the chat.
 *
 * The body is lifted from `AutoSyncWorkspace.tsx` unchanged. The workspace still
 * owns the state it reads and writes and passes it in.
 */

import React from 'react';
import type { DeepJourneyReport } from '../services/saveCache';
import {
  isDecodedCacheSyncModeCompatible,
  isPartialDecodedCheckpoint,
  resolveDecodedPayloadFastSync,
} from '../utils/saveCachePredicates';
import type { DecodedFmSavePayload, HydratedSaveState } from '../utils/fmSaveHydrator';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ParsedPlayerDelta, SquadMergeResult } from '../utils/fmFileImporter';
import {
  finishSaveLoadBenchmark,
  markSaveLoadCacheHit,
  markSaveLoadStage,
  recordSaveLoadDetails,
  startSaveLoadBenchmark,
} from '../utils/saveLoadBenchmark';
import { trackFeatureOpen } from '../utils/usageSignals';
import { captureEvent, captureException } from '../utils/telemetry';
import {
  classifyImportFileKind,
  resolveSquadViewFileFormat,
  trackImportFileRejected,
  trackImportStarted,
  type ImportEntryPoint,
  type ImportFileKind,
  type SquadViewFormat,
} from '../utils/activationFunnel';
import type { DecodeTarget } from '../utils/decodeTarget';
import { resolveSaveImportErrorCopy, type FmSaveErrorCode } from '../utils/playerCopyCatalog';
import { emitFeedback, feedback } from '../utils/feedbackBus';
import { resolvePersistentBrowserStorage, type StorageWriteResult } from '../utils/browserStorage';
import type {
  FmImportScope,
  FmSaveProgressStage,
  UploadController,
} from '../services/fmSaveReader';
import type { AnalystDispatch, AttachedFmFile } from './useAnalystDispatch';
import type { ApplyDecodedSaveOptions, InterimRollbackReason } from './useFmSaveImport';
import {
  NON_FALLBACK_FM_ERROR_CODES,
  type FailedFmImportState,
  type FailedNonFmImportState,
  type FmImportFallbackMode,
  type NonFmImportFailureKind,
  type StructuredExportDestination,
  type WorkspaceAlert,
} from '../utils/workspaceAlerts';

export {
  NON_FALLBACK_FM_ERROR_CODES,
  type FailedFmImportState,
  type FailedNonFmImportState,
  type FmImportFallbackMode,
  type NonFmImportFailureKind,
  type StructuredExportDestination,
};
export { classifyImportFileKind, type ImportFileKind };
export type SquadViewFileFormat = SquadViewFormat;
export type SquadViewFailureReason =
  'missing_columns' | 'no_player_rows' | 'parse_error' | 'storage_quota';

async function readTextFromFile(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  if (typeof FileReader !== 'undefined') {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read file text'));
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.readAsText(file);
    });
  }
  return '';
}

const makeAttachmentId = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

export function resolveFailedFmImportFallbackModes(
  decodeTarget: DecodeTarget,
  fastSync: boolean,
  errorCode?: FmSaveErrorCode,
  options?: { localDecodeAttempted?: boolean },
): FmImportFallbackMode[] {
  if (errorCode && NON_FALLBACK_FM_ERROR_CODES.has(errorCode)) {
    return [];
  }
  if (options?.localDecodeAttempted) {
    return [];
  }
  const modes: FmImportFallbackMode[] = [];
  if (decodeTarget === 'server') {
    modes.push('local');
  }
  if (!fastSync) {
    modes.push('fast_sync');
  }
  return modes;
}

export interface UploadedImage {
  base64: string;
  mimeType: string;
  name: string;
}

export interface ExportMetadataUpdate {
  clubName: string | null;
  detectedDate: string | null;
  weeklyWageTotal: number | null;
}

export interface FmFileIngestDeps {
  fmSaveReader?: Pick<
    typeof import('../services/fmSaveReader'),
    'decodeFmSaveFile' | 'cancelFmSaveDecode' | 'createUploadController' | 'warmBrowserDecoder'
  > &
    Partial<Pick<typeof import('../services/fmSaveReader'), 'prevalidateFmSaveFile'>>;
  saveCache?: Partial<
    Pick<
      typeof import('../services/saveCache'),
      | 'getCachedDecodedSavePayload'
      | 'putCachedDecodedSavePayload'
      | 'putSaveLibraryEntry'
      | 'buildFingerprintSaveCacheKey'
      | 'collectHistoricalClubPlayerUids'
    >
  >;
  saveFileFingerprint?: Pick<
    typeof import('../utils/saveFileFingerprint'),
    'computeSaveFileFingerprint'
  >;
  fm27BuildMemory?: Pick<typeof import('../utils/fm27BuildMemory'), 'recordFm27BuildRun'>;
  imageCompression?: Pick<typeof import('../utils/imageCompression'), 'compressImageFile'>;
  fmBackup?: Pick<typeof import('../services/fmBackup'), 'parseFmStateBackupJson'>;
}

export interface FmFileIngestOptions {
  cancelDecodeRef: React.RefObject<(() => void) | null>;
  decodeTarget: DecodeTarget;
  deps?: FmFileIngestDeps;
  dispatchToAnalyst: AnalystDispatch;
  runAnalystDispatch?: AnalystDispatch;
  getLatestJourneyReportAsync?: () => Promise<DeepJourneyReport | null>;
  fastSync: boolean;
  importScope: FmImportScope;
  isDemoMode?: boolean;
  isDeviceOnline: boolean;
  latestJourneyReport?: DeepJourneyReport | null;
  messageInput?: string;
  getMessageInput?: () => string;
  onBackgroundSyncStatusChange?: (
    status: {
      label: string;
      clubCoreReady: boolean;
      progressPct?: number;
      paused?: boolean;
    } | null,
  ) => void;
  onApplyDecodedFmSave?: (
    decoded: DecodedFmSavePayload,
    options?: ApplyDecodedSaveOptions,
  ) => Promise<HydratedSaveState> | HydratedSaveState;
  onRollbackInterimSave?: (reason?: InterimRollbackReason) => boolean | void;
  onBulkMergePlayers?: (
    parsedPlayers: ParsedPlayerDelta[],
  ) => Promise<SquadMergeResult> | SquadMergeResult;
  exportDestination?: StructuredExportDestination;
  onImportScoutingTargets?: (
    targets: RecruitmentTarget[],
    meta: { fileName: string; parsedCount: number },
  ) => StorageWriteResult | boolean | void;
  onImportBackupFile?: (file: File) => void;
  onUpdateSaveDate?: (date: string) => void;
  onApplyExportMetadata?: (meta: ExportMetadataUpdate) => (() => void) | void;
  setAttachedFmFiles: React.Dispatch<React.SetStateAction<AttachedFmFile[]>>;
  setCacheHitFile?: React.Dispatch<React.SetStateAction<File | null>>;
  setCacheHitNotice: React.Dispatch<React.SetStateAction<string | null>>;
  setChatError?: React.Dispatch<React.SetStateAction<string | null>>;
  onWorkspaceAlert?: (alert: WorkspaceAlert | null) => void;
  setChatFallbackNotice: React.Dispatch<React.SetStateAction<string | null>>;
  setClubCoreReadyDuringDecode: React.Dispatch<React.SetStateAction<boolean>>;
  setExtractionWarnings: React.Dispatch<React.SetStateAction<string[]>>;
  setFailedFmImport?: React.Dispatch<React.SetStateAction<FailedFmImportState | null>>;
  setFailedNonFmImport?: React.Dispatch<React.SetStateAction<FailedNonFmImportState | null>>;
  setFmDecodeStage: React.Dispatch<React.SetStateAction<FmSaveProgressStage | null>>;
  setLastStepTimingsMs: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  setOfflineServerRouteFile?: React.Dispatch<React.SetStateAction<File | null>>;
  setUploadedImages: React.Dispatch<React.SetStateAction<UploadedImage[]>>;
  uploadControlRef: React.RefObject<UploadController | null>;
  fmImportStateRef?: React.RefObject<{ latestRunId: number; activeRunId: number | null }>;
}

export interface ExternalFmFileOptions {
  entryPoint?: ImportEntryPoint;
  fastSyncOverride?: boolean;
  forceRefresh?: boolean;
  isRetry?: boolean;
}

export interface ExternalFmFileRequest extends ExternalFmFileOptions {
  file: File;
  entryPoint: ImportEntryPoint;
}

export type ProcessIncomingFiles = (
  files: File[],
  options?: {
    forceLocal?: boolean;
    forceRefresh?: boolean;
    fastSyncOverride?: boolean;
    exportDestination?: StructuredExportDestination;
    entryPoint?: ImportEntryPoint;
    isRetry?: boolean;
  },
) => Promise<void>;

export function useFmFileIngest(options: FmFileIngestOptions): ProcessIncomingFiles {
  const {
    cancelDecodeRef,
    decodeTarget,
    deps,
    dispatchToAnalyst,
    runAnalystDispatch,
    exportDestination = 'managed_squad',
    getLatestJourneyReportAsync,
    fastSync,
    importScope,
    isDemoMode = false,
    isDeviceOnline,
    latestJourneyReport,
    messageInput,
    getMessageInput,
    onApplyDecodedFmSave,
    onRollbackInterimSave,
    onBackgroundSyncStatusChange,
    onBulkMergePlayers,
    onImportScoutingTargets,
    onImportBackupFile,
    onUpdateSaveDate,
    onApplyExportMetadata,
    setAttachedFmFiles,
    setCacheHitFile,
    setCacheHitNotice,
    setChatError,
    onWorkspaceAlert,
    setChatFallbackNotice,
    setClubCoreReadyDuringDecode,
    setExtractionWarnings,
    setFailedFmImport,
    setFailedNonFmImport,
    setFmDecodeStage,
    setLastStepTimingsMs,
    setOfflineServerRouteFile,
    setUploadedImages,
    uploadControlRef,
    fmImportStateRef,
  } = options;

  const importRunStateRef = fmImportStateRef ?? { current: { latestRunId: 0, activeRunId: null } };

  return async (
    files: File[],
    options: {
      forceLocal?: boolean;
      forceRefresh?: boolean;
      fastSyncOverride?: boolean;
      exportDestination?: StructuredExportDestination;
      entryPoint?: ImportEntryPoint;
      isRetry?: boolean;
    } = {},
  ) => {
    if (files.length === 0) return;
    const clearWorkspaceAlert = () => {
      setChatError?.(null);
      onWorkspaceAlert?.(null);
    };
    const emitFmImportFailure = (state: FailedFmImportState) => {
      setFailedFmImport?.(state);
      setChatError?.(state.message);
      onWorkspaceAlert?.({
        kind: 'fm_import',
        message: state.message,
        technicalDetail: state.technicalDetail,
        failure: state,
      });
    };
    const emitNonFmImportFailure = (state: FailedNonFmImportState, chatMsg: string) => {
      setFailedNonFmImport?.(state);
      setChatError?.(chatMsg);
      onWorkspaceAlert?.({
        kind: 'non_fm_import',
        message: chatMsg,
        failure: state,
      });
    };
    clearWorkspaceAlert();
    setChatFallbackNotice(null);
    setOfflineServerRouteFile?.(null);
    setFailedFmImport?.(null);
    setFailedNonFmImport?.(null);
    const routeTarget: DecodeTarget = options.forceLocal ? 'local' : decodeTarget;
    const effectiveDestination: StructuredExportDestination =
      options.exportDestination ?? exportDestination;
    const effectiveFastSync =
      typeof options.fastSyncOverride === 'boolean' ? options.fastSyncOverride : fastSync;
    const forceRefresh = Boolean(options.forceRefresh);

    const failNonFm = (state: FailedNonFmImportState, chatMsg: string, toastMsg = chatMsg) => {
      emitNonFmImportFailure(state, chatMsg);
      emitFeedback({ tone: 'error', text: toastMsg });
    };

    const rejectImport = (
      kind: 'fmf_archive' | 'backup_json' | 'image' | 'unsupported',
      state: FailedNonFmImportState,
      chatMsg: string,
      backupReason?: 'empty_file' | 'invalid_json' | 'invalid_schema' | 'file_read_error',
    ) => {
      trackImportFileRejected({ fileKind: kind, entryPoint: options.entryPoint });
      if (backupReason) {
        captureEvent('campaign_backup_restore_failed', { reason: backupReason });
      }
      failNonFm(state, chatMsg);
    };

    for (const file of files) {
      const lower = file.name.toLowerCase();
      const fileKind = classifyImportFileKind(file);
      if (fileKind === 'fm_save' || fileKind === 'squad_view') {
        trackImportStarted({
          fileKind,
          entryPoint: options.entryPoint,
          isRetry: options.isRetry,
        });
      }

      if (fileKind === 'fm_save') {
        // Uploading to a server that cannot be reached used to end in "this is
        // not a valid save", which sends the user to fix a file that is fine.
        if (routeTarget === 'server' && !isDeviceOnline) {
          const offlineMessage = `You're offline, so the server decoder can't be reached and ${file.name} was not uploaded. Decode it on this device instead.`;
          setOfflineServerRouteFile?.(file);
          emitFmImportFailure({
            file,
            decodeTarget: routeTarget,
            errorCode: 'server_unreachable',
            message: offlineMessage,
            fallbackModes: ['local'],
          });
          captureEvent('fm_save_import_failed', {
            transport: 'server',
            reason: 'offline_server_route',
          });
          continue;
        }
        const hadActiveImport = importRunStateRef.current.activeRunId !== null;
        const runId = ++importRunStateRef.current.latestRunId;
        importRunStateRef.current.activeRunId = runId;
        const isSuperseded = () => importRunStateRef.current.latestRunId !== runId;
        if (hadActiveImport) {
          try {
            cancelDecodeRef.current?.();
          } catch {
            // Best-effort cancellation of superseded decode
          }
        }
        const benchmarkId = startSaveLoadBenchmark({
          fileName: file.name,
          fileSizeBytes: file.size,
          mode: effectiveFastSync ? 'fast' : 'full',
        });
        let ingestStage = 'read';
        let fallbackLocalRan = false;
        let isCacheHit = false;
        const fromDemo = Boolean(isDemoMode);
        let pendingDispatch: {
          syncPrompt: string;
          decodedEntry: AttachedFmFile;
          freshJourney: DeepJourneyReport | null | undefined;
          transport: 'phone' | 'server';
        } | null = null;
        try {
          setExtractionWarnings([]);
          setLastStepTimingsMs({});
          setCacheHitNotice(null);
          setCacheHitFile?.(null);
          setClubCoreReadyDuringDecode(false);
          let interimHydrated = false;
          let markedDecodeStart = false;
          const {
            decodeFmSaveFile,
            cancelFmSaveDecode,
            createUploadController,
            warmBrowserDecoder,
            prevalidateFmSaveFile,
          } = deps?.fmSaveReader ?? (await import('../services/fmSaveReader'));
          if (isSuperseded()) return;
          if (prevalidateFmSaveFile) {
            await prevalidateFmSaveFile(file);
            if (isSuperseded()) return;
          }
          cancelDecodeRef.current = cancelFmSaveDecode;
          const uploadControl = createUploadController();
          uploadControlRef.current = uploadControl;
          // R101: Start booting Pyodide + fmsave on the Web Worker thread in
          // parallel with full-file SHA-256 fingerprinting so cold-boot latency
          // overlaps instead of running serially (on a cache hit the worker
          // simply finishes warming for the next import).
          if (routeTarget !== 'server') {
            warmBrowserDecoder();
          }
          const initialLabel = forceRefresh
            ? `Re-decoding ${file.name} fresh${effectiveFastSync ? ' (Fast Sync)' : ''}…`
            : `Reading ${file.name}${effectiveFastSync ? ' (Fast Sync)' : ''}…`;
          setFmDecodeStage({
            stage: 'read',
            step: forceRefresh ? 'Refreshing .fm Save' : 'Preparing .fm Save',
            progressPct: 0,
            totalBytes: file.size || 0,
            bytesUploaded: 0,
            label: initialLabel,
          });
          onBackgroundSyncStatusChange?.({
            label: initialLabel,
            clubCoreReady: false,
            progressPct: 0,
            paused: false,
          });

          const { assertValidDecodedFmSavePayload } = await import('../utils/fmSaveValidation');
          if (isSuperseded()) return;
          let fingerprint: string | null = null;
          let fingerprintPromise: Promise<string | null> | null = null;
          let decoded: DecodedFmSavePayload | null = null;
          let resolvedSaveLibraryKey: string | undefined;
          const recordSaveLibraryIndexEntry = async (
            resolvedFingerprint: string,
            decodedPayload: DecodedFmSavePayload,
            resolvedFastSync: boolean,
          ): Promise<string | undefined> => {
            try {
              const saveCacheMod =
                deps?.saveCache?.putSaveLibraryEntry &&
                deps?.saveCache?.buildFingerprintSaveCacheKey
                  ? null
                  : await import('../services/saveCache');
              const buildKey =
                deps?.saveCache?.buildFingerprintSaveCacheKey ??
                saveCacheMod!.buildFingerprintSaveCacheKey;
              const putEntry =
                deps?.saveCache?.putSaveLibraryEntry ?? saveCacheMod!.putSaveLibraryEntry;
              const cacheKey = buildKey(resolvedFingerprint, importScope, resolvedFastSync);
              const nowIso = new Date().toISOString();
              const resolvedSizeBytes =
                typeof file.size === 'number' && Number.isFinite(file.size) && file.size > 0
                  ? file.size
                  : typeof decodedPayload.meta.fileSizeMb === 'number' &&
                      Number.isFinite(decodedPayload.meta.fileSizeMb) &&
                      decodedPayload.meta.fileSizeMb > 0
                    ? Math.round(decodedPayload.meta.fileSizeMb * 1024 * 1024)
                    : 0;
              await putEntry({
                id: cacheKey,
                cacheKey,
                clubName: decodedPayload.meta.clubName || 'Managed Club',
                divisionName: decodedPayload.leagueStanding?.competitionName || null,
                inGameDate:
                  decodedPayload.meta.gameDateDmy || decodedPayload.meta.gameDateIso || '',
                saveFileName:
                  file.name ||
                  decodedPayload.meta.fileName ||
                  decodedPayload.meta.saveName ||
                  'save.fm',
                fileSizeBytes: resolvedSizeBytes,
                syncMode: resolvedFastSync ? 'fast' : 'full',
                lastOpenedAt: nowIso,
                cachedAt: nowIso,
              });
              return cacheKey;
            } catch {
              return undefined;
            }
          };
          if (!forceRefresh) {
            const fingerprintStartedAt = performance.now();
            try {
              const [{ computeSaveFileFingerprint }, saveCacheMod] = await Promise.all([
                deps?.saveFileFingerprint ?? import('../utils/saveFileFingerprint'),
                deps?.saveCache?.getCachedDecodedSavePayload
                  ? null
                  : import('../services/saveCache'),
              ]);
              const getCachedDecodedSavePayload =
                deps?.saveCache?.getCachedDecodedSavePayload ??
                saveCacheMod!.getCachedDecodedSavePayload;
              fingerprint = await computeSaveFileFingerprint(file);
              if (isSuperseded()) return;
              recordSaveLoadDetails(benchmarkId, {
                fingerprintMs: performance.now() - fingerprintStartedAt,
              });
              if (fingerprint) {
                const cached = await getCachedDecodedSavePayload<DecodedFmSavePayload>(
                  fingerprint,
                  importScope,
                  effectiveFastSync,
                );
                if (isSuperseded()) return;
                const cachedFastSync = cached?.fastSync ?? cached?.meta?.fastSync;
                if (
                  cached &&
                  !isPartialDecodedCheckpoint(cached) &&
                  isDecodedCacheSyncModeCompatible(cachedFastSync, effectiveFastSync) &&
                  (effectiveFastSync || cachedFastSync !== true)
                ) {
                  decoded = assertValidDecodedFmSavePayload(cached, {
                    allowPartialCheckpoint: false,
                  });
                  isCacheHit = true;
                  markSaveLoadCacheHit(benchmarkId);
                  markSaveLoadStage(benchmarkId, 'upload_complete');
                  markSaveLoadStage(benchmarkId, 'decode_start');
                  markSaveLoadStage(benchmarkId, 'decode_complete');
                  setFmDecodeStage({
                    stage: 'read',
                    step: 'Local cache hit',
                    progressPct: 100,
                    totalBytes: file.size || 0,
                    bytesUploaded: file.size || 0,
                    label: 'Reusing the saved decode from this device — no .fm decode needed.',
                  });
                  onBackgroundSyncStatusChange?.({
                    label: 'Reusing saved decode from this device…',
                    clubCoreReady: true,
                    progressPct: 100,
                    paused: false,
                  });
                  setCacheHitFile?.(file);
                  setCacheHitNotice(
                    `${file.name} was already decoded with the current decoder on this device. Reused the saved decode — your Save Journey history is unchanged.`,
                  );
                  const resolvedHitFastSync = resolveDecodedPayloadFastSync(
                    cachedFastSync,
                    effectiveFastSync,
                  );
                  resolvedSaveLibraryKey = await recordSaveLibraryIndexEntry(
                    fingerprint,
                    decoded,
                    resolvedHitFastSync,
                  );
                  if (isSuperseded()) return;
                }
              }
            } catch (cacheErr) {
              console.warn('Save fingerprint cache lookup skipped:', cacheErr);
            }
          } else {
            // R228: On forceRefresh, start decoding immediately and compute the
            // sampled fingerprint concurrently so the cache entry still updates.
            fingerprintPromise = Promise.resolve(
              deps?.saveFileFingerprint ?? import('../utils/saveFileFingerprint'),
            )
              .then(({ computeSaveFileFingerprint }) => computeSaveFileFingerprint(file))
              .catch(() => null);
          }

          if (!decoded) {
            ingestStage = 'decode';
            let historicalPlayerUids: number[] | undefined;
            if (!isDemoMode) {
              try {
                const collectUids =
                  deps?.saveCache?.collectHistoricalClubPlayerUids ??
                  (await import('../services/saveCache')).collectHistoricalClubPlayerUids;
                const collected = await collectUids(latestJourneyReport?.clubName || undefined);
                if (Array.isArray(collected) && collected.length > 0) {
                  historicalPlayerUids = collected;
                }
              } catch {
                // Non-fatal: former-player lookup is opportunistic when history cache is unavailable
              }
            }
            if (isSuperseded()) return;
            decoded = assertValidDecodedFmSavePayload(
              await decodeFmSaveFile(
                file,
                (stage) => {
                  if (isSuperseded()) return;
                  if (routeTarget === 'server' && stage.transport === 'browser_worker') {
                    fallbackLocalRan = true;
                  }
                  const uploadFinished =
                    stage.transport === 'server_decode' ||
                    stage.transport === 'browser_worker' ||
                    (stage.transport === 'server_upload' &&
                      Boolean(stage.totalBytes) &&
                      Number(stage.bytesUploaded || 0) >= Number(stage.totalBytes));
                  if (!markedDecodeStart && uploadFinished) {
                    markedDecodeStart = true;
                    markSaveLoadStage(benchmarkId, 'upload_complete');
                    markSaveLoadStage(benchmarkId, 'decode_start');
                  }
                  setFmDecodeStage(stage);
                  onBackgroundSyncStatusChange?.({
                    label: stage.label,
                    clubCoreReady: interimHydrated,
                    progressPct: stage.progressPct,
                    paused: stage.paused,
                  });
                },
                {
                  scope: importScope,
                  fastSync: effectiveFastSync,
                  uploadControl,
                  benchmarkId,
                  forceBrowserWorker: routeTarget === 'local',
                  ...(historicalPlayerUids ? { historicalPlayerUids } : {}),
                  onCheckpoint: (cp) => {
                    if (isSuperseded()) return;
                    let checkpointPayload: DecodedFmSavePayload;
                    try {
                      checkpointPayload = assertValidDecodedFmSavePayload(cp.payload, {
                        mode: 'checkpoint',
                      });
                    } catch {
                      return;
                    }
                    if (onApplyDecodedFmSave && checkpointPayload.players.length > 0) {
                      interimHydrated = true;
                      setClubCoreReadyDuringDecode(true);
                      void onApplyDecodedFmSave(checkpointPayload, {
                        isInterimCheckpoint: true,
                        benchmarkId,
                      });
                      onBackgroundSyncStatusChange?.({
                        label:
                          cp.stage === 'stage_1_squad'
                            ? 'Squad ready — loading staff, finances & fixtures…'
                            : 'Squad, staff, finances & tactics ready',
                        clubCoreReady: true,
                      });
                    }
                  },
                },
              ),
            );
            if (isSuperseded()) return;
            markSaveLoadStage(benchmarkId, 'decode_complete');

            const decodedPayload = decoded;
            if (!fingerprint && fingerprintPromise) {
              fingerprint = await fingerprintPromise;
              if (isSuperseded()) return;
            }
            if (fingerprint && !isPartialDecodedCheckpoint(decodedPayload)) {
              const resolvedFingerprint = fingerprint;
              const resolvedFastSync = resolveDecodedPayloadFastSync(
                decodedPayload.fastSync ?? decodedPayload.meta?.fastSync,
                effectiveFastSync,
              );
              try {
                const putCached =
                  deps?.saveCache?.putCachedDecodedSavePayload ??
                  (await import('../services/saveCache')).putCachedDecodedSavePayload;
                if (isSuperseded()) return;
                const cachedOk = await putCached(
                  resolvedFingerprint,
                  importScope,
                  resolvedFastSync,
                  decodedPayload,
                );
                if (isSuperseded()) return;
                if (cachedOk) {
                  resolvedSaveLibraryKey = await recordSaveLibraryIndexEntry(
                    resolvedFingerprint,
                    decodedPayload,
                    resolvedFastSync,
                  );
                  if (isSuperseded()) return;
                }
              } catch {
                // Non-fatal: cache write failure must never block applying the decoded save.
              }
            }
          }

          if (isSuperseded()) return;
          uploadControlRef.current = null;
          setFmDecodeStage(null);
          setClubCoreReadyDuringDecode(false);

          const nonFatalWarnings = Array.from(
            new Set([
              ...(Array.isArray(decoded.extractionWarnings) ? decoded.extractionWarnings : []),
              ...(Array.isArray(decoded.warnings) ? decoded.warnings : []),
            ]),
          );
          setExtractionWarnings(nonFatalWarnings);
          setLastStepTimingsMs(
            decoded.stepTimingsMs && typeof decoded.stepTimingsMs === 'object'
              ? decoded.stepTimingsMs
              : {},
          );

          ingestStage = 'hydrate';
          markSaveLoadStage(benchmarkId, 'hydrate_start');
          const isPartialRecovery = isPartialDecodedCheckpoint(decoded);
          const effectiveTransport =
            routeTarget === 'server' && !fallbackLocalRan ? 'server' : 'phone';
          const hydrated = onApplyDecodedFmSave
            ? await onApplyDecodedFmSave(decoded, {
                isInterimCheckpoint: isPartialRecovery,
                isPartialRecovery,
                saveLibraryKey: resolvedSaveLibraryKey,
                sourceFile: file,
                benchmarkId,
                deferredTelemetry: isPartialRecovery
                  ? {
                      transport: effectiveTransport,
                      warningCount: nonFatalWarnings.length,
                      isCacheHit,
                      fromDemo,
                      decoded,
                    }
                  : undefined,
              })
            : undefined;
          if (isSuperseded()) return;
          markSaveLoadStage(benchmarkId, 'hydrate_complete');
          if (isPartialRecovery) {
            captureEvent('partial_recovery_previewed');
          } else {
            const [{ recordFm27BuildRun }, { trackFmSaveImported }] = await Promise.all([
              deps?.fm27BuildMemory ?? import('../utils/fm27BuildMemory'),
              import('../utils/returnSignals'),
            ]);
            if (isSuperseded()) return;
            recordFm27BuildRun(decoded, fromDemo ? resolvePersistentBrowserStorage() : undefined);
            trackFeatureOpen('save_import', {
              transport: effectiveTransport,
            });
            trackFmSaveImported({
              transport: effectiveTransport,
              warningCount: nonFatalWarnings.length,
              isCacheHit,
              fromDemo,
            });
          }
          onBackgroundSyncStatusChange?.(null);

          if (!isPartialRecovery) {
            // Wait for snapshot persistence & Save-to-Save Journey diff BEFORE dispatching to Analyst
            const freshJourney = getLatestJourneyReportAsync
              ? await getLatestJourneyReportAsync()
              : latestJourneyReport;
            if (isSuperseded()) return;

            const decodedEntry: AttachedFmFile = {
              id: makeAttachmentId('fm'),
              name: file.name,
              kind: 'FM_SAVE_DECODED',
              badgeLabel: `${file.name} (${decoded.meta.clubName} · ${decoded.meta.gameDateDmy || 'Decoded'})`,
              promptContext: hydrated?.analystPromptContext || JSON.stringify(decoded.meta),
              hydratedSave: hydrated,
            };

            const currentMessageInput = getMessageInput ? getMessageInput() : (messageInput ?? '');
            if (!currentMessageInput.trim()) {
              const syncPrompt = freshJourney
                ? `I just imported my live .fm save file ${file.name} (${decoded.meta.clubName} · ${decoded.meta.gameDateDmy || 'Live'}). Compare this save against my previous checkpoint (${freshJourney.fromDate} [${freshJourney.fromSeason}] -> ${freshJourney.toDate} [${freshJourney.toSeason}]) — summarize my Save-to-Save Career Journey (what improved, what worsened, League vs Cup vs Friendlies progression separately, squad/finances, governance/promises) and give me our next-match plan.`
                : `I just imported my live .fm save file ${file.name} (${decoded.meta.clubName} · ${decoded.meta.gameDateDmy || 'Live'}). Give me a concise tactical audit of our squad, League vs Cup vs Friendlies results separately, finances, governance/promises, and next-match plan.`;
              pendingDispatch = {
                syncPrompt,
                decodedEntry,
                freshJourney,
                transport: effectiveTransport,
              };
            } else {
              setAttachedFmFiles((prev) => [...prev, decodedEntry]);
            }
          }
        } catch (err: unknown) {
          markSaveLoadStage(benchmarkId, 'failed');
          finishSaveLoadBenchmark(benchmarkId);
          if (isSuperseded()) {
            return;
          }
          uploadControlRef.current = null;
          setFmDecodeStage(null);
          setClubCoreReadyDuringDecode(false);
          onBackgroundSyncStatusChange?.(null);
          const effectiveTransport =
            routeTarget === 'server' && !fallbackLocalRan ? 'server' : 'phone';
          if (err instanceof Error && err.message === 'CANCELLED_BY_USER') {
            captureEvent('fm_save_import_failed', {
              transport: effectiveTransport,
              reason: 'cancelled_by_user',
            });
            onRollbackInterimSave?.('cancel');
            return;
          }
          const rawMessage = err instanceof Error ? err.message : '';
          const rawTechnicalDetail =
            err &&
            typeof err === 'object' &&
            'technicalDetail' in err &&
            typeof (err as { technicalDetail?: unknown }).technicalDetail === 'string'
              ? (err as { technicalDetail: string }).technicalDetail
              : undefined;
          const resolved = resolveSaveImportErrorCopy(rawMessage, rawTechnicalDetail);
          captureEvent('fm_save_import_failed', {
            transport: effectiveTransport,
            reason: resolved.code,
          });
          captureException(err, {
            transport: effectiveTransport,
            stage: ingestStage,
            fileType: 'fm',
          });
          onRollbackInterimSave?.('error');
          emitFmImportFailure({
            file,
            decodeTarget: routeTarget,
            errorCode: resolved.code,
            message: resolved.message,
            technicalDetail: resolved.technicalDetail,
            fallbackModes: resolveFailedFmImportFallbackModes(
              routeTarget,
              effectiveFastSync,
              resolved.code,
              { localDecodeAttempted: fallbackLocalRan },
            ),
          });
          emitFeedback({
            tone: 'error',
            text: resolved.message,
          });
        } finally {
          if (importRunStateRef.current.activeRunId === runId) {
            importRunStateRef.current.activeRunId = null;
          }
        }
        if (pendingDispatch && !isSuperseded()) {
          const triggerAnalystDispatch = runAnalystDispatch ?? dispatchToAnalyst;
          if (triggerAnalystDispatch) {
            try {
              await triggerAnalystDispatch({
                promptText: pendingDispatch.syncPrompt,
                imagesToSend: [],
                fmFilesToSend: [pendingDispatch.decodedEntry],
                journeyReportOverride: pendingDispatch.freshJourney,
              });
            } catch (dispatchErr: unknown) {
              captureException(dispatchErr, {
                transport: pendingDispatch.transport,
                stage: 'dispatch',
                fileType: 'fm',
              });
            }
          }
        }
      } else if (fileKind === 'squad_view') {
        const fileFormat = resolveSquadViewFileFormat(lower);
        try {
          const [
            text,
            { parseFmStructuredExport, mapParsedPlayersToRecruitmentTargets },
            { trackSquadViewImported },
          ] = await Promise.all([
            file.text(),
            import('../utils/fmFileImporter'),
            import('../utils/returnSignals'),
          ]);
          const parsed = parseFmStructuredExport(text, file.name);

          const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
          const trackSquadViewSuccess = (playerCount: number) => {
            trackFeatureOpen('squad_view_import');
            trackSquadViewImported({
              fileFormat,
              playerCount,
              attributeCoverageCount: parsed.attributeCoverageCount,
              hasWages: parsed.hasWagesSynced,
              fromDemo: Boolean(isDemoMode),
              destination: effectiveDestination,
            });
          };
          const reportEmptySquadView = () => {
            const failureReason: SquadViewFailureReason =
              parsed.validation.status === 'missing_columns' ? 'missing_columns' : 'no_player_rows';
            captureEvent('squad_view_import_failed', {
              file_format: fileFormat,
              failure_reason: failureReason,
            });
            const headersHint =
              parsed.validation.detectedHeaders.length > 0
                ? ` Detected headers: ${parsed.validation.detectedHeaders.slice(0, 8).join(', ')}.`
                : '';
            const baseMessage =
              parsed.validation.message ??
              `Could not read players from ${file.name}. Missing required columns: Player Name, and at least 3 attributes, season stats, or wages.`;
            failNonFm(
              {
                kind: 'squad_view_format',
                file,
                exportDestination: effectiveDestination,
                showExportGuide: true,
                canRetrySameFile: false,
              },
              `${baseMessage}${headersHint}`,
              baseMessage,
            );
          };

          if (effectiveDestination === 'recruitment_shortlist') {
            if (parsed.parsedPlayers.length === 0) {
              reportEmptySquadView();
              continue;
            }

            const mappedTargets = mapParsedPlayersToRecruitmentTargets(parsed.parsedPlayers, {
              referenceDate: parsed.detectedDate,
            });
            const importResult = onImportScoutingTargets?.(mappedTargets, {
              fileName: file.name,
              parsedCount: mappedTargets.length,
            });
            const persistFailed =
              importResult === false ||
              (typeof importResult === 'object' && importResult !== null && !importResult.ok);
            if (persistFailed) {
              captureEvent('squad_view_import_failed', {
                file_format: fileFormat,
                failure_reason: 'storage_quota',
              });
              emitNonFmImportFailure(
                {
                  kind: 'shortlist_quota',
                  file,
                  exportDestination: 'recruitment_shortlist',
                  showExportGuide: false,
                  canRetrySameFile: true,
                },
                `Browser storage is full, so ${file.name} could not be saved to the Recruitment Shortlist. Free some space or export a backup, then retry.`,
              );
              continue;
            }
            trackSquadViewSuccess(mappedTargets.length);
            emitFeedback({
              tone: 'success',
              text: `Imported ${plural(mappedTargets.length, 'target')} from ${file.name} to Recruitment Shortlist (managed squad unchanged).`,
            });
            continue;
          }

          const initialMergeResult =
            parsed.parsedPlayers.length > 0 && onBulkMergePlayers
              ? await onBulkMergePlayers(parsed.parsedPlayers)
              : undefined;
          const validDetectedDate =
            typeof parsed.detectedDate === 'string' && parsed.detectedDate.trim().length > 0
              ? parsed.detectedDate.trim()
              : null;
          const didUpdateSquad =
            parsed.parsedPlayers.length > 0 &&
            (!onBulkMergePlayers ||
              Boolean(
                initialMergeResult &&
                (initialMergeResult.matchedCount > 0 || initialMergeResult.addedCount > 0),
              ));
          let undoMetadata: (() => void) | undefined;
          if (didUpdateSquad && onApplyExportMetadata) {
            const sumWages = (list: ReadonlyArray<{ wagePw?: number }>) =>
              list.reduce(
                (sum, p) =>
                  sum +
                  (typeof p.wagePw === 'number' && Number.isFinite(p.wagePw) && p.wagePw > 0
                    ? p.wagePw
                    : 0),
                0,
              );
            const total =
              sumWages(initialMergeResult?.updatedSquad ?? []) || sumWages(parsed.parsedPlayers);
            const rollback = onApplyExportMetadata({
              clubName: parsed.detectedClubName,
              detectedDate: validDetectedDate,
              weeklyWageTotal: total > 0 ? total : null,
            });
            if (typeof rollback === 'function') {
              undoMetadata = rollback;
            }
          }
          if (didUpdateSquad && validDetectedDate && onUpdateSaveDate) {
            onUpdateSaveDate(validDetectedDate);
          }
          if (parsed.parsedPlayers.length === 0) {
            reportEmptySquadView();
            setAttachedFmFiles((prev) => [
              ...prev,
              {
                id: makeAttachmentId('exp'),
                name: file.name,
                kind: 'FM_EXPORT',
                badgeLabel: `${file.name} · 0 players imported`,
                promptContext: parsed.promptContext,
                parsedExport: parsed,
                isWarning: true,
              },
            ]);
          } else {
            trackSquadViewSuccess(parsed.parsedPlayers.length);
            const playerLabel = plural(parsed.parsedPlayers.length, 'player');
            const detail = `${parsed.attributeCoverageCount}/47 attrs · ${parsed.hasWagesSynced ? 'wages synced' : 'no wages'}`;
            const countDesc = `${playerLabel} · ${detail}`;
            const attachedId = makeAttachmentId('exp');

            if (initialMergeResult?.mode === 'replace') {
              const importedCount = initialMergeResult.addedCount || parsed.parsedPlayers.length;
              if (initialMergeResult.undo) {
                feedback.undo(
                  `Replaced ${plural(initialMergeResult.replacedCount, 'player')} with ${plural(importedCount, 'player')} from ${file.name} (${detail}).`,
                  () => {
                    initialMergeResult.undo?.();
                    undoMetadata?.();
                    setAttachedFmFiles((prev) => prev.filter((item) => item.id !== attachedId));
                  },
                );
              } else {
                emitFeedback({
                  tone: 'success',
                  text: `Imported ${plural(importedCount, 'player')} from ${file.name} (${detail}).`,
                });
              }
            } else if (initialMergeResult?.mode === 'merge') {
              const updatedCount = initialMergeResult.matchedCount;
              const addedCount = initialMergeResult.addedCount;
              emitFeedback({
                tone: 'success',
                text:
                  addedCount > 0
                    ? `Squad updated from ${file.name}: ${updatedCount} updated, ${addedCount} added (${detail}).`
                    : `Updated ${plural(updatedCount, 'player')} from ${file.name} (${detail}).`,
              });
            } else {
              emitFeedback({
                tone: 'success',
                text: `Imported ${playerLabel} from ${file.name} (${detail}).`,
              });
            }

            setAttachedFmFiles((prev) => [
              ...prev,
              {
                id: attachedId,
                name: file.name,
                kind: 'FM_EXPORT',
                badgeLabel: `${file.name} (${countDesc})`,
                promptContext: parsed.promptContext,
                parsedExport: parsed,
                initialMergeResult,
              },
            ]);
          }
        } catch (err: unknown) {
          captureEvent('squad_view_import_failed', {
            file_format: fileFormat,
            failure_reason: 'parse_error',
          });
          captureException(err, {
            transport: 'local',
            stage: 'export_import',
            fileType: fileFormat,
          });
          failNonFm(
            {
              kind: 'squad_view_parse',
              file,
              exportDestination: effectiveDestination,
              showExportGuide: true,
              canRetrySameFile: false,
            },
            `Could not parse ${file.name}.`,
          );
        }
      } else if (fileKind === 'backup_json') {
        const invalidBackupState: FailedNonFmImportState = {
          kind: 'invalid_backup_json',
          file,
          showExportGuide: false,
          canRetrySameFile: false,
        };
        try {
          const text = await readTextFromFile(file);
          if (!text.trim()) {
            rejectImport(
              'backup_json',
              invalidBackupState,
              `"${file.name}" is empty. Drop a Command Hub backup (.json), a Football Manager .fm save, or an exported squad view (.html, .rtf, .csv).`,
              'empty_file',
            );
            continue;
          }
          const { parseFmStateBackupJson } =
            deps?.fmBackup ?? (await import('../services/fmBackup'));
          const parsedBackup = parseFmStateBackupJson(text);
          if (!parsedBackup.ok) {
            const failureReason =
              parsedBackup.error === 'invalid_json' ? 'invalid_json' : 'invalid_schema';
            const detail =
              parsedBackup.error === 'invalid_json'
                ? `"${file.name}" could not be read as valid JSON. Choose a backup exported from Command Hub, or drop a .fm save or squad view (.html, .rtf, .csv).`
                : `"${file.name}" is not a Command Hub backup file. Export a backup from Command Hub's More menu, or drop a .fm save or squad view (.html, .rtf, .csv) instead.`;
            rejectImport('backup_json', invalidBackupState, detail, failureReason);
            continue;
          }
          if (onImportBackupFile) {
            clearWorkspaceAlert();
            setFailedNonFmImport?.(null);
            onImportBackupFile(file);
          } else {
            rejectImport(
              'backup_json',
              invalidBackupState,
              `"${file.name}" is a Command Hub backup file. Use Restore in the menu to load this backup.`,
            );
          }
        } catch (err: unknown) {
          captureException(err, {
            transport: 'local',
            stage: 'backup_json_import',
            fileType: 'json',
          });
          rejectImport(
            'backup_json',
            invalidBackupState,
            `Could not read "${file.name}". Choose a backup exported from Command Hub, or drop a .fm save or squad view (.html, .rtf, .csv).`,
            'file_read_error',
          );
        }
      } else if (fileKind === 'fmf_archive') {
        rejectImport(
          'fmf_archive',
          {
            kind: 'fmf_file',
            file,
            showExportGuide: true,
            canRetrySameFile: false,
          },
          `"${file.name}" is a Football Manager .fmf archive (tactics, views, or shortlists) and cannot be loaded directly. Load your save in FM27 and import the .fm file, or export a squad view (.html, .rtf, .csv) using the export guide.`,
        );
      } else if (fileKind === 'image') {
        try {
          const { compressImageFile } =
            deps?.imageCompression ?? (await import('../utils/imageCompression'));
          const compressed = await compressImageFile(file);
          if (compressed.base64) {
            setUploadedImages((prev) => [...prev, compressed]);
          }
        } catch (err: unknown) {
          captureException(err, {
            transport: 'local',
            stage: 'image_import',
            fileType: 'image',
          });
          rejectImport(
            'image',
            {
              kind: 'unsupported_file',
              file,
              showExportGuide: false,
              canRetrySameFile: false,
            },
            `Could not read image ${file.name}.`,
          );
        }
      } else {
        rejectImport(
          'unsupported',
          {
            kind: 'unsupported_file',
            file,
            showExportGuide: false,
            canRetrySameFile: false,
          },
          `Unsupported file "${file.name}". Drop a .fm save, exported squad view (.html, .rtf, .csv), or screenshot image.`,
        );
      }
    }
  };
}
