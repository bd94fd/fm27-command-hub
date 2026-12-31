/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef } from 'react';
import { AlertTriangle, Download, RefreshCw, X } from 'lucide-react';
import {
  useBottomOverlayOffset,
  useHasActiveTaskBottomDock,
} from '../hooks/useViewportScrollOffset';
import type { SaveRevisionConflictReason } from '../services/fmStorage';
import type { PartialRecoveryPreview } from '../hooks/useFmSaveImport';
import { formatCheckpointStageLabel } from '../utils/checkpointStageLabel';
import { formatDisplayDate } from '../utils/dateFormat';
import { StatusBanner } from './StatusBanner';
import { ActionButton, PrimaryButton } from './ui/PrimaryButton';

const AMBER_PRIMARY_BTN_CLS =
  'shadow-sm whitespace-normal text-center max-w-full min-w-0 break-words';
const AMBER_SECONDARY_BTN_CLS =
  'px-3 py-1.5 min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-amber-400/40 bg-slate-900/70 hover:bg-amber-900/50 text-amber-100 text-xs font-semibold transition-colors cursor-pointer whitespace-normal text-center max-w-full min-w-0 break-words';
const ICON_DISMISS_BTN_CLS =
  'p-1.5 min-w-[44px] min-h-[44px] desktop-shell:min-w-[36px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer';

const WifiOffGlyph: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <path d="M12 20h.01" />
    <path d="M8.5 16.429a5 5 0 0 1 7 0" />
    <path d="M5 12.859a10 10 0 0 1 5.17-2.69" />
    <path d="M19 12.859a10 10 0 0 0-2.007-1.523" />
    <path d="M2 8.82a15 15 0 0 1 4.177-2.643" />
    <path d="M22 8.82a15 15 0 0 0-11.288-3.764" />
    <path d="m2 2 20 20" />
  </svg>
);

const ShareGlyph: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <path d="M12 2v13" />
    <path d="m16 6-4-4-4 4" />
    <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
  </svg>
);

