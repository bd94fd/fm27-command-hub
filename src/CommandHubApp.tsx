/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createLazyModuleLoader, createRetryableLazy } from './utils/lazyModuleCache';
import {
  dismissUndoFeedback,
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
import { PersistenceResetControlProvider } from './context/PersistenceResetControlContext';
import { WorkspaceSessionProvider } from './context/WorkspaceSessionContext';
import { RecruitmentDossierProvider } from './context/RecruitmentDossierContext';
import { resolveClubKey } from './utils/clubKey';
import { formatWeeklyWage, resolveCurrencySymbol, type CurrencySymbol } from './utils/formatting';
import { EMPTY_CLUB_META } from './data/squadData';
import { VERIFIED_FM27_PATCH_LABEL } from './data/fm27PatchVersion';
import { MatchLogEntry, PlayerRecord } from './types/fm27';
import { parsePwaLaunchParams, usePwaLifecycle } from './hooks/usePwaLifecycle';
import { useMobileKeyboard } from './hooks/useMobileKeyboard';
import { useIsMobileViewport } from './hooks/useIsMobileViewport';
import { useAppNavigation, type ActiveTab } from './hooks/useAppNavigation';
import { useAutoHideMobileHeader, useMobilePageSwipe } from './hooks/useMobileSwipeNav';
import {
  MOBILE_SECTION_DESTINATIONS,
  resolveActiveMobileSectionId,
  stepMobileSection,
  type SwipeDirection,
} from './utils/mobileSwipeNav';
import type {
  HubPanel,
  SelectTabArgs,
  SelectTabHandler,
  TacticsPanel,
} from './utils/navigationUrl';
import { useOverlayState } from './hooks/useOverlayState';
import { useRecruitmentDossierState } from './hooks/useRecruitmentDossierState';
import { mergeRecruitmentTargets } from './components/shell/AppMainContent';
import { useAnalystHandoff } from './hooks/useAnalystHandoff';
import { useCampaignSummaries } from './hooks/useCampaignSummaries';
import { useLiveGovernance } from './hooks/useLiveGovernance';
import { useClearAllData } from './hooks/useClearAllData';
import { useSavePersistence, type CrossTabConflict } from './hooks/useSavePersistence';
import { useFmSaveImport, type PartialRecoveryPreview } from './hooks/useFmSaveImport';
import type { ExternalFmFileRequest } from './hooks/useFmFileIngest';
import { useSaveLibrary } from './hooks/useSaveLibrary';
import { useCampaignState } from './hooks/useCampaignState';
import type { RestorePersistedCampaignOptions } from './utils/campaignState';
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
import {
  captureEvent,
  reportWorkflowFailure,
  type AnalystPromptSourceValue,
} from './utils/telemetry';
import { trackSessionStarted } from './utils/sessionSignals';
import { trackShareLinkConverted, type ImportEntryPoint } from './utils/activationFunnel';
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
import { FeedbackToastHost } from './components/FeedbackToast';
import { LazyBoundary, OverlayBoundary } from './components/LazyBoundary';
import { registerHubTokenRequester, storeHubToken } from './utils/hubAuth';

const AppOverlays = createRetryableLazy(
  () => import('./components/shell/AppOverlays').then((m) => ({ default: m.AppOverlays })),
  'CommandHubApp:AppOverlays',
);

const PwaStatusBanners = createRetryableLazy(
  () => import('./components/PwaStatusBanners').then((m) => ({ default: m.PwaStatusBanners })),
  'CommandHubApp:PwaStatusBanners',
);

const crossTabSyncLoader = createLazyModuleLoader(
  () => import('./services/crossTabSync'),
  'CommandHubApp:crossTabSync',
);
const saveJourneyTimelineLoader = createLazyModuleLoader(
  () => import('./utils/saveJourneyTimeline'),
  'CommandHubApp:saveJourneyTimeline',
);
const saveCacheLoader = createLazyModuleLoader(
  () => import('./services/saveCache'),
  'CommandHubApp:saveCache',
);

type AppHeaderChromeProps = Omit<
  React.ComponentProps<typeof AppHeader>,
  'headerHidden' | 'headerRef' | 'backgroundSync' | 'onRevealHeader'
> & {
  anyOverlayOpen: boolean;
  isKeyboardOpen: boolean;
  resetKey: string;
  revealHeaderRef: React.RefObject<(() => void) | null>;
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
        { '--app-header-offset': headerHidden ? '0px' : offsetValue } as React.CSSProperties & {
          '--app-header-offset': string;
        }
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
    recruitmentPanelRequest,
    squadPanelRequest,
    matchesPanelRequest,
    staffPanelRequest,
    mobileHomeOpen,
    setMobileHomeOpen,
    openMobileHome,
    recentViews,
    selectTab,
    changeHubPanel,
    changeTacticsSubTab,
    changeRecruitmentSubTab,
    changeSquadSubTab,
    changeMatchesSubTab,
    changeStaffSubTab,
    openRecentView,
    clearSubPanelRequest,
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
    showSaveLibrary,
    setShowSaveLibrary,
    calibrationLabOpen,
    setCalibrationLabOpen,
    calibrationLabTab,
    openCalibrationLab,
    selectedPlayer,
    setSelectedPlayer,
    selectedStaff,
    selectedStaffList,
    setSelectedStaff,
    findSimilarPlayer,
    setFindSimilarPlayer,
    selectedShortlistTarget,
    setSelectedShortlistTarget,
    compareReplacement,
    setCompareReplacement,
    anyOverlayOpen: anyManagedOverlayOpen,
    resetSaveBoundOverlays,
    closeAll,
  } = useOverlayState();
  const [showHubAccessModal, setShowHubAccessModal] = useState<boolean>(false);
  const [hubAccessModalRejected, setHubAccessModalRejected] = useState<boolean>(false);
  const [activeSaveLibraryKey, setActiveSaveLibraryKey] = useState<string | null>(null);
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
    setCustomSetPieceRoutines,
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
    customSetPieceRoutines,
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

  const updateImportedScoutingTargets = useCallback((next: RecruitmentTarget[]) => {
    importedScoutingTargetsRef.current = next;
    setImportedScoutingTargets(next);
  }, []);

  const [snapshotResetNonce, setSnapshotResetNonce] = useState<number>(0);
  const [snapshotHistoryRevision, setSnapshotHistoryRevision] = useState<number>(0);
  const handleSnapshotHistoryMutated = useCallback(() => {
    setSnapshotHistoryRevision((prev) => prev + 1);
  }, []);
  const sessionStorage = useMemo<StorageLike | null>(
    () => (isDemoMode ? createMemoryStorage() : resolvePersistentBrowserStorage()),
    [isDemoMode, snapshotResetNonce],
  );
  const isDemoModeRef = useRef<boolean>(isDemoMode);
  isDemoModeRef.current = isDemoMode;

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    void crossTabSyncLoader
      .load()
      .then(({ subscribeCrossTabStore }) => {
        if (cancelled) return;
        unsubscribe = subscribeCrossTabStore('importedScoutingTargets', () => {
          if (isDemoModeRef.current) return;
          updateImportedScoutingTargets(
            loadImportedScoutingTargets(resolvePersistentBrowserStorage()),
          );
        });
      })
      .catch(() => {
        // Non-fatal if cross-tab coordinator chunk fails to load
      });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [updateImportedScoutingTargets]);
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
  const [externalFmFileRequest, setExternalFmFileRequest] = useState<ExternalFmFileRequest | null>(
    null,
  );
  const pendingQuickPickRetryRef = useRef<boolean>(false);
  const pendingQuickPickEntryPointRef = useRef<ImportEntryPoint | null>(null);
  const pwaIsInstalledRef = useRef<boolean>(false);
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

  // Global toast notifications are hosted in FeedbackToastHost at the shell root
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

  const isPlayerDetailOpen = Boolean(selectedPlayer);
  useEffect(() => {
    if (isPlayerDetailOpen) trackFeatureOpen('player_detail_open');
  }, [isPlayerDetailOpen]);

  const isStaffDetailOpen = Boolean(selectedStaff);
  useEffect(() => {
    if (isStaffDetailOpen) trackFeatureOpen('staff_detail_open');
  }, [isStaffDetailOpen]);

  const isScoutTargetDetailOpen = Boolean(selectedShortlistTarget);
  useEffect(() => {
    if (isScoutTargetDetailOpen) trackFeatureOpen('scout_target_detail_open');
  }, [isScoutTargetDetailOpen]);

  const isFindSimilarOpen = Boolean(findSimilarPlayer);
  useEffect(() => {
    if (isFindSimilarOpen) trackFeatureOpen('find_similar_replacements_open');
  }, [isFindSimilarOpen]);

  // Handle Android home-screen shortcut URLs (?tab=tactics, ?tab=squad, ?action=sync).
  // The active tab is seeded from the launch URL above, so this only handles the toast.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.search) return;
    const launch = parsePwaLaunchParams(window.location.search);
    if (launch.shouldPromptSync) {
      showGlobalToast('Ready to sync — tap Import .fm to pick your save file.');
    }
  }, [showGlobalToast]);

  const handleOpenRecentView = openRecentView;

  const handleHubPanelChange = changeHubPanel;
  const handleTacticsSubTabChange = changeTacticsSubTab;

  const [fullSyncRecoveryNonce, setFullSyncRecoveryNonce] = useState(0);
  const matchdayCompanionRequestIdRef = useRef(0);
  const [matchdayCompanionRequest, setMatchdayCompanionRequest] = useState<{
    requestId: number;
  } | null>(null);

  // Choosing a section closes the quick-switcher drawer and exits mobile Club Home.
  const handleSelectTab = useCallback<SelectTabHandler>(
    (...args: SelectTabArgs) => {
      setShowMoreSheet(false);
      selectTab(...args);
    },
    [selectTab, setShowMoreSheet],
  );

  const handleRequestFullSync = useCallback(() => {
    setFullSyncRecoveryNonce((prev) => prev + 1);
    handleSelectTab('sync', 'analyst');
  }, [handleSelectTab]);

  const handleOpenMatchdayCompanion = useCallback(() => {
    matchdayCompanionRequestIdRef.current += 1;
    setMatchdayCompanionRequest({ requestId: matchdayCompanionRequestIdRef.current });
    handleSelectTab('tactics', 'prep');
  }, [handleSelectTab]);

  const handleConsumeMatchdayCompanionRequest = useCallback((requestId: number) => {
    setMatchdayCompanionRequest((prev) => (prev?.requestId === requestId ? null : prev));
  }, []);

  const handleOpenMobileSection = useCallback(
    (tab: ActiveTab, panel?: HubPanel | TacticsPanel) =>
      tab === 'sync'
        ? handleSelectTab('sync', panel as HubPanel | undefined)
        : tab === 'tactics'
          ? handleSelectTab('tactics', panel as TacticsPanel | undefined)
          : handleSelectTab(tab),
    [handleSelectTab],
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
        if (dest.tab === 'sync') {
          selectTab('sync', dest.hubPanel);
        } else {
          selectTab(dest.tab);
        }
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

  const openTrackedShare = useCallback(
    (kind: 'squad' | 'tactics') => {
      trackFeatureOpen('share_open');
      openShareModal(kind);
    },
    [openShareModal],
  );

  const handleSetShareOpen = useCallback(
    (open: boolean) => {
      if (open) openTrackedShare('squad');
      else setShowShareModal(false);
    },
    [openTrackedShare, setShowShareModal],
  );

  const handleOpenShareTactics = useCallback(() => openTrackedShare('tactics'), [openTrackedShare]);

  const activeTacticPreset = useMemo(
    () => customTacticPresets.find((preset) => preset.id === activeTacticPresetId),
    [customTacticPresets, activeTacticPresetId],
  );
  const activeTacticPresetName = activeTacticPreset?.name;

  const handleOpenKnowledgeBase = useCallback(
    (topicQuery = '') => {
      trackFeatureOpen('knowledge_base_open');
      openKnowledgeBase(topicQuery);
    },
    [openKnowledgeBase],
  );

  const handleSetKnowledgeBaseOpen = useCallback(
    (open: boolean) => {
      if (open) handleOpenKnowledgeBase();
      else setShowKnowledgeBase(false);
    },
    [handleOpenKnowledgeBase, setShowKnowledgeBase],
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

  const isMobileViewport = useIsMobileViewport('compact');
  const activeUsageSection: UsageSection =
    mobileHomeOpen && isMobileViewport ? 'mobile_home' : USAGE_SECTION_BY_TAB[activeTab];

  const handleToggleUsageSignals = useCallback(() => {
    const next = !isUsageSignalsEnabled();
    writeUsageSignalsEnabled(next);
    setUsageSignalsEnabledState(next);
    if (next) {
      trackSectionView(activeUsageSection, { force: true });
    }
  }, [activeUsageSection]);

  const applyPersistedSnapshot = useCallback(
    (saved: FmHubPersistedState, options?: RestorePersistedCampaignOptions) => {
      restoreSnapshot(saved, options);
      setIsRestoredFromMemory(true);
    },
    [restoreSnapshot],
  );

  const resetTransientWorkspaceState = useCallback(
    (options?: { bumpSessionNonce?: boolean }) => {
      dismissUndoFeedback();
      resetSaveBoundOverlays();
      handleClearPendingPrompt();
      setSelectedSavedTacticIndex(0);
      setExportCurrencySymbol(null);
      clearJourneyReport();
      clearSubPanelRequest();
      if (options?.bumpSessionNonce !== false) {
        setSnapshotResetNonce((nonce) => nonce + 1);
      }
    },
    [clearJourneyReport, clearSubPanelRequest, handleClearPendingPrompt, resetSaveBoundOverlays],
  );

  const resetImportBaselineRef = useRef<(() => void) | null>(null);
  const getImportEpochRef = useRef<(() => number) | null>(null);
  const saveLibraryControlsRef = useRef<{
    refreshIfLoaded: () => void;
    clearEntries: () => void;
  } | null>(null);

  const clearStatusBanners = useCallback(() => {
    setIsRestoredFromMemory(false);
    setStorageWarningOpen(false);
    setCrossTabConflict(null);
    resetImportBaselineRef.current?.();
  }, []);

  const resetWorkspaceForClear = useCallback(() => {
    clearCampaign();
    updateImportedScoutingTargets([]);
    setActiveSaveLibraryKey(null);
    saveLibraryControlsRef.current?.clearEntries();
    clearStatusBanners();
  }, [clearCampaign, clearStatusBanners, updateImportedScoutingTargets]);

  const persistence = useSavePersistence({
    snapshot: snapshotToPersist,
    isDemoMode,
    onRestore: applyPersistedSnapshot,
    onColdStartSettled: (hasExistingSave) => {
      trackSessionStarted({
        hasExistingSave,
        isPwaStandalone: pwaIsInstalledRef.current,
      });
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
    onConflict: setCrossTabConflict,
    onExternalSync: () => {
      resetImportBaselineRef.current?.();
      resetTransientWorkspaceState();
      setBackgroundSyncStatus(null);
      setActiveSaveLibraryKey(null);
      saveLibraryControlsRef.current?.refreshIfLoaded();
      showGlobalToast('Campaign updated from another tab.', 'info');
    },
    onExternalClear: () => {
      resetWorkspaceForClear();
      resetTransientWorkspaceState();
      showGlobalToast('Saved data was cleared in another tab.', 'info');
    },
  });

  const handleKeepLocalTabState = useCallback(() => {
    void persistence.forceKeepLocal().then((saved) => {
      if (saved) showGlobalToast('Kept local edits as the latest saved version.');
    });
  }, [persistence, showGlobalToast]);

  const handleTrySampleClub = useCallback(async () => {
    if (loadingSampleClubRef.current) return;
    loadingSampleClubRef.current = true;
    setIsLoadingSampleClub(true);
    captureEvent('sample_club_load_started');
    const requestId = ++demoExitRequestIdRef.current;
    const importEpoch = getImportEpochRef.current?.() ?? 0;
    const isStaleRequest = () =>
      demoExitRequestIdRef.current !== requestId ||
      (getImportEpochRef.current?.() ?? 0) !== importEpoch;
    try {
      persistence.cancelPendingRestore();
      const { loadSampleClubFixture, campaignFromSampleClub } =
        await import('./data/sampleClubFixture');
      const fixture = await loadSampleClubFixture();
      if (isStaleRequest()) return;
      enterDemoMode(campaignFromSampleClub(fixture));
      captureEvent('sample_club_loaded', { player_count: fixture.players.length });
      updateImportedScoutingTargets([]);
      resetTransientWorkspaceState();
      clearStatusBanners();
      showGlobalToast(
        `Loaded sample club ${fixture.clubName} (${fixture.players.length} players) — Demo Mode active.`,
      );
    } catch (err) {
      if (isStaleRequest()) return;
      reportWorkflowFailure({
        scope: 'onboarding.sample_club',
        stage: 'load_fixture',
        error: err,
        event: { name: 'sample_club_load_failed' },
      });
      console.warn('Failed to load sample club fixture:', err);
      showGlobalToast('Could not load the sample club right now. Please try again.', 'error');
    } finally {
      loadingSampleClubRef.current = false;
      setIsLoadingSampleClub(false);
    }
  }, [
    clearStatusBanners,
    enterDemoMode,
    persistence,
    resetTransientWorkspaceState,
    showGlobalToast,
    updateImportedScoutingTargets,
  ]);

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

  useEffect(() => {
    if (!persistence.isColdStartHydrated) return;
    trackSectionView(activeUsageSection);
  }, [activeUsageSection, persistence.isColdStartHydrated]);

  const clearDemoModeWorkspace = useCallback(() => {
    const persistentStorage = resolvePersistentBrowserStorage();
    exitDemoMode();
    setTrackedTargets(loadTrackedScoutTargets(persistentStorage));
    updateImportedScoutingTargets(loadImportedScoutingTargets(persistentStorage));
    resetTransientWorkspaceState();
  }, [
    exitDemoMode,
    resetTransientWorkspaceState,
    setTrackedTargets,
    updateImportedScoutingTargets,
  ]);

  const handleExitDemoForRealImport = useCallback(() => {
    isDemoModeRef.current = false;
    captureEvent('sample_club_exited', { reason: 'real_import' });
    demoExitRequestIdRef.current += 1;
    persistence.cancelPendingRestore();
    clearDemoModeWorkspace();
    persistence.syncKnownRevision();
    persistence.resumeAutosave();
  }, [clearDemoModeWorkspace, persistence]);

  const handleExitDemoMode = useCallback(() => {
    captureEvent('sample_club_exited', { reason: 'manual' });
    const exitId = ++demoExitRequestIdRef.current;
    persistence.pauseAutosave();
    clearDemoModeWorkspace();
    setActiveSaveLibraryKey(null);
    clearStatusBanners();
    void persistence.loadLatestFromStorage({ fromDemoExit: true }).then((restored) => {
      if (demoExitRequestIdRef.current !== exitId) return;
      saveLibraryControlsRef.current?.refreshIfLoaded();
      showGlobalToast(
        restored
          ? 'Exited Demo Mode — restored your saved campaign.'
          : 'Exited Demo Mode — workspace reset to clean state.',
      );
    });
  }, [clearDemoModeWorkspace, clearStatusBanners, persistence, showGlobalToast]);

  const {
    applyDecodedSave,
    rollbackInterimSave,
    confirmPartialRecovery,
    resetImportBaseline,
    getImportEpoch,
  } = useFmSaveImport({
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
    setSnapshotHistoryRevision,
    setLatestJourneyReport,
    setHasUnreadJourneyDiff,
    onOpenJourneyDiff: handleOpenJourneyDiffFromToast,
    setBackgroundSyncStatus,
    onRecoveryPreviewChange: setRecoveryPreview,
    showGlobalToast,
    pauseAutosave: persistence.pauseAutosave,
    resumeAutosave: persistence.resumeAutosave,
    cancelPendingRestore: persistence.cancelPendingRestore,
    onActiveSaveLibraryKeyChange: (nextKey) => {
      setActiveSaveLibraryKey(nextKey);
      if (nextKey) saveLibraryControlsRef.current?.refreshIfLoaded();
    },
    journeyPromiseRef,
  });
  resetImportBaselineRef.current = resetImportBaseline;
  getImportEpochRef.current = getImportEpoch;

  const handleLoadLatestTabState = useCallback(() => {
    resetImportBaseline();
    void persistence.loadLatestFromStorage().then((loaded) => {
      if (loaded) {
        resetTransientWorkspaceState();
        setBackgroundSyncStatus(null);
        setActiveSaveLibraryKey(null);
        saveLibraryControlsRef.current?.refreshIfLoaded();
        showGlobalToast('Loaded latest changes from your other tab.', 'info');
      }
    });
  }, [persistence, resetImportBaseline, resetTransientWorkspaceState, showGlobalToast]);

  const handleRetryPartialRecovery = () => {
    const file = recoveryPreview?.file ?? null;
    captureEvent('partial_recovery_resolved', { outcome: 'retried' });
    setMobileHomeOpen(false);
    selectTab('sync', 'analyst');
    if (file) {
      pendingQuickPickRetryRef.current = false;
      setExternalFmFileRequest({
        file,
        entryPoint: 'partial_recovery_retry',
        fastSyncOverride: false,
        forceRefresh: true,
        isRetry: true,
      });
    } else {
      pendingQuickPickRetryRef.current = true;
      quickFmFileInputRef.current?.click();
    }
  };

  const { summary, hasManualMatches, clubName, managerName } = useCampaignSummaries({
    players,
    matches,
    saveDate,
    hydratedFmSave,
    importedClubName,
  });

  const [exportCurrencySymbol, setExportCurrencySymbol] = useState<CurrencySymbol | null>(null);

  const currencySymbol = useMemo(
    () =>
      resolveCurrencySymbol(
        hydratedFmSave?.balanceLabel,
        hydratedFmSave?.wageComplianceLabel,
        balance,
        wageSpend,
        exportCurrencySymbol,
      ),
    [
      hydratedFmSave?.balanceLabel,
      hydratedFmSave?.wageComplianceLabel,
      balance,
      wageSpend,
      exportCurrencySymbol,
    ],
  );

  const exportMetadataState = {
    clubName: importedClubName,
    saveDate,
    wageSpend,
    currencySymbol: exportCurrencySymbol,
  };
  const exportMetadataStateRef = useRef(exportMetadataState);
  exportMetadataStateRef.current = exportMetadataState;

  const handleApplyExportMetadata = useCallback(
    (meta: {
      clubName: string | null;
      detectedDate: string | null;
      weeklyWageTotal: number | null;
      currencySymbol?: CurrencySymbol | null;
    }): (() => void) => {
      const previous = { ...exportMetadataStateRef.current };
      let nextClubName = previous.clubName;
      if (meta.clubName) {
        nextClubName = meta.clubName;
        setClubName(meta.clubName);
      } else if (!hydratedFmSave || isDemoMode) {
        nextClubName = isDemoMode ? 'Imported Squad' : previous.clubName || 'Imported Squad';
        setClubName((prev) => (isDemoMode ? 'Imported Squad' : prev || 'Imported Squad'));
      }
      const trimmedDate = typeof meta.detectedDate === 'string' ? meta.detectedDate.trim() : '';
      const resolveDate = (prev: string) =>
        trimmedDate || (!prev || prev === EMPTY_CLUB_META.saveDate ? 'View Export' : prev);
      const nextSaveDate = resolveDate(previous.saveDate);
      setSaveDate(resolveDate);

      const nextExportCurrency = meta.currencySymbol ?? previous.currencySymbol;
      if (nextExportCurrency !== previous.currencySymbol) {
        setExportCurrencySymbol(nextExportCurrency);
      }
      const effectiveCurrency = meta.currencySymbol ?? currencySymbol;
      const nextWageSpend =
        meta.weeklyWageTotal !== null && meta.weeklyWageTotal > 0
          ? formatWeeklyWage(meta.weeklyWageTotal, effectiveCurrency)
          : previous.wageSpend;
      if (nextWageSpend !== previous.wageSpend) setWageSpend(nextWageSpend);
      exportMetadataStateRef.current = {
        clubName: nextClubName,
        saveDate: nextSaveDate,
        wageSpend: nextWageSpend,
        currencySymbol: nextExportCurrency,
      };
      return () => {
        exportMetadataStateRef.current = previous;
        setClubName(previous.clubName);
        setSaveDate(previous.saveDate);
        setWageSpend(previous.wageSpend);
        setExportCurrencySymbol(previous.currencySymbol);
      };
    },
    [currencySymbol, hydratedFmSave, isDemoMode, setClubName, setSaveDate, setWageSpend],
  );

  const {
    confirmResetPending,
    isClearing,
    requestClear,
    confirmClear,
    cancelClear,
    resetStatusMessage,
  } = useClearAllData({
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
    importBackupFile,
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
        showGlobalToast(
          getBackupImportErrorMessage(result.error ?? 'storage_write_failed'),
          'error',
        );
        return;
      }

      if (isDemoMode || isDemoModeRef.current) {
        isDemoModeRef.current = false;
        captureEvent('sample_club_exited', { reason: 'real_import' });
      }
      captureEvent('campaign_backup_restored', {
        player_count: result.state.players.length,
      });
      closeAll();
      restoreBackup(result.state, result.trackedScoutTargets);
      updateImportedScoutingTargets(result.companionStores?.importedScoutingTargets ?? []);
      setActiveSaveLibraryKey(null);
      saveLibraryControlsRef.current?.refreshIfLoaded();
      resetTransientWorkspaceState();
      setIsRestoredFromMemory(true);
      setStorageWarningOpen(false);
      resetImportBaseline();
      const restoredImportEpoch = getImportEpoch();

      if (result.saveHistory.length >= 2) {
        const restoredHistory = result.saveHistory;
        const restoredMatches = result.state.matches;
        void Promise.all([saveJourneyTimelineLoader.load(), saveCacheLoader.load()])
          .then(([{ selectJourneyPair }, { buildDeepJourneyReport }]) => {
            if (getImportEpoch() !== restoredImportEpoch || isDemoModeRef.current) return;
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
          })
          .catch(() => {
            // Non-fatal if journey diff chunks fail to load offline
          });
      }

      persistence.syncKnownRevision(result.committedRevision);
      showGlobalToast(`Restored campaign snapshot (${result.state.players.length} players)`);
    },
    onImportFailed: (reason) => {
      if (reason === 'storage_write_failed') {
        setStorageWarningOpen(true);
      }
      emitFeedback({ text: getBackupImportErrorMessage(reason), tone: 'error' });
    },
  });
  overlaysOpenRef.current = anyOverlayOpen || Boolean(pendingRestore) || confirmResetPending;
  const handleExportBackup = useCallback(() => {
    trackFeatureOpen('backup_export');
    exportBackup();
  }, [exportBackup]);
  const handleExportBackupBeforeRestore = useCallback(() => {
    trackFeatureOpen('backup_export');
    void exportBackup({ allowPersistedInDemo: true });
  }, [exportBackup]);

  const handleImportBackup = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      if (event.target.files?.[0]) trackFeatureOpen('backup_restore');
      importBackup(event);
    },
    [importBackup],
  );

  const handleImportBackupFile = useCallback(
    (file: File) => {
      trackFeatureOpen('backup_restore');
      importBackupFile(file);
    },
    [importBackupFile],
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
      captureEvent('match_log_match_deleted', { remaining_count: next.length });
      feedback.undo(`Deleted match vs ${removed.opponent}`, () => {
        const matchCount = restoreMatchAtIndex(matchesRef.current, removed, index).length;
        setMatches((prev) => restoreMatchAtIndex(prev, removed, index));
        captureEvent('match_log_match_restored', { match_count: matchCount });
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
      const isPartialRetry = pendingQuickPickRetryRef.current;
      const pendingEntryPoint = pendingQuickPickEntryPointRef.current;
      pendingQuickPickRetryRef.current = false;
      pendingQuickPickEntryPointRef.current = null;
      setExternalFmFileRequest(
        isPartialRetry
          ? {
              file: picked,
              entryPoint: 'partial_recovery_retry',
              fastSyncOverride: false,
              forceRefresh: true,
              isRetry: true,
            }
          : {
              file: picked,
              entryPoint: pendingEntryPoint ?? 'quick_sync',
            },
      );
    },
    [selectTab, setMobileHomeOpen],
  );

  const handleMobileQuickSyncClick = useCallback(
    (entryPoint?: ImportEntryPoint | React.MouseEvent) => {
      if (getBackgroundSyncStatus()) {
        setMobileHomeOpen(false);
        selectTab('sync', 'analyst');
        return;
      }
      pendingQuickPickRetryRef.current = false;
      pendingQuickPickEntryPointRef.current =
        typeof entryPoint === 'string' ? entryPoint : 'quick_sync';
      quickFmFileInputRef.current?.click();
    },
    [selectTab, setMobileHomeOpen],
  );

  const handleDemoBannerImport = useCallback(() => {
    handleMobileQuickSyncClick('demo_banner');
  }, [handleMobileQuickSyncClick]);

  const handleSaveLibraryImportNewSave = useCallback(() => {
    handleMobileQuickSyncClick('save_library');
  }, [handleMobileQuickSyncClick]);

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

  const recruitmentDossier = useRecruitmentDossierState({
    storage: sessionStorage,
    isDemoMode,
    sessionResetNonce: snapshotResetNonce,
  });

  const workspaceClubKey = useMemo(
    () => resolveClubKey(clubName, hydratedFmSave?.decodedPayload?.meta?.clubUid ?? null),
    [clubName, hydratedFmSave?.decodedPayload?.meta?.clubUid],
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
      const persistentStorage = resolvePersistentBrowserStorage();
      const wasDemoMode = isDemoMode || isDemoModeRef.current;
      let demoExitId: number | null = null;
      if (wasDemoMode) {
        isDemoModeRef.current = false;
        captureEvent('sample_club_exited', { reason: 'real_import' });
        demoExitId = ++demoExitRequestIdRef.current;
        persistence.pauseAutosave();
        clearDemoModeWorkspace();
        setActiveSaveLibraryKey(null);
        clearStatusBanners();
      }
      const merged = [
        ...(wasDemoMode
          ? loadImportedScoutingTargets(persistentStorage)
          : importedScoutingTargetsRef.current),
      ];
      const byName = new Map(
        merged.map((target, index) => [target.name.trim().toLowerCase(), index]),
      );
      for (const next of incoming) {
        const key = next.name.trim().toLowerCase();
        if (!key) continue;
        const existingIdx = byName.get(key);
        if (existingIdx === undefined) {
          byName.set(key, merged.length);
          merged.push(next);
        } else {
          const cur = merged[existingIdx];
          const updated: RecruitmentTarget = {
            ...cur,
            nationality: next.nationality || cur.nationality,
            primaryPosition:
              next.primaryPosition && next.primaryPosition !== 'UTL'
                ? next.primaryPosition
                : cur.primaryPosition,
            secondaryPositions: next.secondaryPositions?.length
              ? next.secondaryPositions
              : cur.secondaryPositions,
            transferValueState:
              next.transferValue != null ? next.transferValueState : cur.transferValueState,
            isFreeAgent: next.isFreeAgent || cur.isFreeAgent,
            contractExpiryMonths:
              next.contractExpiryMonths > 0 ? next.contractExpiryMonths : cur.contractExpiryMonths,
            demandedWageEur: next.demandedWageEur > 0 ? next.demandedWageEur : cur.demandedWageEur,
            attributes: { ...cur.attributes, ...next.attributes },
          };
          for (const k of [
            'age',
            'currentClub',
            'personality',
            'currentWagePw',
            'transferValue',
            'expires',
          ] as const) {
            if (next[k] != null) (updated as unknown as Record<string, unknown>)[k] = next[k];
          }
          merged[existingIdx] = updated;
        }
      }
      const writeResult = saveImportedScoutingTargets(merged, persistentStorage);
      updateImportedScoutingTargets(merged);
      if (!writeResult.ok) {
        emitStorageQuotaWarning({
          storeKey: FM27_IMPORTED_SCOUTING_TARGETS_KEY,
          featureLabel: 'Imported scouting targets',
          quotaExceeded: writeResult.quotaExceeded,
        });
      }
      if (demoExitId !== null) {
        const exitId = demoExitId;
        void persistence.loadLatestFromStorage({ fromDemoExit: true }).then((restored) => {
          if (demoExitRequestIdRef.current !== exitId) return;
          saveLibraryControlsRef.current?.refreshIfLoaded();
          if (restored) {
            showGlobalToast('Exited Demo Mode — restored your saved campaign.');
          }
        });
      }
      return writeResult;
    },
    [
      clearDemoModeWorkspace,
      clearStatusBanners,
      isDemoMode,
      persistence,
      showGlobalToast,
      updateImportedScoutingTargets,
    ],
  );

  const { bulkMergePlayers, applyPlayerUpdates } = useSquadDeltaUpdates({
    players,
    setPlayers,
    isDemoMode,
    onExitDemoForRealImport: handleExitDemoForRealImport,
  });
  const handleBulkMergePlayers = bulkMergePlayers;
  const handleApplyPlayerUpdates = applyPlayerUpdates;

  const handleToggleMenu = useCallback(() => setShowMoreSheet((prev) => !prev), [setShowMoreSheet]);
  const handleOpenSearch = useCallback(
    () => handleSetCommandPaletteOpen(true),
    [handleSetCommandPaletteOpen],
  );
  const handleOpenKnowledgeBaseHeader = useCallback(
    () => handleSetKnowledgeBaseOpen(true),
    [handleSetKnowledgeBaseOpen],
  );
  const handleOpenShare = useCallback(() => openTrackedShare('squad'), [openTrackedShare]);
  const handleDismissStorageWarning = useCallback(() => setStorageWarningOpen(false), []);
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
  const handleDictionaryChanged = useCallback(() => setDictionaryVersion((v) => v + 1), []);

  const saveLibrary = useSaveLibrary({
    clubName,
    saveDate,
    isDemoMode,
    setShowSaveLibrary,
    applyDecodedSave,
    pauseAutosave: persistence.pauseAutosave,
    cancelPendingRestore: persistence.cancelPendingRestore,
    resumeAutosave: persistence.resumeAutosave,
    syncKnownRevision: persistence.syncKnownRevision,
    resetWorkspaceForClear,
    resetTransientWorkspaceState,
    onImportNewSaveRequested: handleSaveLibraryImportNewSave,
    activeKey: activeSaveLibraryKey,
    setActiveKey: setActiveSaveLibraryKey,
    getImportEpoch,
    showGlobalToast,
  });
  saveLibraryControlsRef.current = {
    refreshIfLoaded: saveLibrary.refreshIfLoaded,
    clearEntries: saveLibrary.clearEntries,
  };

  const isPwaBusy =
    workspaceBusy ||
    isBackgroundSyncActive ||
    isClearing ||
    isExporting ||
    isImporting ||
    Boolean(saveLibrary.busyKey);
  const pwa = usePwaLifecycle({ isBusy: isPwaBusy });
  pwaIsInstalledRef.current = pwa.isInstalled;

  // Switch straight to Hub Analyst when a .fm save is opened via PWA file_handlers
  useEffect(() => {
    if (pwa.launchedFmFile) {
      setMobileHomeOpen(false);
      selectTab('sync', 'analyst');
    }
  }, [pwa.launchedFmFile, selectTab, setMobileHomeOpen]);

  const handlePromptInstall = useCallback(() => {
    void pwa.promptInstall().then((outcome) => {
      if (outcome === 'accepted') {
        showGlobalToast('FM27 Hub installed to your home screen.');
      }
    });
  }, [pwa, showGlobalToast]);

  const handleCheckForUpdate = useCallback(() => {
    void Promise.all([pwa.checkForUpdate(), import('./utils/pwaUpdateCheck')]).then(
      ([outcome, { formatManualUpdateCheckToast }]) => {
        showGlobalToast(formatManualUpdateCheckToast(outcome));
      },
    );
  }, [pwa, showGlobalToast]);

  const handleClearExternalFmFile = useCallback(() => {
    if (externalFmFileRequest) {
      setExternalFmFileRequest(null);
    } else {
      pwa.clearLaunchedFmFile();
    }
  }, [externalFmFileRequest, pwa]);

  const visibleRecoveryPreview = isBackgroundSyncActive ? null : recoveryPreview;
  const hasHeaderData = players.length > 0 || recruitmentCases.length > 0;
  const hasLoadedSave = Boolean(hydratedFmSave || players.length > 0);
  const [hasLocalData, setHasLocalData] = useState(false);

  useEffect(() => {
    if (isDemoMode || !pwa.isOnline) return;
    let cancel: (() => void) | undefined;
    let disposed = false;
    void import('./utils/offlineWorkspaceWarmup')
      .then(({ scheduleOfflineWorkspaceWarmup }) => {
        if (disposed) return;
        cancel = scheduleOfflineWorkspaceWarmup({
          hasLoadedSave,
          onLine: pwa.isOnline,
        });
      })
      .catch(() => {});
    return () => {
      disposed = true;
      cancel?.();
    };
  }, [hasLoadedSave, isDemoMode, pwa.isOnline]);

  useEffect(() => {
    if (isDemoMode) {
      setHasLocalData(false);
      return;
    }
    let cancelled = false;
    void import('./utils/mobileNavHelpers')
      .then(({ readLocalCacheDiagnostics }) => readLocalCacheDiagnostics({ isDemoMode }))
      .then((diag) => {
        if (cancelled) return;
        setHasLocalData(
          diag.cacheStats.cachedSavesCount > 0 || diag.cacheStats.snapshotPointsCount > 0,
        );
      })
      .catch(() => {
        if (!cancelled) {
          setHasLocalData(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    isDemoMode,
    hasHeaderData,
    snapshotResetNonce,
    snapshotHistoryRevision,
    saveLibrary.entries.length,
    saveLibrary.syncRevision,
  ]);

  return (
    <PersistenceResetControlProvider
      pauseAutosave={persistence.pauseAutosave}
      cancelPendingRestore={persistence.cancelPendingRestore}
    >
      <CurrencyProvider currencySymbol={currencySymbol}>
        <WorkspaceSessionProvider
          isDemoMode={isDemoMode}
          clubKey={workspaceClubKey}
          sessionResetNonce={snapshotResetNonce}
          storage={sessionStorage}
        >
          <RecruitmentDossierProvider value={recruitmentDossier}>
            <CompareTrayProvider>
              <div className="min-h-[100dvh] bg-slate-950 text-slate-100 flex flex-col">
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
                  hasLocalData={hasLocalData}
                  isDemoMode={isDemoMode}
                  isMenuOpen={showMoreSheet}
                  isSaveLibraryOpen={showSaveLibrary}
                  isExportingBackup={isExporting}
                  isImportingBackup={isImporting}
                  isClearingMemory={isClearing}
                  usageSignalsEnabled={usageSignalsEnabled}
                  developerDiagnosticsEnabled={developerDiagnosticsEnabled}
                  saveDate={saveDate}
                  isOnline={pwa.isOnline}
                  isRestoredFromMemory={isRestoredFromMemory}
                  canPromptInstall={pwa.canPromptInstall}
                  isInstalled={pwa.isInstalled}
                  updateAvailable={pwa.updateAvailable}
                  isUpdateDeferred={pwa.isUpdateDeferred}
                  isCheckingForUpdate={pwa.isCheckingForUpdate}
                  quickFmInputRef={quickFmFileInputRef}
                  backupInputRef={backupFileInputRef}
                  onSelectTab={handleSelectTab}
                  onOpenHome={handleOpenMobileHome}
                  onOpenMobileSection={handleOpenMobileSection}
                  onOpenSaveLibrary={saveLibrary.openDrawer}
                  onToggleMenu={handleToggleMenu}
                  onToggleUsageSignals={handleToggleUsageSignals}
                  onToggleDeveloperDiagnostics={handleToggleDeveloperDiagnostics}
                  onQuickSync={handleMobileQuickSyncClick}
                  onImportOwnSave={handleDemoBannerImport}
                  onQuickFmPicked={handleQuickFmFilePicked}
                  onImportBackup={handleImportBackup}
                  onOpenSearch={handleOpenSearch}
                  onOpenKnowledgeBase={handleOpenKnowledgeBaseHeader}
                  onOpenShare={handleOpenShare}
                  onExportBackup={handleExportBackup}
                  onPromptInstall={handlePromptInstall}
                  onApplyUpdate={pwa.applyUpdate}
                  onCheckForUpdate={handleCheckForUpdate}
                  onResetMemory={requestClear}
                  onResetHubAccessToken={handleResetHubAccessToken}
                  onExitDemoMode={handleExitDemoMode}
                />

                {/* PWA Status Banners: Cross-Tab Conflict, Storage Warning, Offline Notice, Safe Update Prompt, Android/iOS Install */}
                {(!pwa.isOnline ||
                  storageWarningOpen ||
                  Boolean(crossTabConflict) ||
                  Boolean(visibleRecoveryPreview) ||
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
                      recoveryPreview={visibleRecoveryPreview}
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
                  summary={summary}
                  hasManualMatches={hasManualMatches}
                  isColdStartHydrated={isOnboardingHydrated}
                  isDemoMode={isDemoMode}
                  isLoadingSampleClub={isPendingSampleClubLoad}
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
                  customSetPieceRoutines={customSetPieceRoutines}
                  importedTrainingSchedule={importedTrainingSchedule}
                  applyToAnalystOnly={applyToAnalystOnly}
                  sandboxDraftChangeCount={sandboxDraftChangeCount}
                  tacticsSubTab={tacticsSubTab}
                  matchdayCompanionRequest={matchdayCompanionRequest}
                  onConsumeMatchdayCompanionRequest={handleConsumeMatchdayCompanionRequest}
                  recruitmentPanelRequest={recruitmentPanelRequest}
                  squadPanelRequest={squadPanelRequest}
                  matchesPanelRequest={matchesPanelRequest}
                  staffPanelRequest={staffPanelRequest}
                  dictionaryVersion={dictionaryVersion}
                  hubPanel={hubPanel}
                  latestJourneyReport={latestJourneyReport}
                  hasUnreadJourneyDiff={hasUnreadJourneyDiff}
                  snapshotResetNonce={snapshotResetNonce}
                  snapshotHistoryRevision={snapshotHistoryRevision}
                  onSnapshotHistoryMutated={handleSnapshotHistoryMutated}
                  fullSyncRecoveryNonce={fullSyncRecoveryNonce}
                  pendingAnalystPrompt={pendingAnalystPrompt}
                  pendingAnalystPromptSource={pendingAnalystPromptSource}
                  externalFmFile={externalFmFileRequest?.file ?? pwa.launchedFmFile}
                  externalFmFileEntryPoint={
                    externalFmFileRequest
                      ? externalFmFileRequest.entryPoint
                      : pwa.launchedFmFile
                        ? 'pwa_launch'
                        : undefined
                  }
                  externalFmFileOptions={externalFmFileRequest ?? undefined}
                  getLatestJourneyReportAsync={getLatestJourneyReportAsync}
                  onSelectTab={handleSelectTab}
                  onRequestFullSync={handleRequestFullSync}
                  onOpenHome={handleOpenMobileHome}
                  onOpenMobileSection={handleOpenMobileSection}
                  onQuickSync={handleMobileQuickSyncClick}
                  onTrySampleClub={handleTrySampleClub}
                  onExitDemoMode={handleExitDemoMode}
                  onOpenKnowledgeBase={handleOpenKnowledgeBase}
                  onOpenShare={handleOpenShare}
                  onPanelChange={handleHubPanelChange}
                  onJourneyReportChange={setLatestJourneyReport}
                  onUpdateSaveDate={setSaveDate}
                  onApplyExportMetadata={handleApplyExportMetadata}
                  onClearPendingPrompt={handleClearPendingPrompt}
                  onClearExternalFmFile={handleClearExternalFmFile}
                  onSelectPlayer={setSelectedPlayer}
                  onFindSimilar={setFindSimilarPlayer}
                  onOpenShortlistTarget={handleOpenShortlistTarget}
                  onSelectStaff={setSelectedStaff}
                  onBusyStateChange={setWorkspaceBusy}
                  onAddMatch={handleAddMatch}
                  onUpdateMatch={handleUpdateMatch}
                  onDeleteMatch={handleDeleteMatch}
                  onApplyPlayerUpdates={handleApplyPlayerUpdates}
                  onBulkMergePlayers={handleBulkMergePlayers}
                  onApplyDecodedFmSave={handleApplyDecodedFmSave}
                  onRollbackInterimSave={rollbackInterimSave}
                  getImportEpoch={getImportEpoch}
                  onBackgroundSyncStatusChange={handleBackgroundSyncStatusChange}
                  onChangeShape={setActiveShape}
                  onChangeCustomSlots={setCustomSlots}
                  onSelectSavedTacticIndex={setSelectedSavedTacticIndex}
                  onSelectTacticPreset={selectTacticPreset}
                  onRenameTacticPreset={renameTacticPreset}
                  onDuplicateTacticPreset={duplicateTacticPreset}
                  onUpdateTacticPresetInstructions={updateTacticPresetInstructions}
                  onOpenShareTactics={handleOpenShareTactics}
                  onChangeCustomSetPieceRoutines={setCustomSetPieceRoutines}
                  onChangeImportedTrainingSchedule={setImportedTrainingSchedule}
                  onChangeApplyToAnalystOnly={setApplyToAnalystOnly}
                  onCommitSandboxDraft={commitSandboxDraft}
                  onDiscardSandboxDraft={discardSandboxDraft}
                  onSubTabChange={handleTacticsSubTabChange}
                  onRecruitmentViewChange={changeRecruitmentSubTab}
                  onSquadViewChange={changeSquadSubTab}
                  onMatchesViewChange={changeMatchesSubTab}
                  onStaffViewChange={changeStaffSubTab}
                  onAskAnalystPrompt={handleAskAnalystPrompt}
                  developerDiagnosticsEnabled={developerDiagnosticsEnabled}
                  onOpenCalibrationLab={handleOpenCalibrationLab}
                  onToggleTrackTarget={handleToggleTrackTarget}
                  onSetTargetsTrackedBulk={handleSetTargetsTrackedBulk}
                  onImportScoutingTargets={handleImportScoutingTargets}
                  onImportBackupFile={handleImportBackupFile}
                  onAddCase={recruitment.addCase}
                  onUpdateCase={recruitment.updateCase}
                  onDeleteCase={recruitment.deleteCase}
                  onCreateShortlist={recruitment.createShortlist}
                  onDeleteShortlist={recruitment.deleteShortlist}
                  onAddToShortlist={recruitment.addPlayerToShortlist}
                  onAddPlayersToShortlist={recruitment.addPlayersToShortlist}
                  onRemoveFromShortlist={recruitment.removePlayerFromShortlist}
                  onRemovePlayersFromShortlist={recruitment.removePlayersFromShortlist}
                />

                <footer className="hidden desktop-shell:flex px-6 pt-4 pb-[calc(1rem+var(--bottom-dock-offset,0px))] border-t border-slate-800 text-xs text-slate-400 flex-row items-center justify-between gap-2">
                  <span>
                    FM27 Command Hub · Football Manager 27 ({VERIFIED_FM27_PATCH_LABEL} Verified
                    Knowledge Base)
                  </span>
                  <span>Dual-Phase IP/OOP Tactics · Live .fm Save Analytics</span>
                </footer>

                <FeedbackToastHost />

                <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
                  {resetStatusMessage}
                </div>

                {(anyOverlayOpen || confirmResetPending || Boolean(pendingRestore)) && (
                  <OverlayBoundary
                    scopeLabel="Overlay"
                    onClose={() => {
                      closeAll();
                      if (confirmResetPending) cancelClear();
                      if (pendingRestore) cancelPendingRestore();
                      if (showHubAccessModal) handleCancelHubAccessModal();
                    }}
                  >
                    <AppOverlays
                      activeTab={activeTab}
                      mobileHomeOpen={mobileHomeOpen}
                      hubPanel={hubPanel}
                      showMoreSheet={showMoreSheet}
                      showShareModal={showShareModal}
                      shareModalInitialKind={shareModalInitialKind}
                      showKnowledgeBase={showKnowledgeBase}
                      knowledgeBaseQuery={knowledgeBaseQuery}
                      showCommandPalette={showCommandPalette}
                      showSaveLibrary={showSaveLibrary}
                      saveLibraryEntries={saveLibrary.entries}
                      saveLibraryLoading={saveLibrary.loading}
                      saveLibraryLoadError={saveLibrary.loadError}
                      saveLibraryBusyKey={saveLibrary.busyKey}
                      activeSaveLibraryKey={saveLibrary.activeKey}
                      onSetSaveLibraryOpen={saveLibrary.setOpen}
                      onRetrySaveLibrary={saveLibrary.refreshLibrary}
                      onOpenSaveLibraryEntry={saveLibrary.openEntry}
                      onDeleteSaveLibraryEntry={saveLibrary.deleteEntry}
                      onImportNewSave={saveLibrary.importNewSave}
                      onExitDemoMode={handleExitDemoMode}
                      calibrationLabOpen={calibrationLabOpen}
                      calibrationLabTab={calibrationLabTab}
                      selectedPlayer={selectedPlayer}
                      selectedStaff={selectedStaff}
                      selectedStaffList={selectedStaffList}
                      onOpenShortlistTarget={handleOpenShortlistTarget}
                      onFindSimilar={setFindSimilarPlayer}
                      findSimilarPlayer={findSimilarPlayer}
                      onCloseFindSimilar={handleCloseFindSimilar}
                      similarCandidates={overlayCandidateTargets}
                      selectedShortlistTarget={selectedShortlistTarget}
                      onCloseShortlistTarget={handleCloseShortlistTarget}
                      compareReplacement={compareReplacement}
                      onCompareReplacement={handleCompareReplacement}
                      onCloseCompareReplacement={handleCloseCompareReplacement}
                      onToggleTrackTarget={handleToggleTrackTarget}
                      confirmResetPending={confirmResetPending}
                      isClearingMemory={isClearing}
                      resetStatusMessage=""
                      onConfirmClearMemory={confirmClear}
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
                      hasBackupableData={
                        !isDemoMode && (players.length > 0 || recruitmentCases.length > 0)
                      }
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
                      onOpenCalibrationLab={handleOpenCalibrationLab}
                      onSetSelectedPlayer={setSelectedPlayer}
                      onSetSelectedStaff={setSelectedStaff}
                      onSelectTab={handleSelectTab}
                      onOpenMatchdayCompanion={handleOpenMatchdayCompanion}
                      onRequestFullSync={handleRequestFullSync}
                      onAskAnalyst={handleAskAnalystPrompt}
                      onOpenMobileHome={handleOpenMobileHome}
                      onOpenMobileSection={handleOpenMobileSection}
                      onExportBackup={handleExportBackup}
                      onExportPersistedBackup={handleExportBackupBeforeRestore}
                      onRequestRestore={handleRequestRestore}
                      isExportingBackup={isExporting}
                      isImportingBackup={isImporting}
                      pendingBackupRestore={pendingRestore}
                      onConfirmBackupRestore={confirmPendingRestore}
                      onCancelBackupRestore={cancelPendingRestore}
                      showHubAccessModal={showHubAccessModal}
                      hubAccessModalRejected={hubAccessModalRejected}
                      onSubmitHubAccessToken={resolveHubAccessModal}
                      onCancelHubAccessModal={handleCancelHubAccessModal}
                      onResetHubAccessToken={handleResetHubAccessToken}
                      onClearMemory={requestClear}
                      onToast={showGlobalToast}
                      onTrackPlayer={recruitment.trackPlayer}
                      onToggleTrack={handleToggleTrackPlayerFromModal}
                      onAddToShortlist={recruitment.addPlayerToShortlist}
                      onOpenRecentView={handleOpenRecentView}
                      onChangeShape={setActiveShape}
                      onDictionaryChanged={handleDictionaryChanged}
                    />
                  </OverlayBoundary>
                )}
              </div>
            </CompareTrayProvider>
          </RecruitmentDossierProvider>
        </WorkspaceSessionProvider>
      </CurrencyProvider>
    </PersistenceResetControlProvider>
  );
}

export default CommandHubApp;
