import { hubAuthFetch } from '../utils/hubAuth';
import { FmImportScope } from '../types/fmSave';
import {
  purgeStaleDecoderRuntimeCache,
  purgeStalePinnedDecoderCaches,
} from '../utils/decoderVersion';
import {
  DecodedFmSavePayload,
  WORKER_CACHE_BUSTER,
  shouldDefaultFastSync,
} from '../utils/fmSaveHydrator';
import { markSaveLoadStage, recordSaveLoadDetails } from '../utils/saveLoadBenchmark';
import { resolveFallbackFastSync } from '../utils/saveMemoryBudget';
import { SAVE_IMPORT_ERROR_COPY, type FmSaveErrorCode } from '../utils/saveImportErrorCopy';

import {
  UploadController,
  UploadPauseReason,
  createUploadController,
  createUploadSpeedTracker,
  formatBytesMb,
  isNavigatorOffline,
} from '../utils/uploadMetrics';

export type { FmImportScope, UploadController, UploadPauseReason };
export { createUploadController };

export const WORKER_INACTIVITY_TIMEOUT_MS = 150_000;
export const WORKER_HARD_CEILING_MS = 480_000;
const MIN_FM_SAVE_HEADER_BYTES = 8;
const FM_SAVE_HEADER_PROBE_BYTES = 16;

export class FmSavePrevalidationError extends Error {
  readonly code: FmSaveErrorCode;
  readonly technicalDetail: string;

  constructor(code: FmSaveErrorCode, technicalDetail: string) {
    super(`NotAFmSaveError: ${technicalDetail}`);
    this.name = 'FmSavePrevalidationError';
    this.code = code;
    this.technicalDetail = technicalDetail;
  }
}

/**
 * Conservative client-side container header check for FM26/FM27 and legacy FM
 * `.fm` saves. Accepts FMF/FMS containers (`\x02\x01fmf.`, `\x03\x01fmf.`,
 * `\x02\x01fms.`), RFC 8878 Zstandard frames (standard and skippable), and
 * RFC 1952 Gzip / RFC 1950 Zlib streams so valid saves are never rejected.
 */
export function hasValidFmSaveHeader(b: Uint8Array): boolean {
  if (b.byteLength < MIN_FM_SAVE_HEADER_BYTES) return false;
  return (
    ((b[0] === 0x02 || b[0] === 0x03) &&
      b[1] === 0x01 &&
      b[2] === 0x66 &&
      b[3] === 0x6d &&
      (b[4] === 0x66 || b[4] === 0x73) &&
      b[5] === 0x2e) ||
    (b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd) ||
    ((b[0] & 0xf0) === 0x50 && b[1] === 0x2a && b[2] === 0x4d && b[3] === 0x18) ||
    (b[0] === 0x1f && b[1] === 0x8b && b[2] === 0x08) ||
    (b[0] === 0x78 && (b[1] === 0x01 || b[1] === 0x5e || b[1] === 0x9c || b[1] === 0xda))
  );
}

/**
 * Fast client-side `.fm` pre-validation reading at most the first 16 bytes.
 * Rejects empty files and files lacking a valid `.fm` container signature
 * before any server upload init or Pyodide worker boot occurs.
 */
export async function prevalidateFmSaveFile(file: File | Blob): Promise<void> {
  const size = typeof file?.size === 'number' ? file.size : 0;
  if (size < MIN_FM_SAVE_HEADER_BYTES) {
    throw new FmSavePrevalidationError(
      'not_fm_save',
      size <= 0 ? 'Empty .fm file (0 bytes).' : `File too small for .fm save (${size} bytes).`,
    );
  }
  const bytes = new Uint8Array(await file.slice(0, FM_SAVE_HEADER_PROBE_BYTES).arrayBuffer());
  if (!hasValidFmSaveHeader(bytes)) {
    const hex = Array.from(
      bytes.subarray(0, 6),
      (v) => `0x${v.toString(16).padStart(2, '0')}`,
    ).join(' ');
    throw new FmSavePrevalidationError(
      'not_fm_save',
      `Invalid .fm header (${hex}, ${size} bytes).`,
    );
  }
}

export function isValidSquadCheckpoint(payload: unknown): payload is DecodedFmSavePayload {
  if (!payload || typeof payload !== 'object') return false;
  const candidate = payload as { players?: unknown };
  return Array.isArray(candidate.players) && candidate.players.length > 0;
}

function formatCheckpointStageLabel(stage: string): string {
  switch (stage) {
    case 'stage_1_squad':
      return 'Stage 1 (Club & Squad)';
    case 'stage_2_club_core':
      return 'Stage 2 (Finances, Staff, Tactics & Mentoring)';
    case 'stage_3_club_ops':
      return 'Stage 3 (Club Ops, Last-5 Form, Contracts & Market Scan)';
    case 'stage_3_fixtures_league':
    case 'stage_4_fixtures_league':
      return 'Stage 4 (Fixtures & Full Domestic League Table)';
    case 'stage_4_club_ops':
      return 'Stage 4 (Club Ops, Market Scan & Match xG)';
    case 'stage_4_player_stats':
      return 'Stage 4 (Match xG, Player Season Stats & Last-5 Form)';
    default:
      return stage || 'Squad Checkpoint';
  }
}

export function buildCheckpointRecoveryWarning(
  reason: 'inactivity' | 'ceiling' | 'error',
  stalledStageLabel: string,
  elapsedSec: number,
  checkpointStage: string,
  limitSec?: number,
): string {
  const safeElapsed = Math.max(0, Number(elapsedSec.toFixed(1)));
  const checkpointDesc = formatCheckpointStageLabel(checkpointStage);
  if (reason === 'inactivity') {
    const cap = limitSec ?? Math.round(WORKER_INACTIVITY_TIMEOUT_MS / 1000);
    return `Checkpoint recovery (${checkpointDesc}): "${stalledStageLabel}" stalled for ${cap}s at ${safeElapsed}s total — terminated stuck worker and preserved decoded squad & earlier stages.`;
  }
  if (reason === 'ceiling') {
    const cap = limitSec ?? Math.round(WORKER_HARD_CEILING_MS / 1000);
    return `Checkpoint recovery (${checkpointDesc}): "${stalledStageLabel}" hit the ${cap}s hard ceiling at ${safeElapsed}s total — terminated stuck worker and preserved decoded squad & earlier stages.`;
  }
  return `Checkpoint recovery (${checkpointDesc}): "${stalledStageLabel}" failed at ${safeElapsed}s total — preserved decoded squad & earlier stages.`;
}

export function applyCheckpointRecoveryWarning<T extends DecodedFmSavePayload>(
  checkpointPayload: T,
  warning: string,
  totalElapsedMs?: number,
): T {
  const cloned = { ...(checkpointPayload as unknown as Record<string, unknown>) };
  const existingExtraction = Array.isArray(cloned.extractionWarnings)
    ? [...(cloned.extractionWarnings as string[])]
    : [];
  if (!existingExtraction.includes(warning)) {
    existingExtraction.push(warning);
  }
  cloned.extractionWarnings = existingExtraction;

  if ('warnings' in cloned || 'players' in cloned) {
    const existingWarnings = Array.isArray(cloned.warnings)
      ? [...(cloned.warnings as string[])]
      : [];
    if (!existingWarnings.includes(warning)) {
      existingWarnings.push(warning);
    }
    cloned.warnings = existingWarnings;
  }

  if (typeof totalElapsedMs === 'number' && Number.isFinite(totalElapsedMs)) {
    const existingTimings =
      cloned.stepTimingsMs && typeof cloned.stepTimingsMs === 'object'
        ? { ...(cloned.stepTimingsMs as Record<string, number>) }
        : {};
    existingTimings.totalDecodeMs = Math.max(0, Math.round(totalElapsedMs));
    cloned.stepTimingsMs = existingTimings;
  }

  return cloned as unknown as T;
}

export function formatWorkerTimeoutMessage(
  kind: 'inactivity' | 'ceiling',
  lastStageLabel: string,
  elapsedSec: number,
  limitSec: number,
): string {
  const safeElapsed = Math.max(0, Math.round(elapsedSec));
  if (kind === 'inactivity') {
    return `Save decoding stalled for ${limitSec}s with no progress during "${lastStageLabel}" (total elapsed: ${safeElapsed}s). You can enable "Fast Sync (Quick Preview)" next to the .fm file picker for very large saves.`;
  }
  return `Save decoding exceeded the ${limitSec}s hard ceiling during "${lastStageLabel}" (total elapsed: ${safeElapsed}s). You can enable "Fast Sync (Quick Preview)" next to the .fm file picker to decode squad, attributes, league table, fixtures, finances, and staff in seconds.`;
}

export interface FmSaveProgressStage {
  stage: 'boot' | 'install' | 'read' | 'parse';
  stageCode?: string;
  step?: string;
  phase?: string;
  progressPct?: number;
  label: string;
  technicalDetail?: string;
  elapsedSec?: number;
  transport?: 'server_upload' | 'server_decode' | 'browser_worker';
  bytesUploaded?: number;
  totalBytes?: number;
  speedBytesPerSec?: number | null;
  etaSec?: number | null;
  paused?: boolean;
  pauseReason?: UploadPauseReason | null;
  canPause?: boolean;
  canFallbackToLocal?: boolean;
  stallTipVisible?: boolean;
}

