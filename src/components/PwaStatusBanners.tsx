/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef } from 'react';
import { AlertTriangle, Download, RefreshCw, Share, WifiOff, X } from 'lucide-react';
import {
  useBottomOverlayOffset,
  useHasActiveTaskBottomDock,
} from '../hooks/useViewportScrollOffset';
import type { SaveRevisionConflictReason } from '../services/fmStorage';
import type { PartialRecoveryPreview } from '../hooks/useFmSaveImport';
import { formatCheckpointStageLabel } from '../utils/checkpointStageLabel';
import { StatusBanner } from './StatusBanner';
import { PrimaryButton } from './ui/PrimaryButton';

const AMBER_PRIMARY_BTN_CLS =
  'px-3 py-1.5 min-h-[44px] desktop-shell:min-h-[36px] rounded-lg bg-amber-700 hover:bg-amber-800 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors shadow-sm cursor-pointer whitespace-nowrap';
const AMBER_SECONDARY_BTN_CLS =
  'px-3 py-1.5 min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-amber-600/40 dark:border-amber-400/40 bg-white/80 dark:bg-slate-900/70 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-950 dark:text-amber-100 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap';
const ICON_DISMISS_BTN_CLS =
  'p-1.5 min-w-[44px] min-h-[44px] desktop-shell:min-w-[36px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer';

const AmberWarningBanner: React.FC<{
  testId: string;
  title: string;
  body: string;
  actions: React.ReactNode;
}> = ({ testId, title, body, actions }) => (
  <div data-testid={testId}>
    <StatusBanner
      severity="warning"
      className="w-full rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm dark:shadow-lg dark:shadow-amber-950/20"
      bodyClassName="flex items-start sm:items-center gap-3 min-w-0 flex-1"
      actionsClassName="flex flex-wrap items-center gap-2 self-end sm:self-center shrink-0"
      icon={
        <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
      }
      message={
        <div className="text-xs leading-snug min-w-0">
          <p className="font-semibold text-amber-950 dark:text-amber-100">{title}</p>
          <p className="text-amber-800 dark:text-amber-200 mt-0.5">{body}</p>
        </div>
      }
      actions={actions}
    />
  </div>
);

interface PwaStatusBannersProps {
  isOnline: boolean;
  clubName: string;
  /** In-game date of the save on this device, so offline data can be called stale. */
  saveDate?: string;
  hasLoadedSave: boolean;
  showStorageWarning?: boolean;
  onExportBackup?: () => void;
  onDismissStorageWarning?: () => void;
  showCrossTabConflict?: boolean;
  crossTabConflictReason?: SaveRevisionConflictReason;
  onLoadLatestTabState?: () => void;
  onKeepLocalTabState?: () => void;
  recoveryPreview?: PartialRecoveryPreview | null;
  onRestorePartialRecovery?: () => void;
  onRetryPartialRecovery?: () => void;
  onConfirmPartialRecovery?: () => void;
  showUpdateBanner: boolean;
  onApplyUpdate: () => void;
  onDismissUpdate: () => void;
  showInstallBanner: boolean;
  canPromptInstall: boolean;
  isIosSafari: boolean;
  onPromptInstall: () => void;
  onDismissInstall: () => void;
}

