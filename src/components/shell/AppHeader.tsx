/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createLazyModuleLoader, createRetryableLazy } from '../../utils/lazyModuleCache';
import {
  BookOpen,
  ChevronDown,
  Download,
  FolderOpen,
  Loader2,
  Menu,
  MessageSquare,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AppActiveTabId } from '../../utils/mobileNavHelpers';
import type { ActiveTab } from '../../hooks/useAppNavigation';
import type { HubPanel, TacticsPanel } from '../../utils/navigationUrl';
import type { BackgroundSyncStatus } from './backgroundSync';
import { VERIFIED_FM27_PATCH_LABEL } from '../../data/fm27PatchVersion';
import { ActionButton, PrimaryButton } from '../ui/PrimaryButton';
import {
  isPrimaryMobileSectionId,
  MOBILE_PRIMARY_SECTION_ORDER,
  MOBILE_SECTION_DESTINATIONS,
  resolveActiveMobileSectionId,
} from '../../utils/mobileSwipeNav';
import { CANONICAL_LABELS, FM_IMPORT_ACCEPT, TAB_LABELS } from '../../utils/sectionLabels';
import { buildVisiblePrefixAriaLabel } from '../../utils/accessibleName';
import { PRIVACY_COPY } from '../../utils/privacyCopy';
import { hasPrivacyOptOutSignal, isUsageSignalsEnabled } from '../../utils/usageSignals';
import { AppErrorBoundary } from '../AppErrorBoundary';
import { DisclosureButton } from '../DisclosureButton';
import { SectionHeading } from '../ui/SectionHeading';

const DemoModeBanner = createRetryableLazy(() => import('./DemoModeBanner'));
const DesktopPrivacyDiagnostics = createRetryableLazy(() => import('./DesktopPrivacyDiagnostics'));
const popoverDialogLoader = createLazyModuleLoader(
  () => import('../../hooks/usePopoverDialog'),
  'AppHeader:usePopoverDialog',
);

const OVERFLOW_BASE_CLASS =
  'w-full flex items-center gap-2 px-4 py-2 min-h-[36px] text-xs transition-colors text-left cursor-pointer';
const OVERFLOW_ITEM_CLASS = `${OVERFLOW_BASE_CLASS} font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70`;
const OVERFLOW_DISABLED_ITEM_CLASS = `${OVERFLOW_ITEM_CLASS} disabled:opacity-60 disabled:cursor-not-allowed`;
const HEADER_NEUTRAL_BTN_CLASS =
  'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white';
const POPOVER_SURFACE_CLASS =
  'absolute right-0 top-full mt-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 shadow-2xl shadow-black/20 dark:shadow-black/60 z-50';

function OverflowItem({
  icon,
  label,
  className = OVERFLOW_ITEM_CLASS,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button type="button" role="menuitem" className={className} {...rest}>
      {icon}
      <span>{label}</span>
    </button>
  );
}

function InlineStrokeSvg({
  className,
  children,
}: {
  className: string;
  children: React.ReactNode;
}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
    >
      {children}
    </svg>
  );
}

function PrivacyShieldIcon({ className }: { className: string }) {
  return (
    <InlineStrokeSvg className={className}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </InlineStrokeSvg>
  );
}