export interface DecodeFmSaveOptions {
  clubHint?: string;
  scope?: FmImportScope;
  fastSync?: boolean;
  /** Opt-in deep forensics scan (50-pass squad UID sweep on large humans sections for Calibration Lab) */
  includeDeepForensics?: boolean;
  /** Optional remembered layout base hint ('27.0' | '27.1' | '27.2') for fast server decode routing */
  layoutBase?: '27.0' | '27.1' | '27.2';
  /** Internal/testing override: skip server probe and go straight to browser Pyodide */
  forceBrowserWorker?: boolean;
  /** Optional resumable upload controller (manual pause/resume & local fallback) */
  uploadControl?: UploadController;
  /** Enable automatic pause/resume on browser offline/online transitions */
  enableOfflineAutoPause?: boolean;
  /** Milliseconds a chunk read can take before surfacing the Android Google Drive stall tip */
  stallTipThresholdMs?: number;
  /** Optional progressive hydration callback fired as soon as Stage 2 club core is ready */
  onCheckpoint?: (checkpoint: { stage: string; payload: DecodedFmSavePayload }) => void;
  /** Optional local-only timing record used by the save-load benchmark harness */
  benchmarkId?: string;
}

export class ServerDecodeUnavailableError extends Error {
  public readonly statusCode?: number;
  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'ServerDecodeUnavailableError';
    this.statusCode = statusCode;
  }
}

let sharedWorker: Worker | null = null;
let requestCounter = 0;
let activeCancelFn: (() => void) | null = null;
let isJobActive = false;

function getFmSaveWorker(): Worker {
  if (!sharedWorker) {
    void purgeStaleDecoderRuntimeCache(WORKER_CACHE_BUSTER);
    void purgeStalePinnedDecoderCaches();
    sharedWorker = new Worker(`/fm-save-worker.js${WORKER_CACHE_BUSTER}`, {
      type: 'module',
    });
  }
  return sharedWorker;
}

let decoderWarmupPosted = false;
let pendingWarmupFallbackTimer: ReturnType<typeof setTimeout> | null = null;
let pendingWarmupControllerChangeCleanup: (() => void) | null = null;
let pendingWarmupWorkerCleanup: (() => void) | null = null;
let releaseWarmupWorkerOnReady = false;

function clearPendingWarmupWaiters(): void {
  if (pendingWarmupFallbackTimer !== null) {
    clearTimeout(pendingWarmupFallbackTimer);
    pendingWarmupFallbackTimer = null;
  }
  if (pendingWarmupControllerChangeCleanup) {
    const cleanup = pendingWarmupControllerChangeCleanup;
    pendingWarmupControllerChangeCleanup = null;
    cleanup();
  }
}

function clearPendingWarmupWorkerListeners(): void {
  if (pendingWarmupWorkerCleanup) {
    const cleanup = pendingWarmupWorkerCleanup;
    pendingWarmupWorkerCleanup = null;
    cleanup();
  }
}

function terminateSharedDecoderWorker(): void {
  clearPendingWarmupWaiters();
  clearPendingWarmupWorkerListeners();
  if (sharedWorker) {
    sharedWorker.terminate?.();
    sharedWorker = null;
  }
  decoderWarmupPosted = false;
  releaseWarmupWorkerOnReady = false;
}

export interface WarmBrowserDecoderOptions {
  /**
   * Release the worker after warmup populates Cache Storage so low-RAM or
   * server-route desktop sessions do not hold Pyodide resident in memory.
   */
  releaseWorkerOnReady?: boolean;
}

/** Start the local Python decoder before the user picks a save. */
export function warmBrowserDecoder(options?: WarmBrowserDecoderOptions): void {
  if (decoderWarmupPosted) {
    if (!options?.releaseWorkerOnReady) {
      releaseWarmupWorkerOnReady = false;
    }
    return;
  }
  if (isJobActive) return;
  if (typeof Worker === 'undefined' || typeof window === 'undefined') return;
  decoderWarmupPosted = true;
  releaseWarmupWorkerOnReady = Boolean(options?.releaseWorkerOnReady);
  const postWarmup = () => {
    clearPendingWarmupWaiters();
    if (isJobActive) return;
    const worker = getFmSaveWorker();
    const warmupRequestId = ++requestCounter;
    clearPendingWarmupWorkerListeners();
    if (typeof worker.addEventListener === 'function') {
      const handleWarmupMessage = (event: MessageEvent) => {
        const msg = event.data;
        if (!msg || msg.requestId !== warmupRequestId) return;
        if (msg.type === 'ready') {
          clearPendingWarmupWorkerListeners();
          void purgeStalePinnedDecoderCaches(
            typeof msg.pyodideVersion === 'string' ? msg.pyodideVersion : undefined,
            typeof msg.fmsaveVersion === 'string' ? msg.fmsaveVersion : undefined,
          );
          if (releaseWarmupWorkerOnReady && !isJobActive) {
            terminateSharedDecoderWorker();
          }
        } else if (msg.type === 'error') {
          clearPendingWarmupWorkerListeners();
          if (msg.errorCode === 'worker_init_failed' || !msg.errorCode) {
            decoderWarmupPosted = false;
            releaseWarmupWorkerOnReady = false;
          }
        }
      };
      const handleWarmupError = () => {
        clearPendingWarmupWorkerListeners();
        decoderWarmupPosted = false;
        releaseWarmupWorkerOnReady = false;
        if (!isJobActive && sharedWorker === worker) {
          worker.terminate?.();
          sharedWorker = null;
        }
      };
      worker.addEventListener('message', handleWarmupMessage);
      worker.addEventListener('error', handleWarmupError);
      pendingWarmupWorkerCleanup = () => {
        worker.removeEventListener?.('message', handleWarmupMessage);
        worker.removeEventListener?.('error', handleWarmupError);
      };
    }
    worker.postMessage({
      type: 'warmup',
      requestId: warmupRequestId,
      origin: window.location.origin,
    });
  };
  const serviceWorker = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
  if (!serviceWorker || serviceWorker.controller) {
    postWarmup();
    return;
  }
  // A worker created before the service worker controls the page downloads Pyodide
  // outside Cache Storage, so an offline device loses the decoder when the browser
  // evicts its HTTP cache. Wait for control, but never hold the warmup for long.
  const onControllerChange = () => {
    postWarmup();
  };
  pendingWarmupControllerChangeCleanup = () => {
    serviceWorker.removeEventListener?.('controllerchange', onControllerChange);
  };
  pendingWarmupFallbackTimer = setTimeout(() => {
    pendingWarmupFallbackTimer = null;
    postWarmup();
  }, 5000);
  serviceWorker.addEventListener('controllerchange', onControllerChange, { once: true });
}

export const SERVER_UPLOAD_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB per chunk (faster over mobile/Cloudflare & safer against HTTP 520/524 drops)
export const SERVER_UPLOAD_CONCURRENCY = 4; // 4 parallel chunk streams on desktop when server supports parallel writes
export const SERVER_MOBILE_UPLOAD_CONCURRENCY = 4; // 4 parallel chunk writes; file reads stay serialized below
export const SERVER_MAX_SAVE_BYTES = 1024 * 1024 * 1024; // 1024 MB (1 GB) max total .fm save size
export const SERVER_JOB_POLL_INTERVAL_MS = 1_200; // 1.2s polling cadence
export const SERVER_CHUNK_MAX_RETRIES = 3;
export const SERVER_POLL_MAX_RETRIES = 5;
export const SERVER_INIT_TIMEOUT_MS = 15_000;
export const SERVER_CHUNK_READ_TIMEOUT_MS = 25_000;
export const SERVER_CHUNK_UPLOAD_TIMEOUT_MS = 35_000;
export const SERVER_JOB_POLL_TIMEOUT_MS = 20_000;
export const SERVER_JOB_MAX_POLL_MS = 510_000;

const TRANSIENT_SERVER_STATUSES = new Set([408, 429, 502, 503, 504, 520, 522, 524]);

function isTransientServerStatus(status: number): boolean {
  return TRANSIENT_SERVER_STATUSES.has(status);
}

function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
}

class UploadPausedInterruption extends Error {
  constructor() {
    super('UPLOAD_PAUSED');
    this.name = 'UploadPausedInterruption';
  }
}

export const SERVER_STALL_TIP_THRESHOLD_MS = 5_000;

