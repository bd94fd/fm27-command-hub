/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The tab workspace under the app chrome: the section container, the executive
 * strip and one lazy view per section. App.tsx owns state and routing and passes
 * everything down; nothing here reaches back into it.
 */

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { createRetryableLazy } from '../../utils/lazyModuleCache';
import {
  mapSolvedSlotToBucketCode,
  type ShortlistDrilldownState,
} from '../recruitment/recruitmentTypes';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';
import { AppErrorBoundary } from '../AppErrorBoundary';
import { TabWorkspaceSkeleton } from '../WorkspaceSkeletons';
import { BackgroundSyncPill } from './BackgroundSyncPill';
import { ClubBaselineStrip } from './ClubBaselineStrip';
import { MobileSectionBanner } from '../mobile/MobileSectionBanner';
import type { ActiveTab } from '../../hooks/useAppNavigation';
import type {
  HubPanel,
  MatchesFocusTarget,
  MatchesPanel,
  RecruitmentPanel,
  SelectTabHandler,
  SquadPanel,
  StaffPanel,
  TacticsPanel,
} from '../../utils/navigationUrl';
import type {
  DecisionsFocusSection,
  FinancesFocusSection,
  ManagerActionRadarFocusSection,
  SectionFocusNavigateHandler,
  SectionFocusRequest,
} from '../../utils/managerActionRadar';
import type { AnalystPromptSourceValue } from '../../utils/telemetry';
import type { ExternalFmFileOptions } from '../../hooks/useFmFileIngest';
import type { HydratedSaveState } from '../../utils/fmSaveHydrator';
import type { FormationPresetKey, SolvedSlot } from '../../utils/bestXiSolver';
import type {
  ClubGovernanceState,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
} from '../../types/fmSave';
import type {
  CustomSetPieceRoutinesByCategory,
  MatchLogEntry,
  PlayerRecord,
  RecruitmentCase,
  ShortlistRecord,
  StaffRecord,
} from '../../types/fm27';
import type {
  CustomTacticPreset,
  PersistedCustomSlot,
  PersistedCustomSlotsByShape,
  PersistedImportedTrainingSchedule,
  PresetTeamInstructions,
} from '../../services/fmStorage';
import type { DeepJourneyReport } from '../../services/saveCache';
import { computeCompetitiveSummary } from '../../utils/competitiveSummary';
import { resolveImportCoverage } from '../../utils/sectionLabels';
import { MISSING_VALUE } from '../../utils/formatting';
import type { ClubFinancialInput, ClubLeagueContextInput } from '../../utils/transferAudit';
import {
  getActivePlaybookMeta,
  readPersonalPlaybookStore,
  subscribePersonalPlaybookUpdates,
} from '../../utils/personalPlaybookMeta';
import { useWorkspaceSession } from '../../context/WorkspaceSessionContext';
import { mergeRecruitmentTargets } from '../../utils/recruitmentTargetMerge';

export { mergeRecruitmentTargets };

const EMPTY_ARRAY: never[] = Object.freeze([]) as unknown as never[];

const MobileClubHome = createRetryableLazy(
  () => import('./MobileClubHome').then((m) => ({ default: m.MobileClubHome })),
  'AppMainContent:MobileClubHome',
);
const AutoSyncWorkspace = createRetryableLazy(
  () => import('../AutoSyncWorkspace').then((m) => ({ default: m.AutoSyncWorkspace })),
  'AppMainContent:AutoSyncWorkspace',
);
const TacticalWarRoom = createRetryableLazy(
  () => import('../TacticalWarRoom').then((m) => ({ default: m.TacticalWarRoom })),
  'AppMainContent:TacticalWarRoom',
);
const SquadAnalyticsTable = createRetryableLazy(
  () => import('../SquadAnalyticsTable').then((m) => ({ default: m.SquadAnalyticsTable })),
  'AppMainContent:SquadAnalyticsTable',
);
const RecruitmentWorkspace = createRetryableLazy(
  () => import('../RecruitmentWorkspace').then((m) => ({ default: m.RecruitmentWorkspace })),
  'AppMainContent:RecruitmentWorkspace',
);
const StaffDirectory = createRetryableLazy(
  () => import('../StaffDirectory').then((m) => ({ default: m.StaffDirectory })),
  'AppMainContent:StaffDirectory',
);
const MatchLogArchive = createRetryableLazy(
  () => import('../MatchLogArchive').then((m) => ({ default: m.MatchLogArchive })),
  'AppMainContent:MatchLogArchive',
);

import type { SwipeDirection } from '../../utils/mobileSwipeNav';
import type { ImportEntryPoint } from '../../utils/activationFunnel';

