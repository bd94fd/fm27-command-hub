/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { lazy, useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  emitFeedback,
  emitStorageQuotaWarning,
  feedback,
  type FeedbackTone,
} from './utils/feedbackBus';
import {
  removeMatchFromList,
  restoreMatchAtIndex,
  updateMatchInList,
} from './utils/matchScopeHelpers';
import { CompareTrayProvider } from './context/CompareTrayContext';
import { CurrencyProvider } from './context/CurrencyContext';
import { WorkspaceSessionProvider } from './context/WorkspaceSessionContext';
import { resolveClubKey } from './utils/clubKey';
import { formatWeeklyWage, resolveCurrencySymbol } from './utils/formatting';
import { EMPTY_CLUB_META } from './data/squadData';
import { VERIFIED_FM27_PATCH_LABEL } from './data/fm27PatchVersion';
import { MatchLogEntry, PlayerRecord } from './types/fm27';
import { parsePwaLaunchParams, usePwaLifecycle } from './hooks/usePwaLifecycle';
import { useMobileKeyboard } from './hooks/useMobileKeyboard';
import { useAppNavigation, type ActiveTab } from './hooks/useAppNavigation';
import { useAutoHideMobileHeader, useMobilePageSwipe } from './hooks/useMobileSwipeNav';
import {
  MOBILE_SECTION_DESTINATIONS,
  resolveActiveMobileSectionId,
  stepMobileSection,
  type SwipeDirection,
} from './utils/mobileSwipeNav';
import type { HubPanel, TacticsPanel } from './utils/navigationUrl';
import { useOverlayState } from './hooks/useOverlayState';
import { useOverlayShortlistAudit } from './hooks/useOverlayShortlistAudit';
import { mergeRecruitmentTargets } from './components/shell/AppMainContent';
import type { ShortlistTargetAdvice } from './utils/shortlistAdviceEngine';
import { useAnalystHandoff } from './hooks/useAnalystHandoff';
import { useCampaignSummaries } from './hooks/useCampaignSummaries';
import { useLiveGovernance } from './hooks/useLiveGovernance';
import { useClearAllData } from './hooks/useClearAllData';
import { useSavePersistence, type CrossTabConflict } from './hooks/useSavePersistence';
import { useFmSaveImport, type PartialRecoveryPreview } from './hooks/useFmSaveImport';
import { useCampaignState } from './hooks/useCampaignState';
import { useRecruitmentState } from './hooks/useRecruitmentState';
import { getBackupImportErrorMessage, useBackupTransfer } from './hooks/useBackupTransfer';
import { useSquadDeltaUpdates } from './hooks/useSquadDeltaUpdates';
import type { CalibrationLabTab } from './components/Fm27BinaryCalibrationLab';
import {
  isUsageSignalsEnabled,
  setUsageSignalsEnabled as writeUsageSignalsEnabled,
  subscribeUsageSignalsPreference,
  trackFeatureOpen,
  trackSectionView,
} from './utils/usageSignals';
import { captureEvent, type AnalystPromptSourceValue } from './utils/telemetry';
import { trackShareLinkConverted } from './utils/activationFunnel';
import type { ShareEntryIntent } from './hooks/useShareSummary';
import {
  isDeveloperDiagnosticsEnabled,
  setDeveloperDiagnosticsEnabled as writeDeveloperDiagnosticsEnabled,
  subscribeDeveloperDiagnosticsPreference,
} from './utils/developerDiagnostics';
import type { UsageSection } from './types/usageSignals';
import {
  FM27_IMPORTED_SCOUTING_TARGETS_KEY,
  FmHubPersistedState,
  loadImportedScoutingTargets,
  loadTrackedScoutTargets,
  saveImportedScoutingTargets,
} from './services/fmStorage';
import {
  createMemoryStorage,
  resolvePersistentBrowserStorage,
  type StorageLike,
  type StorageWriteResult,
} from './utils/browserStorage';
import type { RecruitmentTarget } from './types/fmSave';
import type { DeepJourneyReport } from './services/saveCache';
import {
  getBackgroundSyncStatus,
  setBackgroundSyncStatus,
  useBackgroundSyncStatus,
  type BackgroundSyncStatus,
} from './components/shell/backgroundSync';
import { AppHeader } from './components/shell/AppHeader';
import { AppMainContent } from './components/shell/AppMainContent';
import { AppOverlays } from './components/shell/AppOverlays';
import { LazyBoundary } from './components/LazyBoundary';
import { registerHubTokenRequester, storeHubToken } from './utils/hubAuth';

const PwaStatusBanners = lazy(() =>
  import('./components/PwaStatusBanners').then((m) => ({ default: m.PwaStatusBanners })),
);

type AppHeaderChromeProps = Omit<
  React.ComponentProps<typeof AppHeader>,
  'headerHidden' | 'headerRef' | 'backgroundSync' | 'onRevealHeader'
> & {
  anyOverlayOpen: boolean;
  isKeyboardOpen: boolean;
  resetKey: string;
  revealHeaderRef: React.MutableRefObject<(() => void) | null>;
};

const AppHeaderChrome = React.memo(function AppHeaderChrome({
  anyOverlayOpen,
  isKeyboardOpen,
  resetKey,
  revealHeaderRef,
  ...headerProps
}: AppHeaderChromeProps) {
  const backgroundSync = useBackgroundSyncStatus();
  const { headerHidden, revealHeader } = useAutoHideMobileHeader({
    isOverlayOpen: anyOverlayOpen,
    isKeyboardOpen,
    resetKey,
  });

  revealHeaderRef.current = revealHeader;

  const headerRef = useRef<HTMLElement | null>(null);
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState<number | null>(null);

  useEffect(() => {
    if (headerHidden) return;
    const headerEl = headerRef.current;
    if (!headerEl) return;
    const measureHeight = () => {
      const nextHeight = Math.ceil(headerEl.getBoundingClientRect().height);
      if (nextHeight > 0) {
        setMeasuredHeaderHeight((prev) => (prev === nextHeight ? prev : nextHeight));
      }
    };
    measureHeight();
    if (typeof ResizeObserver === 'undefined') return;
    let frameId: number | null = null;
    const measure = () => {
      if (frameId !== null) return;
      if (typeof globalThis.requestAnimationFrame === 'function') {
        frameId = globalThis.requestAnimationFrame(() => {
          frameId = null;
          measureHeight();
        });
        return;
      }
      measureHeight();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(headerEl);
    return () => {
      if (frameId !== null) {
        if (typeof globalThis.cancelAnimationFrame === 'function') {
          globalThis.cancelAnimationFrame(frameId);
        }
        frameId = null;
      }
      observer.disconnect();
    };
  }, [headerHidden]);

  const offsetValue = headerHidden
    ? '0px'
    : measuredHeaderHeight !== null
      ? `${measuredHeaderHeight}px`
      : 'calc(7.25rem + env(safe-area-inset-top, 0px))';

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--app-header-offset', offsetValue);
    return () => {
      root.style.removeProperty('--app-header-offset');
    };
  }, [offsetValue]);

  return (
    <div
      className="contents"
      style={
        {
          '--app-header-offset': headerHidden ? '0px' : offsetValue,
        } as React.CSSProperties & { '--app-header-offset': string }
      }
    >
      <AppHeader
        {...headerProps}
        headerHidden={headerHidden}
        headerRef={headerRef}
        backgroundSync={backgroundSync}
        onRevealHeader={revealHeader}
      />
    </div>
  );
});

const EMPTY_RECRUITMENT_TARGETS: RecruitmentTarget[] = [];
const EMPTY_SHORTLIST_UPGRADES: ShortlistTargetAdvice[] = [];

const USAGE_SECTION_BY_TAB: Record<ActiveTab, UsageSection> = {
  sync: 'hub',
  squad: 'squad',
  tactics: 'tactics',
  recruitment: 'transfers',
  matches: 'matches',
  staff: 'staff',
  setpieces: 'setpieces',
};

export interface CommandHubAppProps {
  shareEntryIntent?: ShareEntryIntent | null;
  onConsumeShareEntryIntent?: () => void;
}