async function readBlobChunkWithTimeout(
  blob: Blob,
  timeoutMs: number,
  signal?: AbortSignal,
  pauseSignal?: AbortSignal,
  stallOptions?: { thresholdMs: number; onStall: () => void },
): Promise<ArrayBuffer> {
  if (signal?.aborted) {
    throw new Error('CANCELLED_BY_USER');
  }
  if (pauseSignal?.aborted) {
    throw new UploadPausedInterruption();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (stallTimer) clearTimeout(stallTimer);
      signal?.removeEventListener('abort', onAbort);
      pauseSignal?.removeEventListener('abort', onPauseAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('CANCELLED_BY_USER'));
    };
    const onPauseAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new UploadPausedInterruption());
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new Error(
          'Could not read this .fm file from cloud storage (such as Google Drive) — the file read timed out. Please download the .fm file to your device storage (Downloads folder) first, then import it from there.',
        ),
      );
    }, timeoutMs);
    const stallTimer =
      stallOptions && stallOptions.thresholdMs > 0
        ? setTimeout(() => {
            if (!settled) {
              stallOptions.onStall();
            }
          }, stallOptions.thresholdMs)
        : null;
    signal?.addEventListener('abort', onAbort, { once: true });
    pauseSignal?.addEventListener('abort', onPauseAbort, { once: true });

    blob
      .arrayBuffer()
      .then((buf) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(buf);
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(
          new Error(
            `Could not read this .fm file from your device or cloud storage (${err instanceof Error ? err.message : 'file unreadable'}). If importing from Google Drive on mobile, download the .fm file to your phone first and import it from Downloads.`,
          ),
        );
      });
  });
}

function sleepWithAbort(
  ms: number,
  signal?: AbortSignal,
  pauseSignal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('CANCELLED_BY_USER'));
      return;
    }
    if (pauseSignal?.aborted) {
      reject(new UploadPausedInterruption());
      return;
    }
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      pauseSignal?.removeEventListener('abort', onPauseAbort);
    };
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new Error('CANCELLED_BY_USER'));
    };
    const onPauseAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new UploadPausedInterruption());
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
    pauseSignal?.addEventListener('abort', onPauseAbort, { once: true });
  });
}

async function readErrorMessageFromResponse(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body?.error) return body.error;
  } catch {
    // ignore non-JSON bodies
  }
  return fallback;
}

/**
 * Uploads the .fm save file in 2 MB chunks (4-way parallel when supported by server,
 * sequential fallback on mobile) with resumable pause/auto-pause/resume via:
 *   POST /api/fm27/decode-save/init
 *   POST /api/fm27/decode-save/chunk (2 MB slices)
 *   GET  /api/fm27/decode-save/upload/:uploadId/status (reconciles partial chunks on resume)
 *   POST /api/fm27/decode-save/finish -> { jobId }
 *   GET  /api/fm27/decode-save/job/:jobId (polled every 1.2s until done/error; emits progressive checkpoint)
 * Throws ServerDecodeUnavailableError on 503/502/504/404, network failure, or manual local-fallback request.
 */