function useHeaderPopover(options: { roleMode?: 'menu'; trapFocus?: boolean }) {
  const { roleMode, trapFocus } = options;
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;

    void popoverDialogLoader
      .load()
      .then(({ attachPopoverFocusManagement }) => {
        if (cancelled) return;
        cleanup = attachPopoverFocusManagement({
          isNarrow: false,
          autoFocus: true,
          roleMode,
          trapFocus,
          getPanel: () => panelRef.current,
          getTrigger: () => triggerRef.current,
          onClose: () => setOpen(false),
          shouldRestoreOnCleanup: () => !openRef.current,
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [open, roleMode, trapFocus]);

  return { open, setOpen, triggerRef, panelRef };
}

interface AppHeaderProps {
  clubName: string;
  saveDate?: string;
  activeTab: AppActiveTabId;
  mobileHomeOpen: boolean;
  hubPanel: HubPanel;
  headerHidden?: boolean;
  headerRef?: React.RefObject<HTMLElement | null>;
  squadCount: number;
  matchCount: number;
  staffCount: number;
  hasData: boolean;
  hasLocalData?: boolean;
  isDemoMode?: boolean;
  isOnline?: boolean;
  isRestoredFromMemory?: boolean;
  isMenuOpen: boolean;
  isSaveLibraryOpen?: boolean;
  backgroundSync: BackgroundSyncStatus | null;
  resetStatusMessage?: string;
  isExportingBackup?: boolean;
  isImportingBackup?: boolean;
  isClearingMemory?: boolean;
  usageSignalsEnabled?: boolean;
  developerDiagnosticsEnabled?: boolean;
  canPromptInstall?: boolean;
  isInstalled?: boolean;
  updateAvailable?: boolean;
  isUpdateDeferred?: boolean;
  isCheckingForUpdate?: boolean;
  quickFmInputRef: React.RefObject<HTMLInputElement | null>;
  backupInputRef: React.RefObject<HTMLInputElement | null>;
  onSelectTab: (tab: AppActiveTabId) => void;
  onOpenHome: () => void;
  onOpenSaveLibrary?: () => void;
  onOpenMobileSection: (tab: ActiveTab, hubPanel?: HubPanel | TacticsPanel) => void;
  onRevealHeader?: () => void;
  onToggleMenu: () => void;
  onToggleUsageSignals?: () => void;
  onToggleDeveloperDiagnostics?: () => void;
  onQuickSync: () => void;
  onImportOwnSave?: () => void;
  onQuickFmPicked: React.ChangeEventHandler<HTMLInputElement>;
  onImportBackup: React.ChangeEventHandler<HTMLInputElement>;
  onOpenSearch: () => void;
  onOpenKnowledgeBase: () => void;
  onOpenShare: () => void;
  onExportBackup: () => void;
  onPromptInstall?: () => void;
  onApplyUpdate?: () => void;
  onCheckForUpdate?: () => void;
  onResetMemory: () => void;
  onResetHubAccessToken?: () => void;
  onExitDemoMode?: () => void;
}

/**
 * Skip link, brand, desktop section nav, header actions, and the calm 5-tab
 * everyday mobile section bar (R128) with auto-hide on scroll.
 */
export function AppHeader({
  clubName,
  saveDate,
  activeTab,
  mobileHomeOpen,
  hubPanel,
  headerHidden = false,
  headerRef,
  squadCount,
  matchCount,
  staffCount,
  hasData,
  hasLocalData = false,
  isDemoMode = false,
  isOnline,
  isRestoredFromMemory,
  isMenuOpen,
  isSaveLibraryOpen = false,
  backgroundSync,
  resetStatusMessage = '',
  isExportingBackup = false,
  isImportingBackup = false,
  isClearingMemory = false,
  usageSignalsEnabled,
  developerDiagnosticsEnabled,
  canPromptInstall = false,
  isInstalled = false,
  updateAvailable = false,
  isUpdateDeferred = false,
  isCheckingForUpdate = false,
  quickFmInputRef,
  backupInputRef,
  onSelectTab,
  onOpenHome,
  onOpenSaveLibrary,
  onOpenMobileSection,
  onRevealHeader,
  onToggleMenu,
  onToggleUsageSignals,
  onToggleDeveloperDiagnostics,
  onQuickSync,
  onImportOwnSave,
  onQuickFmPicked,
  onImportBackup,
  onOpenSearch,
  onOpenKnowledgeBase,
  onOpenShare,
  onExportBackup,
  onPromptInstall,
  onApplyUpdate,
  onCheckForUpdate,
  onResetMemory,
  onResetHubAccessToken,
  onExitDemoMode,
}: AppHeaderProps) {
  const activeMobileSectionId = resolveActiveMobileSectionId(mobileHomeOpen, activeTab, hubPanel);
  const isSecondaryMobileSection = !isPrimaryMobileSectionId(activeMobileSectionId);
  const {
    open: overflowOpen,
    setOpen: setOverflowOpen,
    triggerRef: overflowTriggerRef,
    panelRef: overflowMenuRef,
  } = useHeaderPopover({ roleMode: 'menu' });

  const {
    open: privacyOpen,
    setOpen: setPrivacyOpen,
    triggerRef: privacyTriggerRef,
    panelRef: privacyPopoverRef,
  } = useHeaderPopover({ trapFocus: true });

  const [privacyPopoverPos, setPrivacyPopoverPos] = useState<{ top: number; right: number }>({
    top: 64,
    right: 16,
  });

  const updatePrivacyPopoverPos = useCallback(() => {
    const trigger = privacyTriggerRef.current;
    if (!trigger || typeof window === 'undefined') return;
    const rect = trigger.getBoundingClientRect();
    const viewportWidth = window.innerWidth || 1280;
    const top = Math.max(8, Math.round(rect.bottom + 8));
    const right = Math.max(16, Math.round(viewportWidth - rect.right));
    setPrivacyPopoverPos({ top, right });
  }, [privacyTriggerRef]);

  useEffect(() => {
    if (!privacyOpen || typeof window === 'undefined') return;
    updatePrivacyPopoverPos();
    window.addEventListener('resize', updatePrivacyPopoverPos);
    window.addEventListener('scroll', updatePrivacyPopoverPos, true);
    return () => {
      window.removeEventListener('resize', updatePrivacyPopoverPos);
      window.removeEventListener('scroll', updatePrivacyPopoverPos, true);
    };
  }, [privacyOpen, updatePrivacyPopoverPos]);

  const browserPrivacyOptOut = hasPrivacyOptOutSignal();
  const effectiveUsageSignalsEnabled =
    !browserPrivacyOptOut && (usageSignalsEnabled ?? isUsageSignalsEnabled());
  const hasSavedCampaign = hasData && !isDemoMode;
  const canClearSavedData = !isDemoMode && (hasData || hasLocalData);
  const restoreLabel = isImportingBackup
    ? 'Restoring campaign backup…'
    : 'Restore previous campaign from a backup file';
  const runOverflowAction = (action: () => void) => () => {
    setOverflowOpen(false);
    action();
  };

  const mobileNavItems = MOBILE_PRIMARY_SECTION_ORDER.map((id) => {
    const dest = MOBILE_SECTION_DESTINATIONS[id];
    return {
      id,
      label: dest.label,
      active: activeMobileSectionId === id,
      onClick: () => {
        if (dest.isHome) {
          onOpenHome();
        } else if (dest.tab) {
          onOpenMobileSection(dest.tab, dest.hubPanel);
        }
      },
    };
  });

  return (
    <>
      <a
        href="#main-content"
        onClick={(event) => {
          // Focus the target directly and keep the hash out of the URL: sheet
          // history handling re-applies a fragment on close and would pull
          // focus back to <main> from whatever opened the sheet.
          event.preventDefault();
          const main = document.getElementById('main-content');
          if (main) {
            main.focus();
            main.scrollIntoView({ block: 'start' });
          }
        }}
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-emerald-700 dark:focus:bg-emerald-500 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white dark:focus:text-slate-950"
      >
        Skip to main content
      </a>

      {/* Top Navigation Shell: auto-hides on mobile scroll-down, reveals on scroll-up (R118) */}
      <header
        ref={headerRef}
        onFocusCapture={onRevealHeader}
        data-mobile-header-hidden={headerHidden ? 'true' : 'false'}
        className={`sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 transition-transform duration-200 will-change-transform desktop-shell:translate-y-0 ${
          headerHidden ? '-translate-y-full' : 'translate-y-0'
        }`}
      >
        <div
          className="flex flex-wrap desktop-shell:flex-nowrap items-center justify-between gap-x-1 min-[360px]:gap-x-2 sm:gap-x-4 gap-y-1.5 pl-[calc(0.375rem+env(safe-area-inset-left,0px))] pr-[calc(0.375rem+env(safe-area-inset-right,0px))] min-[360px]:pl-[calc(0.625rem+env(safe-area-inset-left,0px))] min-[360px]:pr-[calc(0.625rem+env(safe-area-inset-right,0px))] sm:pl-[calc(1.5rem+env(safe-area-inset-left,0px))] sm:pr-[calc(1.5rem+env(safe-area-inset-right,0px))] pb-1.5 sm:pb-3"
          style={{
            paddingTop: 'calc(0.35rem + env(safe-area-inset-top, 0px))',
          }}
        >
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-32 flex-1 desktop-shell:min-w-0 desktop-shell:flex-initial desktop-shell:shrink-0">
            <DisclosureButton
              onClick={onToggleMenu}
              aria-label="Open navigation menu"
              expanded={isMenuOpen}
              controlsId="mobile-more-sheet"
              className={`desktop-shell:hidden inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-xl border transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                isSecondaryMobileSection
                  ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Menu className="w-5 h-5" />
            </DisclosureButton>
            <button
              type="button"
              onClick={() => {
                setOverflowOpen(false);
                setPrivacyOpen(false);
                if (onOpenSaveLibrary) {
                  onOpenSaveLibrary();
                } else {
                  onOpenHome();
                }
              }}
              aria-label={buildVisiblePrefixAriaLabel(clubName, 'open Save Library')}
              title="Open Save Library to switch or manage cached careers"
              aria-haspopup="dialog"
              aria-expanded={isSaveLibraryOpen}
              aria-controls={isSaveLibraryOpen ? 'save-library-drawer' : undefined}
              className={`min-h-[44px] desktop-shell:min-h-[36px] flex items-center gap-1.5 sm:gap-2 px-3 py-1.5 rounded-xl desktop-shell:rounded-lg border transition-colors cursor-pointer min-w-0 max-w-full flex-1 desktop-shell:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                isSaveLibraryOpen
                  ? 'bg-slate-200 dark:bg-slate-800 border-emerald-500/50 text-slate-900 dark:text-white'
                  : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100'
              }`}
            >
              <FolderOpen
                aria-hidden="true"
                className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
              />
              <span className="truncate font-display text-xs min-[360px]:text-sm sm:text-lg font-bold tracking-tight">
                {clubName}
              </span>
              <ChevronDown
                aria-hidden="true"
                className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0"
              />
            </button>
          </div>

          {/* Desktop Navigation Tabs (compact shell uses 5-tab bar + More sheet below) */}
          <nav
            aria-label="Primary sections"
            className="hidden desktop-shell:flex items-center gap-2 xl:gap-4 text-xs lg:text-sm font-medium text-slate-600 dark:text-slate-400 min-w-0 overflow-x-auto no-scrollbar"
          >
            {[
              { id: 'sync' as const, label: TAB_LABELS.sync },
              { id: 'squad' as const, label: `${TAB_LABELS.squad} (${squadCount})` },
              { id: 'tactics' as const, label: TAB_LABELS.tactics },
              { id: 'recruitment' as const, label: TAB_LABELS.recruitment },
              { id: 'matches' as const, label: `${TAB_LABELS.matches} (${matchCount})` },
              {
                id: 'staff' as const,
                label: staffCount > 0 ? `${TAB_LABELS.staff} (${staffCount})` : TAB_LABELS.staff,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                aria-current={activeTab === tab.id ? 'page' : undefined}
                className={`inline-flex items-center min-h-[36px] px-1 xl:px-1.5 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === tab.id
                    ? 'text-emerald-700 dark:text-emerald-400 underline underline-offset-4 font-semibold'
                    : ''
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {/* Actions: Mobile stays uncluttered (1-Tap Sync .fm + Quick Search); KB/Backup/Restore/Reset move to More sheet on mobile */}
          <div className="flex items-center gap-1 min-[360px]:gap-2 shrink-0">
            <input
              ref={quickFmInputRef}
              id="header-quick-fm-upload"
              name="quickFmSave"
              aria-label="Import .fm save or squad view"
              type="file"
              accept={FM_IMPORT_ACCEPT}
              onChange={onQuickFmPicked}
              className="hidden"
            />
            <input
              ref={backupInputRef}
              id="header-backup-restore-upload"
              name="campaignBackupJson"
              aria-label="Restore campaign backup"
              type="file"
              accept=".json"
              onChange={onImportBackup}
              className="hidden"
            />

            {/* Always-visible Import CTA, 44px on touch and compact on desktop */}
            {(() => {
              const syncVisibleLabel = backgroundSync
                ? backgroundSync.paused
                  ? 'Paused'
                  : typeof backgroundSync.progressPct === 'number'
                    ? `${backgroundSync.progressPct}%`
                    : 'Syncing'
                : 'Import';
              const syncAriaLabel = backgroundSync
                ? buildVisiblePrefixAriaLabel(
                    syncVisibleLabel,
                    'view active .fm save upload progress',
                  )
                : buildVisiblePrefixAriaLabel(syncVisibleLabel, 'Import .fm save or squad view');
              const syncIcon = backgroundSync ? (
                <RefreshCw
                  aria-hidden="true"
                  className={`w-3.5 h-3.5 shrink-0 ${
                    backgroundSync.paused ? '' : 'animate-spin motion-reduce:animate-none'
                  }`}
                />
              ) : (
                <Upload
                  aria-hidden="true"
                  className="w-4 h-4 desktop-shell:w-3.5 desktop-shell:h-3.5 shrink-0"
                />
              );
              const syncTitle = backgroundSync
                ? 'View active .fm save upload progress'
                : 'Pick a .fm save or exported squad view (.html, .rtf, .csv)';

              if (backgroundSync?.paused) {
                return (
                  <ActionButton
                    variant="warning"
                    size="sm"
                    onClick={onQuickSync}
                    aria-label={syncAriaLabel}
                    title={syncTitle}
                    className="min-w-[44px] desktop-shell:min-h-[38px] desktop-shell:min-w-0 whitespace-nowrap shrink-0"
                  >
                    {syncIcon}
                    <span className="inline">{syncVisibleLabel}</span>
                  </ActionButton>
                );
              }

              return (
                <PrimaryButton
                  size="sm"
                  onClick={onQuickSync}
                  aria-label={syncAriaLabel}
                  title={syncTitle}
                  className="min-w-[44px] desktop-shell:min-h-[38px] desktop-shell:min-w-0 whitespace-nowrap shrink-0 shadow-sm shadow-emerald-500/20"
                >
                  {syncIcon}
                  <span className={backgroundSync ? 'inline' : 'hidden desktop-shell:inline'}>
                    {syncVisibleLabel}
                  </span>
                </PrimaryButton>
              );
            })()}

            <PrimaryButton
              size="sm"
              onClick={() => onOpenMobileSection('sync', 'analyst')}
              aria-label="Ask AI Analyst"
              aria-current={activeMobileSectionId === 'analyst' ? 'page' : undefined}
              className={`desktop-shell:hidden gap-1 min-w-[44px] px-2 min-[360px]:px-3 shrink-0 whitespace-nowrap ${
                activeMobileSectionId === 'analyst'
                  ? 'ring-2 ring-emerald-400/50'
                  : 'shadow-xs shadow-emerald-500/20'
              }`}
            >
              <MessageSquare
                aria-hidden="true"
                className="hidden min-[360px]:block w-3.5 h-3.5 shrink-0"
              />
              <span>Ask</span>
            </PrimaryButton>

            <button
              type="button"
              onClick={() => onOpenSearch()}
              aria-label="Quick Search players, staff, and scout targets"
              title="Quick Search players, staff, and scout targets"
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] desktop-shell:min-h-[38px] desktop-shell:min-w-[38px] px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-xl desktop-shell:rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Search className="w-4 h-4 desktop-shell:w-3.5 desktop-shell:h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span className="hidden desktop-shell:inline">Search</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenKnowledgeBase()}
              aria-label={`FM27 KB: open the ${VERIFIED_FM27_PATCH_LABEL} knowledge base`}
              title={`Open FM27 ${VERIFIED_FM27_PATCH_LABEL} Knowledge Base`}
              className="hidden desktop-shell:inline-flex items-center justify-center gap-1 min-h-[38px] min-w-[38px] px-3 py-1.5 text-xs font-semibold text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>{CANONICAL_LABELS.knowledgeBase}</span>
            </button>

            <div className="relative hidden desktop-shell:block">
              <button
                ref={overflowTriggerRef}
                type="button"
                onClick={() => {
                  setPrivacyOpen(false);
                  setOverflowOpen((prev) => !prev);
                }}
                aria-label="More actions"
                title={
                  hasSavedCampaign
                    ? 'More actions: Share, Backup, Restore, Clear Saved Data'
                    : canClearSavedData
                      ? 'More actions: Share, Restore, Clear Saved Data'
                      : 'More actions: Share, Restore'
                }
                aria-haspopup="menu"
                aria-expanded={overflowOpen}
                aria-controls={overflowOpen ? 'desktop-header-overflow-menu' : undefined}
                className={`inline-flex items-center justify-center min-h-[38px] min-w-[38px] rounded-lg border transition-colors cursor-pointer ${
                  overflowOpen
                    ? 'bg-slate-200 dark:bg-slate-700 border-slate-400 dark:border-slate-600 text-slate-900 dark:text-white'
                    : HEADER_NEUTRAL_BTN_CLASS
                }`}
              >
                <svg aria-hidden="true" className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                  <circle cx="5" cy="12" r="1.75" />
                  <circle cx="12" cy="12" r="1.75" />
                  <circle cx="19" cy="12" r="1.75" />
                </svg>
              </button>

              {overflowOpen && (
                <div
                  ref={overflowMenuRef}
                  id="desktop-header-overflow-menu"
                  role="menu"
                  aria-label="More header actions"
                  tabIndex={-1}
                  className={`${POPOVER_SURFACE_CLASS} w-52 py-1.5`}
                >
                  <OverflowItem
                    onClick={runOverflowAction(onOpenShare)}
                    aria-label="Share and export a clean report"
                    title="Share and export: CSV, PNG card, print or PDF, read-only link"
                    icon={
                      <Share2
                        className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400 shrink-0"
                        aria-hidden="true"
                      />
                    }
                    label="Share"
                  />

                  {hasSavedCampaign && (
                    <OverflowItem
                      onClick={runOverflowAction(onExportBackup)}
                      disabled={isExportingBackup}
                      aria-busy={isExportingBackup || undefined}
                      aria-label={
                        isExportingBackup
                          ? 'Backing up… exporting campaign backup'
                          : 'Backup: export campaign snapshot as a file'
                      }
                      title={
                        isExportingBackup
                          ? 'Exporting campaign backup…'
                          : 'Export campaign snapshot as a backup file'
                      }
                      className={OVERFLOW_DISABLED_ITEM_CLASS}
                      icon={
                        isExportingBackup ? (
                          <Loader2
                            className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400 animate-spin shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <Download
                            className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                            aria-hidden="true"
                          />
                        )
                      }
                      label={isExportingBackup ? 'Backing up…' : 'Backup'}
                    />
                  )}

                  <OverflowItem
                    onClick={runOverflowAction(() => backupInputRef.current?.click())}
                    disabled={isImportingBackup}
                    aria-busy={isImportingBackup || undefined}
                    aria-label={restoreLabel}
                    title={restoreLabel}
                    className={OVERFLOW_DISABLED_ITEM_CLASS}
                    icon={
                      isImportingBackup ? (
                        <Loader2
                          className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400 animate-spin shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <Upload
                          className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400 shrink-0"
                          aria-hidden="true"
                        />
                      )
                    }
                    label={isImportingBackup ? 'Restoring…' : 'Restore'}
                  />

                  {updateAvailable && onApplyUpdate ? (
                    <OverflowItem
                      disabled={isUpdateDeferred}
                      onClick={runOverflowAction(onApplyUpdate)}
                      title={
                        isUpdateDeferred
                          ? 'Waiting for active task to finish'
                          : 'Refresh safely to load the newest build'
                      }
                      className={`${OVERFLOW_BASE_CLASS} font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/15 disabled:opacity-60 disabled:cursor-not-allowed`}
                      icon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                      label={isUpdateDeferred ? 'Update Waiting…' : 'Apply App Update'}
                    />
                  ) : onCheckForUpdate ? (
                    <OverflowItem
                      disabled={isCheckingForUpdate}
                      aria-busy={isCheckingForUpdate || undefined}
                      onClick={runOverflowAction(onCheckForUpdate)}
                      aria-label={isCheckingForUpdate ? 'Checking for app updates…' : undefined}
                      className={`${OVERFLOW_ITEM_CLASS} disabled:opacity-60 disabled:cursor-wait`}
                      icon={
                        <RefreshCw
                          className={`w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 ${
                            isCheckingForUpdate ? 'animate-spin motion-reduce:animate-none' : ''
                          }`}
                          aria-hidden="true"
                        />
                      }
                      label={isCheckingForUpdate ? 'Checking…' : 'Check for Updates'}
                    />
                  ) : null}

                  {canPromptInstall && !isInstalled && onPromptInstall && (
                    <OverflowItem
                      onClick={runOverflowAction(onPromptInstall)}
                      aria-label="Install App: install FM27 Command Hub for offline access"
                      title="Install FM27 Command Hub as a desktop app"
                      icon={
                        <Download
                          className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0"
                          aria-hidden="true"
                        />
                      }
                      label="Install App"
                    />
                  )}

                  {canClearSavedData && (
                    <>
                      <div
                        role="separator"
                        className="my-1 border-t border-slate-200 dark:border-slate-700/70"
                      />

                      <OverflowItem
                        onClick={() => {
                          overflowTriggerRef.current?.focus();
                          setOverflowOpen(false);
                          onResetMemory();
                        }}
                        disabled={isClearingMemory}
                        aria-busy={isClearingMemory || undefined}
                        aria-label={isClearingMemory ? 'Clearing saved data…' : 'Clear Saved Data'}
                        title={
                          isClearingMemory
                            ? 'Clearing saved data…'
                            : 'Clear saved campaign data on this device'
                        }
                        className={`${OVERFLOW_BASE_CLASS} font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 disabled:opacity-60 disabled:cursor-not-allowed`}
                        icon={
                          isClearingMemory ? (
                            <Loader2
                              className="w-3.5 h-3.5 animate-spin shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          )
                        }
                        label={isClearingMemory ? 'Clearing…' : 'Clear Saved Data'}
                      />
                    </>
                  )}
                </div>
              )}
            </div>
            <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
              {resetStatusMessage}
            </div>

            {/* Persistent desktop Privacy button & popover (both empty and populated states) */}
            <div className="relative hidden desktop-shell:block">
              <button
                ref={privacyTriggerRef}
                type="button"
                onClick={() => {
                  setOverflowOpen(false);
                  setPrivacyOpen((prev) => !prev);
                }}
                aria-label={PRIVACY_COPY.title}
                title={PRIVACY_COPY.title}
                aria-haspopup="dialog"
                aria-expanded={privacyOpen}
                aria-controls={privacyOpen ? 'desktop-privacy-popover' : undefined}
                className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] min-w-[38px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  privacyOpen
                    ? 'bg-slate-200 dark:bg-slate-800 border-emerald-500/50 text-slate-900 dark:text-white ring-1 ring-emerald-500/20'
                    : HEADER_NEUTRAL_BTN_CLASS
                }`}
              >
                <PrivacyShieldIcon className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Privacy</span>
              </button>

              {privacyOpen &&
                typeof document !== 'undefined' &&
                createPortal(
                  <div
                    ref={privacyPopoverRef}
                    id="desktop-privacy-popover"
                    role="dialog"
                    aria-label={PRIVACY_COPY.title}
                    tabIndex={-1}
                    style={{
                      top: `${privacyPopoverPos.top}px`,
                      right: `${privacyPopoverPos.right}px`,
                    }}
                    className="fixed z-[80] w-[min(42rem,calc(100vw-2rem))] max-w-2xl max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 shadow-2xl shadow-black/20 dark:shadow-black/60 p-4 text-left"
                  >
                    <div className="flex items-center gap-2 mb-3 pb-2 border-b border-slate-200 dark:border-slate-800">
                      <PrivacyShieldIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <SectionHeading
                        level={2}
                        scale="section"
                        className="text-slate-900 dark:text-white"
                      >
                        {PRIVACY_COPY.title}
                      </SectionHeading>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                      {/* Left column: disclosures, usage signals toggle, browser opt-out note, Reset Access Token */}
                      <div className="space-y-3 min-w-0">
                        <div
                          id="desktop-privacy-summary"
                          className="space-y-2 text-xs leading-relaxed text-slate-700 dark:text-slate-300"
                        >
                          <p>
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {PRIVACY_COPY.sentLabel}
                            </span>{' '}
                            {PRIVACY_COPY.sentSummary}
                          </p>
                          <p>
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {PRIVACY_COPY.neverSentLabel}
                            </span>{' '}
                            {PRIVACY_COPY.neverSentSummary}
                          </p>
                        </div>

                        <div
                          role="separator"
                          className="border-t border-slate-200 dark:border-slate-800"
                        />

                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-3 py-1">
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                                {PRIVACY_COPY.usageSignalsLabel}
                              </div>
                              <div className="text-xs text-slate-600 dark:text-slate-400 leading-snug mt-1">
                                {PRIVACY_COPY.usageSignalsSubline}
                              </div>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={effectiveUsageSignalsEnabled}
                              aria-label={PRIVACY_COPY.usageSignalsLabel}
                              aria-describedby="desktop-privacy-summary"
                              disabled={browserPrivacyOptOut || !onToggleUsageSignals}
                              onClick={() => onToggleUsageSignals?.()}
                              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                browserPrivacyOptOut || !onToggleUsageSignals
                                  ? 'opacity-60 cursor-not-allowed'
                                  : 'cursor-pointer'
                              } ${
                                effectiveUsageSignalsEnabled
                                  ? 'bg-emerald-500'
                                  : 'bg-slate-300 dark:bg-slate-600'
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                className={`pointer-events-none inline-block h-5 w-5 rounded-full shadow transition-transform ${
                                  effectiveUsageSignalsEnabled
                                    ? 'translate-x-5 bg-slate-900'
                                    : 'translate-x-0 bg-white dark:bg-slate-200'
                                }`}
                              />
                            </button>
                          </div>

                          {browserPrivacyOptOut ? (
                            <p
                              role="status"
                              className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200 leading-snug"
                            >
                              {PRIVACY_COPY.browserOptOutActiveNote}
                            </p>
                          ) : (
                            <p className="text-xs leading-snug text-slate-500 dark:text-slate-400">
                              {PRIVACY_COPY.browserOptOutPassiveNote}
                            </p>
                          )}
                        </div>

                        {onResetHubAccessToken && (
                          <>
                            <div
                              role="separator"
                              className="border-t border-slate-200 dark:border-slate-800"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                setPrivacyOpen(false);
                                onResetHubAccessToken();
                              }}
                              title="Clear the saved Hub access token on this device"
                              className="w-full min-h-[36px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center justify-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                            >
                              <InlineStrokeSvg className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0">
                                <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
                                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                              </InlineStrokeSvg>
                              <span>Reset Access Token</span>
                            </button>
                          </>
                        )}
                      </div>

                      {/* Right column: Local Storage diagnostics and Developer diagnostics switch */}
                      <div className="min-w-0 md:border-l md:border-slate-200 md:dark:border-slate-800 md:pl-4">
                        <AppErrorBoundary scopeLabel="Privacy Diagnostics" headingLevel={2}>
                          <Suspense
                            fallback={
                              <div className="py-2 text-xs text-slate-600 dark:text-slate-400">
                                Checking…
                              </div>
                            }
                          >
                            <DesktopPrivacyDiagnostics
                              hasData={hasData}
                              clubName={clubName}
                              saveDate={saveDate}
                              squadCount={squadCount}
                              matchCount={matchCount}
                              staffCount={staffCount}
                              isOnline={isOnline}
                              isRestoredFromMemory={isRestoredFromMemory}
                              isDemoMode={isDemoMode}
                              developerDiagnosticsEnabled={developerDiagnosticsEnabled}
                              onToggleDeveloperDiagnostics={onToggleDeveloperDiagnostics}
                              isClearingMemory={isClearingMemory}
                              onResetMemory={() => {
                                privacyTriggerRef.current?.focus();
                                setPrivacyOpen(false);
                                onResetMemory();
                              }}
                            />
                          </Suspense>
                        </AppErrorBoundary>
                      </div>
                    </div>
                  </div>,
                  document.body,
                )}
            </div>
          </div>
        </div>

        {/* 5-tab everyday mobile section bar (Hub · Tactics · Matches · Squad · Transfers) */}
        <nav
          aria-label="Mobile sections"
          className="desktop-shell:hidden flex flex-wrap gap-1 pl-[calc(0.5rem+env(safe-area-inset-left,0px))] pr-[calc(0.5rem+env(safe-area-inset-right,0px))] py-1 border-t border-slate-200/80 dark:border-slate-800/80"
        >
          {mobileNavItems.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={item.active ? 'page' : undefined}
              data-active-chip={item.active ? 'true' : undefined}
              onClick={item.onClick}
              className={`flex-1 min-w-fit inline-flex items-center justify-center min-h-[44px] px-1 py-1 rounded-lg text-xs font-semibold text-center leading-tight transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                item.active
                  ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950 shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 bg-slate-100/80 dark:bg-slate-800/70 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        {/* Mobile persistent Demo Mode banner (desktop renders this in ClubBaselineStrip) */}
        {isDemoMode && (
          <div className="desktop-shell:hidden">
            <AppErrorBoundary scopeLabel="Demo Mode Banner" headingLevel={2}>
              <Suspense
                fallback={<div className="desktop-shell:hidden min-h-[44px]" aria-hidden="true" />}
              >
                <DemoModeBanner
                  variant="mobile"
                  onImportOwnSave={onImportOwnSave ?? onQuickSync}
                  onExitDemoMode={onExitDemoMode}
                />
              </Suspense>
            </AppErrorBoundary>
          </div>
        )}
      </header>
    </>
  );
}