export const PwaStatusBanners: React.FC<PwaStatusBannersProps> = ({
  isOnline,
  clubName,
  saveDate,
  hasLoadedSave,
  showStorageWarning = false,
  onExportBackup,
  onDismissStorageWarning,
  showCrossTabConflict = false,
  crossTabConflictReason = 'newer_revision',
  onLoadLatestTabState,
  onKeepLocalTabState,
  recoveryPreview = null,
  onRestorePartialRecovery,
  onRetryPartialRecovery,
  onConfirmPartialRecovery,
  showUpdateBanner,
  onApplyUpdate,
  onDismissUpdate,
  showInstallBanner,
  canPromptInstall,
  isIosSafari,
  onPromptInstall,
  onDismissInstall,
}) => {
  const installBannerRef = useRef<HTMLDivElement | null>(null);
  const hasActiveTaskDock = useHasActiveTaskBottomDock();
  const showEffectiveInstallBanner = showInstallBanner && !hasActiveTaskDock;
  useBottomOverlayOffset(
    'pwa-install-banner',
    installBannerRef,
    showEffectiveInstallBanner,
    undefined,
    { layer: 'install-banner' },
  );

  const showRecoveryPreview = Boolean(recoveryPreview);

  if (
    isOnline &&
    !showStorageWarning &&
    !showCrossTabConflict &&
    !showRecoveryPreview &&
    !showUpdateBanner &&
    !showEffectiveInstallBanner
  ) {
    return null;
  }

  const hasTopBanner =
    !isOnline ||
    showStorageWarning ||
    showCrossTabConflict ||
    showRecoveryPreview ||
    showUpdateBanner;

  return (
    <>
      {hasTopBanner && (
        <div className="max-w-[1400px] w-full mx-auto px-3 sm:px-6 pt-2.5 space-y-2">
          {/* Partial Checkpoint Recovery Preview Bar */}
          {recoveryPreview && (
            <AmberWarningBanner
              testId="partial-recovery-banner"
              title={`Partial recovery preview — autosave paused (${clubName})`}
              body={`Decode stopped at ${formatCheckpointStageLabel(recoveryPreview.checkpointStage)}. Saved club and history are unchanged until you act.`}
              actions={
                <>
                  {onRestorePartialRecovery && (
                    <button
                      type="button"
                      onClick={onRestorePartialRecovery}
                      className={AMBER_PRIMARY_BTN_CLS}
                    >
                      {recoveryPreview.previousClubName
                        ? `Restore ${recoveryPreview.previousClubName}`
                        : 'Discard Partial'}
                    </button>
                  )}
                  {onRetryPartialRecovery && (
                    <button
                      type="button"
                      onClick={onRetryPartialRecovery}
                      className={AMBER_SECONDARY_BTN_CLS}
                    >
                      Retry Full Decode
                    </button>
                  )}
                  {onConfirmPartialRecovery && (
                    <button
                      type="button"
                      onClick={onConfirmPartialRecovery}
                      className={AMBER_SECONDARY_BTN_CLS}
                    >
                      Keep Partial Club
                    </button>
                  )}
                </>
              }
            />
          )}

          {/* Cross-Tab Sync Conflict Banner */}
          {showCrossTabConflict && (
            <AmberWarningBanner
              testId="cross-tab-conflict-banner"
              title={
                crossTabConflictReason === 'storage_cleared'
                  ? 'Autosave paused: saved data was cleared in another tab'
                  : 'Autosave paused: another tab saved newer changes'
              }
              body={
                crossTabConflictReason === 'storage_cleared'
                  ? 'Choose Load Latest to clear this tab to match empty storage, or Keep Local to save your local edits back to this browser.'
                  : 'Load the latest saved state from your other tab, or keep your local edits as the new active version.'
              }
              actions={
                <>
                  {onLoadLatestTabState && (
                    <button
                      type="button"
                      onClick={onLoadLatestTabState}
                      className={AMBER_PRIMARY_BTN_CLS}
                    >
                      Load Latest
                    </button>
                  )}
                  {onKeepLocalTabState && (
                    <button
                      type="button"
                      onClick={onKeepLocalTabState}
                      className={AMBER_SECONDARY_BTN_CLS}
                    >
                      Keep Local
                    </button>
                  )}
                </>
              }
            />
          )}

          {/* Storage Persistence Failure Banner */}
          {showStorageWarning && (
            <section
              role="alert"
              aria-live="assertive"
              data-testid="storage-warning-banner"
              className="w-full rounded-xl border border-rose-500/40 bg-rose-50 dark:bg-rose-950/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm dark:shadow-lg dark:shadow-rose-950/20"
            >
              <div className="flex items-start sm:items-center gap-3 min-w-0">
                <AlertTriangle
                  aria-hidden="true"
                  className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5 sm:mt-0"
                />
                <div className="text-xs leading-snug min-w-0">
                  <p className="font-semibold text-rose-950 dark:text-rose-100">
                    Autosave paused — browser storage is full
                  </p>
                  <p className="text-rose-800 dark:text-rose-200 mt-0.5">
                    Your latest edits are only in memory. Export a backup before closing this tab.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                {onExportBackup && (
                  <button
                    type="button"
                    onClick={onExportBackup}
                    className="px-3 py-1.5 min-h-[44px] desktop-shell:min-h-[36px] rounded-lg bg-rose-600 hover:bg-rose-700 dark:bg-rose-500 dark:hover:bg-rose-400 text-white text-xs font-semibold transition-colors shadow-sm cursor-pointer whitespace-nowrap"
                  >
                    Export Backup
                  </button>
                )}
                {onDismissStorageWarning && (
                  <button
                    type="button"
                    aria-label="Dismiss warning banner"
                    onClick={onDismissStorageWarning}
                    className={`${ICON_DISMISS_BTN_CLS} text-rose-700 dark:text-rose-300 hover:text-rose-950 dark:hover:text-rose-100 hover:bg-rose-200/70 dark:hover:bg-rose-900/50`}
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            </section>
          )}

          {/* Offline Banner */}
          {!isOnline && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/60 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-100"
            >
              <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <p className="leading-snug">
                <span className="font-semibold text-amber-900 dark:text-amber-200">
                  Offline mode —{' '}
                </span>
                {hasLoadedSave
                  ? `showing the ${clubName} save stored on this device${
                      saveDate ? `, last updated in game on ${saveDate}` : ''
                    }. Nothing is being sent anywhere. AI Analyst will use instant offline briefings until signal returns.`
                  : 'no internet connection detected. Cached screens still work, and you can import a local .fm save directly on your device.'}
              </p>
            </div>
          )}

          {/* Safe Update Ready Banner (automatically held off while uploading/chatting) */}
          {showUpdateBanner && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/60 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-emerald-950 dark:text-emerald-100"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <RefreshCw className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="leading-snug">
                  <strong className="font-semibold text-emerald-900 dark:text-emerald-200">
                    New version ready
                  </strong>{' '}
                  — refresh when convenient to load the latest updates.
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <PrimaryButton size="sm" onClick={onApplyUpdate} className="whitespace-nowrap">
                  Refresh
                </PrimaryButton>
                <button
                  type="button"
                  aria-label="Dismiss update notice"
                  onClick={onDismissUpdate}
                  className={`${ICON_DISMISS_BTN_CLS} text-emerald-800 dark:text-emerald-300 hover:text-emerald-950 dark:hover:text-white hover:bg-emerald-200/70 dark:hover:bg-emerald-900/60`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Android Native Install Prompt / iOS Safari 2-Step Tip — fixed overlay to prevent CLS */}
      {showEffectiveInstallBanner && (
        <div
          ref={installBannerRef}
          className="desktop-shell:hidden fixed bottom-[calc(12px+env(safe-area-inset-bottom,0px))] left-3 right-3 sm:left-auto sm:right-6 sm:max-w-md z-40 pointer-events-none"
        >
          <div
            role="region"
            aria-label="Install FM27 Command Hub"
            className="pointer-events-auto max-h-[38dvh] overflow-y-auto rounded-xl border border-sky-500/35 bg-white dark:bg-slate-900/95 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-800 dark:text-slate-200 shadow-lg backdrop-blur-sm"
          >
            <div className="flex items-start gap-2 min-w-[160px] flex-1">
              {canPromptInstall ? (
                <Download className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
              ) : (
                <Share className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 leading-snug">
                <div className="font-semibold text-slate-900 dark:text-white">
                  Install FM27 Hub on your phone
                </div>
                <p className="text-xs leading-snug text-slate-600 dark:text-slate-400 mt-0.5">
                  {canPromptInstall
                    ? 'Opens full-screen like a native app with instant offline access and home-screen shortcuts.'
                    : isIosSafari
                      ? 'Tap Share in Safari, then choose "Add to Home Screen" for full-screen offline access.'
                      : 'Add to your home screen for instant full-screen offline access.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 ml-auto shrink-0">
              {canPromptInstall && (
                <button
                  type="button"
                  onClick={onPromptInstall}
                  className="px-3 py-1.5 min-h-[44px] desktop-shell:min-h-[36px] rounded-lg bg-sky-600 dark:bg-sky-500 hover:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 font-bold text-xs transition cursor-pointer whitespace-nowrap"
                >
                  Install
                </button>
              )}
              <button
                type="button"
                aria-label="Dismiss install prompt"
                onClick={onDismissInstall}
                className={`${ICON_DISMISS_BTN_CLS} text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
