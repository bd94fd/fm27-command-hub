/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { type ErrorInfo, useEffect, useId, useRef, useState } from 'react';
import { DisclosureButton } from './DisclosureButton';
import { AlertTriangle, Check, ClipboardCopy, RefreshCw, RotateCcw, X } from 'lucide-react';
import { clearAllBrowserStorage } from '../hooks/clearAllDataRuntime';
import { useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import { useModalDialog } from '../hooks/useModalDialog';
import {
  clearCoreLocalStorageFallback,
  clearOfflineSaveCacheAndBroadcastFallback,
  clearPersistedFmStateFromIndexedDb,
} from '../services/fmStorage';
import { isShareLinkSession } from '../hooks/useShareSummary';
import { isDemoSessionStorageActive } from '../utils/browserStorage';
import { trapTabKey } from '../utils/focusTrap';
import {
  buildErrorReport,
  copyErrorReport,
  rememberLastErrorReport,
  sendErrorReport,
  type ErrorReport,
} from '../utils/errorReport';
import { redactSensitiveText } from '../utils/errorRedaction';
import {
  captureEvent,
  captureException,
  classifyClientErrorKind,
  type CrashRecoveryActionValue,
} from '../utils/telemetry';
import { getCurrentUsageSection, isUsageSignalsEnabled } from '../utils/usageSignals';
import { SectionHeading } from './ui/SectionHeading';
import { getActionButtonClassName, PrimaryButton } from './ui/PrimaryButton';

const noop = () => {};

export function reportBoundaryCrash(
  error: Error,
  errorInfo: ErrorInfo,
  options: { scopeLabel?: string; mode?: 'inline' | 'overlay' },
): ErrorReport {
  const scope = options.scopeLabel || 'Command Hub Workspace';
  const mode = options.mode || 'inline';
  const context = { component: 'AppErrorBoundary', mode };
  const report = buildErrorReport({ error, scope, context });
  rememberLastErrorReport(report);
  void sendErrorReport(report);
  const isShareLink = isShareLinkSession();
  if (!isShareLink && isUsageSignalsEnabled()) {
    try {
      captureException(error, {
        ...context,
        scope,
        componentStack: errorInfo?.componentStack
          ? redactSensitiveText(errorInfo.componentStack, 4000)
          : undefined,
      });
    } catch {
      // Telemetry failures must never break error boundary recovery.
    }
    try {
      const section = getCurrentUsageSection();
      captureEvent('client_crash_boundary_hit', {
        error_kind: classifyClientErrorKind(error, { fromErrorBoundary: true }),
        boundary_mode: mode,
        ...(section ? { section } : {}),
      });
    } catch {
      // Telemetry failures must never break error boundary recovery.
    }
  }
  return report;
}

function TechnicalDetailsDisclosure({
  errorMessage,
  expanded,
  onToggle,
  detailsClassName,
}: {
  errorMessage: string;
  expanded: boolean;
  onToggle: () => void;
  detailsClassName: string;
}) {
  const detailsPanelId = useId();
  if (!errorMessage) return null;
  return (
    <div className="space-y-2">
      <DisclosureButton
        expanded={expanded}
        controlsId={detailsPanelId}
        onClick={onToggle}
        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-800/70 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
      >
        <span>{expanded ? 'Hide technical details' : 'Technical details'}</span>
      </DisclosureButton>
      {expanded && (
        <div id={detailsPanelId} className={detailsClassName}>
          {errorMessage}
        </div>
      )}
    </div>
  );
}

const SECONDARY_BUTTON_CLASS =
  'min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400';

const UNARMED_RESET_BUTTON_CLASS =
  'min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/15 hover:bg-rose-500/25 px-4 py-2 text-xs font-semibold text-rose-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50 disabled:cursor-not-allowed';

const COPY_REPORT_LABELS: Record<'idle' | 'copied' | 'failed', string> = {
  idle: 'Copy Error Report',
  copied: 'Copied Error Report',
  failed: 'Copy Failed — Try Again',
};

const COPY_REPORT_ANNOUNCEMENTS: Record<'idle' | 'copied' | 'failed', string> = {
  idle: '',
  copied: 'Error report copied to clipboard.',
  failed: 'Could not copy error report. Try again.',
};

interface OverlayErrorDialogProps {
  label: string;
  errorMessage: string;
  copyState: 'idle' | 'copied' | 'failed';
  onRetry: () => void;
  onCopyReport: () => void;
  onToggleTechnicalDetails: () => void;
  onClose?: () => void;
}

function OverlayErrorDialog({
  label,
  errorMessage,
  copyState,
  onRetry,
  onCopyReport,
  onToggleTechnicalDetails,
  onClose,
}: OverlayErrorDialogProps) {
  const titleId = useId();
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);

  useModalDialog({
    isOpen: true,
    onClose: onClose ?? noop,
    surfaceRef,
    rootRef,
    disableEscape: !onClose,
  });

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-md flex items-center justify-center short-viewport:py-2"
      style={{
        paddingTop: 'calc(1rem + env(safe-area-inset-top, 0px))',
        paddingRight: 'calc(1rem + env(safe-area-inset-right, 0px))',
        paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))',
        paddingLeft: 'calc(1rem + env(safe-area-inset-left, 0px))',
      }}
      onClick={() => onClose?.()}
    >
      <div
        ref={surfaceRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => trapTabKey(e, surfaceRef.current, document.activeElement)}
        className="w-full max-w-lg rounded-2xl bg-slate-900 border border-rose-500/30 shadow-2xl shadow-black/70 flex flex-col max-h-[90dvh] short-viewport:max-h-full overflow-y-auto overscroll-contain text-slate-100 focus:outline-none"
      >
        <div className="shrink-0 px-5 sm:px-6 pt-5 sm:pt-6 pb-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
              <AlertTriangle className="h-5 w-5 text-rose-400" aria-hidden="true" />
            </div>
            <SectionHeading level={2} id={titleId} className="text-white">
              {label} could not load
            </SectionHeading>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${label}`}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-slate-800/70 hover:bg-slate-700 border border-slate-700/70 text-slate-400 hover:text-white inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 pb-5 sm:pb-6 space-y-4">
          <p className="text-sm text-slate-300 leading-relaxed">
            Your original <code className="font-mono text-emerald-300">.fm</code> save file on disk
            is untouched. Reload this overlay to try again, copy a diagnostic report, or close it to
            keep using the Hub.
          </p>

          <TechnicalDetailsDisclosure
            errorMessage={errorMessage}
            expanded={showTechnicalDetails}
            onToggle={() => {
              onToggleTechnicalDetails();
              setShowTechnicalDetails((prev) => !prev);
            }}
            detailsClassName="px-3 py-2 rounded-lg surface-recessed border border-slate-800/90 font-mono text-xs text-rose-300 break-words select-all"
          />
        </div>

        <div className="shrink-0 px-5 sm:px-6 py-4 surface-recessed border-t border-slate-800/80 flex flex-wrap items-center gap-3">
          <PrimaryButton onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Reload View
          </PrimaryButton>

          <button
            type="button"
            onClick={onCopyReport}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            {copyState === 'copied' ? (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ClipboardCopy className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            )}
            {COPY_REPORT_LABELS[copyState]}
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="ml-auto min-h-[44px] px-4 py-2 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800/70 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              Close Overlay
            </button>
          )}
        </div>
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
          data-testid="overlay-error-status"
        >
          {COPY_REPORT_ANNOUNCEMENTS[copyState]}
        </div>
      </div>
    </div>
  );
}

export interface AppErrorBoundaryFallbackProps {
  label: string;
  mode: 'inline' | 'overlay';
  headingLevel: 1 | 2;
  errorMessage: string;
  lastReport: ErrorReport | null;
  isDemoMode?: boolean;
  onRetry: () => void;
  onClose?: () => void;
  onPauseAutosave?: () => void;
  onCancelPendingRestore?: () => void;
  onResetComplete: () => void;
}

export function AppErrorBoundaryFallback({
  label,
  mode,
  headingLevel,
  errorMessage,
  lastReport,
  isDemoMode = false,
  onRetry,
  onClose,
  onPauseAutosave,
  onCancelPendingRestore,
  onResetComplete,
}: AppErrorBoundaryFallbackProps) {
  const effectiveDemoMode = Boolean(isDemoMode) || isDemoSessionStorageActive();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [confirmResetPending, setConfirmResetPending] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const focusHandoff = useInlineFocusHandoff({ enabled: mode === 'inline' });

  const emitRecoveryAction = (
    action: CrashRecoveryActionValue,
    extra?: { copySucceeded?: boolean },
  ) => {
    if (isShareLinkSession() || !isUsageSignalsEnabled()) return;
    try {
      const section = getCurrentUsageSection();
      captureEvent('client_crash_recovery_action', {
        action,
        boundary_mode: mode,
        is_demo_mode: effectiveDemoMode,
        ...(typeof extra?.copySucceeded === 'boolean'
          ? { copy_succeeded: extra.copySucceeded }
          : {}),
        ...(section ? { section } : {}),
      });
    } catch {
      // Telemetry failures must never break error boundary recovery.
    }
  };

  useEffect(() => {
    if (!confirmResetPending || typeof window === 'undefined') return;
    const handleConfirmEscape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        emitRecoveryAction('reset_cache_cancelled');
        focusHandoff.requestFocus(['reset-cache-button', 'reload-view-button']);
        setConfirmResetPending(false);
      }
    };
    window.addEventListener('keydown', handleConfirmEscape, true);
    return () => window.removeEventListener('keydown', handleConfirmEscape, true);
  }, [confirmResetPending, effectiveDemoMode, focusHandoff, mode]);

  const handleRetry = () => {
    emitRecoveryAction('reload_view');
    onRetry();
  };

  const handleCloseOverlay = onClose
    ? () => {
        emitRecoveryAction('close_overlay');
        onClose();
      }
    : undefined;

  const handleToggleTechnicalDetails = () => {
    emitRecoveryAction('toggle_details');
  };

  const handleCopyReport = () => {
    const report =
      lastReport ??
      buildErrorReport({
        error: new Error(errorMessage || 'Unexpected rendering error'),
        scope: label,
        context: { component: 'AppErrorBoundary' },
      });
    void copyErrorReport(report)
      .then((copied) => {
        const succeeded = Boolean(copied);
        setCopyState(succeeded ? 'copied' : 'failed');
        emitRecoveryAction('copy_report', { copySucceeded: succeeded });
      })
      .catch(() => {
        setCopyState('failed');
        emitRecoveryAction('copy_report', { copySucceeded: false });
      });
  };

  const handleExitDemoModeAndReload = () => {
    emitRecoveryAction('exit_demo_reload');
    onResetComplete();
    if (typeof window !== 'undefined') window.location.reload();
  };

  const handleResetCacheAndReload = () => {
    if (effectiveDemoMode) return handleExitDemoModeAndReload();
    if (isResetting) return;
    if (!confirmResetPending) {
      emitRecoveryAction('reset_cache_armed');
      setConfirmResetPending(true);
      return;
    }
    emitRecoveryAction('reset_cache_confirmed');
    setConfirmResetPending(false);
    setIsResetting(true);
    let pausedAutosave = false;
    let cancelledPendingRestore = false;
    const invokePauseAutosave = () => {
      pausedAutosave = true;
      onPauseAutosave?.();
    };
    const invokeCancelPendingRestore = () => {
      cancelledPendingRestore = true;
      onCancelPendingRestore?.();
    };
    void clearAllBrowserStorage({
      isDemoMode: false,
      pauseAutosave: invokePauseAutosave,
      cancelPendingRestore: invokeCancelPendingRestore,
    })
      .catch(async () => {
        if (effectiveDemoMode || isDemoSessionStorageActive()) {
          return;
        }
        if (!pausedAutosave) {
          try {
            invokePauseAutosave();
          } catch {
            // Best-effort pause if clearAllBrowserStorage failed early
          }
        }
        if (!cancelledPendingRestore) {
          try {
            invokeCancelPendingRestore();
          } catch {
            // Best-effort cancel if clearAllBrowserStorage failed early
          }
        }
        clearCoreLocalStorageFallback({ isDemoMode: false });
        await clearPersistedFmStateFromIndexedDb().catch(() => false);
        await clearOfflineSaveCacheAndBroadcastFallback({ isDemoMode: false });
      })
      .finally(() => {
        setIsResetting(false);
        if (typeof window !== 'undefined') window.location.reload();
      });
  };

  if (mode === 'overlay') {
    return (
      <OverlayErrorDialog
        label={label}
        errorMessage={errorMessage}
        copyState={copyState}
        onRetry={handleRetry}
        onCopyReport={handleCopyReport}
        onToggleTechnicalDetails={handleToggleTechnicalDetails}
        onClose={handleCloseOverlay}
      />
    );
  }

  return (
    <div className="rounded-2xl border border-rose-500/40 bg-slate-900/95 p-6 text-slate-100 shadow-xl space-y-4 max-w-2xl mx-auto my-6">
      <div role="alert" aria-live="assertive" aria-atomic="true" className="flex items-start gap-3">
        <div className="rounded-xl bg-rose-500/20 border border-rose-500/40 p-3 text-rose-300 shrink-0">
          <AlertTriangle aria-hidden="true" className="h-5 w-5" />
        </div>
        <div className="space-y-1 min-w-0">
          <SectionHeading level={headingLevel} className="text-white">
            {label} encountered an unexpected data issue
          </SectionHeading>
          <p className="text-xs text-slate-300 leading-relaxed">
            {effectiveDemoMode ? (
              <>
                Demo Mode is active — your real saved data and{' '}
                <code className="font-mono text-emerald-300">.fm</code> save file are untouched.
                Reload this view or exit Demo Mode.
              </>
            ) : (
              <>
                Your original <code className="font-mono text-emerald-300">.fm</code> save file on
                disk is completely untouched. You can reload this view immediately or reset the
                browser cache if a corrupted snapshot was loaded.
              </>
            )}
          </p>
        </div>
      </div>

      <TechnicalDetailsDisclosure
        errorMessage={errorMessage}
        expanded={showTechnicalDetails}
        onToggle={() => {
          handleToggleTechnicalDetails();
          setShowTechnicalDetails((prev) => !prev);
        }}
        detailsClassName="rounded-xl border border-slate-800 surface-recessed px-3 py-2 font-mono text-xs text-rose-300 break-words"
      />

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <PrimaryButton
          ref={focusHandoff.registerTarget('reload-view-button')}
          onClick={handleRetry}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Reload View
        </PrimaryButton>

        <button type="button" onClick={handleCopyReport} className={SECONDARY_BUTTON_CLASS}>
          {copyState === 'copied' ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <ClipboardCopy className="h-3.5 w-3.5" />
          )}
          {COPY_REPORT_LABELS[copyState]}
        </button>

        {effectiveDemoMode ? (
          <button
            type="button"
            onClick={handleExitDemoModeAndReload}
            className={SECONDARY_BUTTON_CLASS}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Exit Demo Mode &amp; Reload
          </button>
        ) : (
          <>
            <button
              ref={focusHandoff.registerTarget('reset-cache-button')}
              type="button"
              disabled={isResetting}
              onClick={handleResetCacheAndReload}
              className={
                confirmResetPending
                  ? getActionButtonClassName({
                      variant: 'danger',
                      className: 'border border-rose-400',
                    })
                  : UNARMED_RESET_BUTTON_CLASS
              }
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {isResetting
                ? 'Resetting…'
                : confirmResetPending
                  ? 'Tap Again to Confirm Reset'
                  : 'Reset Local Cache & Reload'}
            </button>

            {confirmResetPending && (
              <button
                type="button"
                onClick={() => {
                  emitRecoveryAction('reset_cache_cancelled');
                  focusHandoff.requestFocus(['reset-cache-button', 'reload-view-button']);
                  setConfirmResetPending(false);
                }}
                className={SECONDARY_BUTTON_CLASS}
              >
                Cancel
              </button>
            )}
          </>
        )}
      </div>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="inline-error-status"
      >
        {[
          confirmResetPending
            ? 'Confirm resetting local cache. Activate Tap Again to Confirm Reset, or press Escape or Cancel.'
            : '',
          COPY_REPORT_ANNOUNCEMENTS[copyState],
        ]
          .filter(Boolean)
          .join(' ')}
      </div>
    </div>
  );
}

export default AppErrorBoundaryFallback;
