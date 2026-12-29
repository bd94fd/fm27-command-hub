/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { type ErrorInfo, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Check, ClipboardCopy, RefreshCw, RotateCcw, X } from 'lucide-react';
import { clearAllBrowserStorage } from '../hooks/clearAllDataRuntime';
import { useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import {
  clearCoreLocalStorageFallback,
  clearPersistedFmStateFromIndexedDb,
} from '../services/fmStorage';
import { isShareLinkSession } from '../hooks/useShareSummary';
import { isDemoSessionStorageActive } from '../utils/browserStorage';
import {
  buildErrorReport,
  copyErrorReport,
  rememberLastErrorReport,
  sendErrorReport,
  type ErrorReport,
} from '../utils/errorReport';
import { redactSensitiveText } from '../utils/errorRedaction';
import { captureException } from '../utils/telemetry';
import { SectionHeading } from './ui/SectionHeading';
import { ActionButton } from './ui/PrimaryButton';

const OVERLAY_FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getOverlayFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(OVERLAY_FOCUSABLE_SELECTOR)).filter(
    (el) =>
      el.tabIndex >= 0 &&
      el.getClientRects?.().length !== 0 &&
      !el.closest?.('[aria-hidden="true"]'),
  );
}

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
  if (!isShareLink) {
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
  if (!errorMessage) return null;
  return (
    <div className="space-y-2">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-800/70 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
      >
        <span>{expanded ? 'Hide technical details' : 'Technical details'}</span>
      </button>
      {expanded && <div className={detailsClassName}>{errorMessage}</div>}
    </div>
  );
}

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
  onClose?: () => void;
}

