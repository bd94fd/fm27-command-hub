/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DisclosureButton } from './DisclosureButton';
import { useModalDialog } from '../hooks/useModalDialog';
import { trapTabKey } from '../utils/focusTrap';
import { formatDisplayDate } from '../utils/dateFormat';
import { StatusBadge } from './ui/StatusBadge';
import {
  BookOpen,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Database,
  Download,
  FolderOpen,
  Home,
  Loader2,
  MessageSquare,
  RefreshCw,
  Share,
  Share2,
  Shield,
  ShieldCheck,
  Sliders,
  Smartphone,
  Trash2,
  Trophy,
  Upload,
  UserCheck,
  Users,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  AppActiveTabId,
  buildLocalCacheStatusSummary,
  readLocalCacheDiagnostics,
  SecondaryMobileTabId,
  type StoragePersistenceStatus,
} from '../utils/mobileNavHelpers';
import {
  MOBILE_SECTION_DESTINATIONS,
  MOBILE_SECTION_ORDER,
  type MobileSectionId,
  resolveActiveMobileSectionId,
} from '../utils/mobileSwipeNav';
import { MOBILE_MORE_COPY } from '../utils/mobileMoreCopy';
import type { ActiveTab } from '../hooks/useAppNavigation';
import type { HubPanel } from '../utils/navigationUrl';
import { SaveCacheStats } from '../services/saveCache';
import { CANONICAL_LABELS } from '../utils/sectionLabels';
import { PRIVACY_COPY } from '../utils/privacyCopy';
import { hasPrivacyOptOutSignal, trackFeatureOpen } from '../utils/usageSignals';
import {
  captureEvent,
  type MobileMoreItemGroupValue,
  type MobileMoreItemIdValue,
  type ModalDismissMethodValue,
} from '../utils/telemetry';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';

interface MobileMoreSheetProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: AppActiveTabId;
  mobileHomeOpen?: boolean;
  hubPanel?: HubPanel;
  onSelectSecondaryTab: (tab: SecondaryMobileTabId) => void;
  onSelectAnyTab?: (tab: AppActiveTabId) => void;
  onOpenHome?: () => void;
  onOpenMobileSection?: (tab: ActiveTab, hubPanel?: HubPanel) => void;
  onOpenSaveLibrary?: () => void;
  onOpenKnowledgeBase: () => void;
  matchesCount: number;
  staffCount: number;
  playersCount: number;
  hasLoadedSave: boolean;
  hasBackupableData: boolean;
  isDemoMode?: boolean;
  usageSignalsEnabled: boolean;
  onToggleUsageSignals: () => void;
  developerDiagnosticsEnabled?: boolean;
  onToggleDeveloperDiagnostics?: () => void;
  onOpenCalibrationLab?: (tab?: 'roles' | 'instructions' | 'diff' | 'governance') => void;
  clubName: string;
  saveDate: string;
  isOnline: boolean;
  isRestoredFromMemory: boolean;
  isInstalled: boolean;
  canPromptInstall: boolean;
  isIosSafari: boolean;
  updateAvailable: boolean;
  isUpdateDeferred?: boolean;
  isCheckingForUpdate?: boolean;
  onPromptInstall: () => void;
  onApplyUpdate: () => void;
  onCheckForUpdate?: () => void;
  onExportBackup: () => void;
  onOpenShare: () => void;
  onRequestRestore: () => void;
  isImportingBackup?: boolean;
  onResetMemory: () => void;
  onResetHubAccessToken?: () => void;
}

const DEFAULT_CACHE_STATS: SaveCacheStats = {
  cachedSavesCount: 0,
  cachedBriefingsCount: 0,
  snapshotPointsCount: 0,
  indexedDbAvailable: true,
};

const SECTION_ICON_MAP: Record<MobileSectionId, React.ReactNode> = {
  hub: <Home className="w-4 h-4 text-emerald-400" />,
  tactics: <Shield className="w-4 h-4 text-emerald-300" />,
  matches: <Trophy className="w-4 h-4 text-amber-400" />,
  squad: <Users className="w-4 h-4 text-sky-400" />,
  transfers: <Briefcase className="w-4 h-4 text-amber-300" />,
  analyst: <MessageSquare className="w-4 h-4 text-emerald-400" />,
  league: <Trophy className="w-4 h-4 text-emerald-300" />,
  staff: <UserCheck className="w-4 h-4 text-sky-400" />,
  finances: <Wallet className="w-4 h-4 text-emerald-300" />,
  journey: <Compass className="w-4 h-4 text-amber-300" />,
};