export async function decodeFmSaveViaServer(
  file: File | Blob,
  options: {
    fileName?: string;
    clubHint?: string;
    scope?: FmImportScope;
    fastSync?: boolean;
    layoutBase?: '27.0' | '27.1' | '27.2';
    chunkSizeBytes?: number;
    pollIntervalMs?: number;
    pollTimeoutMs?: number;
    maxPollDurationMs?: number;
    retryBaseDelayMs?: number;
    uploadConcurrency?: number;
    uploadControl?: UploadController;
    enableOfflineAutoPause?: boolean;
    stallTipThresholdMs?: number;
    /** Injectable offline probe for unit testing */
    isOffline?: () => boolean;
    /** Injectable online/offline EventTarget for unit testing */
    networkEvents?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
    onCheckpoint?: (checkpoint: { stage: string; payload: DecodedFmSavePayload }) => void;
    benchmarkId?: string;
  } = {},
  onProgress?: (progress: FmSaveProgressStage) => void,
  fetchImpl: typeof fetch = hubAuthFetch,
  signal?: AbortSignal,
): Promise<DecodedFmSavePayload> {
  const fileName = options.fileName || (file instanceof File ? file.name : 'save.fm');
  const scopeValue =
    options.scope === 'club_and_division' ||
    options.scope === 'full_division' ||
    options.scope === 'full_league'
      ? 'club_and_division'
      : options.scope === 'full_database' || options.scope === 'full_save'
        ? 'full_database'
        : 'club_only';
  const chunkSizeBytes = Math.max(1, options.chunkSizeBytes ?? SERVER_UPLOAD_CHUNK_BYTES);
  const pollIntervalMs = Math.max(10, options.pollIntervalMs ?? SERVER_JOB_POLL_INTERVAL_MS);
  const pollTimeoutMs = Math.max(10, options.pollTimeoutMs ?? SERVER_JOB_POLL_TIMEOUT_MS);
  const maxPollDurationMs = Math.max(20, options.maxPollDurationMs ?? SERVER_JOB_MAX_POLL_MS);
  const retryBaseDelayMs = Math.max(10, options.retryBaseDelayMs ?? 1_000);
  const stallTipThresholdMs = options.stallTipThresholdMs ?? SERVER_STALL_TIP_THRESHOLD_MS;
  const startedAtMs = Date.now();
  const totalBytes = file.size || 0;
  const totalMbLabel = formatBytesMb(totalBytes);

  if (totalBytes > SERVER_MAX_SAVE_BYTES) {
    throw new Error(
      `This .fm save (${totalMbLabel} MB) exceeds the 1024 MB (1 GB) server upload limit.`,
    );
  }

  const controller = options.uploadControl ?? createUploadController();
  const checkIsOffline = options.isOffline ?? isNavigatorOffline;
  const enableOfflineAutoPause =
    options.enableOfflineAutoPause ??
    (typeof window !== 'undefined' && typeof navigator !== 'undefined');
  const networkTarget =
    options.networkEvents ??
    (enableOfflineAutoPause && typeof window !== 'undefined' ? window : undefined);

  const speedTracker = createUploadSpeedTracker(totalBytes, startedAtMs);
  let stallTipVisible = false;
  let uploadedBytes = 0;
  let lastSpeedBytesPerSec: number | null = null;
  let lastEtaSec: number | null = null;

  const elapsedSec = () => Number(((Date.now() - startedAtMs) / 1000).toFixed(1));

  const throwIfCancelledOrFallback = () => {
    if (signal?.aborted) {
      throw new Error('CANCELLED_BY_USER');
    }
    if (controller.isLocalFallbackRequested()) {
      throw new ServerDecodeUnavailableError('Switching to local on-device decoder as requested.');
    }
  };

  const emitUploadProgress = (bytesNow: number, overrideLabel?: string, recordSample = false) => {
    uploadedBytes = Math.max(0, Math.min(totalBytes || bytesNow, bytesNow));
    let pct = totalBytes > 0 ? Math.min(100, Math.round((uploadedBytes / totalBytes) * 100)) : 100;
    if (recordSample) {
      const snap = speedTracker.record(uploadedBytes);
      pct = snap.percent;
      lastSpeedBytesPerSec = snap.bytesPerSec;
      lastEtaSec = snap.etaSec;
    }
    const paused = controller.isPaused();
    const pauseReason = controller.getPauseReason();
    const uploadedMbLabel = formatBytesMb(uploadedBytes);
    const defaultLabel = paused
      ? pauseReason === 'offline'
        ? `Signal dropped at ${pct}% (${uploadedMbLabel} / ${totalMbLabel} MB) — paused safely. Will auto-resume when signal returns.`
        : `Upload paused at ${pct}% (${uploadedMbLabel} / ${totalMbLabel} MB) — tap Resume to continue.`
      : `Uploading save to server (${uploadedMbLabel} / ${totalMbLabel} MB — ${pct}%)…`;

    onProgress?.({
      stage: 'read',
      step: paused
        ? pauseReason === 'offline'
          ? 'Upload Paused (Offline)'
          : 'Upload Paused'
        : 'Server Upload',
      progressPct: pct,
      elapsedSec: elapsedSec(),
      label: overrideLabel ?? defaultLabel,
      transport: 'server_upload',
      bytesUploaded: uploadedBytes,
      totalBytes,
      speedBytesPerSec: paused ? null : lastSpeedBytesPerSec,
      etaSec: paused ? null : lastEtaSec,
      paused,
      pauseReason,
      canPause: true,
      canFallbackToLocal: true,
      stallTipVisible,
    });
  };

  const onBrowserOffline = () => {
    controller.pause('offline');
  };
  const onBrowserOnline = () => {
    if (controller.getPauseReason() === 'offline') {
      controller.resume();
    }
  };

  const unsubscribeController = controller.subscribe((state) => {
    if (state.paused) {
      speedTracker.markPaused();
      emitUploadProgress(uploadedBytes);
    } else if (!state.localFallbackRequested) {
      speedTracker.markResumed();
      emitUploadProgress(uploadedBytes, 'Resuming upload — checking saved progress on server…');
    }
  });

  if (
    enableOfflineAutoPause &&
    networkTarget &&
    typeof networkTarget.addEventListener === 'function'
  ) {
    networkTarget.addEventListener('offline', onBrowserOffline);
    networkTarget.addEventListener('online', onBrowserOnline);
  }

  const cleanupListeners = () => {
    unsubscribeController();
    if (
      enableOfflineAutoPause &&
      networkTarget &&
      typeof networkTarget.removeEventListener === 'function'
    ) {
      networkTarget.removeEventListener('offline', onBrowserOffline);
      networkTarget.removeEventListener('online', onBrowserOnline);
    }
  };

  const fetchOrThrowUnavailable = async (
    url: string,
    init: RequestInit,
    allowFallbackStatus: boolean,
    timeoutMs?: number,
    pauseSignal?: AbortSignal,
  ): Promise<Response> => {
    throwIfCancelledOrFallback();
    let res: Response;
    const reqController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const onCallerAbort = () => reqController?.abort();
    const onPauseAbort = () => reqController?.abort();
    signal?.addEventListener('abort', onCallerAbort, { once: true });
    pauseSignal?.addEventListener('abort', onPauseAbort, { once: true });
    let timedOut = false;
    const reqTimer =
      reqController && timeoutMs
        ? setTimeout(() => {
            timedOut = true;
            reqController.abort();
          }, timeoutMs)
        : null;
    try {
      res = await fetchImpl(url, {
        ...init,
        signal: reqController?.signal ?? signal,
      });
    } catch (err: unknown) {
      if (signal?.aborted) {
        throw new Error('CANCELLED_BY_USER');
      }
      if (controller.isLocalFallbackRequested()) {
        throw new ServerDecodeUnavailableError(
          'Switching to local on-device decoder as requested.',
        );
      }
      if (pauseSignal?.aborted || controller.isPaused()) {
        throw new UploadPausedInterruption();
      }
      if (!timedOut && err instanceof Error && err.name === 'AbortError') {
        throw new Error('CANCELLED_BY_USER');
      }
      throw new ServerDecodeUnavailableError(
        timedOut
          ? SAVE_IMPORT_ERROR_COPY.server_timeout
          : SAVE_IMPORT_ERROR_COPY.server_unreachable,
      );
    } finally {
      if (reqTimer) clearTimeout(reqTimer);
      signal?.removeEventListener('abort', onCallerAbort);
      pauseSignal?.removeEventListener('abort', onPauseAbort);
    }

    if (allowFallbackStatus && (isTransientServerStatus(res.status) || res.status === 404)) {
      throw new ServerDecodeUnavailableError(
        `Server decoder unavailable (HTTP ${res.status}).`,
        res.status,
      );
    }
    return res;
  };

  let uploadId = '';
  let supportsParallelChunks = false;

  const initUploadSession = async (): Promise<{
    uploadId: string;
    supportsParallelChunks: boolean;
  }> => {
    const initRes = await fetchOrThrowUnavailable(
      '/api/fm27/decode-save/init',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalBytes }),
      },
      true,
      SERVER_INIT_TIMEOUT_MS,
      controller.getAttemptSignal(),
    );
    if (!initRes.ok) {
      throw new Error(
        await readErrorMessageFromResponse(
          initRes,
          `Failed to initialize server upload (HTTP ${initRes.status}).`,
        ),
      );
    }
    const initBody = (await initRes.json()) as {
      uploadId?: string;
      supportsParallelChunks?: boolean;
    };
    if (!initBody?.uploadId) {
      throw new Error('Server did not return an uploadId.');
    }
    return {
      uploadId: initBody.uploadId,
      supportsParallelChunks: initBody.supportsParallelChunks === true,
    };
  };

  try {
    throwIfCancelledOrFallback();

    // 1. Initialize chunked upload session before emitting upload progress so
    //    unavailable-server fallback (503/404/network/timeout) does not flash upload UI.
    const initialized = await initUploadSession();
    uploadId = initialized.uploadId;
    supportsParallelChunks = initialized.supportsParallelChunks;

    emitUploadProgress(0, `Uploading save to server (0.0 / ${totalMbLabel} MB — 0%)…`);

    // Build ordered chunk descriptors
    const chunks: Array<{ offset: number; end: number }> = [];
    for (let off = 0; off < totalBytes; off += chunkSizeBytes) {
      chunks.push({ offset: off, end: Math.min(off + chunkSizeBytes, totalBytes) });
    }
    const chunkByOffset = new Map<number, { offset: number; end: number }>();
    for (const c of chunks) {
      chunkByOffset.set(c.offset, c);
    }
    const completedOffsets = new Set<number>();

    const recomputeCompletedBytes = (): number => {
      let total = 0;
      for (const off of completedOffsets) {
        const desc = chunkByOffset.get(off);
        if (desc) total += desc.end - desc.offset;
      }
      return total;
    };

    const reconcileWithServerStatus = async (): Promise<
      'reconciled' | 'restarted' | 'still_offline'
    > => {
      throwIfCancelledOrFallback();
      const attemptSignal = controller.getAttemptSignal();
      let statusRes: Response;
      try {
        statusRes = await fetchOrThrowUnavailable(
          `/api/fm27/decode-save/upload/${encodeURIComponent(uploadId)}/status`,
          { method: 'GET', cache: 'no-store' },
          false,
          SERVER_INIT_TIMEOUT_MS,
          attemptSignal,
        );
      } catch (err: unknown) {
        if (err instanceof UploadPausedInterruption) {
          return 'still_offline';
        }
        if (
          err instanceof ServerDecodeUnavailableError &&
          enableOfflineAutoPause &&
          checkIsOffline()
        ) {
          controller.pause('offline');
          return 'still_offline';
        }
        throw err;
      }

      if (statusRes.status === 404) {
        // Server restarted or 15-minute inactivity hold expired — start a fresh upload session cleanly
        completedOffsets.clear();
        uploadedBytes = 0;
        speedTracker.reset(totalBytes);
        emitUploadProgress(0, 'Server hold expired — restarting upload cleanly from 0%…');
        const fresh = await initUploadSession();
        uploadId = fresh.uploadId;
        supportsParallelChunks = fresh.supportsParallelChunks;
        return 'restarted';
      }

      if (isTransientServerStatus(statusRes.status)) {
        if (enableOfflineAutoPause && checkIsOffline()) {
          controller.pause('offline');
          return 'still_offline';
        }
        throw new ServerDecodeUnavailableError(
          `Server upload status unavailable (HTTP ${statusRes.status}).`,
          statusRes.status,
        );
      }

      if (!statusRes.ok) {
        throw new Error(
          await readErrorMessageFromResponse(
            statusRes,
            `Failed to check resumable upload status (HTTP ${statusRes.status}).`,
          ),
        );
      }

      const statusBody = (await statusRes.json()) as {
        bytesReceived?: number;
        receivedOffsets?: number[];
        receivedRanges?: Array<{ offset?: number; length?: number }>;
      };

      const validRanges = Array.isArray(statusBody.receivedRanges)
        ? statusBody.receivedRanges.filter(
            (r): r is { offset: number; length: number } =>
              Boolean(r) &&
              typeof r.offset === 'number' &&
              Number.isFinite(r.offset) &&
              typeof r.length === 'number' &&
              r.length > 0,
          )
        : [];

      if (validRanges.length > 0) {
        for (const c of chunks) {
          const fullyCovered = validRanges.some(
            (r) => r.offset <= c.offset && r.offset + r.length >= c.end,
          );
          if (fullyCovered) {
            completedOffsets.add(c.offset);
          }
        }
      } else if (
        Array.isArray(statusBody.receivedOffsets) &&
        statusBody.receivedOffsets.length > 0
      ) {
        for (const offset of statusBody.receivedOffsets) {
          if (chunkByOffset.has(offset)) {
            completedOffsets.add(offset);
          }
        }
      } else if (typeof statusBody.bytesReceived === 'number' && statusBody.bytesReceived > 0) {
        for (const c of chunks) {
          if (c.end <= statusBody.bytesReceived) {
            completedOffsets.add(c.offset);
          }
        }
      }

      uploadedBytes = recomputeCompletedBytes();
      emitUploadProgress(uploadedBytes);
      return 'reconciled';
    };

    // One reader at a time: Google Drive / iOS Files cloud providers deadlock when
    // two content:// reads overlap, even though network writes may run in parallel.
    let readQueueTail: Promise<void> = Promise.resolve();
    const readChunkInOrder = <T>(read: () => Promise<T>): Promise<T> => {
      const result = readQueueTail.then(read, read);
      readQueueTail = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    };

    const uploadSingleChunk = async (
      chunk: { offset: number; end: number },
      effectiveSignal?: AbortSignal,
      pauseSignal?: AbortSignal,
    ): Promise<void> => {
      throwIfCancelledOrFallback();
      const activeSignal = effectiveSignal ?? signal;
      // Materialize the 2 MB slice into an ArrayBuffer with a timeout before fetch().
      // On mobile (Android Chrome / iOS Safari), passing a raw Google Drive content:// Blob
      // directly to fetch() can hang indefinitely or fail with ERR_UPLOAD_FILE_CHANGED.
      const chunkBuffer = await readChunkInOrder(() =>
        readBlobChunkWithTimeout(
          file.slice(chunk.offset, chunk.end),
          SERVER_CHUNK_READ_TIMEOUT_MS,
          activeSignal,
          pauseSignal,
          stallTipVisible
            ? undefined
            : {
                thresholdMs: stallTipThresholdMs,
                onStall: () => {
                  stallTipVisible = true;
                  emitUploadProgress(
                    uploadedBytes,
                    `Still reading ${fileName} from device storage (${formatBytesMb(uploadedBytes)} / ${totalMbLabel} MB)…`,
                  );
                },
              },
        ),
      );
      const chunkByteLength = chunkBuffer.byteLength;
      // Allocate the Blob wrapper once per chunk so retries don't churn mobile GC
      const chunkBlob = new Blob([chunkBuffer], { type: 'application/octet-stream' });
      let chunkUploaded = false;

      for (let attempt = 0; attempt <= SERVER_CHUNK_MAX_RETRIES; attempt++) {
        throwIfCancelledOrFallback();
        if (pauseSignal?.aborted || controller.isPaused()) {
          throw new UploadPausedInterruption();
        }

        let chunkRes: Response | null = null;
        let networkError = false;
        const attemptController =
          typeof AbortController !== 'undefined' ? new AbortController() : null;
        const onAttemptAbort = () => attemptController?.abort();
        const onPauseAbort = () => attemptController?.abort();
        activeSignal?.addEventListener('abort', onAttemptAbort, { once: true });
        pauseSignal?.addEventListener('abort', onPauseAbort, { once: true });
        let timedOut = false;
        const chunkTimer = attemptController
          ? setTimeout(() => {
              timedOut = true;
              attemptController.abort();
            }, SERVER_CHUNK_UPLOAD_TIMEOUT_MS)
          : null;
        try {
          chunkRes = await fetchImpl('/api/fm27/decode-save/chunk', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'x-fm-upload-id': uploadId,
              'x-fm-chunk-offset': String(chunk.offset),
              'x-fm-chunk-length': String(chunkByteLength),
            },
            body: chunkBlob,
            signal: attemptController?.signal ?? activeSignal,
          });
        } catch (err: unknown) {
          if (signal?.aborted) {
            throw new Error('CANCELLED_BY_USER');
          }
          if (controller.isLocalFallbackRequested()) {
            throw new ServerDecodeUnavailableError(
              'Switching to local on-device decoder as requested.',
            );
          }
          if (pauseSignal?.aborted || controller.isPaused()) {
            throw new UploadPausedInterruption();
          }
          if (
            !timedOut &&
            (activeSignal?.aborted || (err instanceof Error && err.name === 'AbortError'))
          ) {
            throw new Error('CANCELLED_BY_USER');
          }
          networkError = true;
        } finally {
          if (chunkTimer) clearTimeout(chunkTimer);
          activeSignal?.removeEventListener('abort', onAttemptAbort);
          pauseSignal?.removeEventListener('abort', onPauseAbort);
        }

        if (chunkRes && chunkRes.ok) {
          chunkUploaded = true;
          break;
        }

        const status = chunkRes?.status ?? 0;

        // If browser went offline mid-chunk, auto-pause cleanly instead of burning retries
        if (networkError && enableOfflineAutoPause && checkIsOffline()) {
          controller.pause('offline');
          throw new UploadPausedInterruption();
        }

        // 404 means server restarted and lost the in-memory upload session -> fall back cleanly
        if (status === 404) {
          throw new ServerDecodeUnavailableError(
            'Server restarted during upload; switching to local browser decoder.',
            404,
          );
        }

        const canRetry = networkError || isTransientServerStatus(status);
        if (canRetry && attempt < SERVER_CHUNK_MAX_RETRIES) {
          const nextAttempt = attempt + 2;
          const maxAttempts = SERVER_CHUNK_MAX_RETRIES + 1;
          emitUploadProgress(
            uploadedBytes,
            `Connection blip${status ? ` (HTTP ${status})` : ''} — retrying chunk (attempt ${nextAttempt}/${maxAttempts})…`,
          );
          await sleepWithAbort(
            retryBaseDelayMs * Math.pow(2, attempt),
            effectiveSignal ?? signal,
            pauseSignal,
          );
          continue;
        }

        if (canRetry) {
          if (enableOfflineAutoPause && checkIsOffline()) {
            controller.pause('offline');
            throw new UploadPausedInterruption();
          }
          throw new ServerDecodeUnavailableError(
            status
              ? `Server upload interrupted (HTTP ${status}); switching to local browser decoder.`
              : 'Server upload unreachable; switching to local browser decoder.',
            status || undefined,
          );
        }

        throw new Error(
          chunkRes
            ? await readErrorMessageFromResponse(
                chunkRes,
                `Chunk upload failed (HTTP ${chunkRes.status}).`,
              )
            : 'Chunk upload failed.',
        );
      }

      if (!chunkUploaded) {
        throw new ServerDecodeUnavailableError(
          'Server chunk upload did not complete; switching to local browser decoder.',
        );
      }
    };

    // 2. Upload chunks — 4-way parallel when the server advertises supportsParallelChunks.
    // Reads are serialized inside uploadSingleChunk so cloud files stay safe.
    const defaultConcurrency = isMobileBrowser()
      ? SERVER_MOBILE_UPLOAD_CONCURRENCY
      : SERVER_UPLOAD_CONCURRENCY;
    const requestedConcurrency = Math.max(
      1,
      Math.min(8, options.uploadConcurrency ?? defaultConcurrency),
    );

    try {
      while (completedOffsets.size < chunks.length) {
        throwIfCancelledOrFallback();

        if (controller.isPaused()) {
          const resumeOutcome = await controller.waitUntilResumed(signal);
          if (resumeOutcome === 'fallback') {
            throw new ServerDecodeUnavailableError(
              'Switching to local on-device decoder as requested.',
            );
          }
          const rec = await reconcileWithServerStatus();
          if (rec === 'still_offline') {
            continue;
          }
          if (completedOffsets.size >= chunks.length) {
            break;
          }
        }

        const remainingChunks = chunks.filter((c) => !completedOffsets.has(c.offset));
        if (remainingChunks.length === 0) break;

        const pauseSignal = controller.getAttemptSignal();
        const useParallelUpload =
          supportsParallelChunks && remainingChunks.length > 1 && requestedConcurrency > 1;

        try {
          if (useParallelUpload) {
            const poolController =
              typeof AbortController !== 'undefined' ? new AbortController() : null;
            const onCallerAbort = () => poolController?.abort();
            signal?.addEventListener('abort', onCallerAbort, { once: true });

            let nextIndex = 0;
            let firstError: unknown = null;
            let sawPause = false;

            const worker = async () => {
              while (true) {
                if (
                  firstError ||
                  sawPause ||
                  signal?.aborted ||
                  poolController?.signal.aborted ||
                  controller.isPaused() ||
                  controller.isLocalFallbackRequested()
                ) {
                  return;
                }
                const idx = nextIndex++;
                if (idx >= remainingChunks.length) return;
                const chunk = remainingChunks[idx];
                try {
                  await uploadSingleChunk(chunk, poolController?.signal ?? signal, pauseSignal);
                  completedOffsets.add(chunk.offset);
                  emitUploadProgress(recomputeCompletedBytes(), undefined, true);
                } catch (err) {
                  if (err instanceof UploadPausedInterruption) {
                    sawPause = true;
                    return;
                  }
                  if (!firstError) {
                    firstError = err;
                    poolController?.abort();
                  }
                  return;
                }
              }
            };

            try {
              const workerCount = Math.min(requestedConcurrency, remainingChunks.length);
              await Promise.all(Array.from({ length: workerCount }, () => worker()));
            } finally {
              signal?.removeEventListener('abort', onCallerAbort);
            }

            if (signal?.aborted) {
              throw new Error('CANCELLED_BY_USER');
            }
            if (controller.isLocalFallbackRequested()) {
              throw new ServerDecodeUnavailableError(
                'Switching to local on-device decoder as requested.',
              );
            }
            if (sawPause || controller.isPaused()) {
              continue;
            }
            if (firstError) {
              throw firstError;
            }
          } else {
            for (const chunk of remainingChunks) {
              if (controller.isPaused()) {
                throw new UploadPausedInterruption();
              }
              await uploadSingleChunk(chunk, signal, pauseSignal);
              completedOffsets.add(chunk.offset);
              emitUploadProgress(recomputeCompletedBytes(), undefined, true);
            }
          }
        } catch (waveErr: unknown) {
          if (waveErr instanceof UploadPausedInterruption) {
            continue;
          }
          throw waveErr;
        }
      }
    } catch (uploadErr) {
      if (uploadId) {
        void Promise.resolve(
          fetchImpl(`/api/fm27/decode-save/upload/${encodeURIComponent(uploadId)}`, {
            method: 'DELETE',
          }),
        ).catch(() => {
          // non-blocking cleanup
        });
      }
      throw uploadErr;
    }

    // 3. Finalize upload & start async Python decode job
    throwIfCancelledOrFallback();
    const syncModeLabel = options.fastSync ? 'Fast Sync' : 'Full Sync';
    onProgress?.({
      stage: 'parse',
      step: `Server ${syncModeLabel}`,
      elapsedSec: elapsedSec(),
      label: `Starting native server ${syncModeLabel} decode…`,
      transport: 'server_decode',
      canPause: false,
      canFallbackToLocal: true,
    });

    const finishRes = await fetchOrThrowUnavailable(
      '/api/fm27/decode-save/finish',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          uploadId,
          filename: fileName,
          scope: scopeValue,
          fastSync: Boolean(options.fastSync),
          clubHint: options.clubHint || '',
          ...(options.layoutBase ? { layoutBase: options.layoutBase } : {}),
        }),
      },
      true,
      SERVER_INIT_TIMEOUT_MS,
      controller.getAttemptSignal(),
    );

    if (!finishRes.ok) {
      throw new Error(
        await readErrorMessageFromResponse(
          finishRes,
          `Failed to start server decode job (HTTP ${finishRes.status}).`,
        ),
      );
    }

    const finishBody = (await finishRes.json()) as { jobId?: string };
    const jobId = finishBody?.jobId;
    if (!jobId) {
      throw new Error('Server did not return a decode jobId.');
    }

    // 4. Poll async decode job every 1.2 seconds until done or error
    let lastProgress = 'Opening .fm save…';
    let consecutivePollErrors = 0;
    let emittedCheckpointStage: string | null = null;
    const pollStartedAtMs = Date.now();
    while (true) {
      throwIfCancelledOrFallback();
      if (Date.now() - pollStartedAtMs >= maxPollDurationMs) {
        throw new ServerDecodeUnavailableError(
          'Server decode timed out before completing; switching to local browser decoder.',
          504,
        );
      }

      let jobRes: Response;
      const pollController = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const onCallerAbortPoll = () => pollController?.abort();
      const pauseSignal = controller.getAttemptSignal();
      const onPauseAbortPoll = () => pollController?.abort();
      signal?.addEventListener('abort', onCallerAbortPoll, { once: true });
      pauseSignal?.addEventListener('abort', onPauseAbortPoll, { once: true });
      let pollTimedOut = false;
      const pollTimer =
        pollController && pollTimeoutMs > 0
          ? setTimeout(() => {
              pollTimedOut = true;
              pollController.abort();
            }, pollTimeoutMs)
          : null;
      try {
        try {
          jobRes = await fetchImpl(`/api/fm27/decode-save/job/${encodeURIComponent(jobId)}`, {
            method: 'GET',
            cache: 'no-store',
            signal: pollController?.signal ?? signal,
          });
        } finally {
          if (pollTimer !== null) clearTimeout(pollTimer);
          signal?.removeEventListener('abort', onCallerAbortPoll);
          pauseSignal?.removeEventListener('abort', onPauseAbortPoll);
        }
      } catch (err: unknown) {
        if (signal?.aborted) {
          throw new Error('CANCELLED_BY_USER');
        }
        if (controller.isLocalFallbackRequested()) {
          throw new ServerDecodeUnavailableError(
            'Switching to local on-device decoder as requested.',
          );
        }
        if (err instanceof Error && err.name === 'AbortError' && !pollTimedOut) {
          throw new Error('CANCELLED_BY_USER');
        }
        consecutivePollErrors += 1;
        if (consecutivePollErrors >= SERVER_POLL_MAX_RETRIES) {
          throw new ServerDecodeUnavailableError(
            'Lost connection while checking server decode progress; switching to local browser decoder.',
          );
        }
        onProgress?.({
          stage: 'parse',
          step: `Server ${syncModeLabel}`,
          elapsedSec: elapsedSec(),
          label: `Server busy — reconnecting to decode status (${consecutivePollErrors}/${SERVER_POLL_MAX_RETRIES})…`,
          transport: 'server_decode',
          canPause: false,
          canFallbackToLocal: true,
        });
        try {
          await sleepWithAbort(
            Math.min(3_000, Math.max(pollIntervalMs, retryBaseDelayMs * consecutivePollErrors)),
            signal,
            controller.getAttemptSignal(),
          );
        } catch (sleepErr) {
          if (sleepErr instanceof UploadPausedInterruption) {
            throwIfCancelledOrFallback();
          } else {
            throw sleepErr;
          }
        }
        continue;
      }

      if (isTransientServerStatus(jobRes.status)) {
        consecutivePollErrors += 1;
        if (consecutivePollErrors >= SERVER_POLL_MAX_RETRIES) {
          throw new ServerDecodeUnavailableError(
            `Server decoder unavailable (HTTP ${jobRes.status}); switching to local browser decoder.`,
            jobRes.status,
          );
        }
        onProgress?.({
          stage: 'parse',
          step: `Server ${syncModeLabel}`,
          elapsedSec: elapsedSec(),
          label: `Server busy (HTTP ${jobRes.status}) — reconnecting to decode status (${consecutivePollErrors}/${SERVER_POLL_MAX_RETRIES})…`,
          transport: 'server_decode',
          canPause: false,
          canFallbackToLocal: true,
        });
        try {
          await sleepWithAbort(
            Math.min(3_000, Math.max(pollIntervalMs, retryBaseDelayMs * consecutivePollErrors)),
            signal,
            controller.getAttemptSignal(),
          );
        } catch (sleepErr) {
          if (sleepErr instanceof UploadPausedInterruption) {
            throwIfCancelledOrFallback();
          } else {
            throw sleepErr;
          }
        }
        continue;
      }

      // 404 on an active job means the Render container restarted mid-decode and cleared in-memory jobs -> fall back cleanly
      if (jobRes.status === 404) {
        throw new ServerDecodeUnavailableError(
          'Server restarted during decode; switching to local browser decoder.',
          404,
        );
      }

      // 507 = the server memory limit OOM-killed the Python child. Fall back to
      // Pyodide / Fast Sync immediately instead of retrying for minutes.
      if (jobRes.status === 507) {
        throw new ServerDecodeUnavailableError(
          await readErrorMessageFromResponse(
            jobRes,
            'Server ran out of memory while decoding this .fm save; switching to local browser decoder.',
          ),
          507,
        );
      }

      consecutivePollErrors = 0;

      if (!jobRes.ok) {
        throw new Error(
          await readErrorMessageFromResponse(
            jobRes,
            `Failed to check server decode status (HTTP ${jobRes.status}).`,
          ),
        );
      }

      if (options.benchmarkId) {
        markSaveLoadStage(options.benchmarkId, 'transfer_start', { overwrite: true });
      }
      const jobData = (await jobRes.json()) as {
        status?: 'running' | 'done' | 'error';
        progress?: string;
        payload?: DecodedFmSavePayload;
        checkpointStage?: string;
        checkpointPayload?: DecodedFmSavePayload;
        serverStageTimingsMs?: Record<string, number>;
        error?: string;
      };
      if (options.benchmarkId) {
        markSaveLoadStage(options.benchmarkId, 'transfer_complete', { overwrite: true });
      }

      if (options.benchmarkId && jobData.serverStageTimingsMs) {
        recordSaveLoadDetails(options.benchmarkId, jobData.serverStageTimingsMs);
      }

      if (jobData.progress && jobData.progress.trim()) {
        lastProgress = jobData.progress.trim();
      }

      if (
        jobData.status === 'running' &&
        jobData.checkpointPayload &&
        isValidSquadCheckpoint(jobData.checkpointPayload)
      ) {
        const cpStage = jobData.checkpointStage || 'stage_2_club_core';
        if (emittedCheckpointStage !== cpStage) {
          emittedCheckpointStage = cpStage;
          try {
            options.onCheckpoint?.({
              stage: cpStage,
              payload: jobData.checkpointPayload,
            });
          } catch {
            // Never let a UI checkpoint listener abort the background decode
          }
        }
      }

      if (jobData.status === 'done' && jobData.payload) {
        onProgress?.({
          stage: 'parse',
          stageCode: 'server_complete',
          step: 'Finalising save',
          progressPct: 100,
          elapsedSec: elapsedSec(),
          label: `Save read complete — updating your club hub…`,
          technicalDetail: `Server ${syncModeLabel} complete`,
          transport: 'server_decode',
          canPause: false,
          canFallbackToLocal: false,
        });
        return jobData.payload;
      }

      if (jobData.status === 'error') {
        throw new Error(jobData.error || 'Server .fm decode failed.');
      }

      onProgress?.({
        stage: 'parse',
        stageCode: 'server_running',
        step: `Server ${syncModeLabel}`,
        elapsedSec: elapsedSec(),
        label: `Server ${syncModeLabel}: ${lastProgress}`,
        technicalDetail: lastProgress,
        transport: 'server_decode',
        canPause: false,
        canFallbackToLocal: true,
      });

      try {
        await sleepWithAbort(pollIntervalMs, signal, controller.getAttemptSignal());
      } catch (sleepErr) {
        if (sleepErr instanceof UploadPausedInterruption) {
          throwIfCancelledOrFallback();
        } else {
          throw sleepErr;
        }
      }
    }
  } finally {
    cleanupListeners();
  }
}

