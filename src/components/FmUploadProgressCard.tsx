/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { DisclosureButton } from './DisclosureButton';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Pause,
  Play,
  RefreshCw,
  Smartphone,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import type { FmSaveProgressStage } from '../services/fmSaveReader';
import { isMobileUserAgent } from '../utils/decodeTarget';
import { PLAYER_COPY, resolveSaveImportStageCopy } from '../utils/playerCopyCatalog';
import { formatBytesMb, formatEtaSeconds, formatTransferSpeed } from '../utils/uploadMetrics';
import { captureEvent } from '../utils/telemetry';
import { ActionButton } from './ui/PrimaryButton';
import { StatusBadge } from './ui/StatusBadge';

interface FmUploadProgressCardProps {
  stage: FmSaveProgressStage;
  elapsedSec?: number;
  clubCoreReady: boolean;
  wakeLockActive: boolean;
  isMobileDevice?: boolean;
  onPause?: () => void;
  onResume?: () => void;
  onDecodeOnPhone?: () => void;
  onCancel: () => void;
}

function bucketUploadProgressPct(
  progressPct?: number,
): '0_24' | '25_49' | '50_74' | '75_99' | 'unknown' {
  if (typeof progressPct !== 'number' || !Number.isFinite(progressPct)) return 'unknown';
  const clamped = Math.max(0, Math.min(100, Math.round(progressPct)));
  if (clamped < 25) return '0_24';
  if (clamped < 50) return '25_49';
  if (clamped < 75) return '50_74';
  return '75_99';
}

const DecodeElapsedTimer: React.FC<{ paused: boolean; controlledElapsedSec?: number }> = React.memo(
  function DecodeElapsedTimer({ paused, controlledElapsedSec }) {
    const [elapsedSec, setElapsedSec] = useState(0);

    useEffect(() => {
      if (controlledElapsedSec !== undefined) return;
      if (paused) return;
      const timer = window.setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
      return () => window.clearInterval(timer);
    }, [paused, controlledElapsedSec]);

    const displayedSec = controlledElapsedSec ?? elapsedSec;
    return (
      <span className="font-mono type-meta text-slate-300 tabular-nums shrink-0 pt-0.5">
        {displayedSec}s
      </span>
    );
  },
);