export const MobileMoreSheet: React.FC<MobileMoreSheetProps> = ({
  isOpen,
  onClose,
  activeTab,
  mobileHomeOpen = false,
  hubPanel = 'analyst',
  onSelectSecondaryTab,
  onSelectAnyTab,
  onOpenHome,
  onOpenMobileSection,
  onOpenSaveLibrary,
  onOpenKnowledgeBase,
  matchesCount,
  staffCount,
  playersCount,
  hasLoadedSave,
  hasBackupableData,
  isDemoMode = false,
  usageSignalsEnabled,
  onToggleUsageSignals,
  developerDiagnosticsEnabled = false,
  onToggleDeveloperDiagnostics,
  onOpenCalibrationLab,
  clubName,
  saveDate,
  isOnline,
  isRestoredFromMemory,
  isInstalled,
  canPromptInstall,
  isIosSafari,
  updateAvailable,
  isUpdateDeferred = false,
  isCheckingForUpdate = false,
  onPromptInstall,
  onApplyUpdate,
  onCheckForUpdate,
  onExportBackup,
  onOpenShare,
  onRequestRestore,
  isImportingBackup = false,
  onResetMemory,
  onResetHubAccessToken,
}) => {
  const { isDemoMode: sessionDemoMode } = useWorkspaceSession();
  const effectiveIsDemoMode = Boolean(isDemoMode || sessionDemoMode);
  const [cacheStats, setCacheStats] = useState<SaveCacheStats>(DEFAULT_CACHE_STATS);
  const [storageUsageBytes, setStorageUsageBytes] = useState<number | null>(null);
  const [storageQuotaBytes, setStorageQuotaBytes] = useState<number | null>(null);
  const [storagePersistence, setStoragePersistence] =
    useState<StoragePersistenceStatus>('unsupported');
  const [loadingCache, setLoadingCache] = useState<boolean>(false);
  const [storageDetailsOpen, setStorageDetailsOpen] = useState<boolean>(false);
  const storageDetailsPanelId = useId();

  // Refresh lightweight IndexedDB / StorageManager diagnostics whenever sheet opens
  useEffect(() => {
    if (!isOpen) return;
    if (effectiveIsDemoMode) {
      setCacheStats(DEFAULT_CACHE_STATS);
      setStorageUsageBytes(null);
      setStorageQuotaBytes(null);
      setStoragePersistence('unsupported');
      setLoadingCache(false);
      return;
    }
    let cancelled = false;
    setLoadingCache(true);
    void readLocalCacheDiagnostics({ isDemoMode: effectiveIsDemoMode }).then((diag) => {
      if (cancelled) return;
      setCacheStats(diag.cacheStats);
      setStorageUsageBytes(diag.storageUsageBytes);
      setStorageQuotaBytes(diag.storageQuotaBytes);
      setStoragePersistence(diag.storagePersistence);
      setLoadingCache(false);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, effectiveIsDemoMode, hasLoadedSave, playersCount, matchesCount]);

  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const trackedOpenRef = useRef(false);
  const didSelectActionRef = useRef(false);
  const hadInteractionRef = useRef(false);
  const dismissedRef = useRef(false);
  const optedOutInSessionRef = useRef(false);

  const browserPrivacyOptOut = hasPrivacyOptOutSignal();
  const effectiveUsageSignalsEnabled = !browserPrivacyOptOut && usageSignalsEnabled;

  useEffect(() => {
    if (!isOpen) {
      trackedOpenRef.current = false;
      didSelectActionRef.current = false;
      hadInteractionRef.current = false;
      dismissedRef.current = false;
      optedOutInSessionRef.current = false;
      return;
    }
    if (trackedOpenRef.current) return;
    trackedOpenRef.current = true;
    trackFeatureOpen('mobile_more_open');
  }, [isOpen]);

  const emitMoreItemSelected = (
    itemGroup: MobileMoreItemGroupValue,
    itemId: MobileMoreItemIdValue,
    options?: { isActiveSection?: boolean; closesSheet?: boolean },
  ) => {
    if (options?.closesSheet) {
      didSelectActionRef.current = true;
    } else {
      hadInteractionRef.current = true;
    }
    if (hasPrivacyOptOutSignal() || optedOutInSessionRef.current) return;
    captureEvent('mobile_more_item_selected', {
      item_group: itemGroup,
      item_id: itemId,
      ...(typeof options?.isActiveSection === 'boolean'
        ? { is_active_section: options.isActiveSection }
        : {}),
    });
  };

  const handleDismiss = (method: ModalDismissMethodValue) => {
    if (
      !didSelectActionRef.current &&
      !dismissedRef.current &&
      !optedOutInSessionRef.current &&
      !hasPrivacyOptOutSignal()
    ) {
      dismissedRef.current = true;
      captureEvent('mobile_more_dismissed', {
        dismiss_method: method,
        had_interaction: hadInteractionRef.current,
      });
    }
    onClose();
  };

  useModalDialog({
    isOpen,
    onClose: () => handleDismiss('escape'),
    surfaceRef,
    rootRef,
  });

  const cacheSummary = useMemo(
    () =>
      buildLocalCacheStatusSummary({
        hasLoadedSave,
        clubName,
        saveDate,
        playersCount,
        matchesCount,
        staffCount,
        isOnline,
        isRestoredFromMemory,
        isDemoMode: effectiveIsDemoMode,
        cacheStats,
        storageUsageBytes,
        storageQuotaBytes,
        storagePersistence,
      }),
    [
      hasLoadedSave,
      clubName,
      saveDate,
      playersCount,
      matchesCount,
      staffCount,
      isOnline,
      isRestoredFromMemory,
      effectiveIsDemoMode,
      cacheStats,
      storageUsageBytes,
      storageQuotaBytes,
      storagePersistence,
    ],
  );

  if (!isOpen) return null;

  const handleResetTap = () => {
    if (effectiveIsDemoMode) return;
    emitMoreItemSelected('destructive', 'clear_saved_data', { closesSheet: true });
    const moreTrigger = document.querySelector<HTMLElement>(
      'button[aria-controls="mobile-more-sheet"], button[aria-label="Open navigation menu"]',
    );
    moreTrigger?.focus();
    onClose();
    onResetMemory();
  };

  return (
    <div
      ref={rootRef}
      id="mobile-more-sheet"
      role="dialog"
      aria-modal="true"
      aria-label="More navigation and app tools"
      className="desktop-shell:hidden fixed inset-0 z-50 flex flex-col justify-end"
    >
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={() => handleDismiss('backdrop')}
        className="absolute inset-0 bg-slate-950/75 backdrop-blur-xs cursor-pointer"
      />

      {/* Slide-up Sheet Surface */}
      <div
        ref={surfaceRef}
        tabIndex={-1}
        onKeyDown={(event) => trapTabKey(event, surfaceRef.current, document.activeElement)}
        className="relative z-10 w-full max-h-[90dvh] rounded-t-2xl border-t border-slate-700/90 bg-slate-900 text-slate-100 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Grab handle */}
        <div className="pt-2.5 pb-1 flex justify-center shrink-0">
          <span aria-hidden="true" className="w-10 h-1 rounded-full bg-slate-700" />
        </div>

        {/* Sticky 44px+ Sheet Header */}
        <div className="px-4 pb-3 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-white truncate">More</h2>
            <p className="type-body text-slate-400 truncate">
              {hasLoadedSave
                ? `${clubName}${saveDate && saveDate !== '--' ? ` · ${formatDisplayDate(saveDate)}` : ''}`
                : 'Awaiting .fm Save'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleDismiss('close_button')}
            aria-label="Close More menu"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Sheet Content (R119: tidy 3×3 quick-jump grid + compact 2-col tools) */}
        <div
          className="overflow-y-auto overscroll-contain px-4 pt-3 space-y-3.5"
          style={{
            paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom, 0px))',
          }}
        >
          {/* 1. Tidy 3×3 Quick-Jump Grid matching the matchday-first strip */}
          <section aria-label="Club sections" className="space-y-1.5">
            <h3 className="type-label font-semibold uppercase tracking-wider text-slate-400 px-0.5">
              Jump To
            </h3>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,5.5rem),1fr))] gap-1.5">
              {MOBILE_SECTION_ORDER.map((sectionId) => {
                const dest = MOBILE_SECTION_DESTINATIONS[sectionId];
                const activeSectionId = resolveActiveMobileSectionId(
                  mobileHomeOpen,
                  activeTab,
                  hubPanel,
                );
                const isActive = activeSectionId === sectionId;
                const count =
                  sectionId === 'squad' && playersCount > 0
                    ? playersCount
                    : sectionId === 'matches' && matchesCount > 0
                      ? matchesCount
                      : sectionId === 'staff' && staffCount > 0
                        ? staffCount
                        : undefined;

                const handleJump = () => {
                  emitMoreItemSelected('section', sectionId, {
                    isActiveSection: isActive,
                    closesSheet: true,
                  });
                  if (dest.isHome) {
                    onOpenHome?.();
                  } else if (dest.tab && onOpenMobileSection) {
                    onOpenMobileSection(dest.tab, dest.hubPanel);
                  } else if (dest.tab === 'matches' || dest.tab === 'staff') {
                    onSelectSecondaryTab(dest.tab);
                  } else if (dest.tab && onSelectAnyTab) {
                    onSelectAnyTab(dest.tab);
                  }
                  onClose();
                };

                return (
                  <button
                    key={sectionId}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={handleJump}
                    className={`min-w-0 min-h-[56px] px-2 py-2 rounded-xl border flex flex-col items-center justify-center gap-1 text-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      isActive
                        ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200'
                        : 'bg-slate-800/70 hover:bg-slate-800 border-slate-700/80 text-slate-100'
                    }`}
                  >
                    <span aria-hidden="true">{SECTION_ICON_MAP[sectionId]}</span>
                    <span className="inline-flex flex-wrap items-center justify-center gap-1 max-w-full">
                      <span className="text-xs font-semibold leading-tight whitespace-normal break-words">
                        {dest.label}
                      </span>
                      {typeof count === 'number' && (
                        <span className="font-mono text-xs font-bold tabular-nums text-slate-300 shrink-0">
                          {count}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 2. Compact 2-Column App & Reference Tools */}
          <section aria-label="App and data tools" className="space-y-1.5">
            <h3 className="type-label font-semibold uppercase tracking-wider text-slate-400 px-0.5">
              Tools &amp; Data
            </h3>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-1.5">
              {onOpenSaveLibrary && (
                <button
                  type="button"
                  onClick={() => {
                    emitMoreItemSelected('tool', 'save_library', { closesSheet: true });
                    onClose();
                    onOpenSaveLibrary();
                  }}
                  className="min-w-0 min-h-[48px] px-3 py-2 rounded-xl border bg-slate-800/70 hover:bg-slate-800 border-slate-700/80 text-slate-100 flex items-center gap-2 text-left transition-colors cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span className="text-xs font-semibold leading-tight whitespace-normal break-words">
                    Save Library
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  emitMoreItemSelected('tool', 'knowledge_base', { closesSheet: true });
                  onClose();
                  onOpenKnowledgeBase();
                }}
                className="min-w-0 min-h-[48px] px-3 py-2 rounded-xl border bg-slate-800/70 hover:bg-slate-800 border-slate-700/80 text-slate-100 flex items-center gap-2 text-left transition-colors cursor-pointer"
              >
                <BookOpen className="w-4 h-4 text-emerald-300 shrink-0" />
                <span className="text-xs font-semibold leading-tight whitespace-normal break-words">
                  {CANONICAL_LABELS.knowledgeBase}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  emitMoreItemSelected('tool', 'share_export', { closesSheet: true });
                  onClose();
                  onOpenShare();
                }}
                className="min-w-0 min-h-[48px] px-3 py-2 rounded-xl border bg-slate-800/70 hover:bg-slate-800 border-slate-700/80 text-slate-100 flex items-center gap-2 text-left transition-colors cursor-pointer"
              >
                <Share2 className="w-4 h-4 text-sky-400 shrink-0" />
                <span className="text-xs font-semibold leading-tight whitespace-normal break-words">
                  Share &amp; Export
                </span>
              </button>

              {hasBackupableData && (
                <button
                  type="button"
                  onClick={() => {
                    emitMoreItemSelected('tool', 'export_backup', { closesSheet: true });
                    onExportBackup();
                    onClose();
                  }}
                  className="min-w-0 min-h-[48px] px-3 py-2 rounded-xl border bg-slate-800/70 hover:bg-slate-800 border-slate-700/80 text-slate-100 flex items-center gap-2 text-left transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-xs font-semibold leading-tight whitespace-normal break-words">
                    {MOBILE_MORE_COPY.exportClubBackup}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={isImportingBackup}
                aria-busy={isImportingBackup || undefined}
                onClick={() => {
                  emitMoreItemSelected('tool', 'restore_backup', { closesSheet: true });
                  onClose();
                  onRequestRestore();
                }}
                className="min-w-0 min-h-[48px] px-3 py-2 rounded-xl border bg-slate-800/70 hover:bg-slate-800 border-slate-700/80 text-slate-100 flex items-center gap-2 text-left transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isImportingBackup ? (
                  <Loader2
                    className="w-4 h-4 text-sky-400 animate-spin shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <Upload className="w-4 h-4 text-sky-400 shrink-0" />
                )}
                <span className="text-xs font-semibold leading-tight whitespace-normal break-words">
                  {isImportingBackup ? 'Restoring…' : 'Restore from Backup'}
                </span>
              </button>

              {updateAvailable ? (
                <button
                  type="button"
                  disabled={isUpdateDeferred}
                  onClick={() => {
                    emitMoreItemSelected('tool', 'apply_update', { closesSheet: true });
                    onClose();
                    onApplyUpdate();
                  }}
                  className="col-span-full min-w-0 min-h-[48px] px-3 py-2 rounded-xl border border-emerald-500/45 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-100 flex items-center gap-2.5 text-left transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <RefreshCw className="w-4 h-4 text-emerald-300 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold whitespace-normal break-words">
                      {isUpdateDeferred ? 'Update Waiting…' : 'Apply App Update'}
                    </div>
                    <div className="text-xs text-emerald-200 whitespace-normal break-words">
                      {isUpdateDeferred
                        ? 'Waiting for active task to finish'
                        : 'Refresh safely to load the newest build'}
                    </div>
                  </div>
                </button>
              ) : onCheckForUpdate ? (
                <button
                  type="button"
                  disabled={isCheckingForUpdate}
                  onClick={() => {
                    emitMoreItemSelected('tool', 'check_update');
                    onCheckForUpdate();
                  }}
                  className="min-w-0 min-h-[48px] px-3 py-2 rounded-xl border border-slate-700/80 bg-slate-800/70 hover:bg-slate-800 text-slate-100 flex items-center gap-2 text-left transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                >
                  <RefreshCw
                    className={`w-4 h-4 text-emerald-400 shrink-0 ${
                      isCheckingForUpdate ? 'animate-spin' : ''
                    }`}
                  />
                  <span className="text-xs font-semibold leading-tight whitespace-normal break-words">
                    {isCheckingForUpdate ? 'Checking…' : 'Check for Updates'}
                  </span>
                </button>
              ) : null}

              {isInstalled ? (
                <div className="min-w-0 min-h-[48px] px-3 py-2 rounded-xl border border-emerald-500/25 bg-emerald-950/25 text-emerald-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-xs font-semibold leading-tight whitespace-normal break-words">
                    Installed as App
                  </span>
                </div>
              ) : canPromptInstall ? (
                <button
                  type="button"
                  onClick={() => {
                    emitMoreItemSelected('tool', 'install_app', { closesSheet: true });
                    onClose();
                    onPromptInstall();
                  }}
                  className="min-w-0 min-h-[48px] px-3 py-2 rounded-xl border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 text-sky-100 flex items-center gap-2 text-left transition-colors cursor-pointer"
                >
                  <Smartphone className="w-4 h-4 text-sky-300 shrink-0" />
                  <span className="text-xs font-semibold leading-tight whitespace-normal break-words">
                    Install App
                  </span>
                </button>
              ) : (
                <div className="col-span-full min-w-0 min-h-[44px] px-3 py-2 rounded-xl border border-slate-700/80 bg-slate-800/70 text-slate-200 flex items-center gap-2.5">
                  {isIosSafari ? (
                    <Share className="w-4 h-4 text-sky-400 shrink-0" />
                  ) : (
                    <Smartphone className="w-4 h-4 text-sky-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold whitespace-normal break-words">
                      Install App
                    </div>
                    <div className="text-xs text-slate-400 whitespace-normal break-words">
                      {isIosSafari
                        ? 'Tap Share in Safari → "Add to Home Screen"'
                        : 'Chrome ⋮ menu → "Install app" or "Add to Home screen"'}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* 3. Collapsible Phone Storage & Privacy */}
          <section
            aria-label="Phone storage and privacy"
            className="rounded-xl border border-slate-700/80 bg-slate-950/60 overflow-hidden"
          >
            <DisclosureButton
              expanded={storageDetailsOpen}
              controlsId={storageDetailsPanelId}
              onClick={() => {
                emitMoreItemSelected('diagnostics', 'storage_details');
                setStorageDetailsOpen((prev) => !prev);
              }}
              className="w-full min-h-[46px] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer hover:bg-slate-900/50 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Database className="w-4 h-4 text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white whitespace-normal break-words">
                    Storage &amp; Privacy
                  </div>
                  <div className="text-xs text-slate-400 whitespace-normal break-words">
                    {loadingCache ? 'Checking storage…' : cacheSummary.compactSummary}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <StatusBadge
                  tone={isOnline ? 'positive' : 'warning'}
                  icon={isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                >
                  {isOnline ? 'Online' : 'Offline'}
                </StatusBadge>
                {storageDetailsOpen ? (
                  <ChevronUp className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                )}
              </div>
            </DisclosureButton>

            {/* Always-visible Privacy & usage signals row so mobile users never hunt inside collapsed storage details */}
            <div className="px-3.5 py-2.5 border-t border-slate-800/80 space-y-1.5">
              <button
                type="button"
                role="switch"
                aria-checked={effectiveUsageSignalsEnabled}
                aria-describedby="usage-signals-note"
                disabled={browserPrivacyOptOut}
                onClick={() => {
                  const isDisabling = usageSignalsEnabled && !browserPrivacyOptOut;
                  if (isDisabling) {
                    optedOutInSessionRef.current = true;
                  }
                  onToggleUsageSignals();
                  if (!isDisabling && !browserPrivacyOptOut) {
                    emitMoreItemSelected('privacy', 'usage_signals');
                  }
                }}
                className={`w-full min-h-[44px] flex flex-wrap items-center justify-between gap-3 text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 ${
                  browserPrivacyOptOut ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <ShieldCheck aria-hidden="true" className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-white">
                      <span className="whitespace-normal break-words">
                        {PRIVACY_COPY.usageSignalsLabel}
                      </span>
                      <StatusBadge
                        tone={
                          browserPrivacyOptOut
                            ? 'warning'
                            : effectiveUsageSignalsEnabled
                              ? 'positive'
                              : 'neutral'
                        }
                      >
                        {browserPrivacyOptOut
                          ? 'Paused (DNT/GPC)'
                          : effectiveUsageSignalsEnabled
                            ? 'On'
                            : 'Off'}
                      </StatusBadge>
                    </span>
                    <span className="block text-xs text-slate-400 whitespace-normal break-words">
                      {PRIVACY_COPY.usageSignalsSubline}
                    </span>
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border transition-colors ${
                    effectiveUsageSignalsEnabled
                      ? 'bg-emerald-500/80 border-emerald-400/70'
                      : 'bg-slate-700 border-slate-600'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                      effectiveUsageSignalsEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
              <p id="usage-signals-note" className="type-body text-slate-400 leading-snug">
                <span className="font-semibold text-slate-200">{PRIVACY_COPY.sentLabel}</span>{' '}
                {PRIVACY_COPY.sentSummary}{' '}
                <span className="font-semibold text-slate-200">{PRIVACY_COPY.neverSentLabel}</span>{' '}
                {PRIVACY_COPY.neverSentSummary}
              </p>
              {browserPrivacyOptOut && (
                <p className="type-body text-amber-200 leading-snug">
                  {PRIVACY_COPY.browserOptOutActiveNote}
                </p>
              )}
              {onResetHubAccessToken && (
                <div className="pt-2 border-t border-slate-800/80">
                  <button
                    type="button"
                    onClick={() => {
                      emitMoreItemSelected('privacy', 'reset_access_token');
                      onResetHubAccessToken();
                    }}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-700/80 bg-slate-800/70 hover:bg-slate-800 flex items-center gap-2 text-left text-xs font-semibold text-slate-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
                  >
                    <svg
                      aria-hidden="true"
                      className="w-4 h-4 text-amber-400 shrink-0"
                      fill="none"
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      viewBox="0 0 24 24"
                    >
                      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-white">
                        Reset Access Token
                      </span>
                      <span className="block text-xs font-normal text-slate-400">
                        Clear the saved Hub access token on this device
                      </span>
                    </span>
                  </button>
                </div>
              )}
              {developerDiagnosticsEnabled && (
                <div className="pt-2 border-t border-slate-800/80 space-y-2">
                  <div className="text-xs font-semibold text-slate-300">Developer Diagnostics</div>
                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        emitMoreItemSelected('diagnostics', 'dev_data_save', { closesSheet: true });
                        onOpenMobileSection?.('sync', 'quality');
                        onClose();
                      }}
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-700/80 bg-slate-800/70 hover:bg-slate-800 flex items-center gap-2 text-left text-xs font-semibold text-slate-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
                    >
                      <Database aria-hidden="true" className="w-4 h-4 text-sky-400 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-white">
                          Data &amp; Save
                        </span>
                        <span className="block text-xs font-normal text-slate-400">
                          Save verification, extraction coverage, and compatibility checks
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        emitMoreItemSelected('diagnostics', 'dev_calibration_lab', {
                          closesSheet: true,
                        });
                        onClose();
                        onOpenCalibrationLab?.('roles');
                      }}
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-700/80 bg-slate-800/70 hover:bg-slate-800 flex items-center gap-2 text-left text-xs font-semibold text-slate-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
                    >
                      <Sliders aria-hidden="true" className="w-4 h-4 text-sky-400 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-white">
                          Binary Calibration Lab
                        </span>
                        <span className="block text-xs font-normal text-slate-400">
                          Inspect binary role dictionaries, instructions, and save diffs
                        </span>
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {storageDetailsOpen && (
              <div
                id={storageDetailsPanelId}
                className="px-3.5 pb-3.5 pt-2 border-t border-slate-800/80 space-y-2.5"
              >
                <p className="type-body text-slate-300 leading-snug">{cacheSummary.subline}</p>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5 min-w-0">
                    <div className="text-slate-400 text-xs">Cached Saves</div>
                    <div className="font-semibold text-slate-100 truncate mt-0.5">
                      {loadingCache ? 'Checking…' : cacheSummary.savesLabel}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5 min-w-0">
                    <div className="text-slate-400 text-xs">Save Journey</div>
                    <div className="font-semibold text-slate-100 truncate mt-0.5">
                      {loadingCache ? 'Checking…' : cacheSummary.snapshotsLabel}
                    </div>
                  </div>
                </div>
                <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-400 shrink-0">Storage Protection</span>
                  <span
                    className={`font-semibold text-right ${
                      cacheSummary.storagePersistence === 'persisted'
                        ? 'text-emerald-300'
                        : 'text-slate-200'
                    }`}
                  >
                    {loadingCache ? 'Checking…' : cacheSummary.storageProtectionLabel}
                  </span>
                </div>
                <p className="type-body text-slate-400 leading-snug">{cacheSummary.offlineNote}</p>

                {onToggleDeveloperDiagnostics && (
                  <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={developerDiagnosticsEnabled}
                      aria-describedby="developer-diagnostics-note"
                      onClick={() => {
                        emitMoreItemSelected('diagnostics', 'dev_diagnostics_toggle');
                        onToggleDeveloperDiagnostics();
                      }}
                      className="w-full min-h-[44px] flex items-center justify-between gap-3 text-left cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Sliders aria-hidden="true" className="w-4 h-4 text-sky-400 shrink-0" />
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-white">
                            Developer diagnostics
                          </span>
                          <span
                            id="developer-diagnostics-note"
                            className="block text-xs text-slate-400 whitespace-normal break-words"
                          >
                            Show save verification cards and calibration lab
                          </span>
                        </span>
                      </span>
                      <span
                        aria-hidden="true"
                        className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border transition-colors ${
                          developerDiagnosticsEnabled
                            ? 'bg-emerald-500/80 border-emerald-400/70'
                            : 'bg-slate-700 border-slate-600'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                            developerDiagnosticsEnabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 4. Clear Saved Data (opens unified confirmation modal; hidden during Demo Mode) */}
          {!effectiveIsDemoMode && (hasBackupableData || cacheSummary.hasLocalData) && (
            <div>
              <button
                type="button"
                onClick={handleResetTap}
                className="w-full min-h-[46px] px-3.5 py-2 rounded-xl border border-slate-700/80 bg-slate-800/70 hover:bg-rose-950/35 hover:border-rose-800/50 text-slate-200 flex items-center gap-3 text-left transition-colors cursor-pointer"
              >
                <Trash2 aria-hidden="true" className="w-4 h-4 shrink-0 text-rose-400" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold">{MOBILE_MORE_COPY.clearSavedData}</div>
                  <div className="text-xs text-slate-400 whitespace-normal break-words">
                    Remove saved campaign data and return to a clean start
                  </div>
                </div>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