/**
 * Terminates an active .fm save decode (server upload or browser worker) immediately.
 */
export function cancelFmSaveDecode(reason: string = 'CANCELLED_BY_USER'): void {
  isJobActive = false;
  if (activeCancelFn) {
    const fn = activeCancelFn;
    activeCancelFn = null;
    fn();
  } else {
    terminateSharedDecoderWorker();
  }
  if (reason !== 'CANCELLED_BY_USER') {
    console.warn(`[fmSaveReader] Active decode terminated: ${reason}`);
  }
}

/**
 * Decodes a .fm save locally inside the browser Web Worker (Pyodide + fmsave) with
 * 90s inactivity watchdog, 300s hard ceiling, and Progressive Checkpoint Recovery.
 */
export function decodeFmSaveInBrowserWorker(
  file: File,
  onProgress?: (progress: FmSaveProgressStage) => void,
  options: {
    clubHint?: string;
    scope?: FmImportScope;
    fastSync?: boolean;
    includeDeepForensics?: boolean;
    layoutBase?: '27.0' | '27.1' | '27.2';
    onCheckpoint?: (checkpoint: { stage: string; payload: DecodedFmSavePayload }) => void;
    benchmarkId?: string;
    /** Optional worker factory for deterministic unit tests (defaults to shared Worker). */
    workerFactory?: () => Worker;
    /** Optional document-like visibility target for deterministic unit tests. */
    documentTarget?: Pick<
      Document,
      'visibilityState' | 'addEventListener' | 'removeEventListener'
    > | null;
    /** Optional clock seam for deterministic timeout and visibility tests. */
    now?: () => number;
    /** Optional inactivity watchdog timeout override for tests. */
    inactivityTimeoutMs?: number;
    /** Optional hard ceiling timeout override for tests. */
    hardCeilingMs?: number;
  } = {},
): Promise<DecodedFmSavePayload> {
  const clubHint = options.clubHint || '';
  const scope: FmImportScope = options.scope || 'managed_club_only';
  const fastSync = Boolean(options.fastSync);
  const includeDeepForensics = Boolean(options.includeDeepForensics);
  const layoutBase = options.layoutBase;
  const usesCustomWorker = typeof options.workerFactory === 'function';
  const getNow = options.now ?? Date.now;
  const inactivityTimeoutMs = options.inactivityTimeoutMs ?? WORKER_INACTIVITY_TIMEOUT_MS;
  const hardCeilingMs = options.hardCeilingMs ?? WORKER_HARD_CEILING_MS;
  const docTarget =
    options.documentTarget !== undefined
      ? options.documentTarget
      : typeof document !== 'undefined'
        ? document
        : null;

  return new Promise((resolve, reject) => {
    const worker = usesCustomWorker ? options.workerFactory!() : getFmSaveWorker();
    const requestId = ++requestCounter;
    const startedAtMs = getNow();
    let lastStageLabel = 'Initializing local .fm reader';
    let latestCheckpoint: { stage: string; payload: DecodedFmSavePayload } | null = null;
    let settled = false;
    isJobActive = true;

    let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
    let hardCeilingTimer: ReturnType<typeof setTimeout> | null = null;
    let hiddenAtMs: number | null = null;
    let ceilingDeadlineMs = 0;

    const terminateActiveWorker = () => {
      if (usesCustomWorker) {
        worker.terminate?.();
      } else {
        terminateSharedDecoderWorker();
      }
    };

    const cleanup = () => {
      if (inactivityTimer) {
        clearTimeout(inactivityTimer);
        inactivityTimer = null;
      }
      if (hardCeilingTimer) {
        clearTimeout(hardCeilingTimer);
        hardCeilingTimer = null;
      }
      isJobActive = false;
      activeCancelFn = null;
      if (options.documentTarget !== undefined) {
        options.documentTarget?.removeEventListener?.('visibilitychange', handleVisibilityChange);
      } else if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      worker.removeEventListener?.('message', handleMessage);
      worker.removeEventListener?.('error', handleError);
      worker.removeEventListener?.('messageerror', handleMessageError);
    };

    const recoverOrReject = (
      reason: 'inactivity' | 'ceiling' | 'error',
      errorMessage: string,
      limitMs?: number,
    ) => {
      if (settled) return;
      settled = true;
      const elapsedMs = getNow() - startedAtMs;
      const elapsedSec = elapsedMs / 1000;
      cleanup();
      terminateActiveWorker();

      if (latestCheckpoint && isValidSquadCheckpoint(latestCheckpoint.payload)) {
        const warning = buildCheckpointRecoveryWarning(
          reason,
          lastStageLabel,
          elapsedSec,
          latestCheckpoint.stage,
          limitMs !== undefined ? Math.round(limitMs / 1000) : undefined,
        );
        resolve(applyCheckpointRecoveryWarning(latestCheckpoint.payload, warning, elapsedMs));
        return;
      }

      reject(new Error(errorMessage));
    };

    const failWithTimeout = (kind: 'inactivity' | 'ceiling', limitMs: number) => {
      const elapsedSec = (getNow() - startedAtMs) / 1000;
      recoverOrReject(
        kind,
        formatWorkerTimeoutMessage(kind, lastStageLabel, elapsedSec, Math.round(limitMs / 1000)),
        limitMs,
      );
    };

    const scheduleInactivity = () => {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      inactivityTimer = setTimeout(
        () => failWithTimeout('inactivity', inactivityTimeoutMs),
        inactivityTimeoutMs,
      );
    };

    const scheduleCeiling = () => {
      if (hardCeilingTimer) clearTimeout(hardCeilingTimer);
      const remainingMs = Math.max(0, ceilingDeadlineMs - getNow());
      hardCeilingTimer = setTimeout(() => failWithTimeout('ceiling', hardCeilingMs), remainingMs);
    };

    const resetInactivityWatchdog = () => {
      // Background tabs are throttled, so hidden time must not count as a stall.
      if (hiddenAtMs !== null) {
        if (inactivityTimer) {
          clearTimeout(inactivityTimer);
          inactivityTimer = null;
        }
        return;
      }
      scheduleInactivity();
    };

    const handleVisibilityChange = () => {
      if (!docTarget || settled) return;
      if (docTarget.visibilityState === 'hidden') {
        if (hiddenAtMs === null) {
          hiddenAtMs = getNow();
          if (inactivityTimer) {
            clearTimeout(inactivityTimer);
            inactivityTimer = null;
          }
          if (hardCeilingTimer) {
            clearTimeout(hardCeilingTimer);
            hardCeilingTimer = null;
          }
        }
        return;
      }
      if (docTarget.visibilityState !== 'visible' || hiddenAtMs === null) return;
      const hiddenMs = Math.max(0, getNow() - hiddenAtMs);
      hiddenAtMs = null;
      // Extend the hard ceiling by exactly the time spent suspended.
      ceilingDeadlineMs += hiddenMs;
      if (!isJobActive) return;
      scheduleCeiling();
      scheduleInactivity();
    };

    if (docTarget && typeof docTarget.addEventListener === 'function') {
      docTarget.addEventListener('visibilitychange', handleVisibilityChange);
      if (docTarget.visibilityState === 'hidden') {
        hiddenAtMs = getNow();
      }
    }

    const handleMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg || msg.requestId !== requestId) return;

      if (msg.type === 'stage') {
        lastStageLabel = msg.label || lastStageLabel;
        resetInactivityWatchdog();
        if (onProgress) {
          onProgress({
            stage: msg.stage,
            stageCode: typeof msg.stageCode === 'string' ? msg.stageCode : undefined,
            step: msg.step,
            phase: typeof msg.phase === 'string' ? msg.phase : undefined,
            progressPct: typeof msg.progressPct === 'number' ? msg.progressPct : undefined,
            label: msg.label,
            technicalDetail:
              typeof msg.technicalDetail === 'string' ? msg.technicalDetail : undefined,
            elapsedSec:
              typeof msg.elapsedSec === 'number'
                ? msg.elapsedSec
                : Number(((getNow() - startedAtMs) / 1000).toFixed(1)),
            transport: 'browser_worker',
            canPause: false,
            canFallbackToLocal: false,
          });
        }
      } else if (msg.type === 'checkpoint') {
        resetInactivityWatchdog();
        const cpPayload = msg.payload || msg.data;
        if (isValidSquadCheckpoint(cpPayload)) {
          latestCheckpoint = {
            stage: String(msg.stage || 'stage_1_squad'),
            payload: cpPayload as DecodedFmSavePayload,
          };
          try {
            options.onCheckpoint?.(latestCheckpoint);
          } catch {
            // Never let a UI checkpoint listener abort the worker decode
          }
        }
      } else if (msg.type === 'result' && (msg.data || msg.payload)) {
        if (settled) return;
        settled = true;
        cleanup();
        terminateActiveWorker();
        if (options.benchmarkId) {
          markSaveLoadStage(options.benchmarkId, 'transfer_start', { overwrite: true });
          markSaveLoadStage(options.benchmarkId, 'transfer_complete', { overwrite: true });
        }
        resolve((msg.data || msg.payload) as DecodedFmSavePayload);
      } else if (msg.type === 'error') {
        if (typeof msg.technicalDetail === 'string' && msg.technicalDetail.trim()) {
          console.warn(`[fmSaveReader] Technical detail: ${msg.technicalDetail}`);
        }
        recoverOrReject('error', msg.message || 'Failed to decode .fm save file.');
      }
    };

    const handleError = (err: ErrorEvent) => {
      recoverOrReject(
        'error',
        err.message ||
          'The local .fm reader worker stopped unexpectedly (often due to browser memory limits on mobile). Try enabling "Fast Sync (Club Core — Recommended on Mobile)" or retry on desktop.',
      );
    };

    const handleMessageError = () => {
      recoverOrReject(
        'error',
        'Could not transfer decoded data from the local .fm reader worker. Please try again.',
      );
    };

    activeCancelFn = () => {
      if (settled) return;
      settled = true;
      cleanup();
      terminateActiveWorker();
      reject(new Error('CANCELLED_BY_USER'));
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.addEventListener('messageerror', handleMessageError);
    ceilingDeadlineMs = getNow() + hardCeilingMs;
    if (hiddenAtMs === null) {
      resetInactivityWatchdog();
      scheduleCeiling();
    }

    worker.postMessage({
      type: 'parse_fm',
      file,
      requestId,
      clubHint,
      scope,
      fastSync,
      includeDeepForensics,
      layoutBase,
    });
  });
}