const AmberWarningBanner: React.FC<{
  testId: string;
  title: string;
  body: string;
  actions: React.ReactNode;
}> = ({ testId, title, body, actions }) => (
  <div data-testid={testId}>
    <StatusBanner
      severity="warning"
      className="w-full rounded-xl border border-amber-500/40 bg-amber-950/60 px-4 py-3 flex flex-col desktop-shell:flex-row desktop-shell:items-center justify-between gap-3 shadow-lg shadow-amber-950/20"
      bodyClassName="flex items-start desktop-shell:items-center gap-3 min-w-0 flex-1"
      actionsClassName="flex flex-wrap items-center gap-2 self-stretch w-full max-w-full min-w-0 desktop-shell:w-auto desktop-shell:self-center desktop-shell:shrink-0"
      icon={<AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5 desktop-shell:mt-0" />}
      message={
        <div className="text-xs leading-snug min-w-0">
          <p className="font-semibold text-amber-100">{title}</p>
          <p className="text-amber-200 mt-0.5">{body}</p>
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
        <div className="max-w-[1400px] w-full mx-auto px-3 sm:px-6 pt-3 space-y-2">
          {/* Partial Checkpoint Recovery Preview Bar */}
          {recoveryPreview && (
            <AmberWarningBanner
              testId="partial-recovery-banner"
              title={`Partial recovery preview — autosave paused (${clubName})`}
              body={`Decode stopped at ${formatCheckpointStageLabel(recoveryPreview.checkpointStage)}. Saved club and history are unchanged until you act.`}
              actions={
                <>
                  {onRestorePartialRecovery && (
                    <ActionButton
                      variant="warning"
                      size="sm"
                      onClick={onRestorePartialRecovery}
                      className={AMBER_PRIMARY_BTN_CLS}
                    >
                      {recoveryPreview.previousClubName
                        ? `Restore ${recoveryPreview.previousClubName}`
                        : 'Discard Partial'}
                    </ActionButton>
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
                    <ActionButton
                      variant="warning"
                      size="sm"
                      onClick={onLoadLatestTabState}
                      className={AMBER_PRIMARY_BTN_CLS}
                    >
                      Load Latest
                    </ActionButton>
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
            <div data-testid="storage-warning-banner">
              <StatusBanner
                severity="error"
                className="w-full rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg shadow-rose-950/20"
                bodyClassName="flex items-start sm:items-center gap-3 min-w-0"
                actionsClassName="flex items-center gap-2 self-end sm:self-center shrink-0"
                icon={<AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5 sm:mt-0" />}
                message={
                  <div className="text-xs leading-snug min-w-0">
                    <p className="font-semibold text-rose-100">
                      Autosave paused — browser storage is full
                    </p>
                    <p className="text-rose-200 mt-0.5">
                      Your latest edits are only in memory. Export a backup before closing this tab.
                    </p>
                  </div>
                }
                actions={
                  <>
                    {onExportBackup && (
                      <ActionButton
                        variant="primary"
                        size="sm"
                        onClick={onExportBackup}
                        className="shadow-sm whitespace-nowrap"
                      >
                        Export Backup
                      </ActionButton>
                    )}
                    {onDismissStorageWarning && (
                      <button
                        type="button"
                        aria-label="Dismiss warning banner"
                        onClick={onDismissStorageWarning}
                        className={`${ICON_DISMISS_BTN_CLS} text-rose-300 hover:text-rose-100 hover:bg-rose-900/50`}
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </>
                }
              />
            </div>
          )}

          {/* Offline Banner */}
          {!isOnline && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-amber-500/40 bg-amber-950/60 px-4 py-3 flex items-start gap-3 text-xs text-amber-100"
            >
              <WifiOffGlyph className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <p className="leading-snug">
                <span className="font-semibold text-amber-200">Offline mode — </span>
                {hasLoadedSave
                  ? `showing the ${clubName} save stored on this device${
                      saveDate ? `, last updated in game on ${formatDisplayDate(saveDate)}` : ''
                    }. Nothing is being sent anywhere. AI Analyst will use instant offline briefings until signal returns.`
                  : 'no internet connection detected. Cached screens still work, and you can import a local .fm save directly on your device.'}
              </p>
            </div>
          )}

          {/* Safe Update Ready Banner (automatically held off while uploading/chatting) */}
          {showUpdateBanner && (
            <StatusBanner
              severity="status"
              className="w-full rounded-xl border border-emerald-500/40 bg-emerald-950/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-emerald-100"
              bodyClassName="flex items-start sm:items-center gap-3 min-w-0 flex-1"
              actionsClassName="flex flex-wrap items-center justify-end gap-1.5 self-end sm:self-center max-w-full min-w-0 sm:shrink-0"
              icon={<RefreshCw className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />}
              message={
                <span className="leading-snug min-w-0 break-words">
                  <strong className="font-semibold text-emerald-200">New version ready</strong> —
                  refresh when convenient to load the latest updates.
                </span>
              }
              actions={
                <>
                  <PrimaryButton size="sm" onClick={onApplyUpdate} className="whitespace-nowrap">
                    Refresh
                  </PrimaryButton>
                  <button
                    type="button"
                    aria-label="Dismiss update notice"
                    onClick={onDismissUpdate}
                    className={`${ICON_DISMISS_BTN_CLS} text-emerald-300 hover:text-white hover:bg-emerald-900/60`}
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </>
              }
            />
          )}
        </div>
      )}

      {/* Android Native Install Prompt / iOS Safari 2-Step Tip — fixed overlay to prevent CLS */}
      {showEffectiveInstallBanner && (
        <div
          ref={installBannerRef}
          className="desktop-shell:hidden fixed bottom-[calc(12px+env(safe-area-inset-bottom,0px))] short-viewport:bottom-[calc(6px+env(safe-area-inset-bottom,0px))] left-3 right-3 sm:left-auto sm:right-6 sm:max-w-md z-40 pointer-events-none"
        >
          <div
            role="region"
            aria-label="Install FM27 Command Hub"
            className="pointer-events-auto max-h-[22dvh] short-viewport:max-h-[60px] overflow-y-auto rounded-xl border border-sky-500/35 bg-slate-900/95 px-3 py-2 short-viewport:py-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200 shadow-lg backdrop-blur-sm"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              {canPromptInstall ? (
                <Download className="w-4 h-4 text-sky-400 shrink-0" />
              ) : (
                <ShareGlyph className="w-4 h-4 text-sky-400 shrink-0" />
              )}
              <div className="min-w-0 flex-1 leading-snug">
                <div className="font-semibold text-white truncate">
                  Install FM27 Hub on your phone
                </div>
                <p className="short-viewport:hidden text-xs leading-snug text-slate-400 mt-0.5 line-clamp-1">
                  {canPromptInstall
                    ? 'Full-screen offline access and home-screen shortcuts.'
                    : isIosSafari
                      ? 'Tap Share in Safari → "Add to Home Screen"'
                      : 'Add to your home screen for offline access.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {canPromptInstall && (
                <ActionButton
                  variant="info"
                  size="sm"
                  onClick={onPromptInstall}
                  className="whitespace-nowrap"
                >
                  Install
                </ActionButton>
              )}
              <button
                type="button"
                aria-label="Dismiss install prompt"
                onClick={onDismissInstall}
                className={`${ICON_DISMISS_BTN_CLS} text-slate-400 hover:text-white hover:bg-slate-800`}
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