export function CommandHubApp({
  shareEntryIntent = null,
  onConsumeShareEntryIntent,
}: CommandHubAppProps = {}) {
  const [developerDiagnosticsEnabled, setDeveloperDiagnosticsEnabledState] = useState<boolean>(() =>
    isDeveloperDiagnosticsEnabled(),
  );
  const overlaysOpenRef = useRef(false);
  const nav = useAppNavigation(() => overlaysOpenRef.current, developerDiagnosticsEnabled);
  const {
    activeTab,
    hubPanel,
    tacticsSubTab,
    mobileHomeOpen,
    setMobileHomeOpen,
    openMobileHome,
    recentViews,
    selectTab,
    changeHubPanel,
    changeTacticsSubTab,
    openRecentView,
    scrollToTop,
  } = nav;
  const {
    showMoreSheet,
    setShowMoreSheet,
    showShareModal,
    setShowShareModal,
    shareModalInitialKind,
    openShareModal,
    showKnowledgeBase,
    setShowKnowledgeBase,
    knowledgeBaseQuery,
    openKnowledgeBase,
    showCommandPalette,
    setShowCommandPalette,
    calibrationLabOpen,
    setCalibrationLabOpen,
    calibrationLabTab,
    openCalibrationLab,
    selectedPlayer,
    setSelectedPlayer,
    selectedStaff,
    setSelectedStaff,
    findSimilarPlayer,
    setFindSimilarPlayer,
    selectedShortlistTarget,
    setSelectedShortlistTarget,
    compareReplacement,
    setCompareReplacement,
    anyOverlayOpen: anyManagedOverlayOpen,
    closeAll,
  } = useOverlayState();
  const [showHubAccessModal, setShowHubAccessModal] = useState<boolean>(false);
  const [hubAccessModalRejected, setHubAccessModalRejected] = useState<boolean>(false);
  const hubAuthPromptResolverRef = useRef<((token: string | null) => void) | null>(null);
  const anyOverlayOpen = anyManagedOverlayOpen || showHubAccessModal;
  overlaysOpenRef.current = anyOverlayOpen;
  const campaignOwner = useCampaignState();
  const {
    campaign,
    snapshot: snapshotToPersist,
    sandboxDraftChangeCount,
    commitSandboxDraft,
    discardSandboxDraft,
    restoreSnapshot,
    restoreBackup,
    enterDemoMode,
    exitDemoMode,
    clearCampaign,
    setPlayers,
    setMatches,
    setStaff,
    setRecruitmentCases,
    setShortlists,
    setTrackedTargets,
    setSaveDate,
    setNextFixture,
    setLeagueStandingSub,
    setWageSpend,
    setBalance,
    setClubName,
    setHydratedFmSave,
    setActiveShape,
    setCustomSlots,
    selectTacticPreset,
    renameTacticPreset,
    duplicateTacticPreset,
    updateTacticPresetInstructions,
    setImportedTrainingSchedule,
    setApplyToAnalystOnly,
  } = campaignOwner;
  const {
    players,
    matches,
    staff,
    recruitmentCases,
    shortlists,
    trackedTargets,
    saveDate,
    nextFixture,
    leagueStandingSub,
    wageSpend,
    balance,
    clubName: importedClubName,
    hydratedFmSave,
    activeShape,
    customSlots,
    customSlotsByShape,
    customTacticPresets,
    activeTacticPresetId,
    importedTrainingSchedule,
    applyToAnalystOnly,
    isDemoMode,
  } = campaign;
  const [isLoadingSampleClub, setIsLoadingSampleClub] = useState<boolean>(false);
  const [settledShareEntryIntent, setSettledShareEntryIntent] = useState<ShareEntryIntent | null>(
    null,
  );
  const loadingSampleClubRef = useRef<boolean>(false);
  const handledShareEntryRef = useRef<ShareEntryIntent | null>(null);
  const demoExitRequestIdRef = useRef<number>(0);
  const [selectedSavedTacticIndex, setSelectedSavedTacticIndex] = useState<number>(0);
  const [importedScoutingTargets, setImportedScoutingTargets] = useState<RecruitmentTarget[]>(() =>
    loadImportedScoutingTargets(),
  );
  const importedScoutingTargetsRef = useRef<RecruitmentTarget[]>(importedScoutingTargets);
  importedScoutingTargetsRef.current = importedScoutingTargets;

  const [snapshotResetNonce, setSnapshotResetNonce] = useState<number>(0);
  const sessionStorage = useMemo<StorageLike | null>(
    () => (isDemoMode ? createMemoryStorage() : resolvePersistentBrowserStorage()),
    [isDemoMode, snapshotResetNonce],
  );
  const isDemoModeRef = useRef<boolean>(isDemoMode);
  isDemoModeRef.current = isDemoMode;

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    void import('./services/crossTabSync').then(({ subscribeCrossTabStore }) => {
      if (cancelled) return;
      unsubscribe = subscribeCrossTabStore('importedScoutingTargets', () => {
        if (isDemoModeRef.current) return;
        const next = loadImportedScoutingTargets(resolvePersistentBrowserStorage());
        importedScoutingTargetsRef.current = next;
        setImportedScoutingTargets(next);
      });
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);
  const [isRestoredFromMemory, setIsRestoredFromMemory] = useState<boolean>(false);
  const [storageWarningOpen, setStorageWarningOpen] = useState<boolean>(false);
  const [crossTabConflict, setCrossTabConflict] = useState<CrossTabConflict | null>(null);
  const [recoveryPreview, setRecoveryPreview] = useState<PartialRecoveryPreview | null>(null);
  const [usageSignalsEnabled, setUsageSignalsEnabledState] = useState<boolean>(() =>
    isUsageSignalsEnabled(),
  );
  const [dictionaryVersion, setDictionaryVersion] = useState<number>(0);
  const { isKeyboardOpen } = useMobileKeyboard();

  const { liveGovernance, liveLastMatchTactic } = useLiveGovernance({
    hydratedFmSave,
    players,
    dictionaryVersion,
    selectedSavedTacticIndex,
    storage: sessionStorage,
  });

  const [isBackgroundSyncActive, setIsBackgroundSyncActive] = useState<boolean>(() =>
    Boolean(getBackgroundSyncStatus()),
  );
  const [workspaceBusy, setWorkspaceBusy] = useState<boolean>(false);
  const [quickPickedFmFile, setQuickPickedFmFile] = useState<File | null>(null);
  const pwa = usePwaLifecycle({
    isBusy: workspaceBusy || isBackgroundSyncActive,
  });
  const pwaIsInstalledRef = useRef<boolean>(pwa.isInstalled);
  pwaIsInstalledRef.current = pwa.isInstalled;
  const [showMobileDetails, setShowMobileDetails] = useState<boolean>(false);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  const quickFmFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => () => setBackgroundSyncStatus(null), []);

  const showGlobalToast = useCallback((msg: string, tone: FeedbackTone = 'success') => {
    emitFeedback({ text: msg, tone });
  }, []);

  const journeyPromiseRef = useRef<Promise<DeepJourneyReport | null> | null>(null);
  const {
    pendingPrompt: pendingAnalystPrompt,
    setPendingPrompt: setPendingAnalystPrompt,
    pendingPromptSource: pendingAnalystPromptSource,
    setPendingPromptSource: setPendingAnalystPromptSource,
    clearPrompt: handleClearPendingPrompt,
    latestJourneyReport,
    setLatestJourneyReport,
    hasUnreadJourneyDiff,
    setHasUnreadJourneyDiff,
    getLatestJourneyReportAsync,
    clearJourneyReport,
  } = useAnalystHandoff({ latestJourneyPromiseRef: journeyPromiseRef });

  useEffect(() => {
    if (activeTab === 'sync' && hubPanel === 'journey' && !mobileHomeOpen && hasUnreadJourneyDiff) {
      setHasUnreadJourneyDiff(false);
    }
  }, [activeTab, hubPanel, mobileHomeOpen, hasUnreadJourneyDiff, setHasUnreadJourneyDiff]);

  // Global toast notifications are hosted in FeedbackToastHost (inside AppOverlays)
  // so emitting or dismissing a toast never re-renders CommandHubApp or workspaces.

  useEffect(() => {
    const unregister = registerHubTokenRequester(
      (context) =>
        new Promise<string | null>((resolve) => {
          hubAuthPromptResolverRef.current = resolve;
          setHubAccessModalRejected(Boolean(context?.rejectedPreviousToken));
          setShowHubAccessModal(true);
        }),
    );
    return () => {
      unregister();
      const pending = hubAuthPromptResolverRef.current;
      if (pending) {
        hubAuthPromptResolverRef.current = null;
        pending(null);
      }
    };
  }, []);

  const resolveHubAccessModal = useCallback((token: string | null) => {
    setShowHubAccessModal(false);
    setHubAccessModalRejected(false);
    const resolve = hubAuthPromptResolverRef.current;
    hubAuthPromptResolverRef.current = null;
    resolve?.(token);
  }, []);

  const handleCancelHubAccessModal = useCallback(
    () => resolveHubAccessModal(null),
    [resolveHubAccessModal],
  );

  const handleResetHubAccessToken = useCallback(() => {
    storeHubToken(null);
    showGlobalToast('Hub access token cleared from this device.', 'success');
  }, [showGlobalToast]);

  useEffect(() => {
    trackSectionView(USAGE_SECTION_BY_TAB[activeTab]);
  }, [activeTab]);

  useEffect(() => {
    return subscribeUsageSignalsPreference(() => {
      setUsageSignalsEnabledState(isUsageSignalsEnabled());
    });
  }, []);

  useEffect(() => {
    return subscribeDeveloperDiagnosticsPreference(() => {
      setDeveloperDiagnosticsEnabledState(isDeveloperDiagnosticsEnabled());
    });
  }, []);

  useEffect(() => {
    if (!developerDiagnosticsEnabled && calibrationLabOpen) {
      setCalibrationLabOpen(false);
    }
  }, [calibrationLabOpen, developerDiagnosticsEnabled, setCalibrationLabOpen]);

  useEffect(() => {
    if (selectedPlayer) trackFeatureOpen('player_detail_open');
  }, [selectedPlayer?.id]);

  useEffect(() => {
    if (selectedStaff) trackFeatureOpen('staff_detail_open');
  }, [selectedStaff?.id]);

  // Handle Android home-screen shortcut URLs (?tab=tactics, ?tab=squad, ?action=sync).
  // The active tab is seeded from the launch URL above, so this only handles the toast.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.search) return;
    const launch = parsePwaLaunchParams(window.location.search);
    if (launch.shouldPromptSync) {
      showGlobalToast('Ready to sync — tap Import .fm to pick your save file.');
    }
  }, [showGlobalToast]);

  // Switch straight to Hub Analyst when a .fm save is opened via PWA file_handlers
  useEffect(() => {
    if (pwa.launchedFmFile) {
      setMobileHomeOpen(false);
      selectTab('sync', 'analyst');
    }
  }, [pwa.launchedFmFile, selectTab, setMobileHomeOpen]);

  const handleScrollToTop = scrollToTop;
  const handleOpenRecentView = openRecentView;

  const handleHubPanelChange = changeHubPanel;
  const handleTacticsSubTabChange = changeTacticsSubTab;

  // Choosing a section closes the quick-switcher drawer and exits mobile Club Home.
  const handleSelectTab = useCallback(
    (tab: ActiveTab, panel?: HubPanel | TacticsPanel) => {
      setShowMoreSheet(false);
      selectTab(tab, panel);
    },
    [selectTab, setShowMoreSheet],
  );

  const handleOpenMobileHome = useCallback(() => {
    setShowMoreSheet(false);
    openMobileHome();
  }, [openMobileHome, setShowMoreSheet]);

  const mainContentRef = useRef<HTMLElement | null>(null);
  const revealHeaderRef = useRef<(() => void) | null>(null);
  const [swipeTransition, setSwipeTransition] = useState<{
    direction: SwipeDirection;
    nonce: number;
  } | null>(null);

  const activeMobileSectionId = resolveActiveMobileSectionId(mobileHomeOpen, activeTab, hubPanel);
  const headerResetKey = `${activeMobileSectionId}:${tacticsSubTab}`;

  const handleSwipeMainSection = useCallback(
    (direction: SwipeDirection) => {
      const nextId = stepMobileSection(activeMobileSectionId, direction);
      if (!nextId) return;
      const dest = MOBILE_SECTION_DESTINATIONS[nextId];
      setSwipeTransition((prev) => ({
        direction,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
      revealHeaderRef.current?.();
      if (dest.isHome) {
        setShowMoreSheet(false);
        openMobileHome();
      } else if (dest.tab) {
        setShowMoreSheet(false);
        selectTab(dest.tab, dest.hubPanel);
      }
    },
    [activeMobileSectionId, openMobileHome, selectTab, setShowMoreSheet],
  );

  useMobilePageSwipe({
    enabled: !anyOverlayOpen,
    containerRef: mainContentRef,
    onSwipeMainSection: handleSwipeMainSection,
  });

  const handleAskAnalystPrompt = useCallback(
    (prompt: string, source: AnalystPromptSourceValue = 'other') => {
      trackFeatureOpen('analyst_prompt');
      setPendingAnalystPrompt(prompt);
      setPendingAnalystPromptSource(source);
      handleSelectTab('sync', 'analyst');
    },
    [handleSelectTab, setPendingAnalystPrompt, setPendingAnalystPromptSource],
  );

  const handleOpenJourneyDiffFromToast = useCallback(
    () => handleSelectTab('sync', 'journey'),
    [handleSelectTab],
  );

  const handleSetShareOpen = useCallback(
    (open: boolean) => {
      if (open) {
        trackFeatureOpen('share_open');
        openShareModal('squad');
      } else {
        setShowShareModal(false);
      }
    },
    [openShareModal, setShowShareModal],
  );

  const handleOpenShareTactics = useCallback(() => {
    trackFeatureOpen('share_open');
    openShareModal('tactics');
  }, [openShareModal]);

  const activeTacticPreset = useMemo(
    () => customTacticPresets.find((preset) => preset.id === activeTacticPresetId),
    [customTacticPresets, activeTacticPresetId],
  );
  const activeTacticPresetName = activeTacticPreset?.name;

  const handleSetKnowledgeBaseOpen = useCallback(
    (open: boolean) => {
      if (open) {
        trackFeatureOpen('knowledge_base_open');
        openKnowledgeBase('');
      } else {
        setShowKnowledgeBase(false);
      }
    },
    [openKnowledgeBase, setShowKnowledgeBase],
  );

  const handleOpenKnowledgeBase = useCallback(
    (topicQuery?: string) => {
      trackFeatureOpen('knowledge_base_open');
      openKnowledgeBase(topicQuery ?? '');
    },
    [openKnowledgeBase],
  );

  const handleSetCommandPaletteOpen = setShowCommandPalette;

  const handleOpenCalibrationLab = useCallback(
    (tab?: CalibrationLabTab) => {
      if (!developerDiagnosticsEnabled) return;
      trackFeatureOpen('calibration_open');
      openCalibrationLab(tab);
    },
    [developerDiagnosticsEnabled, openCalibrationLab],
  );

  const handleToggleDeveloperDiagnostics = useCallback(() => {
    const next = !developerDiagnosticsEnabled;
    writeDeveloperDiagnosticsEnabled(next);
    setDeveloperDiagnosticsEnabledState(next);
    if (!next && calibrationLabOpen) {
      setCalibrationLabOpen(false);
    }
  }, [calibrationLabOpen, developerDiagnosticsEnabled, setCalibrationLabOpen]);

  const handleToggleUsageSignals = useCallback(() => {
    writeUsageSignalsEnabled(!isUsageSignalsEnabled());
    const nowEnabled = isUsageSignalsEnabled();
    setUsageSignalsEnabledState(nowEnabled);
    if (nowEnabled) {
      trackSectionView(USAGE_SECTION_BY_TAB[activeTab], { force: true });
    }
  }, [activeTab]);

  const applyPersistedSnapshot = useCallback(
    (saved: FmHubPersistedState) => {
      restoreSnapshot(saved);
      setIsRestoredFromMemory(true);
    },
    [restoreSnapshot],
  );

  const resetTransientWorkspaceState = useCallback(
    (options?: { bumpSessionNonce?: boolean }) => {
      setSelectedPlayer(null);
      setSelectedStaff(null);
      setSelectedSavedTacticIndex(0);
      clearJourneyReport();
      if (options?.bumpSessionNonce !== false) {
        setSnapshotResetNonce((nonce) => nonce + 1);
      }
    },
    [clearJourneyReport, setSelectedPlayer, setSelectedStaff],
  );

  const clearImportBaselineRef = useRef<() => void>(() => {});

  const clearRecoveryPreview = useCallback(() => {
    setRecoveryPreview(null);
    clearImportBaselineRef.current();
  }, []);

  const clearStatusBanners = useCallback(() => {
    setStorageWarningOpen(false);
    setCrossTabConflict(null);
    clearRecoveryPreview();
  }, [clearRecoveryPreview]);

  const resetWorkspaceForClear = useCallback(() => {
    clearCampaign();
    importedScoutingTargetsRef.current = [];
    setImportedScoutingTargets([]);
    setIsRestoredFromMemory(false);
    clearStatusBanners();
  }, [clearCampaign, clearStatusBanners]);

  const persistence = useSavePersistence({
    snapshot: snapshotToPersist,
    isDemoMode,
    onRestore: applyPersistedSnapshot,
    onColdStartSettled: (hasExistingSave) => {
      void import('./utils/returnSignals').then((m) =>
        m.trackSessionStarted({
          hasExistingSave,
          isPwaStandalone: pwaIsInstalledRef.current,
        }),
      );
    },
    onJourneyReport: setLatestJourneyReport,
    onPersisted: () => {
      setIsRestoredFromMemory(true);
      setStorageWarningOpen(false);
    },
    onPersistFailed: (reason) => {
      setIsRestoredFromMemory(false);
      setStorageWarningOpen(true);
      emitFeedback({ text: reason, tone: 'error' });
    },
    onConflict: (conflict) => {
      setCrossTabConflict(conflict);
    },
    onExternalSync: () => {
      emitFeedback({ text: 'Campaign updated from another tab.', tone: 'info' });
    },
    onExternalClear: () => {
      resetWorkspaceForClear();
      resetTransientWorkspaceState();
      emitFeedback({ text: 'Saved data was cleared in another tab.', tone: 'info' });
    },
  });

  const handleLoadLatestTabState = useCallback(() => {
    clearRecoveryPreview();
    void persistence.loadLatestFromStorage().then((loaded) => {
      if (loaded) {
        emitFeedback({ text: 'Loaded latest changes from your other tab.', tone: 'info' });
      }
    });
  }, [clearRecoveryPreview, persistence]);

  const handleKeepLocalTabState = useCallback(() => {
    void persistence.forceKeepLocal().then((saved) => {
      if (saved) {
        emitFeedback({ text: 'Kept local edits as the latest saved version.', tone: 'success' });
      }
    });
  }, [persistence]);

  const handleTrySampleClub = useCallback(async () => {
    if (loadingSampleClubRef.current) return;
    loadingSampleClubRef.current = true;
    setIsLoadingSampleClub(true);
    captureEvent('sample_club_load_started');
    try {
      demoExitRequestIdRef.current += 1;
      persistence.cancelPendingRestore();
      const { loadSampleClubFixture, campaignFromSampleClub } =
        await import('./data/sampleClubFixture');
      const fixture = await loadSampleClubFixture();
      enterDemoMode(campaignFromSampleClub(fixture));
      captureEvent('sample_club_loaded', { player_count: fixture.players.length });
      importedScoutingTargetsRef.current = [];
      setImportedScoutingTargets([]);
      resetTransientWorkspaceState();
      setIsRestoredFromMemory(false);
      clearStatusBanners();
      showGlobalToast(
        `Loaded sample club ${fixture.clubName} (${fixture.players.length} players) — Demo Mode active.`,
      );
    } catch (err) {
      captureEvent('sample_club_load_failed');
      console.warn('Failed to load sample club fixture:', err);
      emitFeedback({
        text: 'Could not load the sample club right now. Please try again.',
        tone: 'error',
      });
    } finally {
      loadingSampleClubRef.current = false;
      setIsLoadingSampleClub(false);
    }
  }, [enterDemoMode, persistence, resetTransientWorkspaceState, showGlobalToast]);

  useEffect(() => {
    if (!shareEntryIntent || handledShareEntryRef.current === shareEntryIntent) return;
    handledShareEntryRef.current = shareEntryIntent;
    trackShareLinkConverted({
      mode: shareEntryIntent.mode,
      action: shareEntryIntent.action,
    });
    if (shareEntryIntent.action === 'try_sample_club') {
      void handleTrySampleClub().finally(() => {
        setSettledShareEntryIntent(shareEntryIntent);
      });
    }
    onConsumeShareEntryIntent?.();
  }, [handleTrySampleClub, onConsumeShareEntryIntent, shareEntryIntent]);

  const isPendingSampleClubLoad =
    !isDemoMode &&
    (isLoadingSampleClub ||
      (shareEntryIntent?.action === 'try_sample_club' &&
        settledShareEntryIntent !== shareEntryIntent));
  const isOnboardingHydrated = persistence.isColdStartHydrated && !isPendingSampleClubLoad;

  const clearDemoModeWorkspace = useCallback(() => {
    const persistentStorage = resolvePersistentBrowserStorage();
    exitDemoMode();
    setTrackedTargets(loadTrackedScoutTargets(persistentStorage));
    const restoredScoutingTargets = loadImportedScoutingTargets(persistentStorage);
    importedScoutingTargetsRef.current = restoredScoutingTargets;
    setImportedScoutingTargets(restoredScoutingTargets);
    resetTransientWorkspaceState();
  }, [exitDemoMode, resetTransientWorkspaceState, setTrackedTargets]);

  const handleExitDemoForRealImport = useCallback(() => {
    captureEvent('sample_club_exited', { reason: 'real_import' });
    demoExitRequestIdRef.current += 1;
    persistence.cancelPendingRestore();
    clearDemoModeWorkspace();
    persistence.resumeAutosave();
  }, [clearDemoModeWorkspace, persistence]);

  const handleExitDemoMode = useCallback(() => {
    captureEvent('sample_club_exited', { reason: 'manual' });
    const exitId = ++demoExitRequestIdRef.current;
    persistence.pauseAutosave();
    clearDemoModeWorkspace();
    setIsRestoredFromMemory(false);
    clearStatusBanners();
    void persistence.loadLatestFromStorage({ fromDemoExit: true }).then((restored) => {
      if (demoExitRequestIdRef.current !== exitId) return;
      showGlobalToast(
        restored
          ? 'Exited Demo Mode — restored your saved campaign.'
          : 'Exited Demo Mode — workspace reset to clean state.',
      );
    });
  }, [clearDemoModeWorkspace, persistence, showGlobalToast]);

  const { applyDecodedSave, rollbackInterimSave, confirmPartialRecovery, clearImportBaseline } =
    useFmSaveImport({
      players,
      staff,
      matches,
      saveDate,
      nextFixture,
      leagueStandingSub,
      wageSpend,
      balance,
      hydratedFmSave,
      isDemoMode,
      onExitDemoForRealImport: handleExitDemoForRealImport,
      onResetTransientState: resetTransientWorkspaceState,
      setPlayers,
      setStaff,
      setMatches,
      setSaveDate,
      setNextFixture,
      setLeagueStandingSub,
      setWageSpend,
      setBalance,
      setHydratedFmSave,
      setSnapshotResetNonce,
      setLatestJourneyReport,
      setHasUnreadJourneyDiff,
      onOpenJourneyDiff: handleOpenJourneyDiffFromToast,
      setBackgroundSyncStatus,
      onRecoveryPreviewChange: setRecoveryPreview,
      showGlobalToast,
      pauseAutosave: persistence.pauseAutosave,
      resumeAutosave: persistence.resumeAutosave,
      journeyPromiseRef,
    });
  clearImportBaselineRef.current = clearImportBaseline;

  const handleRetryPartialRecovery = () => {
    const file = recoveryPreview?.file ?? null;
    setMobileHomeOpen(false);
    selectTab('sync', 'analyst');
    if (file) {
      setRecoveryPreview(null);
      setQuickPickedFmFile(file);
    } else {
      quickFmFileInputRef.current?.click();
    }
  };

  const { summary, playerBasicWeekly, manualMatchCount, hasManualMatches, clubName, managerName } =
    useCampaignSummaries({
      players,
      matches,
      saveDate,
      hydratedFmSave,
      importedClubName,
    });

  const exportMetadataStateRef = useRef({
    clubName: importedClubName,
    saveDate,
    wageSpend,
  });
  exportMetadataStateRef.current = {
    clubName: importedClubName,
    saveDate,
    wageSpend,
  };

  const handleApplyExportMetadata = useCallback(
    (meta: {
      clubName: string | null;
      detectedDate: string | null;
      weeklyWageTotal: number | null;
    }): (() => void) => {
      const previous = { ...exportMetadataStateRef.current };
      let nextClubName = previous.clubName;
      if (meta.clubName) {
        nextClubName = meta.clubName;
        setClubName(meta.clubName);
      } else if (!hydratedFmSave || isDemoMode) {
        nextClubName = (isDemoMode ? undefined : previous.clubName) || 'Imported Squad';
        setClubName((prev) => (isDemoMode ? 'Imported Squad' : prev || 'Imported Squad'));
      }
      const trimmedDetectedDate = meta.detectedDate?.trim() || null;
      let nextSaveDate = previous.saveDate;
      if (trimmedDetectedDate) {
        nextSaveDate = trimmedDetectedDate;
        setSaveDate(trimmedDetectedDate);
      } else {
        nextSaveDate =
          !previous.saveDate || previous.saveDate === EMPTY_CLUB_META.saveDate
            ? 'View Export'
            : previous.saveDate;
        setSaveDate((prev) => (!prev || prev === EMPTY_CLUB_META.saveDate ? 'View Export' : prev));
      }
      let nextWageSpend = previous.wageSpend;
      if (meta.weeklyWageTotal && meta.weeklyWageTotal > 0) {
        nextWageSpend = formatWeeklyWage(meta.weeklyWageTotal);
        setWageSpend(nextWageSpend);
      }
      exportMetadataStateRef.current = {
        clubName: nextClubName,
        saveDate: nextSaveDate,
        wageSpend: nextWageSpend,
      };
      return () => {
        exportMetadataStateRef.current = previous;
        setClubName(previous.clubName);
        setSaveDate(previous.saveDate);
        setWageSpend(previous.wageSpend);
      };
    },
    [hydratedFmSave, isDemoMode, setClubName, setSaveDate, setWageSpend],
  );

  const { confirmResetPending, isClearing, requestClear, cancelClear, resetStatusMessage } =
    useClearAllData({
      isDemoMode,
      pauseAutosave: persistence.pauseAutosave,
      cancelPendingRestore: persistence.cancelPendingRestore,
      resumeAutosave: persistence.resumeAutosave,
      onCleared: () => {
        captureEvent('all_data_cleared');
        resetWorkspaceForClear();
        resetTransientWorkspaceState({ bumpSessionNonce: false });
        persistence.syncKnownRevision(0);
      },
      onResetNonce: () => setSnapshotResetNonce((nonce) => nonce + 1),
      showToast: showGlobalToast,
    });

  const {
    isExporting,
    isImporting,
    pendingRestore,
    exportBackup,
    importBackup,
    confirmPendingRestore,
    cancelPendingRestore,
  } = useBackupTransfer({
    snapshot: snapshotToPersist,
    clubName,
    isDemoMode,
    trackedTargets,
    trackedTargetsCount: trackedTargets.length,
    pauseAutosave: persistence.pauseAutosave,
    cancelPendingRestore: persistence.cancelPendingRestore,
    resumeAutosave: persistence.resumeAutosave,
    onExported: () => {
      captureEvent('campaign_backup_exported');
      showGlobalToast('Campaign backup exported');
    },
    onImport: (result) => {
      if (!result.ok || !result.persisted) {
        setStorageWarningOpen(true);
        emitFeedback({
          text: getBackupImportErrorMessage(result.error ?? 'storage_write_failed'),
          tone: 'error',
        });
        return;
      }

      captureEvent('campaign_backup_restored', {
        player_count: result.state.players.length,
      });
      closeAll();
      restoreBackup(result.state, result.trackedScoutTargets);
      const restoredScoutingTargets = result.companionStores?.importedScoutingTargets ?? [];
      importedScoutingTargetsRef.current = restoredScoutingTargets;
      setImportedScoutingTargets(restoredScoutingTargets);
      resetTransientWorkspaceState();

      if (result.saveHistory.length >= 2) {
        const restoredHistory = result.saveHistory;
        const restoredMatches = result.state.matches;
        void Promise.all([
          import('./utils/saveJourneyTimeline'),
          import('./services/saveCache'),
        ]).then(([{ selectJourneyPair }, { buildDeepJourneyReport }]) => {
          const pair = selectJourneyPair(restoredHistory);
          if (!pair) return;
          const report = buildDeepJourneyReport(
            pair.previous,
            pair.latest,
            pair.sameClub,
            restoredMatches,
          );
          if (report) {
            setLatestJourneyReport(report);
          }
        });
      }

      setIsRestoredFromMemory(true);
      setStorageWarningOpen(false);
      clearRecoveryPreview();
      persistence.syncKnownRevision();
      showGlobalToast(`Restored campaign snapshot (${result.state.players.length} players)`);
    },
    onImportFailed: (reason) => {
      if (reason === 'storage_write_failed') {
        setStorageWarningOpen(true);
      }
      emitFeedback({ text: getBackupImportErrorMessage(reason), tone: 'error' });
    },
  });
  overlaysOpenRef.current = anyOverlayOpen || Boolean(pendingRestore);
  const handleExportBackup = useCallback(() => {
    trackFeatureOpen('backup_export');
    exportBackup();
  }, [exportBackup]);

  const handleImportBackup = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      if (event.target.files?.[0]) trackFeatureOpen('backup_restore');
      importBackup(event);
    },
    [importBackup],
  );

  const matchesRef = useRef<MatchLogEntry[]>(matches);
  matchesRef.current = matches;

  const handleAddMatch = useCallback(
    (newMatch: MatchLogEntry) => {
      captureEvent('match_logged', { source: newMatch.source ?? 'MANUAL' });
      setMatches((prev) => [newMatch, ...prev]);
      if (newMatch.date) {
        setSaveDate(newMatch.date);
      }
    },
    [setMatches, setSaveDate],
  );

  const handleUpdateMatch = useCallback(
    (updatedMatch: MatchLogEntry) => {
      setMatches((prev) => updateMatchInList(prev, updatedMatch));
      feedback.success(`Updated match vs ${updatedMatch.opponent}`);
    },
    [setMatches],
  );

  const handleDeleteMatch = useCallback(
    (matchId: string) => {
      const { next, removed, index } = removeMatchFromList(matchesRef.current, matchId);
      if (!removed) return;
      setMatches(next);
      feedback.undo(`Deleted match vs ${removed.opponent}`, () => {
        setMatches((prev) => restoreMatchAtIndex(prev, removed, index));
      });
    },
    [setMatches],
  );

  const handleBackgroundSyncStatusChange = useCallback((status: BackgroundSyncStatus | null) => {
    setBackgroundSyncStatus(status);
    setIsBackgroundSyncActive(Boolean(status));
  }, []);

  const handleQuickFmFilePicked = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const picked = e.target.files?.[0] ?? null;
      e.target.value = '';
      if (!picked) return;
      setMobileHomeOpen(false);
      selectTab('sync', 'analyst');
      setQuickPickedFmFile(picked);
    },
    [selectTab, setMobileHomeOpen],
  );

  const handleMobileQuickSyncClick = useCallback(() => {
    if (getBackgroundSyncStatus()) {
      setMobileHomeOpen(false);
      selectTab('sync', 'analyst');
      return;
    }
    quickFmFileInputRef.current?.click();
  }, [selectTab, setMobileHomeOpen]);

  const handleApplyDecodedFmSave = applyDecodedSave;

  const recruitment = useRecruitmentState({
    recruitmentCases,
    setRecruitmentCases,
    shortlists,
    setShortlists,
    trackedTargets,
    setTrackedTargets,
    hydratedFmSave,
    storage: sessionStorage,
    onSelectTab: handleSelectTab,
    onSelectPlayer: setSelectedPlayer,
  });
  const handleAddRecruitmentCase = recruitment.addCase;
  const handleTrackPlayerInRecruitment = recruitment.trackPlayer;
  const handleUpdateRecruitmentCase = recruitment.updateCase;
  const handleDeleteRecruitmentCase = recruitment.deleteCase;
  const handleCreateShortlist = recruitment.createShortlist;
  const handleDeleteShortlist = recruitment.deleteShortlist;
  const handleAddPlayerToShortlist = recruitment.addPlayerToShortlist;
  const handleAddPlayersToShortlist = recruitment.addPlayersToShortlist;
  const handleRemovePlayerFromShortlist = recruitment.removePlayerFromShortlist;
  const handleRemovePlayersFromShortlist = recruitment.removePlayersFromShortlist;
  const hydratedRecruitmentTargets =
    hydratedFmSave?.recruitmentTargets ??
    hydratedFmSave?.decodedPayload?.recruitmentTargets ??
    EMPTY_RECRUITMENT_TARGETS;

  const overlayCandidateTargets = useMemo<RecruitmentTarget[]>(() => {
    const merged = mergeRecruitmentTargets(
      trackedTargets,
      hydratedRecruitmentTargets,
      importedScoutingTargets,
    );
    return merged.length === 0 ? EMPTY_RECRUITMENT_TARGETS : merged;
  }, [trackedTargets, hydratedRecruitmentTargets, importedScoutingTargets]);

  const overlayShortlistAudit = useOverlayShortlistAudit({
    enabled: Boolean(selectedPlayer || findSimilarPlayer || selectedShortlistTarget),
    players,
    candidateTargets: overlayCandidateTargets,
    hydratedFmSave,
    liveGovernance,
    liveLastMatchTactic,
    saveDate,
    storage: sessionStorage,
  });

  const overlayShortlistAdviceByUid = useMemo(() => {
    const map = new Map<number, ShortlistTargetAdvice>();
    if (!overlayShortlistAudit) return map;
    for (const item of overlayShortlistAudit.items) {
      map.set(item.target.uid, item);
    }
    return map;
  }, [overlayShortlistAudit]);

  const selectedPlayerShortlistUpgrades = useMemo(
    () =>
      selectedPlayer
        ? (overlayShortlistAudit?.bySquadPlayerId[selectedPlayer.id] ?? EMPTY_SHORTLIST_UPGRADES)
        : EMPTY_SHORTLIST_UPGRADES,
    [selectedPlayer, overlayShortlistAudit],
  );

  const handleOpenShortlistTarget = useCallback(
    (target: RecruitmentTarget) => {
      setSelectedPlayer(null);
      setSelectedShortlistTarget(target);
    },
    [setSelectedPlayer, setSelectedShortlistTarget],
  );

  const handleCompareReplacement = useCallback(
    (target: RecruitmentTarget, departingPlayer: PlayerRecord) => {
      setCompareReplacement({ target, departingPlayer });
    },
    [setCompareReplacement],
  );

  const handleToggleTrackTarget = recruitment.toggleTrackTarget;
  const handleSetTargetsTrackedBulk = recruitment.setTargetsTrackedBulk;
  const handleToggleTrackPlayerFromModal = recruitment.toggleTrackPlayerFromModal;

  const handleImportScoutingTargets = useCallback(
    (
      incoming: RecruitmentTarget[],
      _meta: { fileName: string; parsedCount: number },
    ): StorageWriteResult => {
      if (incoming.length === 0) {
        return { ok: true, quotaExceeded: false, unavailable: false };
      }
      const prev = importedScoutingTargetsRef.current;
      const byName = new Map<string, number>();
      const merged = prev.map((target, index) => {
        byName.set(target.name.trim().toLowerCase(), index);
        return target;
      });
      for (const next of incoming) {
        const key = next.name.trim().toLowerCase();
        if (!key) continue;
        const existingIdx = byName.get(key);
        if (existingIdx === undefined) {
          byName.set(key, merged.length);
          merged.push(next);
        } else {
          const current = merged[existingIdx];
          merged[existingIdx] = {
            ...current,
            age: next.age ?? current.age,
            nationality: next.nationality || current.nationality,
            primaryPosition:
              next.primaryPosition && next.primaryPosition !== 'UTL'
                ? next.primaryPosition
                : current.primaryPosition,
            secondaryPositions: next.secondaryPositions?.length
              ? next.secondaryPositions
              : current.secondaryPositions,
            currentClub: next.currentClub ?? current.currentClub,
            personality: next.personality ?? current.personality,
            currentWagePw: next.currentWagePw ?? current.currentWagePw,
            transferValue: next.transferValue ?? current.transferValue,
            transferValueState:
              next.transferValue != null ? next.transferValueState : current.transferValueState,
            isFreeAgent: next.isFreeAgent || current.isFreeAgent,
            contractExpiryMonths:
              next.contractExpiryMonths > 0
                ? next.contractExpiryMonths
                : current.contractExpiryMonths,
            expires: next.expires ?? current.expires,
            demandedWageEur:
              next.demandedWageEur > 0 ? next.demandedWageEur : current.demandedWageEur,
            attributes: {
              ...current.attributes,
              ...next.attributes,
            },
          };
        }
      }
      const writeResult = saveImportedScoutingTargets(merged, sessionStorage);
      importedScoutingTargetsRef.current = merged;
      setImportedScoutingTargets(merged);
      if (!writeResult.ok) {
        emitStorageQuotaWarning({
          storeKey: FM27_IMPORTED_SCOUTING_TARGETS_KEY,
          featureLabel: 'Imported scouting targets',
          quotaExceeded: writeResult.quotaExceeded,
        });
      }
      return writeResult;
    },
    [sessionStorage],
  );

  const { bulkMergePlayers, applyPlayerUpdates } = useSquadDeltaUpdates({
    players,
    setPlayers,
    isDemoMode,
    onExitDemoForRealImport: handleExitDemoForRealImport,
  });
  const handleBulkMergePlayers = bulkMergePlayers;
  const handleApplyPlayerUpdates = applyPlayerUpdates;

  const handlePromptInstall = useCallback(() => {
    void pwa.promptInstall().then((outcome) => {
      if (outcome === 'accepted') {
        showGlobalToast('FM27 Hub installed to your home screen.');
      }
    });
  }, [pwa, showGlobalToast]);

  const currencySymbol = useMemo(
    () =>
      resolveCurrencySymbol(
        balance,
        wageSpend,
        hydratedFmSave?.balanceLabel,
        hydratedFmSave?.wageComplianceLabel,
      ),
    [balance, wageSpend, hydratedFmSave?.balanceLabel, hydratedFmSave?.wageComplianceLabel],
  );

  const workspaceClubKey = useMemo(
    () => resolveClubKey(clubName, hydratedFmSave?.decodedPayload?.meta?.clubUid ?? null),
    [clubName, hydratedFmSave?.decodedPayload?.meta?.clubUid],
  );

  const handleToggleMenu = useCallback(() => setShowMoreSheet((prev) => !prev), [setShowMoreSheet]);
  const handleOpenSearch = useCallback(
    () => handleSetCommandPaletteOpen(true),
    [handleSetCommandPaletteOpen],
  );
  const handleOpenKnowledgeBaseHeader = useCallback(
    () => handleSetKnowledgeBaseOpen(true),
    [handleSetKnowledgeBaseOpen],
  );
  const handleOpenShare = useCallback(() => handleSetShareOpen(true), [handleSetShareOpen]);
  const handleDismissStorageWarning = useCallback(() => setStorageWarningOpen(false), []);
  const handleTrySampleClubAction = useCallback(() => {
    void handleTrySampleClub();
  }, [handleTrySampleClub]);
  const handleClearExternalFmFile = useCallback(() => {
    if (quickPickedFmFile) {
      setQuickPickedFmFile(null);
    } else {
      pwa.clearLaunchedFmFile();
    }
  }, [pwa, quickPickedFmFile]);
  const handleToggleMobileDetails = useCallback(() => setShowMobileDetails((v) => !v), []);
  const handleCloseFindSimilar = useCallback(
    () => setFindSimilarPlayer(null),
    [setFindSimilarPlayer],
  );
  const handleCloseShortlistTarget = useCallback(
    () => setSelectedShortlistTarget(null),
    [setSelectedShortlistTarget],
  );
  const handleCloseCompareReplacement = useCallback(
    () => setCompareReplacement(null),
    [setCompareReplacement],
  );
  const handleRequestRestore = useCallback(() => backupFileInputRef.current?.click(), []);
  const handleConfirmBackupRestore = useCallback(() => {
    void confirmPendingRestore();
  }, [confirmPendingRestore]);
  const handleDictionaryChanged = useCallback(() => setDictionaryVersion((v) => v + 1), []);

  return (
    <CurrencyProvider currencySymbol={currencySymbol}>
      <WorkspaceSessionProvider
        isDemoMode={isDemoMode}
        clubKey={workspaceClubKey}
        sessionResetNonce={snapshotResetNonce}
        storage={sessionStorage}
      >
        <CompareTrayProvider>
          <div className="min-h-[100dvh] bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
            <AppHeaderChrome
              anyOverlayOpen={anyOverlayOpen}
              isKeyboardOpen={isKeyboardOpen}
              resetKey={headerResetKey}
              revealHeaderRef={revealHeaderRef}
              clubName={clubName}
              activeTab={activeTab}
              mobileHomeOpen={mobileHomeOpen}
              hubPanel={hubPanel}
              squadCount={players.length}
              matchCount={matches.length}
              staffCount={staff.length}
              hasData={players.length > 0 || recruitmentCases.length > 0}
              isDemoMode={isDemoMode}
              isMenuOpen={showMoreSheet}
              confirmResetPending={confirmResetPending}
              resetStatusMessage={resetStatusMessage}
              isExportingBackup={isExporting}
              isImportingBackup={isImporting}
              isClearingMemory={isClearing}
              usageSignalsEnabled={usageSignalsEnabled}
              canPromptInstall={pwa.canPromptInstall}
              isInstalled={pwa.isInstalled}
              quickFmInputRef={quickFmFileInputRef}
              backupInputRef={backupFileInputRef}
              onSelectTab={handleSelectTab}
              onOpenHome={handleOpenMobileHome}
              onOpenMobileSection={handleSelectTab}
              onToggleMenu={handleToggleMenu}
              onToggleUsageSignals={handleToggleUsageSignals}
              onQuickSync={handleMobileQuickSyncClick}
              onQuickFmPicked={handleQuickFmFilePicked}
              onImportBackup={handleImportBackup}
              onOpenSearch={handleOpenSearch}
              onOpenKnowledgeBase={handleOpenKnowledgeBaseHeader}
              onOpenShare={handleOpenShare}
              onExportBackup={handleExportBackup}
              onPromptInstall={handlePromptInstall}
              onResetMemory={requestClear}
              onCancelResetMemory={cancelClear}
              onResetHubAccessToken={handleResetHubAccessToken}
              onExitDemoMode={handleExitDemoMode}
            />

            {/* PWA Status Banners: Cross-Tab Conflict, Storage Warning, Offline Notice, Safe Update Prompt, Android/iOS Install */}
            {(!pwa.isOnline ||
              storageWarningOpen ||
              Boolean(crossTabConflict) ||
              Boolean(recoveryPreview) ||
              pwa.showUpdateBanner ||
              pwa.showInstallBanner) && (
              <LazyBoundary
                scopeLabel="Status banners"
                fallback={<div className="h-12" aria-hidden="true" />}
              >
                <PwaStatusBanners
                  isOnline={pwa.isOnline}
                  clubName={clubName}
                  saveDate={saveDate}
                  hasLoadedSave={Boolean(hydratedFmSave || players.length > 0)}
                  showStorageWarning={storageWarningOpen}
                  onExportBackup={handleExportBackup}
                  onDismissStorageWarning={handleDismissStorageWarning}
                  showCrossTabConflict={Boolean(crossTabConflict)}
                  crossTabConflictReason={crossTabConflict?.reason}
                  onLoadLatestTabState={handleLoadLatestTabState}
                  onKeepLocalTabState={handleKeepLocalTabState}
                  recoveryPreview={recoveryPreview}
                  onRestorePartialRecovery={() => rollbackInterimSave('restore')}
                  onRetryPartialRecovery={handleRetryPartialRecovery}
                  onConfirmPartialRecovery={confirmPartialRecovery}
                  showUpdateBanner={pwa.showUpdateBanner}
                  onApplyUpdate={pwa.applyUpdate}
                  onDismissUpdate={pwa.dismissUpdateBanner}
                  showInstallBanner={pwa.showInstallBanner}
                  canPromptInstall={pwa.canPromptInstall}
                  isIosSafari={pwa.isIosSafari}
                  onPromptInstall={handlePromptInstall}
                  onDismissInstall={pwa.dismissInstallBanner}
                />
              </LazyBoundary>
            )}

            {/* Main Content Container (tab-free on mobile: Club Home tile hub + full-screen inner views) */}
            <AppMainContent
              mainRef={mainContentRef}
              swipeTransition={swipeTransition}
              activeTab={activeTab}
              mobileHomeOpen={mobileHomeOpen}
              isKeyboardOpen={isKeyboardOpen}
              hydratedFmSave={hydratedFmSave}
              liveGovernance={liveGovernance}
              liveLastMatchTactic={liveLastMatchTactic}
              clubName={clubName}
              managerName={managerName}
              saveDate={saveDate}
              nextFixture={nextFixture}
              leagueStandingSub={leagueStandingSub}
              balance={balance}
              wageSpend={wageSpend}
              playerBasicWeekly={playerBasicWeekly}
              summary={summary}
              hasManualMatches={hasManualMatches}
              manualMatchCount={manualMatchCount}
              isRestoredFromMemory={isRestoredFromMemory}
              isColdStartHydrated={isOnboardingHydrated}
              isDemoMode={isDemoMode}
              isLoadingSampleClub={isPendingSampleClubLoad}
              showMobileDetails={showMobileDetails}
              players={players}
              staff={staff}
              matches={matches}
              recruitmentCases={recruitmentCases}
              shortlists={shortlists}
              trackedTargets={trackedTargets}
              importedScoutingTargets={importedScoutingTargets}
              activeShape={activeShape}
              customSlots={customSlots}
              customSlotsByShape={customSlotsByShape}
              customTacticPresets={customTacticPresets}
              activeTacticPresetId={activeTacticPresetId}
              selectedSavedTacticIndex={selectedSavedTacticIndex}
              importedTrainingSchedule={importedTrainingSchedule}
              applyToAnalystOnly={applyToAnalystOnly}
              sandboxDraftChangeCount={sandboxDraftChangeCount}
              tacticsSubTab={tacticsSubTab}
              dictionaryVersion={dictionaryVersion}
              hubPanel={hubPanel}
              latestJourneyReport={latestJourneyReport}
              hasUnreadJourneyDiff={hasUnreadJourneyDiff}
              snapshotResetNonce={snapshotResetNonce}
              pendingAnalystPrompt={pendingAnalystPrompt}
              pendingAnalystPromptSource={pendingAnalystPromptSource}
              externalFmFile={quickPickedFmFile ?? pwa.launchedFmFile}
              externalFmFileEntryPoint={
                quickPickedFmFile ? 'quick_sync' : pwa.launchedFmFile ? 'pwa_launch' : undefined
              }
              getLatestJourneyReportAsync={getLatestJourneyReportAsync}
              onSelectTab={handleSelectTab}
              onOpenHome={handleOpenMobileHome}
              onOpenMobileSection={handleSelectTab}
              onQuickSync={handleMobileQuickSyncClick}
              onTrySampleClub={handleTrySampleClubAction}
              onExitDemoMode={handleExitDemoMode}
              onOpenKnowledgeBase={handleOpenKnowledgeBase}
              onOpenShare={handleOpenShare}
              onPanelChange={handleHubPanelChange}
              onJourneyReportChange={setLatestJourneyReport}
              onUpdateSaveDate={setSaveDate}
              onApplyExportMetadata={handleApplyExportMetadata}
              onClearPendingPrompt={handleClearPendingPrompt}
              onClearExternalFmFile={handleClearExternalFmFile}
              onToggleMobileDetails={handleToggleMobileDetails}
              onSelectPlayer={setSelectedPlayer}
              onFindSimilar={setFindSimilarPlayer}
              onSelectStaff={setSelectedStaff}
              onBusyStateChange={setWorkspaceBusy}
              onAddMatch={handleAddMatch}
              onUpdateMatch={handleUpdateMatch}
              onDeleteMatch={handleDeleteMatch}
              onApplyPlayerUpdates={handleApplyPlayerUpdates}
              onBulkMergePlayers={handleBulkMergePlayers}
              onApplyDecodedFmSave={handleApplyDecodedFmSave}
              onRollbackInterimSave={rollbackInterimSave}
              onBackgroundSyncStatusChange={handleBackgroundSyncStatusChange}
              onChangeShape={setActiveShape}
              onChangeCustomSlots={setCustomSlots}
              onSelectSavedTacticIndex={setSelectedSavedTacticIndex}
              onSelectTacticPreset={selectTacticPreset}
              onRenameTacticPreset={renameTacticPreset}
              onDuplicateTacticPreset={duplicateTacticPreset}
              onUpdateTacticPresetInstructions={updateTacticPresetInstructions}
              onOpenShareTactics={handleOpenShareTactics}
              onChangeImportedTrainingSchedule={setImportedTrainingSchedule}
              onChangeApplyToAnalystOnly={setApplyToAnalystOnly}
              onCommitSandboxDraft={commitSandboxDraft}
              onDiscardSandboxDraft={discardSandboxDraft}
              onSubTabChange={handleTacticsSubTabChange}
              onAskAnalystPrompt={handleAskAnalystPrompt}
              developerDiagnosticsEnabled={developerDiagnosticsEnabled}
              onOpenCalibrationLab={handleOpenCalibrationLab}
              onToggleTrackTarget={handleToggleTrackTarget}
              onSetTargetsTrackedBulk={handleSetTargetsTrackedBulk}
              onImportScoutingTargets={handleImportScoutingTargets}
              onAddCase={handleAddRecruitmentCase}
              onUpdateCase={handleUpdateRecruitmentCase}
              onDeleteCase={handleDeleteRecruitmentCase}
              onCreateShortlist={handleCreateShortlist}
              onDeleteShortlist={handleDeleteShortlist}
              onAddToShortlist={handleAddPlayerToShortlist}
              onAddPlayersToShortlist={handleAddPlayersToShortlist}
              onRemoveFromShortlist={handleRemovePlayerFromShortlist}
              onRemovePlayersFromShortlist={handleRemovePlayersFromShortlist}
            />

            <footer className="hidden desktop-shell:flex px-6 py-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex-row items-center justify-between gap-2">
              <span>
                FM27 Command Hub · Football Manager 27 ({VERIFIED_FM27_PATCH_LABEL} Verified
                Knowledge Base)
              </span>
              <span>Dual-Phase IP/OOP Tactics · Live .fm Save Analytics</span>
            </footer>

            <AppOverlays
              activeTab={activeTab}
              mobileHomeOpen={mobileHomeOpen}
              hubPanel={hubPanel}
              isKeyboardOpen={isKeyboardOpen}
              showMoreSheet={showMoreSheet}
              showShareModal={showShareModal}
              shareModalInitialKind={shareModalInitialKind}
              showKnowledgeBase={showKnowledgeBase}
              knowledgeBaseQuery={knowledgeBaseQuery}
              showCommandPalette={showCommandPalette}
              calibrationLabOpen={calibrationLabOpen}
              calibrationLabTab={calibrationLabTab}
              selectedPlayer={selectedPlayer}
              selectedStaff={selectedStaff}
              shortlistUpgrades={selectedPlayerShortlistUpgrades}
              onOpenShortlistTarget={handleOpenShortlistTarget}
              onFindSimilar={setFindSimilarPlayer}
              findSimilarPlayer={findSimilarPlayer}
              onCloseFindSimilar={handleCloseFindSimilar}
              similarCandidates={overlayCandidateTargets}
              shortlistAdviceByUid={overlayShortlistAdviceByUid}
              selectedShortlistTarget={selectedShortlistTarget}
              onCloseShortlistTarget={handleCloseShortlistTarget}
              compareReplacement={compareReplacement}
              onCompareReplacement={handleCompareReplacement}
              onCloseCompareReplacement={handleCloseCompareReplacement}
              onToggleTrackTarget={handleToggleTrackTarget}
              confirmResetPending={confirmResetPending}
              resetStatusMessage={resetStatusMessage}
              onCancelResetMemory={cancelClear}
              isRestoredFromMemory={isRestoredFromMemory}
              pwa={pwa}
              hydratedFmSave={hydratedFmSave}
              liveGovernance={liveGovernance}
              liveLastMatchTactic={liveLastMatchTactic}
              players={players}
              staff={staff}
              matches={matches}
              shortlists={shortlists}
              trackedTargets={trackedTargets}
              clubName={clubName}
              saveDate={saveDate}
              balanceLabel={balance}
              wageSpendLabel={wageSpend}
              activeShape={activeShape}
              customSlots={customSlots}
              activePresetName={activeTacticPresetName}
              activePresetMentality={activeTacticPreset?.mentality}
              activePresetTeamInstructions={activeTacticPreset?.teamInstructions}
              selectedSavedTacticIndex={selectedSavedTacticIndex}
              recentViews={recentViews}
              hasLoadedSave={Boolean(hydratedFmSave || players.length > 0)}
              hasBackupableData={!isDemoMode && (players.length > 0 || recruitmentCases.length > 0)}
              isDemoMode={isDemoMode}
              usageSignalsEnabled={usageSignalsEnabled}
              onToggleUsageSignals={handleToggleUsageSignals}
              developerDiagnosticsEnabled={developerDiagnosticsEnabled}
              onToggleDeveloperDiagnostics={handleToggleDeveloperDiagnostics}
              onSetMoreOpen={setShowMoreSheet}
              onSetShareOpen={handleSetShareOpen}
              onSetKnowledgeBaseOpen={handleSetKnowledgeBaseOpen}
              onSetCommandPaletteOpen={handleSetCommandPaletteOpen}
              onSetCalibrationLabOpen={setCalibrationLabOpen}
              onSetSelectedPlayer={setSelectedPlayer}
              onSetSelectedStaff={setSelectedStaff}
              onSelectTab={handleSelectTab}
              onOpenMobileHome={handleOpenMobileHome}
              onOpenMobileSection={handleSelectTab}
              onScrollToTop={handleScrollToTop}
              onExportBackup={handleExportBackup}
              onRequestRestore={handleRequestRestore}
              isExportingBackup={isExporting}
              isImportingBackup={isImporting}
              pendingBackupRestore={pendingRestore}
              onConfirmBackupRestore={handleConfirmBackupRestore}
              onCancelBackupRestore={cancelPendingRestore}
              showHubAccessModal={showHubAccessModal}
              hubAccessModalRejected={hubAccessModalRejected}
              onSubmitHubAccessToken={resolveHubAccessModal}
              onCancelHubAccessModal={handleCancelHubAccessModal}
              onResetHubAccessToken={handleResetHubAccessToken}
              onClearMemory={requestClear}
              onToast={showGlobalToast}
              onTrackPlayer={handleTrackPlayerInRecruitment}
              onToggleTrack={handleToggleTrackPlayerFromModal}
              onAddToShortlist={handleAddPlayerToShortlist}
              onOpenRecentView={handleOpenRecentView}
              onChangeShape={setActiveShape}
              onDictionaryChanged={handleDictionaryChanged}
            />
          </div>
        </CompareTrayProvider>
      </WorkspaceSessionProvider>
    </CurrencyProvider>
  );
}

export default CommandHubApp;