/**
 * Injectable server-first orchestrator (unit-testable):
 * 1) Connects directly to the chunked `/api/fm27/decode-save` upload flow (no pre-probe)
 *    with Full Sync (`fastSync=false` by default).
 * 2) Automatically falls back to the local browser Pyodide worker if the server
 *    returns 503/507/unreachable or fails during upload/decode.
 */
export async function decodeFmSaveWithServerFirst(
  file: File | Blob,
  onProgress?: (progress: FmSaveProgressStage) => void,
  options: DecodeFmSaveOptions & {
    fileName?: string;
    viewportWidth?: number;
    chunkSizeBytes?: number;
    pollIntervalMs?: number;
    pollTimeoutMs?: number;
    maxPollDurationMs?: number;
    retryBaseDelayMs?: number;
    uploadConcurrency?: number;
    isOffline?: () => boolean;
    networkEvents?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
    deviceMemoryGb?: number;
    isMobileDevice?: boolean;
  } = {},
  deps: {
    fetchImpl?: typeof fetch;
    browserFallback?: (
      file: File | Blob,
      onProgress: ((progress: FmSaveProgressStage) => void) | undefined,
      opts: {
        clubHint?: string;
        scope?: FmImportScope;
        fastSync?: boolean;
        includeDeepForensics?: boolean;
        layoutBase?: '27.0' | '27.1' | '27.2';
        onCheckpoint?: (checkpoint: { stage: string; payload: DecodedFmSavePayload }) => void;
        benchmarkId?: string;
      },
    ) => Promise<DecodedFmSavePayload>;
    signal?: AbortSignal;
  } = {},
): Promise<DecodedFmSavePayload> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const browserFallback =
    deps.browserFallback ?? ((f, cb, opts) => decodeFmSaveInBrowserWorker(f as File, cb, opts));

  if (deps.signal?.aborted) {
    throw new Error('CANCELLED_BY_USER');
  }

  await prevalidateFmSaveFile(file);

  const clubHint = options.clubHint || '';
  const scope: FmImportScope = options.scope || 'managed_club_only';
  const serverFastSync = options.fastSync === true; // Full Sync (false) by default on server!
  const deviceMemoryGb =
    'deviceMemoryGb' in options
      ? options.deviceMemoryGb
      : typeof navigator !== 'undefined'
        ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
        : undefined;
  const isIpadOsTouchDevice =
    typeof navigator !== 'undefined' &&
    navigator.platform === 'MacIntel' &&
    (navigator.maxTouchPoints ?? 0) > 1;
  const isMobileDevice =
    'isMobileDevice' in options
      ? options.isMobileDevice === true
      : isMobileBrowser() || isIpadOsTouchDevice;
  const fallbackFastSync =
    resolveFallbackFastSync({
      requestedFastSync: options.fastSync,
      fileSizeBytes: file.size || 0,
      deviceMemoryGb,
      isMobileDevice,
    }) ||
    (options.fastSync === undefined &&
      (typeof options.viewportWidth === 'number'
        ? shouldDefaultFastSync(options.viewportWidth)
        : typeof window !== 'undefined'
          ? shouldDefaultFastSync(window.innerWidth)
          : false));
  const fallbackSyncLabel = fallbackFastSync ? 'Fast Sync' : 'Full Sync';
  const fallbackUpgradedToFastSync = options.fastSync === false && fallbackFastSync;

  if (!options.forceBrowserWorker && !options.uploadControl?.isLocalFallbackRequested()) {
    try {
      return await decodeFmSaveViaServer(
        file,
        {
          fileName: options.fileName,
          clubHint,
          scope,
          fastSync: serverFastSync,
          layoutBase: options.layoutBase,
          chunkSizeBytes: options.chunkSizeBytes,
          pollIntervalMs: options.pollIntervalMs,
          pollTimeoutMs: options.pollTimeoutMs,
          maxPollDurationMs: options.maxPollDurationMs,
          retryBaseDelayMs: options.retryBaseDelayMs,
          uploadConcurrency: options.uploadConcurrency,
          uploadControl: options.uploadControl,
          enableOfflineAutoPause: options.enableOfflineAutoPause,
          stallTipThresholdMs: options.stallTipThresholdMs,
          isOffline: options.isOffline,
          networkEvents: options.networkEvents,
          onCheckpoint: options.onCheckpoint,
          benchmarkId: options.benchmarkId,
        },
        onProgress,
        fetchImpl,
        deps.signal,
      );
    } catch (err: unknown) {
      if (!(err instanceof ServerDecodeUnavailableError)) {
        throw err;
      }
      if (deps.signal?.aborted) {
        throw new Error('CANCELLED_BY_USER');
      }
      const manualFallback = Boolean(options.uploadControl?.isLocalFallbackRequested());
      onProgress?.({
        stage: 'boot',
        stageCode: manualFallback
          ? 'fallback_on_device'
          : fallbackUpgradedToFastSync
            ? 'fallback_fast_sync'
            : 'fallback_browser',
        step: manualFallback ? 'On-Device Decode' : 'Browser Fallback',
        transport: 'browser_worker',
        canPause: false,
        canFallbackToLocal: false,
        label: manualFallback
          ? `Switched to on-device decoder (${fallbackSyncLabel}) — starting local browser reader…`
          : fallbackUpgradedToFastSync
            ? 'Server decoder unavailable — switching to on-device Fast Sync to protect phone memory…'
            : `Server decoder unavailable or restarted — switching automatically to local browser decoder (${fallbackSyncLabel})…`,
        technicalDetail: err instanceof Error ? err.message : undefined,
      });
    }
  }

  if (deps.signal?.aborted) {
    throw new Error('CANCELLED_BY_USER');
  }

  return browserFallback(file, onProgress, {
    clubHint,
    scope,
    fastSync: fallbackFastSync,
    includeDeepForensics: options.includeDeepForensics,
    layoutBase: options.layoutBase,
    onCheckpoint: options.onCheckpoint,
    benchmarkId: options.benchmarkId,
  });
}