const FmUploadProgressCardInner: React.FC<FmUploadProgressCardProps> = ({
  stage,
  elapsedSec,
  clubCoreReady,
  wakeLockActive,
  isMobileDevice,
  onPause: onPauseProp,
  onResume,
  onDecodeOnPhone,
  onCancel,
}) => {
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const technicalDetailsPanelId = useId();
  const resolvedCopy = resolveSaveImportStageCopy(stage);
  const isMobile =
    typeof isMobileDevice === 'boolean'
      ? isMobileDevice
      : typeof navigator !== 'undefined' && isMobileUserAgent(navigator.userAgent);
  const localFallbackLabel = isMobile ? 'Decode on phone instead' : 'Decode on this device';
  const isPaused = Boolean(stage.paused);
  const isOfflinePaused = isPaused && stage.pauseReason === 'offline';
  const hasKnownPct = typeof stage.progressPct === 'number' && Number.isFinite(stage.progressPct);
  const clampedPct = hasKnownPct
    ? Math.max(0, Math.min(100, Math.round(stage.progressPct!)))
    : null;
  const deviceClass = isMobile ? 'mobile' : 'desktop';
  const progressBucket = bucketUploadProgressPct(stage.progressPct);
  const prevStallTipVisibleRef = useRef(false);

  useEffect(() => {
    const isVisible = Boolean(stage.stallTipVisible);
    if (isVisible && !prevStallTipVisibleRef.current) {
      captureEvent('upload_friction_event', {
        action: 'stall_tip_shown',
        device_class: deviceClass,
        ...(stage.transport ? { transport: stage.transport } : {}),
        progress_bucket: progressBucket,
      });
    }
    prevStallTipVisibleRef.current = isVisible;
  }, [deviceClass, progressBucket, stage.stallTipVisible, stage.transport]);

  const hasBytes =
    typeof stage.totalBytes === 'number' &&
    stage.totalBytes > 0 &&
    typeof stage.bytesUploaded === 'number';
  const speedLabel = formatTransferSpeed(stage.speedBytesPerSec);
  const etaLabel = formatEtaSeconds(stage.etaSec);

  const onPause = onPauseProp
    ? () => {
        captureEvent('upload_friction_event', {
          action: 'paused',
          device_class: deviceClass,
          ...(stage.transport ? { transport: stage.transport } : {}),
          pause_reason: 'manual',
          progress_bucket: progressBucket,
        });
        onPauseProp();
      }
    : undefined;

  const showPauseControl = Boolean(stage.canPause && (onPause || onResume));
  const showFallbackControl = Boolean(stage.canFallbackToLocal && onDecodeOnPhone);

  const borderTone = isPaused
    ? 'bg-amber-500/10 border-amber-500/40 text-amber-100'
    : 'bg-emerald-500/10 border-emerald-500/35 text-emerald-100';

  const barFillTone = isPaused ? 'bg-amber-400' : 'bg-emerald-400';

  return (
    <div className={`p-4 border rounded-xl space-y-3 text-xs ${borderTone}`}>
      {/* Top Row: Text-Only Status Live Region & Sibling Elapsed Timer */}
      <div className="flex items-start justify-between gap-2">
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="flex items-start gap-3 min-w-0"
        >
          {isOfflinePaused ? (
            <WifiOff aria-hidden="true" className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
          ) : isPaused ? (
            <Pause aria-hidden="true" className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
          ) : (
            <RefreshCw
              aria-hidden="true"
              className="w-4 h-4 shrink-0 animate-spin text-emerald-400 mt-0.5"
            />
          )}

          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="heading-card text-white">
                {isOfflinePaused
                  ? 'Upload Paused — Waiting for Signal'
                  : isPaused
                    ? 'Upload Paused'
                    : resolvedCopy.title}
              </span>
              {wakeLockActive && !isPaused && (
                <StatusBadge
                  tone="positive"
                  icon={<Sun aria-hidden="true" className="w-2.5 h-2.5" />}
                >
                  Screen awake
                </StatusBadge>
              )}
            </div>

            {clubCoreReady && (
              <div className="type-meta font-semibold text-emerald-200 leading-snug">
                Squad, Staff &amp; Tactics ready — browse tabs now while stats finish in background
              </div>
            )}

            <p className="type-body leading-snug break-words text-slate-200">
              {resolvedCopy.subtitle}
            </p>
          </div>
        </div>

        <DecodeElapsedTimer paused={isPaused} controlledElapsedSec={elapsedSec} />
      </div>

      {/* Visual Progress Bar */}
      <div className="space-y-1">
        <div
          className="h-2.5 w-full rounded-full bg-slate-900/95 border border-slate-700/70 overflow-hidden"
          role="progressbar"
          aria-valuenow={clampedPct ?? undefined}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={resolvedCopy.title || 'FM save sync progress'}
        >
          {clampedPct !== null ? (
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${barFillTone}`}
              style={{ width: `${Math.max(clampedPct, clampedPct > 0 ? 3 : 0)}%` }}
            />
          ) : (
            <div className="h-full w-2/5 rounded-full bg-emerald-400/80 animate-pulse" />
          )}
        </div>

        {/* Metrics Row: MB Uploaded / Total MB, %, Speed (MB/s), ETA */}
        {(hasBytes || clampedPct !== null || isPaused) && (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 type-meta font-mono tabular-nums text-slate-300">
            <span>
              {hasBytes
                ? `${formatBytesMb(stage.bytesUploaded!)} / ${formatBytesMb(stage.totalBytes!)} MB${
                    clampedPct !== null ? ` (${clampedPct}%)` : ''
                  }`
                : clampedPct !== null
                  ? `${clampedPct}%`
                  : ''}
            </span>
            <span className={isPaused ? 'text-amber-300 font-sans' : 'text-emerald-300'}>
              {isOfflinePaused
                ? 'Server holds progress for 15 min · auto-resumes on signal'
                : isPaused
                  ? 'Paused · server holds progress for 15 min'
                  : [speedLabel, etaLabel].filter(Boolean).join(' · ') ||
                    (stage.transport === 'server_upload' ? 'Measuring speed…' : '')}
            </span>
          </div>
        )}
      </div>

      {/* Device-aware slow file read / stall tip */}
      {stage.stallTipVisible && (
        <div className="p-3 rounded-lg bg-amber-950/50 border border-amber-500/35 flex items-start gap-2 type-meta text-amber-100 leading-snug">
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <p className="min-w-0">
            {isMobile ? (
              <>
                <strong className="font-semibold text-amber-200">Google Drive tip: </strong>
                Reading a .fm save directly from Google Drive on Android can stall. For the fastest
                upload, download it to your phone&apos;s{' '}
                <strong className="text-white">Downloads</strong> folder first, then pick it from
                Downloads.
              </>
            ) : (
              <>
                <strong className="font-semibold text-amber-200">Slow file read tip: </strong>
                Reading a .fm save directly from a cloud-synced or network folder can stall. For the
                fastest upload, copy it to a local folder on this device first, then pick the local
                copy.
              </>
            )}
          </p>
        </div>
      )}

      {/* Optional collapsed technical diagnostics for bug reports */}
      {resolvedCopy.technicalDetail && (
        <div className="pt-0.5">
          <DisclosureButton
            expanded={showTechnicalDetails}
            controlsId={technicalDetailsPanelId}
            onClick={() => setShowTechnicalDetails((prev) => !prev)}
            className="target-min desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-700/70 surface-recessed hover:bg-slate-900 type-meta font-medium text-slate-300 transition-colors cursor-pointer"
          >
            {showTechnicalDetails ? (
              <ChevronDown aria-hidden="true" className="w-3.5 h-3.5 text-slate-400" />
            ) : (
              <ChevronRight aria-hidden="true" className="w-3.5 h-3.5 text-slate-400" />
            )}
            <span>{PLAYER_COPY.saveImport.technicalDetailsLabel}</span>
          </DisclosureButton>
          {showTechnicalDetails && (
            <div
              id={technicalDetailsPanelId}
              className="mt-1.5 px-3 py-2 rounded-lg surface-recessed border border-slate-800 font-mono type-meta text-slate-300 break-words"
            >
              {resolvedCopy.technicalDetail}
            </div>
          )}
        </div>
      )}

      {/* Touch-Friendly Controls (44px+ targets, wrap cleanly at 360px) */}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {showPauseControl &&
          (isPaused ? (
            <ActionButton
              variant="warning"
              size="sm"
              onClick={() => {
                captureEvent('upload_friction_event', {
                  action: 'resumed',
                  device_class: deviceClass,
                  ...(stage.transport ? { transport: stage.transport } : {}),
                  ...(stage.pauseReason ? { pause_reason: stage.pauseReason } : {}),
                  progress_bucket: progressBucket,
                });
                onResume?.();
              }}
            >
              <Play className="w-3.5 h-3.5" />
              <span>Resume Upload</span>
            </ActionButton>
          ) : (
            <button
              type="button"
              onClick={onPause}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 text-xs font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg transition cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5 text-amber-300" />
              <span>Pause</span>
            </button>
          ))}

        {showFallbackControl && (
          <button
            type="button"
            onClick={() => {
              captureEvent('upload_friction_event', {
                action: 'local_fallback_clicked',
                device_class: deviceClass,
                ...(stage.transport ? { transport: stage.transport } : {}),
                ...(stage.pauseReason ? { pause_reason: stage.pauseReason } : {}),
                progress_bucket: progressBucket,
              });
              onDecodeOnPhone?.();
            }}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 text-xs font-semibold text-sky-200 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 rounded-lg transition cursor-pointer"
          >
            <Smartphone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{localFallbackLabel}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center justify-center gap-1 min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 text-xs font-semibold text-slate-200 bg-slate-900/95 hover:bg-slate-800 border border-slate-700 rounded-lg transition cursor-pointer ml-auto"
        >
          <X className="w-3.5 h-3.5" />
          <span>Cancel</span>
        </button>
      </div>
    </div>
  );
};

export const FmUploadProgressCard = React.memo(FmUploadProgressCardInner);