export interface AppMainContentProps {
  mainRef?: React.RefObject<HTMLElement | null>;
  swipeTransition?: { direction: SwipeDirection; nonce: number } | null;
  activeTab: ActiveTab;
  mobileHomeOpen: boolean;
  isKeyboardOpen: boolean;
  hydratedFmSave: HydratedSaveState | null;
  liveGovernance: ClubGovernanceState | null;
  liveLastMatchTactic: LastMatchTacticBlueprint | null;
  clubName: string;
  managerName: string;
  saveDate: string;
  nextFixture: string;
  leagueStandingSub: string;
  balance: string;
  wageSpend: string;
  summary: ReturnType<typeof computeCompetitiveSummary>;
  hasManualMatches: boolean;
  isColdStartHydrated?: boolean;
  isDemoMode?: boolean;
  isLoadingSampleClub?: boolean;
  players: PlayerRecord[];
  staff: StaffRecord[];
  matches: MatchLogEntry[];
  recruitmentCases: RecruitmentCase[];
  shortlists: ShortlistRecord[];
  trackedTargets: RecruitmentTarget[];
  importedScoutingTargets?: RecruitmentTarget[];
  activeShape: FormationPresetKey;
  customSlots: PersistedCustomSlot[];
  customSlotsByShape?: PersistedCustomSlotsByShape;
  customTacticPresets?: CustomTacticPreset[];
  activeTacticPresetId?: string;
  selectedSavedTacticIndex?: number;
  customSetPieceRoutines?: CustomSetPieceRoutinesByCategory;
  importedTrainingSchedule?: PersistedImportedTrainingSchedule | null;
  applyToAnalystOnly: boolean;
  sandboxDraftChangeCount?: number;
  tacticsSubTab: TacticsPanel;
  matchdayCompanionRequest?: { requestId: number } | null;
  onConsumeMatchdayCompanionRequest?: (requestId: number) => void;
  recruitmentPanelRequest?: { view: RecruitmentPanel; requestId: number } | null;
  squadPanelRequest?: { view: SquadPanel; requestId: number } | null;
  matchesPanelRequest?: {
    view: MatchesPanel;
    requestId: number;
    focus?: MatchesFocusTarget;
  } | null;
  staffPanelRequest?: { view: StaffPanel; requestId: number } | null;
  dictionaryVersion: number;
  hubPanel: HubPanel;
  latestJourneyReport: DeepJourneyReport | null;
  hasUnreadJourneyDiff?: boolean;
  snapshotResetNonce: number;
  snapshotHistoryRevision?: number;
  onSnapshotHistoryMutated?: () => void;
  fullSyncRecoveryNonce?: number;
  pendingAnalystPrompt: string | null;
  pendingAnalystPromptSource?: AnalystPromptSourceValue | null;
  externalFmFile: File | null;
  externalFmFileEntryPoint?: ImportEntryPoint;
  externalFmFileOptions?: ExternalFmFileOptions;
  getLatestJourneyReportAsync: () => Promise<DeepJourneyReport | null>;
  onSelectTab: SelectTabHandler;
  onRequestFullSync?: () => void;
  onOpenHome: () => void;
  onOpenMobileSection: (tab: ActiveTab, hubPanel?: HubPanel) => void;
  onQuickSync: (entryPoint?: ImportEntryPoint) => void;
  onTrySampleClub?: () => void;
  onExitDemoMode?: () => void;
  onOpenKnowledgeBase: (topicQuery?: string) => void;
  onOpenShare: () => void;
  onPanelChange: (panel: HubPanel) => void;
  onJourneyReportChange: (report: DeepJourneyReport | null) => void;
  onUpdateSaveDate: (date: string) => void;
  onApplyExportMetadata?: ComponentProps<typeof AutoSyncWorkspace>['onApplyExportMetadata'];
  onClearPendingPrompt: () => void;
  onClearExternalFmFile: () => void;
  onSelectPlayer: (player: PlayerRecord | null) => void;
  onFindSimilar?: (player: PlayerRecord) => void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  onSelectStaff: (staff: StaffRecord | null, staffList?: readonly StaffRecord[]) => void;
  onBusyStateChange: ComponentProps<typeof AutoSyncWorkspace>['onBusyStateChange'];
  onAddMatch: ComponentProps<typeof AutoSyncWorkspace>['onAddMatch'];
  onUpdateMatch?: (updatedMatch: MatchLogEntry) => void;
  onDeleteMatch?: (matchId: string) => void;
  onApplyPlayerUpdates: ComponentProps<typeof AutoSyncWorkspace>['onApplyPlayerUpdates'];
  onBulkMergePlayers: ComponentProps<typeof AutoSyncWorkspace>['onBulkMergePlayers'];
  onApplyDecodedFmSave: ComponentProps<typeof AutoSyncWorkspace>['onApplyDecodedFmSave'];
  onRollbackInterimSave?: ComponentProps<typeof AutoSyncWorkspace>['onRollbackInterimSave'];
  getImportEpoch?: () => number;
  onBackgroundSyncStatusChange: ComponentProps<
    typeof AutoSyncWorkspace
  >['onBackgroundSyncStatusChange'];
  onChangeShape: (shape: FormationPresetKey) => void;
  onChangeCustomSlots: (slots: PersistedCustomSlot[]) => void;
  onSelectSavedTacticIndex?: (index: number) => void;
  onSelectTacticPreset?: (presetId: string) => void;
  onRenameTacticPreset?: (presetId: string, name: string) => void;
  onDuplicateTacticPreset?: (presetId: string) => void;
  onUpdateTacticPresetInstructions?: (
    presetId: string,
    update: { mentality?: string; teamInstructions?: PresetTeamInstructions },
  ) => void;
  onOpenShareTactics?: () => void;
  onChangeCustomSetPieceRoutines?: (next: CustomSetPieceRoutinesByCategory | undefined) => void;
  onChangeImportedTrainingSchedule?: (schedule: PersistedImportedTrainingSchedule | null) => void;
  onChangeApplyToAnalystOnly: (value: boolean) => void;
  onCommitSandboxDraft?: () => void;
  onDiscardSandboxDraft?: () => void;
  onSubTabChange: (tab: TacticsPanel) => void;
  onRecruitmentViewChange?: (panel: RecruitmentPanel) => void;
  onSquadViewChange?: (panel: SquadPanel) => void;
  onMatchesViewChange?: (panel: MatchesPanel) => void;
  onStaffViewChange?: (panel: StaffPanel) => void;
  onAskAnalystPrompt: (prompt: string, source?: AnalystPromptSourceValue) => void;
  developerDiagnosticsEnabled?: boolean;
  onOpenCalibrationLab: (tab?: 'roles' | 'instructions' | 'diff' | 'governance') => void;
  onToggleTrackTarget: ComponentProps<typeof RecruitmentWorkspace>['onToggleTrackTarget'];
  onSetTargetsTrackedBulk?: ComponentProps<typeof RecruitmentWorkspace>['onSetTargetsTrackedBulk'];
  onImportScoutingTargets?: ComponentProps<typeof RecruitmentWorkspace>['onImportScoutingTargets'];
  onImportBackupFile?: (file: File) => void;
  onAddCase: ComponentProps<typeof RecruitmentWorkspace>['onAddCase'];
  onUpdateCase: ComponentProps<typeof RecruitmentWorkspace>['onUpdateCase'];
  onDeleteCase: ComponentProps<typeof RecruitmentWorkspace>['onDeleteCase'];
  onCreateShortlist: ComponentProps<typeof RecruitmentWorkspace>['onCreateShortlist'];
  onDeleteShortlist: ComponentProps<typeof RecruitmentWorkspace>['onDeleteShortlist'];
  onAddToShortlist?: ComponentProps<typeof RecruitmentWorkspace>['onAddToShortlist'];
  onAddPlayersToShortlist?: ComponentProps<typeof RecruitmentWorkspace>['onAddPlayersToShortlist'];
  onRemoveFromShortlist: ComponentProps<typeof RecruitmentWorkspace>['onRemoveFromShortlist'];
  onRemovePlayersFromShortlist?: ComponentProps<
    typeof RecruitmentWorkspace
  >['onRemovePlayersFromShortlist'];
}