/**
 * Decodes a real Football Manager (.fm) save file:
 * - Server-first: connects directly to the chunked `/api/fm27/decode-save` upload flow for native Python Full Sync on server.ts.
 * - Automatic fallback: falls back seamlessly to the browser Pyodide Web Worker if the server returns an error or is unreachable.
 */
export function decodeFmSaveFile(
  file: File,
  onProgress?: (progress: FmSaveProgressStage) => void,
  clubHintOrOptions: string | DecodeFmSaveOptions = '',
): Promise<DecodedFmSavePayload> {
  // Concurrency guard: cancel and tear down any in-flight decode before starting a new one
  if (isJobActive || activeCancelFn) {
    cancelFmSaveDecode('Superseded by new .fm save drop');
  }

  const parsedOptions: DecodeFmSaveOptions =
    typeof clubHintOrOptions === 'string'
      ? { clubHint: clubHintOrOptions, scope: 'managed_club_only' }
      : clubHintOrOptions || {};

  const abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const cancelThisJob = () => {
    abortController?.abort();
    if (activeCancelFn === cancelThisJob) {
      isJobActive = false;
      activeCancelFn = null;
    }
  };
  isJobActive = true;
  activeCancelFn = cancelThisJob;

  return decodeFmSaveWithServerFirst(file, onProgress, parsedOptions, {
    signal: abortController?.signal,
  }).finally(() => {
    if (activeCancelFn === cancelThisJob) {
      isJobActive = false;
      activeCancelFn = null;
    }
  });
}