function OverlayErrorDialog({
  label,
  errorMessage,
  copyState,
  onRetry,
  onCopyReport,
  onClose,
}: OverlayErrorDialogProps) {
  const titleId = useId();
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const doc = typeof document !== 'undefined' ? document : null;
    const previouslyFocused = (doc?.activeElement as HTMLElement | null) ?? null;
    const savedOverflow = doc?.body ? doc.body.style.overflow : null;
    if (doc?.body) doc.body.style.overflow = 'hidden';

    const focusInitial = () => {
      const surface = surfaceRef.current;
      if (!surface) return;
      (getOverlayFocusableElements(surface)[0] ?? surface).focus();
    };
    const ensureSurfaceFocus = () => {
      const surface = surfaceRef.current;
      if (surface && !surface.contains(document.activeElement)) focusInitial();
    };

    focusInitial();
    const raf =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(ensureSurfaceFocus)
        : null;

    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && onCloseRef.current) {
        e.preventDefault();
        onCloseRef.current();
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      const root = rootRef.current;
      const target = event.target as Node | null;
      if (root && target && target !== document.body && !root.contains(target)) focusInitial();
    };

    const handleFocusOut = (event: FocusEvent) => {
      const root = rootRef.current;
      const next = event.relatedTarget as Node | null;
      if (!root || (next && root.contains(next))) return;
      setTimeout(ensureSurfaceFocus, 0);
    };

    window.addEventListener('keydown', handleWindowKeyDown);
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('focusout', handleFocusOut, true);

    return () => {
      if (raf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      if (doc?.body && savedOverflow !== null) doc.body.style.overflow = savedOverflow;
      window.removeEventListener('keydown', handleWindowKeyDown);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('focusout', handleFocusOut, true);

      if (
        previouslyFocused &&
        doc?.contains(previouslyFocused) &&
        previouslyFocused.getClientRects().length > 0
      ) {
        previouslyFocused.focus?.();
      }
    };
  }, []);

  const handleSurfaceKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !surfaceRef.current) return;
    const surface = surfaceRef.current;
    const focusable = getOverlayFocusableElements(surface);
    if (focusable.length === 0) {
      e.preventDefault();
      surface.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (e.shiftKey ? active === first || active === surface : active === last) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  };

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
        onKeyDown={handleSurfaceKeyDown}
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
            onToggle={() => setShowTechnicalDetails((prev) => !prev)}
            detailsClassName="px-3 py-2 rounded-lg surface-recessed border border-slate-800/90 font-mono text-xs text-rose-300 break-words select-all"
          />
        </div>

        <div className="shrink-0 px-5 sm:px-6 py-4 surface-recessed border-t border-slate-800/80 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Reload View
          </button>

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

  useEffect(() => {
    if (!confirmResetPending || typeof window === 'undefined') return;
    const handleConfirmEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      focusHandoff.requestFocus(['reset-cache-button', 'reload-view-button']);
      setConfirmResetPending(false);
    };
    window.addEventListener('keydown', handleConfirmEscape, true);
    return () => window.removeEventListener('keydown', handleConfirmEscape, true);
  }, [confirmResetPending, focusHandoff]);

  const handleCopyReport = () => {
    const report =
      lastReport ??
      buildErrorReport({
        error: new Error(errorMessage || 'Unexpected rendering error'),
        scope: label,
        context: { component: 'AppErrorBoundary' },
      });
    void copyErrorReport(report)
      .then((copied) => setCopyState(copied ? 'copied' : 'failed'))
      .catch(() => setCopyState('failed'));
  };

  const handleExitDemoModeAndReload = () => {
    onResetComplete();
    if (typeof window !== 'undefined') window.location.reload();
  };

  const handleResetCacheAndReload = () => {
    if (effectiveDemoMode) {
      handleExitDemoModeAndReload();
      return;
    }
    if (isResetting) return;
    if (!confirmResetPending) {
      setConfirmResetPending(true);
      return;
    }
    setConfirmResetPending(false);
    setIsResetting(true);
    void clearAllBrowserStorage({
      isDemoMode: false,
      pauseAutosave: onPauseAutosave,
      cancelPendingRestore: onCancelPendingRestore,
    })
      .catch(async () => {
        clearCoreLocalStorageFallback({ isDemoMode: false });
        await clearPersistedFmStateFromIndexedDb().catch(() => false);
      })
      .finally(() => {
        setIsResetting(false);
        onResetComplete();
        if (typeof window !== 'undefined') window.location.reload();
      });
  };

  if (mode === 'overlay') {
    return (
      <OverlayErrorDialog
        label={label}
        errorMessage={errorMessage}
        copyState={copyState}
        onRetry={onRetry}
        onCopyReport={handleCopyReport}
        onClose={onClose}
      />
    );
  }

  return (
    <div
      role="alert"
      className="rounded-2xl border border-rose-500/40 bg-slate-900/95 p-6 text-slate-100 shadow-xl space-y-4 max-w-2xl mx-auto my-6"
    >
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-rose-500/20 border border-rose-500/40 p-3 text-rose-300 shrink-0">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <div className="space-y-1 min-w-0">
          <SectionHeading level={headingLevel} className="text-white">
            {label} encountered an unexpected data issue
          </SectionHeading>
          {effectiveDemoMode ? (
            <p className="text-xs text-slate-300 leading-relaxed">
              Demo Mode is active, so your real saved data and original{' '}
              <code className="font-mono text-emerald-300">.fm</code> save file on disk are
              completely untouched. You can reload this view or exit Demo Mode to return to your
              workspace.
            </p>
          ) : (
            <p className="text-xs text-slate-300 leading-relaxed">
              Your original <code className="font-mono text-emerald-300">.fm</code> save file on
              disk is completely untouched. You can reload this view immediately or reset the
              browser cache if a corrupted snapshot was loaded.
            </p>
          )}
        </div>
      </div>

      <TechnicalDetailsDisclosure
        errorMessage={errorMessage}
        expanded={showTechnicalDetails}
        onToggle={() => setShowTechnicalDetails((prev) => !prev)}
        detailsClassName="rounded-xl border border-slate-800 surface-recessed px-3 py-2 font-mono text-xs text-rose-300 break-words"
      />

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          ref={focusHandoff.registerTarget('reload-view-button')}
          type="button"
          onClick={onRetry}
          className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 px-4 py-2 text-xs font-semibold text-emerald-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Reload View
        </button>

        <button
          type="button"
          onClick={handleCopyReport}
          className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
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
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Exit Demo Mode &amp; Reload
          </button>
        ) : (
          <>
            <ActionButton
              ref={focusHandoff.registerTarget('reset-cache-button')}
              variant="danger"
              disabled={isResetting}
              onClick={handleResetCacheAndReload}
              className={
                confirmResetPending
                  ? 'border border-rose-400'
                  : 'border border-rose-500/35 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200'
              }
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {isResetting
                ? 'Resetting…'
                : confirmResetPending
                  ? 'Tap Again to Confirm Reset'
                  : 'Reset Local Cache & Reload'}
            </ActionButton>

            {confirmResetPending && (
              <button
                type="button"
                onClick={() => {
                  focusHandoff.requestFocus(['reset-cache-button', 'reload-view-button']);
                  setConfirmResetPending(false);
                }}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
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