function AppMainContentInner(props: AppMainContentProps) {
  const isMobileViewport = useIsMobileViewport();
  const {
    mainRef,
    swipeTransition,
    activeTab,
    mobileHomeOpen,
    isKeyboardOpen,
    hydratedFmSave,
    liveGovernance,
    liveLastMatchTactic,
    clubName,
    managerName,
    saveDate,
    nextFixture,
    leagueStandingSub,
    balance,
    wageSpend,
    summary,
    hasManualMatches,
    isColdStartHydrated = true,
    isDemoMode = false,
    isLoadingSampleClub = false,
    players,
    staff,
    matches,
    recruitmentCases,
    shortlists,
    trackedTargets,
    importedScoutingTargets = EMPTY_ARRAY,
    activeShape,
    customSlots,
    customSlotsByShape,
    customTacticPresets,
    activeTacticPresetId,
    selectedSavedTacticIndex,
    customSetPieceRoutines,
    importedTrainingSchedule,
    applyToAnalystOnly,
    sandboxDraftChangeCount = 0,
    tacticsSubTab,
    matchdayCompanionRequest = null,
    onConsumeMatchdayCompanionRequest,
    recruitmentPanelRequest = null,
    squadPanelRequest = null,
    dictionaryVersion,
    hubPanel,
    latestJourneyReport,
    hasUnreadJourneyDiff = false,
    snapshotResetNonce,
    snapshotHistoryRevision = 0,
    onSnapshotHistoryMutated,
    fullSyncRecoveryNonce = 0,
    pendingAnalystPrompt,
    pendingAnalystPromptSource = null,
    externalFmFile,
    externalFmFileEntryPoint,
    externalFmFileOptions,
    getLatestJourneyReportAsync,
    onSelectTab,
    onRequestFullSync,
    onOpenHome,
    onOpenMobileSection,
    onQuickSync,
    onTrySampleClub,
    onExitDemoMode,
    onOpenKnowledgeBase,
    onOpenShare,
    onPanelChange,
    onJourneyReportChange,
    onUpdateSaveDate,
    onApplyExportMetadata,
    onClearPendingPrompt,
    onClearExternalFmFile,
    onSelectPlayer,
    onFindSimilar,
    onOpenShortlistTarget,
    onSelectStaff,
    onBusyStateChange,
    onAddMatch,
    onUpdateMatch,
    onDeleteMatch,
    onApplyPlayerUpdates,
    onBulkMergePlayers,
    onApplyDecodedFmSave,
    onRollbackInterimSave,
    getImportEpoch,
    onBackgroundSyncStatusChange,
    onChangeShape,
    onChangeCustomSlots,
    onSelectSavedTacticIndex,
    onSelectTacticPreset,
    onRenameTacticPreset,
    onDuplicateTacticPreset,
    onUpdateTacticPresetInstructions,
    onOpenShareTactics,
    onChangeCustomSetPieceRoutines,
    onChangeImportedTrainingSchedule,
    onChangeApplyToAnalystOnly,
    onCommitSandboxDraft,
    onDiscardSandboxDraft,
    onSubTabChange,
    onRecruitmentViewChange,
    onSquadViewChange,
    onAskAnalystPrompt,
    developerDiagnosticsEnabled = false,
    onOpenCalibrationLab,
    onToggleTrackTarget,
    onSetTargetsTrackedBulk,
    onImportScoutingTargets,
    onImportBackupFile,
    onAddCase,
    onUpdateCase,
    onDeleteCase,
    onCreateShortlist,
    onDeleteShortlist,
    onAddToShortlist,
    onAddPlayersToShortlist,
    onRemoveFromShortlist,
    onRemovePlayersFromShortlist,
  } = props;

  const importCoverage = resolveImportCoverage({
    hasHydratedFmSave: Boolean(hydratedFmSave),
    playerCount: players.length,
    isDemoMode,
  });
  const sampleClubAction = isDemoMode ? undefined : onTrySampleClub;

  const hasSave = Boolean(hydratedFmSave || players.length > 0);
  const needsSyncMount =
    activeTab === 'sync' || Boolean(pendingAnalystPrompt) || Boolean(externalFmFile);
  const [hasMountedSync, setHasMountedSync] = useState(needsSyncMount);
  if (needsSyncMount && !hasMountedSync) {
    setHasMountedSync(true);
  }
  const shouldMountSync = hasMountedSync || needsSyncMount;
  const gatedOpenCalibrationLab = developerDiagnosticsEnabled ? onOpenCalibrationLab : undefined;
  const drilldownReqIdRef = useRef(0);
  const [pendingShortlistDrilldown, setPendingShortlistDrilldown] = useState<{
    drilldown: ShortlistDrilldownState;
    resetNonce: number;
  } | null>(null);
  const sectionFocusReqIdRef = useRef(0);
  const [pendingSectionFocus, setPendingSectionFocus] = useState<{
    focus: SectionFocusRequest;
    resetNonce: number;
  } | null>(null);
  const [lastRecruitmentView, setLastRecruitmentView] = useState<RecruitmentPanel | null>(null);
  const handleRecruitmentViewChange = useCallback(
    (panel: RecruitmentPanel) => {
      setLastRecruitmentView(panel);
      onRecruitmentViewChange?.(panel);
    },
    [onRecruitmentViewChange],
  );
  const lastResetNonceRef = useRef(snapshotResetNonce);
  const consumedRecruitmentReqIdRef = useRef<number | null>(null);
  if (lastResetNonceRef.current !== snapshotResetNonce) {
    lastResetNonceRef.current = snapshotResetNonce;
    if (recruitmentPanelRequest && recruitmentPanelRequest.requestId > 0) {
      consumedRecruitmentReqIdRef.current = recruitmentPanelRequest.requestId;
    }
  }
  const effectiveRecruitmentPanelRequest =
    recruitmentPanelRequest &&
    recruitmentPanelRequest.requestId !== consumedRecruitmentReqIdRef.current
      ? recruitmentPanelRequest
      : null;
  const lastSeenRecruitmentReqIdRef = useRef<number>(
    effectiveRecruitmentPanelRequest?.requestId ?? 0,
  );
  let clearedDrilldownForPanelRequest = false;
  if (
    effectiveRecruitmentPanelRequest &&
    effectiveRecruitmentPanelRequest.requestId > 0 &&
    effectiveRecruitmentPanelRequest.requestId !== lastSeenRecruitmentReqIdRef.current
  ) {
    lastSeenRecruitmentReqIdRef.current = effectiveRecruitmentPanelRequest.requestId;
    if (effectiveRecruitmentPanelRequest.view !== 'shortlist' && pendingShortlistDrilldown) {
      clearedDrilldownForPanelRequest = true;
      setPendingShortlistDrilldown(null);
    }
  }
  const effectiveShortlistDrilldown =
    !clearedDrilldownForPanelRequest &&
    pendingShortlistDrilldown &&
    pendingShortlistDrilldown.resetNonce === snapshotResetNonce
      ? pendingShortlistDrilldown.drilldown
      : null;
  const effectiveFocus =
    pendingSectionFocus?.resetNonce === snapshotResetNonce ? pendingSectionFocus.focus : null;
  const effectiveFinancesFocus = effectiveFocus?.section.startsWith('promises_')
    ? (effectiveFocus as SectionFocusRequest<FinancesFocusSection>)
    : null;
  const effectiveDecisionsFocus = effectiveFocus?.section.startsWith('decisions_')
    ? (effectiveFocus as SectionFocusRequest<DecisionsFocusSection>)
    : null;
  const handleRequestSectionFocus = useCallback(
    (section: ManagerActionRadarFocusSection | null) =>
      setPendingSectionFocus(
        section
          ? {
              focus: { section, requestId: ++sectionFocusReqIdRef.current },
              resetNonce: snapshotResetNonce,
            }
          : null,
      ),
    [snapshotResetNonce],
  );
  const handleConsumeSectionFocus = useCallback((requestId: number) => {
    setPendingSectionFocus((prev) => (prev?.focus.requestId === requestId ? null : prev));
  }, []);
  const handleConsumeShortlistDrilldown = useCallback((requestId: number) => {
    setPendingShortlistDrilldown((prev) => (prev?.drilldown.requestId === requestId ? null : prev));
  }, []);
  const handleActionRadarNavigate = useCallback<SectionFocusNavigateHandler>(
    (target, focusSection) => {
      handleRequestSectionFocus(focusSection ?? null);
      onSelectTab(target);
    },
    [handleRequestSectionFocus, onSelectTab],
  );
  const handleOpenFullShortlistForSlot = useCallback(
    (slot: SolvedSlot) => {
      drilldownReqIdRef.current += 1;
      setPendingShortlistDrilldown({
        drilldown: {
          tier: 'ALL',
          position: mapSolvedSlotToBucketCode(slot),
          ipRole: slot.ipRole,
          oopRole: slot.oopRole,
          slotLabel: slot.label,
          requestId: drilldownReqIdRef.current,
        },
        resetNonce: snapshotResetNonce,
      });
      onSelectTab('recruitment');
    },
    [onSelectTab, snapshotResetNonce],
  );
  const leagueRecordLabel =
    (hasManualMatches ? null : hydratedFmSave?.leagueRecordLabel) ||
    (summary.played > 0
      ? `${summary.played} GP · ${summary.wins}W-${summary.draws}D-${summary.losses}L · ${summary.points} Pts`
      : MISSING_VALUE);

  const swipeAnimClass =
    swipeTransition?.direction === 'next'
      ? 'animate-swipe-in-right'
      : swipeTransition?.direction === 'prev'
        ? 'animate-swipe-in-left'
        : '';

  const decoded = hydratedFmSave?.decodedPayload;
  const decodedFinances = decoded?.finances;
  const decodedLeague = decoded?.leagueStanding;
  const decodedMeta = decoded?.meta;
  const resolvedGovernance = liveGovernance ?? hydratedFmSave?.governance ?? null;
  const resolvedLastMatchTactic = liveLastMatchTactic ?? hydratedFmSave?.lastMatchTactic ?? null;
  const isFastSync = Boolean(hydratedFmSave?.fastSync);
  const clubReputation = hydratedFmSave?.clubReputation ?? decodedMeta?.clubReputation ?? null;
  const decodedClubName = decodedMeta?.clubName;

  const hasDecodedFinances = Boolean(decodedFinances);
  const canonicalBalanceNum = hydratedFmSave?.canonicalBalanceNum;
  const decodedBalance = decodedFinances?.balance ?? null;
  const wagePayrollWeekly = decodedFinances?.wagePayrollWeekly ?? null;
  const wageBudgetWeekly = decodedFinances?.wageBudgetWeekly ?? null;
  const transferBudgetRemaining = decodedFinances?.transferBudgetRemaining ?? null;
  const monthlyBurnRate = hydratedFmSave?.financialRunway?.monthlyBurnRate ?? null;

  const finances = useMemo<ClubFinancialInput | null>(() => {
    if (!hasDecodedFinances && canonicalBalanceNum === null) {
      return null;
    }
    return {
      balanceNum: canonicalBalanceNum ?? decodedBalance,
      wagePayrollWeekly,
      wageBudgetWeekly,
      transferBudgetRemaining,
      monthlyBurnRate,
    };
  }, [
    hasDecodedFinances,
    canonicalBalanceNum,
    decodedBalance,
    wagePayrollWeekly,
    wageBudgetWeekly,
    transferBudgetRemaining,
    monthlyBurnRate,
  ]);

  const divisionBenchmarks = hydratedFmSave?.divisionBenchmarks ?? null;
  const upcomingFixtures = decoded?.upcomingFixtures;
  const competitionRules = hydratedFmSave?.competitionRules ?? null;
  const leagueCompetitionName =
    decodedLeague?.competitionName ??
    divisionBenchmarks?.competitionName ??
    competitionRules?.competitionName ??
    null;
  const leaguePosition = decodedLeague?.position ?? null;
  const leagueTotalClubs = decodedLeague?.totalTeams ?? divisionBenchmarks?.clubCount ?? null;
  const leaguePoints = decodedLeague?.points ?? null;
  const leaguePlayed = decodedLeague?.played ?? null;
  const transferWindowOpen =
    typeof decoded?.transferWindows?.isOpen === 'boolean' ? decoded.transferWindows.isOpen : null;
  const boardObjectiveSummary = resolvedGovernance?.boardObjectives?.[0]?.target ?? null;
  const decodedMentoring = decoded?.mentoring ?? null;

  const leagueContext = useMemo<ClubLeagueContextInput>(
    () => ({
      competitionName: leagueCompetitionName,
      leaguePosition,
      totalClubs: leagueTotalClubs,
      points: leaguePoints,
      played: leaguePlayed,
      competitionRules,
      transferWindowOpen,
      boardObjectiveSummary,
      mentoringGroups: decodedMentoring,
    }),
    [
      leagueCompetitionName,
      leaguePosition,
      leagueTotalClubs,
      leaguePoints,
      leaguePlayed,
      competitionRules,
      transferWindowOpen,
      boardObjectiveSummary,
      decodedMentoring,
    ],
  );

  const hydratedRecruitmentTargets =
    hydratedFmSave?.recruitmentTargets ?? decoded?.recruitmentTargets ?? EMPTY_ARRAY;

  const shortlistOverlayTargets = useMemo<RecruitmentTarget[]>(() => {
    const merged = mergeRecruitmentTargets(
      trackedTargets,
      hydratedRecruitmentTargets,
      importedScoutingTargets,
    );
    return merged.length === 0 ? EMPTY_ARRAY : merged;
  }, [trackedTargets, hydratedRecruitmentTargets, importedScoutingTargets]);

  const mergedScoutedTargets = useMemo<RecruitmentTarget[]>(() => {
    if (importedScoutingTargets.length === 0) {
      return hydratedRecruitmentTargets;
    }
    const merged = mergeRecruitmentTargets(hydratedRecruitmentTargets, importedScoutingTargets);
    if (merged.length === 0) {
      return EMPTY_ARRAY;
    }
    if (
      merged.length === hydratedRecruitmentTargets.length &&
      merged.every((target, index) => Object.is(target, hydratedRecruitmentTargets[index]))
    ) {
      return hydratedRecruitmentTargets;
    }
    return merged;
  }, [hydratedRecruitmentTargets, importedScoutingTargets]);

  const activeTacticSummary = useMemo<string | null>(() => {
    if (liveLastMatchTactic && liveLastMatchTactic.starters.length > 0) {
      const slotList = liveLastMatchTactic.starters
        .map((s) => {
          const posStr =
            s.outOfPossessionPosition && s.outOfPossessionPosition !== s.position
              ? `${s.position}->${s.outOfPossessionPosition}`
              : s.position;
          const ip = s.inPossessionRole || s.ipRole || 'Std';
          const oop = s.outOfPossessionRole || s.oopRole || ip;
          return `${posStr} (${ip} IP / ${oop} OOP)`;
        })
        .join(', ');
      const ti = liveLastMatchTactic.teamInstructions;
      const cleanTi = (list: string[] | undefined) =>
        (list || [])
          .map((item) => item.trim())
          .filter(
            (item) =>
              item.length > 0 && !/^(?:binary|raw|code|flag|unknown|0x[0-9a-f]+)/i.test(item),
          );
      const tiParts = Array.from(
        new Set([
          ...cleanTi(ti.inPossession),
          ...cleanTi(ti.inTransition),
          ...cleanTi(ti.outOfPossession),
        ]),
      );
      const tiSuffix = tiParts.length > 0 ? ` | TI: ${tiParts.slice(0, 8).join(', ')}` : '';
      return `${liveLastMatchTactic.tacticName} (${liveLastMatchTactic.mentality}, IP ${liveLastMatchTactic.inPossessionFormation} / OOP ${liveLastMatchTactic.outOfPossessionFormation}): ${slotList}${tiSuffix}`;
    }
    if (customSlots.length > 0) {
      return `${activeShape}: ${customSlots.map((c) => `${c.slotId} (${c.ipRole} IP / ${c.oopRole} OOP)`).join(', ')}`;
    }
    return null;
  }, [liveLastMatchTactic, customSlots, activeShape]);

  const activeSaveBuild = useMemo<string | null>(() => {
    const raw = decodedMeta?.patchCompatibility?.detectedBuild ?? decodedMeta?.build;
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return trimmed && !/^unknown$/i.test(trimmed) ? trimmed : null;
  }, [decodedMeta]);

  const matchDebriefDivisionLevel = useMemo<string | null>(() => {
    const parts: string[] = [];
    if (leagueCompetitionName) {
      const posPart =
        leaguePosition !== null && leagueTotalClubs !== null
          ? ` (${leaguePosition}/${leagueTotalClubs})`
          : leaguePosition !== null
            ? ` (#${leaguePosition})`
            : '';
      parts.push(`${leagueCompetitionName}${posPart}`);
    } else if (
      leagueStandingSub &&
      leagueStandingSub !== '--' &&
      leagueStandingSub !== MISSING_VALUE
    ) {
      parts.push(leagueStandingSub.trim());
    }
    if (leaguePoints !== null && leaguePlayed !== null) {
      parts.push(`${leaguePoints} pts from ${leaguePlayed} played`);
    }
    if (boardObjectiveSummary) {
      parts.push(`Objective: ${boardObjectiveSummary}`);
    }
    const joined = parts.join(' | ').trim();
    return joined ? joined.slice(0, 280) : null;
  }, [
    leagueCompetitionName,
    leaguePosition,
    leagueTotalClubs,
    leaguePoints,
    leaguePlayed,
    boardObjectiveSummary,
    leagueStandingSub,
  ]);

  const matchDebriefSquadProfile = useMemo<string | null>(() => {
    if (players.length === 0) return null;
    const ages = players
      .map((p) => p.age)
      .filter((a) => typeof a === 'number' && Number.isFinite(a) && a > 0);
    const avgAge =
      ages.length > 0 ? (ages.reduce((sum, a) => sum + a, 0) / ages.length).toFixed(1) : null;
    const ratings = players
      .map((p) => p.ability)
      .filter((s): s is number => typeof s === 'number' && Number.isFinite(s) && s > 0);
    const avgStars =
      ratings.length > 0
        ? (ratings.reduce((sum, s) => sum + s, 0) / ratings.length).toFixed(1)
        : null;
    const injuredCount = players.filter((p) => p.status === 'Injured').length;
    const parts = [`${players.length} squad players`];
    if (avgAge) parts.push(`avg age ${avgAge}`);
    if (avgStars) parts.push(`avg ${avgStars}★`);
    if (injuredCount > 0) parts.push(`${injuredCount} injured`);
    return parts.join(', ').slice(0, 400);
  }, [players]);

  const {
    isDemoMode: sessionDemoMode,
    sessionResetNonce,
    storage: sessionStorage,
  } = useWorkspaceSession();

  const syncPlaybookSummary = useMemo<string | null>(() => {
    const store = readPersonalPlaybookStore(sessionStorage);
    const custom = store.customPlaybooks.find((p) => p.id === store.activePlaybookId);
    if (custom) {
      const lines = [
        `[ACTIVE MANAGER PLAYBOOK: ${custom.name} (Custom)]`,
        `Preferred Shape: ${custom.preferredShape}`,
      ];
      if (custom.playingStyle) lines.push(`Playing Style: ${custom.playingStyle}`);
      if (custom.nonNegotiables.length > 0) {
        lines.push(`Non-Negotiables: ${custom.nonNegotiables.slice(0, 4).join(' | ')}`);
      }
      return lines.join('\n').slice(0, 600);
    }
    const meta = getActivePlaybookMeta(store);
    return meta ? `[ACTIVE MANAGER PLAYBOOK: ${meta.name} (Template)]` : null;
  }, [sessionStorage, sessionDemoMode, sessionResetNonce]);

  const [loadedPlaybookRules, setLoadedPlaybookRules] = useState<string | null>(null);

  useEffect(() => {
    setLoadedPlaybookRules(null);
    if (activeTab !== 'matches') return;
    let active = true;
    const refreshPlaybook = () => {
      void import('../../utils/personalPlaybook')
        .then(({ formatActivePlaybookForAnalyst, getActivePlaybook }) => {
          if (!active) return;
          const store = readPersonalPlaybookStore(sessionStorage);
          setLoadedPlaybookRules(formatActivePlaybookForAnalyst(getActivePlaybook(store), 600));
        })
        .catch(() => {
          // Keep synchronous summary fallback if lazy chunk fails to load
        });
    };
    refreshPlaybook();
    const unsub = subscribePersonalPlaybookUpdates(refreshPlaybook);
    return () => {
      active = false;
      unsub();
    };
  }, [activeTab, sessionStorage, sessionDemoMode, sessionResetNonce]);

  const matchDebriefPlaybookRules = loadedPlaybookRules ?? syncPlaybookSummary;

  const handleRequestImport = useCallback(() => onSelectTab('sync', 'analyst'), [onSelectTab]);
  const handleRequestFullSync = onRequestFullSync ?? handleRequestImport;
  const handleOpenSyncAnalyst = useCallback(
    () => onOpenMobileSection('sync', 'analyst'),
    [onOpenMobileSection],
  );
  const handleOpenLeagueReport = useCallback(
    () => onOpenMobileSection('sync', 'league'),
    [onOpenMobileSection],
  );
  const handleOpenDataAndSave = useCallback(
    () => onOpenMobileSection('sync', 'quality'),
    [onOpenMobileSection],
  );
  const handleViewSaveDiff = useCallback(() => onSelectTab('sync', 'journey'), [onSelectTab]);
  const handleOpenFinances = useCallback(() => onSelectTab('sync', 'finances'), [onSelectTab]);
  const handleOpenRelegatedRaids = useCallback(
    () => onSelectTab('recruitment', 'raids'),
    [onSelectTab],
  );
  const handleOpenShortlist = useCallback(
    () => onSelectTab('recruitment', 'shortlist'),
    [onSelectTab],
  );

  const staffClubBalance = canonicalBalanceNum ?? decodedBalance;

  const staffClubContext = useMemo(
    () => ({
      reputation: clubReputation,
      balance: staffClubBalance,
      transferBudget: transferBudgetRemaining,
      wageBudgetWeekly,
      leaguePosition,
    }),
    [clubReputation, staffClubBalance, transferBudgetRemaining, wageBudgetWeekly, leaguePosition],
  );

  return (
    <main
      ref={mainRef}
      id="main-content"
      tabIndex={-1}
      data-active-tab={activeTab}
      data-swipe-nonce={swipeTransition?.nonce ?? 0}
      className={`flex-1 max-w-[1400px] w-full mx-auto pl-[calc(0.625rem+env(safe-area-inset-left,0px))] pr-[calc(0.625rem+env(safe-area-inset-right,0px))] sm:pl-[calc(1.5rem+env(safe-area-inset-left,0px))] sm:pr-[calc(1.5rem+env(safe-area-inset-right,0px))] pt-2 sm:pt-5 desktop-shell:pt-3 ${
        isKeyboardOpen
          ? 'pb-3'
          : 'pb-[calc(1rem+max(var(--bottom-dock-offset,0px),env(safe-area-inset-bottom,0px)))]'
      } desktop-shell:pb-[calc(2rem+var(--bottom-dock-offset,0px))] space-y-3 sm:space-y-5 desktop-shell:space-y-3 ${swipeAnimClass}`}
    >
      {activeTab !== 'sync' && <BackgroundSyncPill onOpenSync={handleOpenSyncAnalyst} />}

      {mobileHomeOpen && isMobileViewport && (
        <AppErrorBoundary scopeLabel="Club Home" headingLevel={1}>
          <Suspense
            fallback={
              <div
                role="status"
                aria-live="polite"
                aria-label="Loading Club Home"
                className="desktop-shell:hidden rounded-xl border border-slate-800 bg-slate-900 p-4 space-y-3"
              >
                <span className="sr-only">Loading Club Home...</span>
                <div className="h-5 w-44 rounded-md bg-slate-800 animate-pulse motion-reduce:animate-none" />
                <div className="h-24 rounded-xl surface-recessed border animate-pulse motion-reduce:animate-none" />
              </div>
            }
          >
            <MobileClubHome
              clubName={clubName}
              saveDate={saveDate}
              hasSave={hasSave}
              isColdStartHydrated={isColdStartHydrated}
              isDemoMode={isDemoMode}
              hydrated={hydratedFmSave}
              importCoverage={importCoverage}
              latestJourneyReport={latestJourneyReport}
              hasUnreadJourneyDiff={hasUnreadJourneyDiff}
              players={players}
              matches={matches}
              staff={staff}
              leagueRecordLabel={leagueRecordLabel}
              leagueStandingSub={hydratedFmSave?.leagueStandingLabel || leagueStandingSub}
              nextFixture={nextFixture}
              balance={balance}
              wageSpend={wageSpend}
              activeShape={activeShape}
              onOpenSection={onOpenMobileSection}
              onNavigate={handleActionRadarNavigate}
              onSelectPlayer={onSelectPlayer}
              onAskAnalystPrompt={onAskAnalystPrompt}
              onQuickSync={onQuickSync}
              onRequestFullSync={handleRequestFullSync}
              onTrySampleClub={sampleClubAction}
              isLoadingSampleClub={isLoadingSampleClub}
              onOpenKnowledgeBase={onOpenKnowledgeBase}
              onOpenShare={onOpenShare}
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      <ClubBaselineStrip
        activeTab={activeTab}
        hubPanel={hubPanel}
        clubName={clubName}
        hydrated={hydratedFmSave}
        hasSave={hasSave}
        importCoverage={importCoverage}
        saveDate={saveDate}
        nextFixture={nextFixture}
        wageSpend={wageSpend}
        summary={summary}
        leagueStandingSub={leagueStandingSub}
        hasManualMatches={hasManualMatches}
        isDemoMode={isDemoMode}
        onExitDemoMode={onExitDemoMode}
        onRequestFullSync={handleRequestFullSync}
        onOpenLeagueReport={handleOpenLeagueReport}
        onOpenDataAndSave={developerDiagnosticsEnabled ? handleOpenDataAndSave : undefined}
      />

      {/* Active View Area (AutoSyncWorkspace mounts on first Hub/prompt/file use and stays mounted so chat history persists across views) */}
      <div
        className={
          mobileHomeOpen
            ? 'hidden desktop-shell:block space-y-3 sm:space-y-5'
            : 'space-y-3 sm:space-y-5'
        }
      >
        {shouldMountSync && (
          <div className={activeTab === 'sync' ? '' : 'hidden'}>
            <AppErrorBoundary scopeLabel="Hub & AI Analyst" headingLevel={1}>
              <Suspense fallback={<TabWorkspaceSkeleton variant="sync" label="Hub & AI Analyst" />}>
                <AutoSyncWorkspace
                  isActive={activeTab === 'sync'}
                  isMobileHomeOpen={mobileHomeOpen}
                  isColdStartHydrated={isColdStartHydrated}
                  panel={hubPanel}
                  onPanelChange={onPanelChange}
                  onNavigate={onSelectTab}
                  onRequestSectionFocus={handleRequestSectionFocus}
                  financesFocusRequest={effectiveFinancesFocus}
                  onConsumeFinancesFocus={handleConsumeSectionFocus}
                  onOpenRelegatedRaids={handleOpenRelegatedRaids}
                  onOpenShortlist={handleOpenShortlist}
                  matches={matches}
                  players={players}
                  staff={staff}
                  recruitmentCases={recruitmentCases}
                  trackedTargets={trackedTargets}
                  importedScoutingTargets={importedScoutingTargets}
                  shortlistOverlayTargets={shortlistOverlayTargets}
                  onToggleTrackTarget={onToggleTrackTarget}
                  onOpenShortlistTarget={onOpenShortlistTarget}
                  onSelectPlayer={onSelectPlayer}
                  latestJourneyReport={latestJourneyReport}
                  hasUnreadJourneyDiff={hasUnreadJourneyDiff}
                  onJourneyReportChange={onJourneyReportChange}
                  getLatestJourneyReportAsync={getLatestJourneyReportAsync}
                  snapshotResetNonce={snapshotResetNonce}
                  snapshotHistoryRevision={snapshotHistoryRevision}
                  onSnapshotHistoryMutated={onSnapshotHistoryMutated}
                  currentSaveDate={saveDate}
                  clubName={clubName}
                  managerName={managerName}
                  nextFixture={nextFixture}
                  leagueStandingSub={leagueStandingSub}
                  wageSpend={wageSpend}
                  balance={balance}
                  hydratedFmSave={hydratedFmSave}
                  activeShape={activeShape}
                  customSlots={customSlots}
                  customTacticPresets={customTacticPresets}
                  activeTacticPresetId={activeTacticPresetId}
                  selectedSavedTacticIndex={selectedSavedTacticIndex}
                  applyToAnalystOnly={applyToAnalystOnly}
                  liveGovernance={liveGovernance}
                  liveLastMatchTactic={liveLastMatchTactic}
                  onUpdateSaveDate={onUpdateSaveDate}
                  onApplyExportMetadata={onApplyExportMetadata}
                  onAddMatch={onAddMatch}
                  onApplyPlayerUpdates={onApplyPlayerUpdates}
                  onBulkMergePlayers={onBulkMergePlayers}
                  onImportScoutingTargets={onImportScoutingTargets}
                  onImportBackupFile={onImportBackupFile}
                  onApplyDecodedFmSave={onApplyDecodedFmSave}
                  onRollbackInterimSave={onRollbackInterimSave}
                  getImportEpoch={getImportEpoch}
                  onBackgroundSyncStatusChange={onBackgroundSyncStatusChange}
                  pendingPrompt={pendingAnalystPrompt}
                  pendingPromptSource={pendingAnalystPromptSource}
                  onClearPendingPrompt={onClearPendingPrompt}
                  externalFmFile={externalFmFile}
                  externalFmFileEntryPoint={externalFmFileEntryPoint}
                  externalFmFileOptions={externalFmFileOptions}
                  onClearExternalFmFile={onClearExternalFmFile}
                  onBusyStateChange={onBusyStateChange}
                  developerDiagnosticsEnabled={developerDiagnosticsEnabled}
                  onOpenCalibrationLab={gatedOpenCalibrationLab}
                  onOpenHome={onOpenHome}
                  isDemoMode={isDemoMode}
                  onTrySampleClub={sampleClubAction}
                  isLoadingSampleClub={isLoadingSampleClub}
                  fullSyncRecoveryNonce={fullSyncRecoveryNonce}
                  onRequestFullSync={handleRequestFullSync}
                />
              </Suspense>
            </AppErrorBoundary>
          </div>
        )}

        {activeTab === 'tactics' && (
          <AppErrorBoundary scopeLabel="Tactical War Room" headingLevel={1}>
            <Suspense
              fallback={<TabWorkspaceSkeleton variant="tactics" label="Tactical War Room" />}
            >
              <TacticalWarRoom
                key={snapshotResetNonce}
                onRequestImport={handleRequestImport}
                onRequestFullSync={handleRequestFullSync}
                onTrySampleClub={sampleClubAction}
                isLoadingSampleClub={isLoadingSampleClub}
                isColdStartHydrated={isColdStartHydrated}
                players={players}
                matches={matches}
                saveDate={saveDate}
                nextFixture={nextFixture}
                clubName={clubName}
                activeSuspensions={hydratedFmSave?.activeSuspensions}
                competitionRules={hydratedFmSave?.competitionRules ?? null}
                hydratedFmSave={hydratedFmSave}
                importCoverage={importCoverage}
                activeShape={activeShape}
                customSlots={customSlots}
                customSlotsByShape={customSlotsByShape}
                customTacticPresets={customTacticPresets}
                activeTacticPresetId={activeTacticPresetId}
                selectedSavedTacticIndex={selectedSavedTacticIndex}
                onSelectSavedTacticIndex={onSelectSavedTacticIndex}
                onSelectTacticPreset={onSelectTacticPreset}
                onRenameTacticPreset={onRenameTacticPreset}
                onDuplicateTacticPreset={onDuplicateTacticPreset}
                onUpdateTacticPresetInstructions={onUpdateTacticPresetInstructions}
                onOpenShareTactics={onOpenShareTactics}
                customSetPieceRoutines={customSetPieceRoutines}
                onChangeCustomSetPieceRoutines={onChangeCustomSetPieceRoutines}
                applyToAnalystOnly={applyToAnalystOnly}
                sandboxDraftChangeCount={sandboxDraftChangeCount}
                onCommitSandboxDraft={onCommitSandboxDraft}
                onDiscardSandboxDraft={onDiscardSandboxDraft}
                initialSubTab={tacticsSubTab}
                matchdayCompanionRequest={matchdayCompanionRequest}
                onConsumeMatchdayCompanionRequest={onConsumeMatchdayCompanionRequest}
                onSubTabChange={onSubTabChange}
                onChangeShape={onChangeShape}
                onChangeCustomSlots={onChangeCustomSlots}
                onChangeApplyToAnalystOnly={onChangeApplyToAnalystOnly}
                onAskAnalyst={onAskAnalystPrompt}
                onSelectPlayer={onSelectPlayer}
                onOpenKnowledgeBase={onOpenKnowledgeBase}
                onOpenFullShortlistForSlot={handleOpenFullShortlistForSlot}
                snapshotResetNonce={snapshotResetNonce}
                dictionaryVersion={dictionaryVersion}
              />
            </Suspense>
          </AppErrorBoundary>
        )}

        {activeTab === 'squad' && (
          <AppErrorBoundary scopeLabel="Squad Analytics" headingLevel={1}>
            <Suspense fallback={<TabWorkspaceSkeleton variant="squad" label="Squad Analytics" />}>
              <SquadAnalyticsTable
                key={snapshotResetNonce}
                onRequestImport={handleRequestImport}
                onRequestFullSync={handleRequestFullSync}
                onTrySampleClub={sampleClubAction}
                isLoadingSampleClub={isLoadingSampleClub}
                isColdStartHydrated={isColdStartHydrated}
                onAskAnalyst={onAskAnalystPrompt}
                players={players}
                clubName={decodedClubName}
                saveDate={saveDate}
                finances={finances}
                divisionBenchmarks={divisionBenchmarks}
                governance={resolvedGovernance}
                lastMatchTactic={resolvedLastMatchTactic}
                squadPlanner={hydratedFmSave?.squadPlanner ?? null}
                mentoringGroups={decodedMentoring ?? EMPTY_ARRAY}
                activeInjuries={decoded?.activeInjuries ?? EMPTY_ARRAY}
                activeSuspensions={decoded?.activeSuspensions ?? EMPTY_ARRAY}
                upcomingFixtures={upcomingFixtures ?? EMPTY_ARRAY}
                importedTrainingSchedule={importedTrainingSchedule}
                onChangeImportedTrainingSchedule={onChangeImportedTrainingSchedule}
                onOpenKnowledgeBase={onOpenKnowledgeBase}
                nextCompetitionName={upcomingFixtures?.[0]?.competition ?? null}
                isFastSync={isFastSync}
                importCoverage={importCoverage}
                playedMatchesCount={decoded?.playedMatches?.length ?? matches.length}
                onSelectPlayer={onSelectPlayer}
                shortlists={shortlists}
                onCreateShortlist={onCreateShortlist}
                onAddPlayersToShortlist={onAddPlayersToShortlist}
                recruitmentTargets={shortlistOverlayTargets}
                trackedTargets={trackedTargets}
                onToggleTrackTarget={onToggleTrackTarget}
                onOpenShortlistTarget={onOpenShortlistTarget}
                externalViewRequest={squadPanelRequest}
                onViewChange={onSquadViewChange}
                snapshotResetNonce={snapshotResetNonce}
              />
            </Suspense>
          </AppErrorBoundary>
        )}

        {activeTab === 'recruitment' && (
          <AppErrorBoundary scopeLabel="Transfers & Recruitment Audit" headingLevel={1}>
            <Suspense
              fallback={<TabWorkspaceSkeleton variant="recruitment" label="Transfers & Audit" />}
            >
              <RecruitmentWorkspace
                key={snapshotResetNonce}
                onRequestImport={handleRequestImport}
                onRequestFullSync={handleRequestFullSync}
                onTrySampleClub={sampleClubAction}
                isLoadingSampleClub={isLoadingSampleClub}
                isColdStartHydrated={isColdStartHydrated}
                cases={recruitmentCases}
                shortlists={shortlists}
                players={players}
                staff={staff}
                saveDate={saveDate}
                loansOut={hydratedFmSave?.loansOut ?? null}
                fastSync={isFastSync}
                wageSpend={hydratedFmSave?.wageComplianceLabel || wageSpend}
                balance={hydratedFmSave?.balanceLabel || balance}
                clubName={decodedClubName}
                clubCountry={hydratedFmSave?.clubCountry ?? decodedMeta?.clubCountry ?? null}
                gameDateIso={decodedMeta?.gameDateIso ?? null}
                clubReputation={clubReputation}
                finances={finances}
                financialRunway={hydratedFmSave?.financialRunway ?? null}
                leagueContext={leagueContext}
                transferWindows={decoded?.transferWindows ?? null}
                activeTransferOffers={decoded?.activeTransferOffers ?? EMPTY_ARRAY}
                agreedDeals={hydratedFmSave?.agreedDeals ?? decoded?.agreedDeals ?? EMPTY_ARRAY}
                monthlyFinances={decoded?.monthlyFinances ?? null}
                competitionRules={competitionRules}
                divisionBenchmarks={divisionBenchmarks}
                governance={resolvedGovernance}
                lastMatchTactic={resolvedLastMatchTactic}
                scoutedTargets={mergedScoutedTargets}
                trackedTargets={trackedTargets}
                onToggleTrackTarget={onToggleTrackTarget}
                onSetTargetsTrackedBulk={onSetTargetsTrackedBulk}
                onImportScoutingTargets={onImportScoutingTargets}
                onAskAnalyst={onAskAnalystPrompt}
                onOpenKnowledgeBase={onOpenKnowledgeBase}
                onAddCase={onAddCase}
                onUpdateCase={onUpdateCase}
                onDeleteCase={onDeleteCase}
                onCreateShortlist={onCreateShortlist}
                onDeleteShortlist={onDeleteShortlist}
                onAddToShortlist={onAddToShortlist}
                onAddPlayersToShortlist={onAddPlayersToShortlist}
                onRemoveFromShortlist={onRemoveFromShortlist}
                onRemovePlayersFromShortlist={onRemovePlayersFromShortlist}
                onSelectPlayer={onSelectPlayer}
                onFindSimilar={onFindSimilar}
                onOpenShortlistTarget={onOpenShortlistTarget}
                onViewSaveDiff={handleViewSaveDiff}
                onOpenFinances={handleOpenFinances}
                initialView={lastRecruitmentView ?? undefined}
                externalViewRequest={effectiveRecruitmentPanelRequest}
                onViewChange={handleRecruitmentViewChange}
                externalShortlistDrilldown={effectiveShortlistDrilldown}
                onConsumeShortlistDrilldown={handleConsumeShortlistDrilldown}
                externalDecisionsFocus={effectiveDecisionsFocus}
                onConsumeDecisionsFocus={handleConsumeSectionFocus}
                snapshotResetNonce={snapshotResetNonce}
                snapshotHistoryRevision={snapshotHistoryRevision}
              />
            </Suspense>
          </AppErrorBoundary>
        )}

        {activeTab === 'staff' && (
          <AppErrorBoundary scopeLabel="Staff Directory" headingLevel={1}>
            <MobileSectionBanner title="Backroom Staff" headingLevel={2} onBack={onOpenHome} />
            <Suspense fallback={<TabWorkspaceSkeleton variant="staff" label="Staff Directory" />}>
              <StaffDirectory
                key={snapshotResetNonce}
                onRequestImport={handleRequestImport}
                onRequestFullSync={handleRequestFullSync}
                onTrySampleClub={sampleClubAction}
                isLoadingSampleClub={isLoadingSampleClub}
                isColdStartHydrated={isColdStartHydrated}
                importCoverage={importCoverage}
                staff={staff}
                clubName={
                  decodedClubName ||
                  (clubName && clubName !== 'Awaiting .fm Save' ? clubName : undefined)
                }
                saveDate={saveDate}
                jobVacancies={decoded?.jobVacancies ?? EMPTY_ARRAY}
                staffMarket={decoded?.staffMarket ?? EMPTY_ARRAY}
                players={players}
                isFastSync={isFastSync}
                isDemoMode={isDemoMode}
                clubContext={staffClubContext}
                onSelectStaff={onSelectStaff}
                onAskAnalyst={onAskAnalystPrompt}
                externalViewRequest={props.staffPanelRequest}
                onViewChange={props.onStaffViewChange}
              />
            </Suspense>
          </AppErrorBoundary>
        )}

        {activeTab === 'matches' && (
          <AppErrorBoundary scopeLabel="Match Log Archive" headingLevel={1}>
            <Suspense
              fallback={<TabWorkspaceSkeleton variant="matches" label="Match Log Archive" />}
            >
              <MatchLogArchive
                key={snapshotResetNonce}
                onRequestImport={handleRequestImport}
                onRequestFullSync={handleRequestFullSync}
                isFastSync={isFastSync}
                onTrySampleClub={sampleClubAction}
                isLoadingSampleClub={isLoadingSampleClub}
                isColdStartHydrated={isColdStartHydrated}
                importCoverage={importCoverage}
                matches={matches}
                upcomingFixtures={upcomingFixtures}
                leagueStanding={decodedLeague}
                onUpdateMatch={onUpdateMatch}
                onDeleteMatch={onDeleteMatch}
                liveLeagueRecord={hydratedFmSave?.leagueRecordLabel || null}
                liveSaveFileName={decodedMeta?.fileName || decodedMeta?.saveName || null}
                clubName={
                  decodedClubName ||
                  (clubName && clubName !== 'Awaiting .fm Save' && clubName !== 'FM27 Command Hub'
                    ? clubName
                    : undefined)
                }
                isDemoMode={isDemoMode}
                saveDate={saveDate}
                activeShape={
                  liveLastMatchTactic?.inPossessionFormation ||
                  decoded?.tactics?.[0]?.inPossessionFormation ||
                  (customSlots.length > 0 ? activeShape : undefined)
                }
                activeTacticSummary={activeTacticSummary}
                activeBuild={activeSaveBuild}
                divisionLevel={matchDebriefDivisionLevel}
                squadProfileSummary={matchDebriefSquadProfile}
                activePlaybookRules={matchDebriefPlaybookRules}
                externalViewRequest={props.matchesPanelRequest}
                onViewChange={props.onMatchesViewChange}
              />
            </Suspense>
          </AppErrorBoundary>
        )}
      </div>
    </main>
  );
}

export const AppMainContent = React.memo(AppMainContentInner);
