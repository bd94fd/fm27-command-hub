import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createLazyModuleLoader, createRetryableLazy } from '../utils/lazyModuleCache';
import { LazyBoundary, OverlayBoundary } from './LazyBoundary';
import { WorkspaceCardSkeleton } from './WorkspaceSkeletons';
import { EmptyStatePanel } from './EmptyStatePanel';
import { EMPTY_STATES } from '../utils/emptyStateCopy';
import { emitStorageQuotaWarning, feedback } from '../utils/feedbackBus';
import { useInnerTabSwipe } from '../hooks/useMobileSwipeNav';
import { getTabPanelProps } from '../hooks/useRovingTablist';
import { PlayerRecord, RecruitmentCase, ShortlistRecord, StaffRecord } from '../types/fm27';
import {
  ActiveTransferOffer,
  AgreedIncomingDeal,
  ClubGovernanceState,
  CompetitionRegistrationRules,
  DecodedLoanedOutPlayer,
  DivisionBenchmarks,
  FinancialRunway,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
  TransferWindowInfo,
} from '../types/fmSave';
import { formatAge, formatNation } from '../utils/displayValue';
import {
  buildSquadTransferAudit,
  ClubFinancialInput,
  ClubLeagueContextInput,
  PlayerTransferAdvice,
  TransferActionVerdict,
} from '../utils/transferAudit';
import {
  evaluateInGameShortlist,
  evaluateInGameShortlistAsync,
  evaluateSingleShortlistTarget,
  hasWarmShortlistEvaluationCache,
  SHORTLIST_SYNC_EVAL_THRESHOLD,
  type EvaluateShortlistOptions,
  type ShortlistAuditSummary,
  type ShortlistTargetAdvice,
} from '../utils/shortlistAdviceEngine';
import {
  attachBidRealismToShortlistAudit,
  attachBidRealismToShortlistAuditAsync,
  isShortlistLoanCandidate,
  patchBidRealismTargetInShortlistAudit,
  type AttachBidRealismOptions,
} from '../utils/shortlistBidRealism';
import { computeTargetBestRoleFit } from '../utils/recruitmentHelpers';
import { loadTrackedScoutTargets, toggleTrackedScoutTarget } from '../services/fmStorage';
import { RecruitmentHeader } from './recruitment/RecruitmentHeader';
import { WorkspaceViewShell } from './shell/WorkspaceViewShell';
import { TransferDecisionsView } from './recruitment/TransferDecisionsView';
import { buildTransferDecisionsSummary } from '../utils/transferDecisionsQueues';
import { buildLoanWatchSummary, type LoanWatchSummary } from '../utils/loanWatch';
import { evaluateSellHighTiming, type SellHighTimingReport } from '../utils/sellHighTiming';
import { useDeferredProgressionArchive } from '../hooks/useDeferredProgressionArchive';
import { useRoleWeightProfiles } from '../hooks/useRoleWeightProfiles';
import { isActiveClubPlayer } from '../utils/loanSemantics';
import { isFirstTeamPlayer } from '../utils/squadPoolSummary';
import { buildContractExpiryCentre, ContractDecision } from '../utils/contractExpiryCentre';
import {
  CONTRACT_PLAN_STORAGE_KEY,
  clearContractPlan,
  readContractPlan,
  writeContractDecision,
} from '../services/contractPlan';
import { resolveChatClubKey } from '../services/chatStorage';
import { subscribeCrossTabStore } from '../services/crossTabSync';
import type { StorageWriteResult } from '../utils/browserStorage';
import { emitFeedback } from '../utils/feedbackBus';
import { captureEvent, type AnalystPromptSourceValue } from '../utils/telemetry';
import { useSubtabTelemetry } from '../hooks/useSubtabTelemetry';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { useWorkspaceRecruitmentDossier } from '../context/RecruitmentDossierContext';
import { useRelegatedClubRaids } from '../hooks/useRelegatedClubRaids';
import type { RelegatedClubRaidEntry } from '../utils/relegatedClubRaids';
import type { DecisionsFocusSection, SectionFocusRequest } from '../utils/managerActionRadar';

const EMPTY_FILTERED_ADVICE: PlayerTransferAdvice[] = [];

const EMPTY_VERDICT_COUNTS: Record<TransferActionVerdict, number> = {
  'Renew Now': 0,
  'Protect Youth Asset': 0,
  'Sell / Transfer List': 0,
  'Replace Before Selling': 0,
  'Loan Out': 0,
  'Let Expire': 0,
  Hold: 0,
};

const EMPTY_CONTRACT_HORIZON_SUMMARY = {
  critical6m: [] as PlayerTransferAdvice[],
  warning12m: [] as PlayerTransferAdvice[],
  watch18m: [] as PlayerTransferAdvice[],
  secure18mPlus: [] as PlayerTransferAdvice[],
  wageAtRisk12m: 0,
  keyAssetsAtRisk: [] as PlayerTransferAdvice[],
  projectedWageFreed: 0,
  activeList: [] as PlayerTransferAdvice[],
};

const EMPTY_LOAN_WATCH: LoanWatchSummary = {
  loansOut: [],
  loansIn: [],
  totalActive: 0,
  urgentCount: 0,
  contractRiskCount: 0,
  headline: '',
};

const EMPTY_SELL_HIGH_REPORT: SellHighTimingReport = {
  candidates: [],
  multiSaveCandidates: [],
  clubPeerMedian: null,
  eligiblePeerCount: 0,
  hasMultiSaveHistory: false,
  totalSignalsEvaluated: 4,
};

const SquadAdviceView = createRetryableLazy(
  () =>
    import('./recruitment/SquadAdviceView').then((m) => ({
      default: m.SquadAdviceView,
    })),
  'RecruitmentWorkspace:SquadAdviceView',
);
const ShortlistView = createRetryableLazy(
  () =>
    import('./recruitment/ShortlistView').then((m) => ({
      default: m.ShortlistView,
    })),
  'RecruitmentWorkspace:ShortlistView',
);
const RelegatedClubRaidsTab = createRetryableLazy(
  () =>
    import('./RelegatedClubRaidsTab').then((m) => ({
      default: m.RelegatedClubRaidsTab,
    })),
  'RecruitmentWorkspace:RelegatedClubRaidsTab',
);
const AgentQuoteEditorModal = createRetryableLazy(
  () =>
    import('./recruitment/AgentQuoteEditorModal').then((m) => ({
      default: m.AgentQuoteEditorModal,
    })),
  'RecruitmentWorkspace:AgentQuoteEditorModal',
);
const relegatedClubRaidsLoader = createLazyModuleLoader(
  () => import('../utils/relegatedClubRaids'),
  'RecruitmentWorkspace:relegatedClubRaids',
);
import {
  applyAgentQuotesToTargets,
  getAgentQuoteForTarget,
  stabilizeQuotedTargets,
} from '../utils/shortlistAgentQuotes';
import { LazySelectionCompareDock } from './recruitment/LazySelectionCompareDock';
import { useCompareTrayActions } from '../context/CompareTrayContext';
import { useCurrency } from '../context/CurrencyContext';
import { usePriorSnapshots } from '../hooks/usePriorSnapshots';
import { buildPostDealBudgetLedger } from '../utils/postDealBudgetLedger';
import type { MonthlyFinance } from '../types/fmSave';
import { MISSING_VALUE, formatDisplayDate, formatWeeklyWage } from '../utils/formatting';
import type { AuditView, ShortlistDrilldownState } from './recruitment/recruitmentTypes';
import { AUDIT_VIEWS, coerceAuditView } from './recruitment/recruitmentTypes';

export type { ShortlistDrilldownState };

const EMPTY_SHORTLIST_AUDIT_SUMMARY: ShortlistAuditSummary = {
  items: [],
  directUpgrades: [],
  gapFillersNow: [],
  cheaperBackups: [],
  futureSuccessors: [],
  budgetBlocked: [],
  belowLevel: [],
  actionableCount: 0,
  bySquadPlayerId: {},
  byBucketCode: {
    GK: [],
    RB: [],
    CB: [],
    LB: [],
    DM: [],
    CM: [],
    AM: [],
    W: [],
    ST: [],
  },
  loanViableTargets: [],
};

const EMPTY_SHORTLIST_ADVICE_BY_UID: ReadonlyMap<number, ShortlistTargetAdvice> = new Map();

import {
  browserViewStorage,
  readViewPreference,
  writeViewPreference,
} from '../utils/viewPreferences';

interface RecruitmentWorkspaceProps {
  onRequestImport?: () => void;
  onRequestFullSync?: () => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  isColdStartHydrated?: boolean;
  cases: RecruitmentCase[];
  shortlists: ShortlistRecord[];
  players: PlayerRecord[];
  staff?: StaffRecord[];
  saveDate: string;
  /** R158: decoded Loans Out list and sync mode for Loan Watch. */
  loansOut?: DecodedLoanedOutPlayer[] | null;
  fastSync?: boolean;
  wageSpend?: string;
  balance?: string;
  clubName?: string;
  clubCountry?: string | null;
  gameDateIso?: string | null;
  clubReputation?: number | null;
  finances?: ClubFinancialInput | null;
  leagueContext?: ClubLeagueContextInput | null;
  financialRunway?: FinancialRunway | null;
  transferWindows?: TransferWindowInfo | null;
  activeTransferOffers?: ActiveTransferOffer[];
  agreedDeals?: AgreedIncomingDeal[];
  monthlyFinances?: MonthlyFinance[] | null;
  competitionRules?: CompetitionRegistrationRules | null;
  divisionBenchmarks?: DivisionBenchmarks | null;
  governance?: ClubGovernanceState | null;
  lastMatchTactic?: LastMatchTacticBlueprint | null;
  scoutedTargets?: RecruitmentTarget[];
  trackedTargets?: RecruitmentTarget[];
  onToggleTrackTarget?: (target: RecruitmentTarget) => boolean;
  onSetTargetsTrackedBulk?: (targets: readonly RecruitmentTarget[], track: boolean) => void;
  onImportScoutingTargets?: (
    targets: RecruitmentTarget[],
    meta: { fileName: string; parsedCount: number },
  ) => StorageWriteResult | boolean | void;
  onAskAnalyst?: (prompt: string, source?: AnalystPromptSourceValue) => void;
  onOpenKnowledgeBase?: (topicQuery?: string) => void;
  onAddCase: (entry: Omit<RecruitmentCase, 'id' | 'updatedAt'>) => void;
  onUpdateCase: (id: string, patch: Partial<RecruitmentCase>) => void;
  onDeleteCase: (id: string) => void;
  onCreateShortlist: (
    name: string,
    description: string,
    initialPlayerIds?: readonly string[],
  ) => void;
  onDeleteShortlist: (id: string) => void;
  onAddToShortlist?: (shortlistId: string, playerId: string) => void;
  onAddPlayersToShortlist?: (shortlistId: string, playerIds: readonly string[]) => void;
  onRemoveFromShortlist: (shortlistId: string, playerId: string) => void;
  onRemovePlayersFromShortlist?: (shortlistId: string, playerIds: readonly string[]) => void;
  onSelectPlayer: (player: PlayerRecord) => void;
  onFindSimilar?: (player: PlayerRecord) => void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  onViewSaveDiff?: () => void;
  onOpenFinances?: () => void;
  initialView?: AuditView;
  externalViewRequest?: { view: AuditView; requestId: number } | null;
  onViewChange?: (view: AuditView) => void;
  externalShortlistDrilldown?: ShortlistDrilldownState | null;
  onConsumeShortlistDrilldown?: (requestId: number) => void;
  externalDecisionsFocus?: SectionFocusRequest<DecisionsFocusSection> | null;
  onConsumeDecisionsFocus?: (requestId: number) => void;
  snapshotResetNonce?: number;
  snapshotHistoryRevision?: number;
}

const RecruitmentWorkspaceInner: React.FC<RecruitmentWorkspaceProps> = ({
  onRequestImport,
  onRequestFullSync,
  onTrySampleClub,
  isLoadingSampleClub = false,
  isColdStartHydrated = true,
  cases,
  shortlists,
  players,
  staff = [],
  saveDate,
  loansOut = null,
  fastSync = false,
  wageSpend = MISSING_VALUE,
  balance = MISSING_VALUE,
  clubName,
  clubCountry = null,
  gameDateIso = null,
  clubReputation = null,
  finances,
  leagueContext = null,
  financialRunway = null,
  transferWindows = null,
  activeTransferOffers = [],
  agreedDeals = [],
  monthlyFinances = null,
  competitionRules = null,
  divisionBenchmarks = null,
  governance = null,
  lastMatchTactic = null,
  scoutedTargets = [],
  trackedTargets: controlledTrackedTargets,
  onToggleTrackTarget,
  onSetTargetsTrackedBulk,
  onImportScoutingTargets,
  onAskAnalyst,
  onOpenKnowledgeBase,
  onAddCase,
  onUpdateCase,
  onDeleteCase,
  onCreateShortlist,
  onDeleteShortlist,
  onAddToShortlist,
  onAddPlayersToShortlist,
  onRemoveFromShortlist,
  onRemovePlayersFromShortlist,
  onSelectPlayer,
  onFindSimilar,
  onOpenShortlistTarget,
  onViewSaveDiff,
  onOpenFinances,
  initialView,
  externalViewRequest = null,
  onViewChange,
  externalShortlistDrilldown = null,
  onConsumeShortlistDrilldown,
  externalDecisionsFocus = null,
  onConsumeDecisionsFocus,
  snapshotResetNonce = 0,
  snapshotHistoryRevision = 0,
}) => {
  const { currencySymbol } = useCurrency();
  const { activeRoleWeights } = useRoleWeightProfiles();
  const [view, setView] = useState<AuditView>(() =>
    externalShortlistDrilldown && externalShortlistDrilldown.requestId > 0
      ? 'shortlist'
      : externalViewRequest && externalViewRequest.requestId > 0
        ? externalViewRequest.view
        : (initialView ??
          coerceAuditView(readViewPreference(browserViewStorage(), 'recruitmentView'))),
  );
  const lastHandledViewRequestIdRef = useRef<number>(externalViewRequest?.requestId ?? 0);
  useEffect(() => {
    if (!externalViewRequest || externalViewRequest.requestId === 0) return;
    if (externalViewRequest.requestId === lastHandledViewRequestIdRef.current) return;
    lastHandledViewRequestIdRef.current = externalViewRequest.requestId;
    setView(externalViewRequest.view);
  }, [externalViewRequest]);
  const handleSelectView = useCallback(
    (nextView: AuditView) => {
      setView(nextView);
      onViewChange?.(nextView);
    },
    [onViewChange],
  );
  useInnerTabSwipe(AUDIT_VIEWS, view, handleSelectView);

  useEffect(() => {
    writeViewPreference(browserViewStorage(), 'recruitmentView', view);
  }, [view]);
  const recruitmentMountRequestKey =
    externalShortlistDrilldown && externalShortlistDrilldown.requestId > 0
      ? `recruitment:drilldown:${externalShortlistDrilldown.requestId}`
      : externalViewRequest && externalViewRequest.requestId > 0
        ? `recruitment:view:${externalViewRequest.requestId}`
        : null;
  useSubtabTelemetry({
    workspace: 'recruitment',
    activeSubtab: view,
    emitOnMount: Boolean(recruitmentMountRequestKey),
    mountRequestKey: recruitmentMountRequestKey,
  });
  const [shortlistDrilldown, setShortlistDrilldown] = useState<ShortlistDrilldownState>(() =>
    externalShortlistDrilldown && externalShortlistDrilldown.requestId > 0
      ? externalShortlistDrilldown
      : {
          tier: 'ALL',
          position: 'ALL',
          requestId: 0,
        },
  );
  const lastHandledDrilldownReqIdRef = useRef<number>(0);
  useEffect(() => {
    if (!externalShortlistDrilldown || externalShortlistDrilldown.requestId === 0) return;
    if (externalShortlistDrilldown.requestId === lastHandledDrilldownReqIdRef.current) return;
    lastHandledDrilldownReqIdRef.current = externalShortlistDrilldown.requestId;
    handleSelectView('shortlist');
    setShortlistDrilldown(externalShortlistDrilldown);
    onConsumeShortlistDrilldown?.(externalShortlistDrilldown.requestId);
  }, [externalShortlistDrilldown, handleSelectView, onConsumeShortlistDrilldown]);
  const [includeYouthInAudit, setIncludeYouthInAudit] = useState<boolean>(false);
  const [verdictFilter, setVerdictFilter] = useState<'ALL' | TransferActionVerdict>('ALL');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const {
    isDemoMode: isSessionDemoMode,
    clubKey: sessionClubKey,
    sessionResetNonce,
    storage: sessionStorage,
  } = useWorkspaceSession();
  const {
    agentQuotes,
    clubDnaWeights,
    saveAgentQuote: handleSaveAgentQuote,
    clearAgentQuote: clearSharedAgentQuote,
  } = useWorkspaceRecruitmentDossier(snapshotResetNonce);
  const [contractHorizonTier, setContractHorizonTier] = useState<
    'ALL' | 'CRITICAL_6M' | 'WARNING_12M' | 'WATCH_18M' | 'SECURE_18M_PLUS'
  >('ALL');
  const [localTrackedTargets, setLocalTrackedTargets] = useState<RecruitmentTarget[]>(() =>
    loadTrackedScoutTargets(sessionStorage),
  );
  useEffect(() => {
    setLocalTrackedTargets(loadTrackedScoutTargets(sessionStorage));
  }, [sessionStorage, snapshotResetNonce, sessionResetNonce]);

  const compareTray = useCompareTrayActions();

  const handleToggleCompareTray = useCallback(
    (target: RecruitmentTarget) => {
      if (compareTray.toggle(target) === 'full') {
        feedback.info('Compare tray holds up to 3 players — remove one first.');
      }
    },
    [compareTray],
  );

  const handleCompareTargetVsStarter = useCallback(
    (target: RecruitmentTarget | null) => {
      if (!target) {
        compareTray.setOpen(false);
        return;
      }
      compareTray.openTargetComparison(target);
    },
    [compareTray],
  );

  const firstTeamPlayers = useMemo(
    () =>
      players.filter((p) => isFirstTeamPlayer(p) && isActiveClubPlayer(p) && p.status !== 'Youth'),
    [players],
  );
  const youthReservesCount = players.length - firstTeamPlayers.length;
  const auditPlayers = useMemo(
    () => (includeYouthInAudit || firstTeamPlayers.length === 0 ? players : firstTeamPlayers),
    [includeYouthInAudit, firstTeamPlayers, players],
  );

  const trackedTargets = controlledTrackedTargets ?? localTrackedTargets;
  const trackedTargetUids = useMemo(
    () => new Set(trackedTargets.map((target) => target.uid)),
    [trackedTargets],
  );
  const raidsOverlayTargets = useMemo<RecruitmentTarget[]>(() => {
    const seen = new Set<number>();
    const combined: RecruitmentTarget[] = [];
    for (const list of [trackedTargets, scoutedTargets ?? []]) {
      for (const target of list) {
        if (seen.has(target.uid)) continue;
        seen.add(target.uid);
        combined.push(target);
      }
    }
    return combined;
  }, [trackedTargets, scoutedTargets]);

  const localTrackedTargetsRef = useRef(localTrackedTargets);
  localTrackedTargetsRef.current = localTrackedTargets;
  const casesRef = useRef(cases);
  casesRef.current = cases;

  const handleToggleTrack = useCallback(
    (target: RecruitmentTarget) => {
      if (onToggleTrackTarget) {
        onToggleTrackTarget(target);
        return;
      }
      const { targets: next, tracked } = toggleTrackedScoutTarget(
        target,
        localTrackedTargetsRef.current,
        sessionStorage,
      );
      setLocalTrackedTargets(next);
      if (
        tracked &&
        !casesRef.current.some((c) => c.playerName.toLowerCase() === target.name.toLowerCase())
      ) {
        const bestRole = computeTargetBestRoleFit(target);
        onAddCase({
          playerName: target.name,
          position: target.primaryPosition,
          age: target.age,
          currentClub:
            target.currentClub || (target.isFreeAgent ? 'Free Agent' : 'Expiring Contract'),
          targetIpRole: bestRole.roleName,
          targetOopRole: 'To Assign',
          interest: 'Interested',
          stage: 'Shortlisted',
          estimatedFee: target.isFreeAgent ? 'Free Transfer' : 'Pre-Contract / Cut-Price',
          estimatedWagePw: target.demandedWageEur,
          expiresOn:
            target.expires || (target.isFreeAgent ? 'Free' : `<= ${target.contractExpiryMonths}m`),
          notes: `In-Game Shortlist (${formatNation(target.nationality)}) · ${bestRole.roleName} (${bestRole.fitPct !== null ? `${bestRole.fitPct}% Fit` : 'Unrated'})`,
        });
      }
      if (tracked) {
        feedback.success(`Pinned ${target.name} as Priority Target`);
      } else {
        feedback.info(`Unpinned ${target.name}`);
      }
    },
    [onToggleTrackTarget, sessionStorage, onAddCase],
  );

  const handleOpenTargetCard = useCallback(
    (target: RecruitmentTarget) => {
      onOpenShortlistTarget?.(target);
    },
    [onOpenShortlistTarget],
  );

  const financesBalanceNum = finances?.balanceNum;
  const financesWagePayrollWeekly = finances?.wagePayrollWeekly;
  const financesWageBudgetWeekly = finances?.wageBudgetWeekly;
  const financesTransferBudgetRemaining = finances?.transferBudgetRemaining;
  const resolvedMonthlyBurnRate =
    finances?.monthlyBurnRate ?? financialRunway?.monthlyBurnRate ?? null;

  const priorSnapshots = usePriorSnapshots({
    clubName,
    enabled: players.length > 0,
    snapshotResetNonce,
    snapshotHistoryRevision,
  });

  const postDealBudgetLedger = useMemo(
    () =>
      buildPostDealBudgetLedger({
        transferBudgetRemaining: financesTransferBudgetRemaining ?? null,
        wagePayrollWeekly: financesWagePayrollWeekly ?? null,
        wageBudgetWeekly: financesWageBudgetWeekly ?? null,
        monthlyFinances,
        players,
        agreedDeals,
        activeTransferOffers,
        shortlistTargets: scoutedTargets,
        priorSnapshots,
        clubName,
        saveDate,
        currencySymbol,
      }),
    [
      financesTransferBudgetRemaining,
      financesWagePayrollWeekly,
      financesWageBudgetWeekly,
      monthlyFinances,
      players,
      agreedDeals,
      activeTransferOffers,
      scoutedTargets,
      priorSnapshots,
      clubName,
      saveDate,
      currencySymbol,
    ],
  );

  const reconciledTransferBudgetRemaining =
    postDealBudgetLedger.afterSettledAndAgreed.transferBudget ??
    financesTransferBudgetRemaining ??
    null;
  const pendingBidsTransferBudgetRemaining =
    postDealBudgetLedger.pendingIncomingFeesOut > 0
      ? postDealBudgetLedger.ifPendingBidsComplete.transferBudget
      : null;

  const normalizedFinances = useMemo<ClubFinancialInput>(
    () => ({
      balanceNum: financesBalanceNum,
      wagePayrollWeekly: financesWagePayrollWeekly,
      wageBudgetWeekly: financesWageBudgetWeekly,
      transferBudgetRemaining: reconciledTransferBudgetRemaining,
      balanceLabel: balance,
      wageSpendLabel: wageSpend,
      monthlyBurnRate: resolvedMonthlyBurnRate,
    }),
    [
      financesBalanceNum,
      financesWagePayrollWeekly,
      financesWageBudgetWeekly,
      reconciledTransferBudgetRemaining,
      balance,
      wageSpend,
      resolvedMonthlyBurnRate,
    ],
  );

  const leagueCompetitionName = leagueContext?.competitionName;
  const leaguePosition = leagueContext?.leaguePosition;
  const leagueTotalClubs = leagueContext?.totalClubs;
  const leaguePoints = leagueContext?.points;
  const leaguePlayed = leagueContext?.played;
  const resolvedCompetitionRules = leagueContext?.competitionRules ?? competitionRules ?? null;
  const resolvedTransferWindowOpen =
    leagueContext?.transferWindowOpen ??
    (typeof transferWindows?.isOpen === 'boolean' ? transferWindows.isOpen : null);
  const resolvedBoardObjectiveSummary =
    leagueContext?.boardObjectiveSummary ?? governance?.boardObjectives?.[0]?.target ?? null;
  const leagueMentoringGroups = leagueContext?.mentoringGroups;
  const leagueCaptainNames = leagueContext?.captainNames;
  const governanceCaptainName = governance?.captaincy?.captainName ?? null;
  const governanceViceCaptainName = governance?.captaincy?.viceCaptainName ?? null;

  const normalizedLeagueContext = useMemo<ClubLeagueContextInput>(
    () => ({
      competitionName: leagueCompetitionName,
      leaguePosition,
      totalClubs: leagueTotalClubs,
      points: leaguePoints,
      played: leaguePlayed,
      competitionRules: resolvedCompetitionRules,
      transferWindowOpen: resolvedTransferWindowOpen,
      boardObjectiveSummary: resolvedBoardObjectiveSummary,
      mentoringGroups: leagueMentoringGroups,
      captainNames:
        leagueCaptainNames ??
        [governanceCaptainName, governanceViceCaptainName].filter((n): n is string =>
          Boolean(n && n.trim()),
        ),
    }),
    [
      leagueCompetitionName,
      leaguePosition,
      leagueTotalClubs,
      leaguePoints,
      leaguePlayed,
      resolvedCompetitionRules,
      resolvedTransferWindowOpen,
      resolvedBoardObjectiveSummary,
      leagueMentoringGroups,
      leagueCaptainNames,
      governanceCaptainName,
      governanceViceCaptainName,
    ],
  );

  // Always audit the full club roster so Senior / Youth / Out-on-Loan splits and U21 successor paths stay unified.
  const audit = useMemo(
    () =>
      buildSquadTransferAudit(
        players,
        saveDate,
        normalizedFinances,
        divisionBenchmarks,
        normalizedLeagueContext,
      ),
    [players, saveDate, normalizedFinances, divisionBenchmarks, normalizedLeagueContext],
  );

  // Scoped advice list respects the Senior First Team vs All Club toggle without hiding youth successors from Depth
  const scopedPlayerAdvice = useMemo(
    () =>
      includeYouthInAudit || audit.squadTierCounts.senior === 0
        ? audit.playerAdvice
        : audit.playerAdvice.filter((item) => item.squadTier === 'senior'),
    [audit.playerAdvice, audit.squadTierCounts.senior, includeYouthInAudit],
  );

  const registrationCheck = useMemo(() => {
    if (!competitionRules) return null;
    const hasAnyRule =
      competitionRules.maxSquadSize !== null ||
      competitionRules.minHomegrownClub !== null ||
      competitionRules.minHomegrownNation !== null ||
      competitionRules.maxForeignPlayers !== null ||
      competitionRules.matchdaySubsLimit !== null;
    if (!hasAnyRule) return null;

    const u21Count = players.filter((p) => (p.age || 25) <= 21).length;
    const countableSenior = competitionRules.u21Exempt ? players.length - u21Count : players.length;
    const overLimit =
      competitionRules.maxSquadSize !== null && countableSenior > competitionRules.maxSquadSize;

    return {
      u21Count,
      countableSenior,
      overLimit,
    };
  }, [competitionRules, players]);

  const isAuditView = view === 'audit';
  const isDecisionsView = view === 'decisions';

  const filteredAdvice = useMemo(() => {
    if (!isAuditView) return EMPTY_FILTERED_ADVICE;
    const q = deferredSearch.trim().toLowerCase();
    return scopedPlayerAdvice.filter((item) => {
      if (verdictFilter !== 'ALL' && item.verdict !== verdictFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.player.name.toLowerCase().includes(q) ||
        item.player.position.toLowerCase().includes(q) ||
        item.verdict.toLowerCase().includes(q) ||
        item.headline.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [isAuditView, scopedPlayerAdvice, verdictFilter, deferredSearch]);

  const scopedCountsByVerdict = useMemo(() => {
    if (!isAuditView) return EMPTY_VERDICT_COUNTS;
    const counts: Record<TransferActionVerdict, number> = {
      'Renew Now': 0,
      'Protect Youth Asset': 0,
      'Sell / Transfer List': 0,
      'Replace Before Selling': 0,
      'Loan Out': 0,
      'Let Expire': 0,
      Hold: 0,
    };
    for (const item of scopedPlayerAdvice) {
      counts[item.verdict] += 1;
    }
    return counts;
  }, [isAuditView, scopedPlayerAdvice]);

  // Phase 2.3 (v3.0): Longer-term contract horizon (12-18m / 18m+) alongside Expiring Soon (<=12m)
  const contractHorizonSummary = useMemo(() => {
    if (!isDecisionsView) return EMPTY_CONTRACT_HORIZON_SUMMARY;
    const critical6m: typeof audit.playerAdvice = [];
    const warning12m: typeof audit.playerAdvice = [];
    const watch18m: typeof audit.playerAdvice = [];
    const secure18mPlus: typeof audit.playerAdvice = [];
    const keyAssetsAtRisk: typeof audit.playerAdvice = [];
    let wageAtRisk12m = 0;
    let projectedWageFreed = 0;

    for (const item of audit.playerAdvice) {
      if (item.squadTier === 'on_trial' || item.player.onTrial) continue;
      const m = item.monthsLeft;
      if (m !== null && m <= 12) {
        (m <= 6 ? critical6m : warning12m).push(item);
        const wage = item.player.wagePw || 0;
        wageAtRisk12m += wage;
        if (
          item.verdict === 'Renew Now' ||
          item.verdict === 'Protect Youth Asset' ||
          item.player.ability >= 3.5
        ) {
          keyAssetsAtRisk.push(item);
        }
        if (item.verdict === 'Let Expire' || item.verdict === 'Sell / Transfer List') {
          projectedWageFreed += wage;
        }
      } else if (m !== null && m <= 18) {
        watch18m.push(item);
      } else {
        secure18mPlus.push(item);
      }
    }

    const activeList =
      contractHorizonTier === 'WATCH_18M'
        ? watch18m
        : contractHorizonTier === 'SECURE_18M_PLUS'
          ? secure18mPlus
          : [...watch18m, ...secure18mPlus];

    return {
      critical6m,
      warning12m,
      watch18m,
      secure18mPlus,
      wageAtRisk12m,
      keyAssetsAtRisk,
      projectedWageFreed,
      activeList,
    };
  }, [isDecisionsView, audit.playerAdvice, contractHorizonTier]);

  const planClubKey = useMemo(
    () => (clubName ? resolveChatClubKey(clubName, null) : sessionClubKey),
    [clubName, sessionClubKey],
  );
  const planStorage = sessionStorage;
  const [contractDecisions, setContractDecisions] = useState<Record<string, ContractDecision>>(() =>
    readContractPlan(planStorage, planClubKey),
  );

  useEffect(() => {
    setContractDecisions(readContractPlan(planStorage, planClubKey));
  }, [planStorage, planClubKey, snapshotResetNonce, sessionResetNonce]);

  useEffect(() => {
    if (isSessionDemoMode) return;
    return subscribeCrossTabStore('contractPlan', () => {
      setContractDecisions(readContractPlan(planStorage, planClubKey));
      emitFeedback({ text: 'Contract decisions updated from another tab.', tone: 'info' });
    });
  }, [isSessionDemoMode, planStorage, planClubKey]);

  const contractCentre = useMemo(
    () =>
      buildContractExpiryCentre({
        players: audit.playerAdvice,
        staff,
        saveDate,
        decisions: contractDecisions,
      }),
    [audit.playerAdvice, staff, saveDate, contractDecisions],
  );

  const handleSetContractDecision = useCallback(
    (rowKey: string, decision: ContractDecision | null) => {
      const result = writeContractDecision(planStorage, planClubKey, rowKey, decision);
      setContractDecisions(result.plan);
      if (!result.ok) {
        emitStorageQuotaWarning({
          storeKey: CONTRACT_PLAN_STORAGE_KEY,
          featureLabel: 'Contract decisions',
          quotaExceeded: result.quotaExceeded,
        });
      } else {
        captureEvent('contract_decision_saved', {
          decision: decision ?? 'cleared',
          target_kind: rowKey.startsWith('staff:') ? 'staff' : 'player',
        });
      }
    },
    [planStorage, planClubKey],
  );

  const handleClearContractPlan = useCallback(() => {
    const previousCount = Object.keys(contractDecisions).length;
    const result = clearContractPlan(planStorage, planClubKey);
    setContractDecisions(result.plan);
    if (!result.ok) {
      emitStorageQuotaWarning({
        storeKey: CONTRACT_PLAN_STORAGE_KEY,
        featureLabel: 'Contract decisions',
        quotaExceeded: result.quotaExceeded,
      });
    } else if (previousCount > 0) {
      captureEvent('contract_plan_cleared', { cleared_count: previousCount });
    }
  }, [contractDecisions, planStorage, planClubKey]);

  const handleSelectPlayerById = useCallback(
    (playerId: string) => {
      const player = players.find((entry) => entry.id === playerId);
      if (player) onSelectPlayer(player);
    },
    [players, onSelectPlayer],
  );

  const handleFindSimilarById = useCallback(
    (playerId: string) => {
      if (!onFindSimilar) return;
      const player = players.find((entry) => entry.id === playerId);
      if (player) onFindSimilar(player);
    },
    [players, onFindSimilar],
  );

  const { thinPositions, promoteInternalPositions, successionGapPositions, overstockedPositions } =
    useMemo(
      () => ({
        thinPositions: audit.positionalNeeds.filter((b) => b.status === 'Need Signing'),
        promoteInternalPositions: audit.positionalNeeds.filter(
          (b) => b.status === 'Promote Internal',
        ),
        successionGapPositions: audit.positionalNeeds.filter((b) => b.hasSuccessionGap),
        overstockedPositions: audit.positionalNeeds.filter((b) => b.status === 'Overstocked'),
      }),
      [audit.positionalNeeds],
    );

  const [quoteTarget, setQuoteTarget] = useState<RecruitmentTarget | null>(null);
  useEffect(() => {
    setQuoteTarget(null);
  }, [snapshotResetNonce]);

  const handleClearAgentQuote = useCallback(
    (targetUid: number) => {
      const targetName = scoutedTargets.find((t) => t.uid === targetUid)?.name;
      clearSharedAgentQuote(targetUid, targetName);
    },
    [clearSharedAgentQuote, scoutedTargets],
  );

  const quotedTargetCacheRef = useRef(new WeakMap<RecruitmentTarget, RecruitmentTarget>());
  const prevTargetsWithQuotesRef = useRef<RecruitmentTarget[] | null>(null);
  const targetsWithQuotes = useMemo(() => {
    const next = stabilizeQuotedTargets(
      scoutedTargets,
      applyAgentQuotesToTargets(scoutedTargets, agentQuotes),
      quotedTargetCacheRef.current,
      prevTargetsWithQuotesRef.current,
    );
    prevTargetsWithQuotesRef.current = next;
    return next;
  }, [scoutedTargets, agentQuotes]);

  const loanWatch = useMemo(
    () =>
      isDecisionsView
        ? buildLoanWatchSummary({ players, loansOut, saveDate, fastSync })
        : EMPTY_LOAN_WATCH,
    [isDecisionsView, players, loansOut, saveDate, fastSync],
  );

  const progressionArchive = useDeferredProgressionArchive({
    storage: sessionStorage,
    enabled: isDecisionsView && players.length > 0,
    sessionResetNonce,
    snapshotResetNonce,
  });

  const sellHighReport = useMemo(
    () =>
      isDecisionsView
        ? evaluateSellHighTiming({
            players,
            saveDate,
            progressionArchive,
            clubName,
          })
        : EMPTY_SELL_HIGH_REPORT,
    [isDecisionsView, players, saveDate, progressionArchive, clubName],
  );

  const loansOutBadgeCount = isDecisionsView ? loanWatch.loansOut.length : (loansOut?.length ?? 0);

  const decisionsSummary = useMemo(
    () =>
      buildTransferDecisionsSummary({
        scopedPlayerAdvice,
        audit,
        loansOutCount: loansOutBadgeCount,
        sellHighCount: sellHighReport.candidates.length,
        expiringPlayerCount: contractCentre.playerCount,
        expiringStaffCount: contractCentre.staffCount,
        thinPositions,
        successionGapPositions,
      }),
    [
      scopedPlayerAdvice,
      audit,
      loansOutBadgeCount,
      sellHighReport.candidates.length,
      contractCentre.playerCount,
      contractCentre.staffCount,
      thinPositions,
      successionGapPositions,
    ],
  );

  const [decisionPanelOverrides, setDecisionPanelOverrides] = useState<{
    key: string;
    gaps?: boolean;
    loans?: boolean;
    planner?: boolean;
  }>({ key: '' });

  const decisionPanelKey = `${decisionsSummary.defaultOpenQueue}::${snapshotResetNonce}`;
  const activePanelOverrides =
    decisionPanelOverrides.key === decisionPanelKey ? decisionPanelOverrides : null;

  const isGapsQueueOpen =
    activePanelOverrides?.gaps ?? decisionsSummary.defaultOpenQueue === 'gaps';
  const isLoansQueueOpen =
    activePanelOverrides?.loans ?? decisionsSummary.defaultOpenQueue === 'loans';
  const isWindowPlannerOpen = activePanelOverrides?.planner ?? false;

  const decisionPanelHandlers = useMemo(() => {
    const setPanel = (panel: 'gaps' | 'loans' | 'planner') => (nextOpen: boolean) => {
      setDecisionPanelOverrides((prev) => ({
        ...(prev.key === decisionPanelKey ? prev : { key: decisionPanelKey }),
        [panel]: nextOpen,
      }));
    };
    return {
      gaps: setPanel('gaps'),
      loans: setPanel('loans'),
      planner: setPanel('planner'),
    };
  }, [decisionPanelKey]);

  const [hasSingleShortlistCompareTarget, setHasSingleShortlistCompareTarget] = useState(false);

  const needsShortlistAudit =
    view === 'shortlist' ||
    view === 'audit' ||
    hasSingleShortlistCompareTarget ||
    (view === 'decisions' && (isGapsQueueOpen || isLoansQueueOpen || isWindowPlannerOpen));

  const shortlistEvalOptions = useMemo(
    () => ({
      shortlistTargets: targetsWithQuotes,
      squadPlayers: players,
      audit,
      divisionBenchmarks,
      lastMatchTactic,
      clubDnaWeights,
      customRoleWeights: activeRoleWeights,
      transferBudgetRemaining: reconciledTransferBudgetRemaining,
      pendingBidsTransferBudgetRemaining,
      managedClubCountry: clubCountry,
      gameDateIso,
    }),
    [
      targetsWithQuotes,
      players,
      audit,
      divisionBenchmarks,
      lastMatchTactic,
      clubDnaWeights,
      activeRoleWeights,
      reconciledTransferBudgetRemaining,
      pendingBidsTransferBudgetRemaining,
      clubCountry,
      gameDateIso,
    ],
  );

  const bidRealismOptions = useMemo(
    () => ({
      audit,
      transferBudgetRemaining: reconciledTransferBudgetRemaining,
      pendingBidsTransferBudgetRemaining,
      managedClubReputation: clubReputation,
      managedClubCountry: clubCountry,
      gameDateIso,
    }),
    [
      audit,
      reconciledTransferBudgetRemaining,
      pendingBidsTransferBudgetRemaining,
      clubReputation,
      clubCountry,
      gameDateIso,
    ],
  );

  const lastShortlistAuditRef = useRef<{
    evalOptions: EvaluateShortlistOptions;
    bidOptions: AttachBidRealismOptions;
    summary: ShortlistAuditSummary;
  } | null>(null);

  const syncShortlistAudit = useMemo<ShortlistAuditSummary | null>(() => {
    if (!needsShortlistAudit || targetsWithQuotes.length === 0) {
      return EMPTY_SHORTLIST_AUDIT_SUMMARY;
    }

    const prev = lastShortlistAuditRef.current;
    if (
      prev &&
      prev.bidOptions === bidRealismOptions &&
      prev.evalOptions.squadPlayers === shortlistEvalOptions.squadPlayers &&
      prev.evalOptions.audit === shortlistEvalOptions.audit &&
      prev.evalOptions.divisionBenchmarks === shortlistEvalOptions.divisionBenchmarks &&
      prev.evalOptions.lastMatchTactic === shortlistEvalOptions.lastMatchTactic &&
      prev.evalOptions.clubDnaWeights === shortlistEvalOptions.clubDnaWeights &&
      prev.evalOptions.customRoleWeights === shortlistEvalOptions.customRoleWeights &&
      Object.is(
        prev.evalOptions.transferBudgetRemaining,
        shortlistEvalOptions.transferBudgetRemaining,
      ) &&
      Object.is(
        prev.evalOptions.pendingBidsTransferBudgetRemaining,
        shortlistEvalOptions.pendingBidsTransferBudgetRemaining,
      ) &&
      prev.evalOptions.managedClubCountry === shortlistEvalOptions.managedClubCountry &&
      prev.evalOptions.gameDateIso === shortlistEvalOptions.gameDateIso &&
      prev.evalOptions.shortlistTargets.length === targetsWithQuotes.length
    ) {
      let changedIdx = -1;
      for (let i = 0; i < targetsWithQuotes.length; i++) {
        if (prev.evalOptions.shortlistTargets[i] !== targetsWithQuotes[i]) {
          if (
            changedIdx !== -1 ||
            prev.evalOptions.shortlistTargets[i].uid !== targetsWithQuotes[i].uid
          ) {
            changedIdx = -2;
            break;
          }
          changedIdx = i;
        }
      }
      if (changedIdx >= 0) {
        const nextTarget = targetsWithQuotes[changedIdx];
        const prevItem = prev.summary.items.find((entry) => entry.target.uid === nextTarget.uid);
        if (prevItem) {
          const nextBaseItem = evaluateSingleShortlistTarget(nextTarget, shortlistEvalOptions);
          const patched = patchBidRealismTargetInShortlistAudit(
            prev.summary,
            prevItem,
            nextBaseItem,
            bidRealismOptions,
            targetsWithQuotes,
          );
          lastShortlistAuditRef.current = {
            evalOptions: shortlistEvalOptions,
            bidOptions: bidRealismOptions,
            summary: patched,
          };
          return patched;
        }
      }
    }

    if (
      targetsWithQuotes.length > SHORTLIST_SYNC_EVAL_THRESHOLD &&
      !hasWarmShortlistEvaluationCache(shortlistEvalOptions)
    ) {
      return null;
    }
    const computed = attachBidRealismToShortlistAudit(
      evaluateInGameShortlist(shortlistEvalOptions),
      bidRealismOptions,
    );
    lastShortlistAuditRef.current = {
      evalOptions: shortlistEvalOptions,
      bidOptions: bidRealismOptions,
      summary: computed,
    };
    return computed;
  }, [needsShortlistAudit, targetsWithQuotes, shortlistEvalOptions, bidRealismOptions]);

  const [asyncShortlistAudit, setAsyncShortlistAudit] = useState<ShortlistAuditSummary | null>(
    null,
  );

  useEffect(() => {
    if (syncShortlistAudit !== null) return;
    const controller = new AbortController();
    void (async () => {
      const baseSummary = await evaluateInGameShortlistAsync(shortlistEvalOptions, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || !baseSummary) return;
      const enriched = await attachBidRealismToShortlistAuditAsync(baseSummary, bidRealismOptions, {
        signal: controller.signal,
      });
      if (!controller.signal.aborted && enriched) {
        lastShortlistAuditRef.current = {
          evalOptions: shortlistEvalOptions,
          bidOptions: bidRealismOptions,
          summary: enriched,
        };
        setAsyncShortlistAudit(enriched);
      }
    })();
    return () => {
      controller.abort();
    };
  }, [syncShortlistAudit, shortlistEvalOptions, bidRealismOptions]);

  const shortlistAudit = syncShortlistAudit ?? asyncShortlistAudit ?? EMPTY_SHORTLIST_AUDIT_SUMMARY;

  const shortlistAdviceByUid = useMemo<ReadonlyMap<number, ShortlistTargetAdvice>>(() => {
    if (!needsShortlistAudit || shortlistAudit.items.length === 0) {
      return EMPTY_SHORTLIST_ADVICE_BY_UID;
    }
    const map = new Map<number, ShortlistTargetAdvice>();
    for (const item of shortlistAudit.items) {
      map.set(item.target.uid, item);
    }
    return map;
  }, [needsShortlistAudit, shortlistAudit.items]);

  const realisticLoanCount = useMemo<number | null>(() => {
    if (!needsShortlistAudit) return null;
    let count = 0;
    for (const item of shortlistAudit.items) {
      if (isShortlistLoanCandidate(item) && item.loanRealism?.verdict === 'Realistic') {
        count += 1;
      }
    }
    return count;
  }, [needsShortlistAudit, shortlistAudit.items]);

  const handleAskAnalystCompareShortlist = useCallback(() => {
    if (!onAskAnalyst || shortlistAudit.items.length === 0) return;
    const summaryLines = shortlistAudit.items.slice(0, 10).map((item) => {
      const t = item.target;
      const inc = item.targetIncumbent
        ? `${item.targetIncumbent.name} (${item.targetIncumbent.ability.toFixed(1)}★, ${formatWeeklyWage(item.targetIncumbent.wagePw, currencySymbol)})`
        : 'Open Gap';
      return `- ${t.name} (${t.primaryPosition}, Age ${formatAge(t.age)}, ${t.currentClub || 'Free Agent'}) | ${item.tierLabel} | ${item.bestIpRole}/${item.bestOopRole} (${item.ipRoleFitPct}%) | ${item.budget.feeLabel} · ${formatWeeklyWage(item.budget.expectedWagePw, currencySymbol)} | ${item.character.personalityLabel} | vs ${inc}`;
    });
    const prompt = `Review my In-Game FM27 Shortlist (${shortlistAudit.items.length} players, ${shortlistAudit.actionableCount} passing our Strict Club Budget Gate). Rank the top moves to sign or loan first — covering Direct First-Team Upgrades, Immediate Gap Fillers, and Future U23 Successors — and tell me who to remove from my shortlist:\n${summaryLines.join('\n')}`;
    captureEvent('analyst_handoff_clicked', { surface: 'shortlist_compare' });
    onAskAnalyst(prompt);
  }, [onAskAnalyst, shortlistAudit.items, shortlistAudit.actionableCount, currencySymbol]);

  const handleJumpToLoanTargets = useCallback(
    (bucketCode?: string) => {
      const normalizedPos = bucketCode && bucketCode.trim() ? bucketCode.trim() : 'ALL';
      const hasRealisticMatch =
        !fastSync &&
        shortlistAudit.items.some(
          (item) =>
            isShortlistLoanCandidate(item) &&
            item.loanRealism?.verdict === 'Realistic' &&
            (normalizedPos === 'ALL' || item.bucketCode === normalizedPos),
        );
      setShortlistDrilldown((prev) => ({
        tier: 'LOAN',
        position: normalizedPos,
        loanRealism: hasRealisticMatch ? 'REALISTIC' : 'ALL',
        requestId: prev.requestId + 1,
      }));
      handleSelectView('shortlist');
    },
    [fastSync, shortlistAudit.items, handleSelectView],
  );

  const relegatedRaidsState = useRelegatedClubRaids({
    enabled: view === 'raids',
    clubName,
    refreshKey: `${saveDate}-${players.length}-${snapshotResetNonce}-${snapshotHistoryRevision}`,
  });

  const handleAskAnalystRelegatedClub = useCallback(
    (club: RelegatedClubRaidEntry) => {
      if (!onAskAnalyst) return;
      captureEvent('journey_analyst_handoff', { kind: 'relegated_raid' });
      void relegatedClubRaidsLoader
        .load()
        .then(({ buildRelegatedClubRaidAnalystPrompt }) => {
          onAskAnalyst(
            buildRelegatedClubRaidAnalystPrompt({
              managedClubName: relegatedRaidsState.toClubName || clubName || 'Your Club',
              club,
              divisionName: relegatedRaidsState.report?.fromDivisionName ?? null,
              currencySymbol,
            }),
          );
        })
        .catch(() => {
          feedback.error('Could not open relegated club briefing. Reload and try again.');
        });
    },
    [
      clubName,
      currencySymbol,
      onAskAnalyst,
      relegatedRaidsState.report?.fromDivisionName,
      relegatedRaidsState.toClubName,
    ],
  );

  const hasTransfersSubTabs =
    players.length > 0 || scoutedTargets.length > 0 || shortlists.length > 0 || view === 'raids';

  const handleHeaderSetView = useCallback(
    (nextView: AuditView) => {
      if (nextView === 'shortlist') {
        setShortlistDrilldown((prev) => ({
          tier: 'ALL',
          position: 'ALL',
          requestId: prev.requestId + 1,
        }));
      }
      handleSelectView(nextView);
    },
    [handleSelectView],
  );

  const headerSharedProps = useMemo(
    () => ({
      clubName,
      saveDate,
      youthReservesCount,
      includeYouthInAudit,
      setIncludeYouthInAudit,
      firstTeamPlayers,
      players,
      transferWindows,
      activeTransferOffers,
      agreedDeals,
      postDealBudgetLedger,
      financialRunway,
      audit,
      registrationCheck,
      competitionRules,
      thinPositions,
      successionGapPositions,
      view,
      setView: handleHeaderSetView,
      scopedPlayerAdvice,
      expiringPlayerCount: contractCentre.playerCount,
      expiringStaffCount: contractCentre.staffCount,
      decisionsCount: decisionsSummary.totalActionableCount,
      scoutedTargets,
      trackedTargets,
      relegatedClubsCount: relegatedRaidsState.relegatedClubsCount,
      tabIdPrefix: 'transfers-views' as const,
      showSubTabs: hasTransfersSubTabs,
      onOpenKnowledgeBase,
    }),
    [
      clubName,
      saveDate,
      youthReservesCount,
      includeYouthInAudit,
      firstTeamPlayers,
      players,
      transferWindows,
      activeTransferOffers,
      agreedDeals,
      postDealBudgetLedger,
      financialRunway,
      audit,
      registrationCheck,
      competitionRules,
      thinPositions,
      successionGapPositions,
      view,
      handleHeaderSetView,
      scopedPlayerAdvice,
      contractCentre.playerCount,
      contractCentre.staffCount,
      decisionsSummary.totalActionableCount,
      scoutedTargets,
      trackedTargets,
      relegatedRaidsState.relegatedClubsCount,
      hasTransfersSubTabs,
      onOpenKnowledgeBase,
    ],
  );

  const clubStrategyPanel = useMemo(
    () =>
      players.length > 0 ? (
        <RecruitmentHeader
          {...headerSharedProps}
          layoutMode="rail"
          hideRailHeading={view === 'shortlist'}
        />
      ) : undefined,
    [players.length, headerSharedProps, view],
  );

  return (
    <div className="space-y-3">
      <WorkspaceViewShell
        header={<RecruitmentHeader {...headerSharedProps} layoutMode="header" />}
        rail={view !== 'shortlist' ? clubStrategyPanel : undefined}
        railLabel="Club Strategy and Finances"
        railClassName="hidden lg:block lg:sticky lg:top-[calc(var(--app-header-offset,61px)+1rem)] lg:max-h-[calc(100vh-var(--app-header-offset,61px)-2rem)] lg:overflow-y-auto"
        contentClassName={
          players.length === 0
            ? 'p-4'
            : view === 'decisions'
              ? ''
              : view === 'shortlist'
                ? 'p-3 desktop-shell:p-2'
                : 'p-3 sm:p-4'
        }
      >
        <div {...(hasTransfersSubTabs ? getTabPanelProps('transfers-views', view) : {})}>
          {players.length === 0 &&
          view !== 'raids' &&
          !(view === 'shortlist' && (scoutedTargets.length > 0 || shortlists.length > 0)) ? (
            <EmptyStatePanel
              copy={EMPTY_STATES.recruitment}
              onRequestImport={onRequestImport}
              onTrySampleClub={onTrySampleClub}
              isLoadingSampleClub={isLoadingSampleClub}
              isColdStartHydrated={isColdStartHydrated}
              headingLevel={2}
            />
          ) : (
            <>
              {/* VIEW 1: ACTION-FIRST DECISIONS (4 collapsible queues: Expiring, Move On, Loans, Gaps) */}
              {view === 'decisions' && (
                <TransferDecisionsView
                  decisions={decisionsSummary}
                  audit={audit}
                  contractCentre={contractCentre}
                  contractHorizonSummary={contractHorizonSummary}
                  contractHorizonTier={contractHorizonTier}
                  setContractHorizonTier={setContractHorizonTier}
                  thinPositions={thinPositions}
                  promoteInternalPositions={promoteInternalPositions}
                  successionGapPositions={successionGapPositions}
                  overstockedPositions={overstockedPositions}
                  shortlistByBucketCode={shortlistAudit.byBucketCode}
                  scoutedTargets={scoutedTargets}
                  realisticLoanCount={realisticLoanCount}
                  onSetContractDecision={handleSetContractDecision}
                  onClearContractPlan={handleClearContractPlan}
                  onSelectPlayerById={handleSelectPlayerById}
                  onSelectPlayer={onSelectPlayer}
                  onFindSimilar={onFindSimilar}
                  onFindSimilarById={onFindSimilar ? handleFindSimilarById : undefined}
                  onOpenShortlistTarget={handleOpenTargetCard}
                  onJumpToLoanTargets={handleJumpToLoanTargets}
                  onAskAnalyst={onAskAnalyst}
                  onRequestFullSync={onRequestFullSync}
                  loanWatch={loanWatch}
                  sellHighReport={sellHighReport}
                  onViewSaveDiff={onViewSaveDiff}
                  onOpenFinances={onOpenFinances}
                  fastSync={fastSync}
                  gapsQueueOpen={isGapsQueueOpen}
                  onGapsQueueOpenChange={decisionPanelHandlers.gaps}
                  loansQueueOpen={isLoansQueueOpen}
                  onLoansQueueOpenChange={decisionPanelHandlers.loans}
                  windowPlannerOpen={isWindowPlannerOpen}
                  onWindowPlannerOpenChange={decisionPanelHandlers.planner}
                  shortlistAuditReady={needsShortlistAudit}
                  postDealBudgetLedger={postDealBudgetLedger}
                  focusRequest={externalDecisionsFocus}
                  onConsumeFocusRequest={onConsumeDecisionsFocus}
                />
              )}

              {/* VIEW 2: UNIFIED IN-GAME SHORTLIST & DIRECT UPGRADE HUB */}
              {view === 'shortlist' && (
                <LazyBoundary
                  scopeLabel="Shortlist Hub"
                  fallback={
                    <WorkspaceCardSkeleton
                      label="Shortlist Hub"
                      heightClass="min-h-[380px]"
                      rows={4}
                    />
                  }
                >
                  <ShortlistView
                    shortlistAudit={shortlistAudit}
                    trackedTargets={trackedTargets}
                    shortlists={shortlists}
                    players={players}
                    cases={cases}
                    clubName={clubName}
                    saveDate={saveDate}
                    wageBudgetWeekly={normalizedFinances.wageBudgetWeekly ?? null}
                    managedClubCountry={clubCountry}
                    gameDateIso={gameDateIso}
                    fastSync={fastSync}
                    onRequestImport={onRequestImport}
                    onRequestFullSync={onRequestFullSync}
                    onUpdateCase={onUpdateCase}
                    onDeleteCase={onDeleteCase}
                    onCreateShortlist={onCreateShortlist}
                    onDeleteShortlist={onDeleteShortlist}
                    onAddToShortlist={onAddToShortlist}
                    onAddPlayersToShortlist={onAddPlayersToShortlist}
                    onRemoveFromShortlist={onRemoveFromShortlist}
                    onRemovePlayersFromShortlist={onRemovePlayersFromShortlist}
                    onSetTargetsTrackedBulk={onSetTargetsTrackedBulk}
                    onImportScoutingTargets={onImportScoutingTargets}
                    onSelectPlayer={onSelectPlayer}
                    snapshotResetNonce={snapshotResetNonce}
                    drilldown={shortlistDrilldown}
                    agentQuotes={agentQuotes}
                    onLogAgentQuote={setQuoteTarget}
                    onSaveAgentQuote={handleSaveAgentQuote}
                    onClearAgentQuote={handleClearAgentQuote}
                    onAskAnalyst={onAskAnalyst}
                    handleAskAnalystCompareShortlist={handleAskAnalystCompareShortlist}
                    handleOpenTargetCard={handleOpenTargetCard}
                    setCompareTarget={handleCompareTargetVsStarter}
                    handleToggleTrack={handleToggleTrack}
                    handleToggleCompareTray={handleToggleCompareTray}
                    clubFinancesContent={clubStrategyPanel}
                  />
                </LazyBoundary>
              )}

              {/* VIEW 3: FULL SQUAD AUDIT (searchable/sortable player-by-player verdicts) */}
              {view === 'audit' && (
                <LazyBoundary
                  scopeLabel="Squad Audit"
                  fallback={
                    <WorkspaceCardSkeleton
                      label="Squad Audit"
                      heightClass="min-h-[380px]"
                      rows={4}
                    />
                  }
                >
                  <SquadAdviceView
                    scopedPlayerAdvice={scopedPlayerAdvice}
                    scopedCountsByVerdict={scopedCountsByVerdict}
                    verdictFilter={verdictFilter}
                    setVerdictFilter={setVerdictFilter}
                    search={search}
                    setSearch={setSearch}
                    filteredAdvice={filteredAdvice}
                    shortlistBySquadPlayerId={shortlistAudit.bySquadPlayerId}
                    onSelectPlayer={onSelectPlayer}
                    onOpenShortlistTarget={handleOpenTargetCard}
                    onCompareShortlistTarget={handleCompareTargetVsStarter}
                  />
                </LazyBoundary>
              )}
              {/* VIEW 4: RELEGATED CLUB RAIDS (cross-snapshot bargain transfer targets) */}
              {view === 'raids' && (
                <div className="space-y-3" data-testid="transfers-relegated-raids-view">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div className="space-y-0.5">
                      <p className="text-sm font-semibold text-white">Relegated Club Raids</p>
                      <p className="text-xs text-slate-400">
                        {relegatedRaidsState.hasSnapshotPair
                          ? `Comparing latest save pair: ${formatDisplayDate(relegatedRaidsState.fromDate)} → ${formatDisplayDate(relegatedRaidsState.toDate)}`
                          : 'Detect bargain fire-sale targets from clubs relegated between two same-division save snapshots.'}
                      </p>
                    </div>
                    {onViewSaveDiff && (
                      <button
                        type="button"
                        onClick={() => {
                          captureEvent('relegated_raids_action_clicked', {
                            action: 'open_journey_custom',
                          });
                          onViewSaveDiff();
                        }}
                        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-medium text-slate-200 hover:text-white cursor-pointer whitespace-nowrap"
                      >
                        Compare custom snapshots in Journey
                      </button>
                    )}
                  </div>

                  {relegatedRaidsState.loading ? (
                    <WorkspaceCardSkeleton
                      label="Relegated Club Raids"
                      heightClass="min-h-[260px]"
                      rows={4}
                    />
                  ) : !relegatedRaidsState.hasSnapshotPair || !relegatedRaidsState.report ? (
                    <div className="surface-recessed rounded-xl border border-slate-800 p-5 space-y-3">
                      <p className="text-sm font-semibold text-white">
                        Two same-division save snapshots are needed
                      </p>
                      <p className="text-xs text-slate-400 max-w-2xl">
                        Sync a second season save for this club so FM27 Command Hub can compare
                        division standings across seasons and surface relegated clubs alongside
                        their visible bargain targets.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        {onViewSaveDiff && (
                          <button
                            type="button"
                            onClick={() => {
                              captureEvent('relegated_raids_action_clicked', {
                                action: 'open_journey_empty',
                              });
                              onViewSaveDiff();
                            }}
                            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-medium text-slate-200 hover:text-white cursor-pointer"
                          >
                            Open Journey History
                          </button>
                        )}
                        {onRequestImport && (
                          <button
                            type="button"
                            onClick={() => {
                              captureEvent('relegated_raids_action_clicked', {
                                action: 'sync_another_save',
                              });
                              onRequestImport();
                            }}
                            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 text-xs font-medium text-sky-300 hover:bg-sky-500/25 cursor-pointer"
                          >
                            Sync Another Save
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="surface-recessed rounded-xl border border-slate-800 overflow-hidden">
                      <LazyBoundary
                        scopeLabel="Relegated Club Raids"
                        fallback={
                          <WorkspaceCardSkeleton
                            label="Relegated Club Raids"
                            heightClass="min-h-[260px]"
                            rows={4}
                          />
                        }
                      >
                        <RelegatedClubRaidsTab
                          report={relegatedRaidsState.report}
                          fromDate={relegatedRaidsState.fromDate}
                          toDate={relegatedRaidsState.toDate}
                          currencySymbol={currencySymbol}
                          trackedTargetUids={trackedTargetUids}
                          shortlistOverlayTargets={raidsOverlayTargets}
                          onToggleTrackTarget={handleToggleTrack}
                          onOpenShortlistTarget={
                            onOpenShortlistTarget ? handleOpenTargetCard : undefined
                          }
                          onAskAnalystClub={
                            onAskAnalyst ? handleAskAnalystRelegatedClub : undefined
                          }
                        />
                      </LazyBoundary>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </WorkspaceViewShell>

      {quoteTarget && (
        <OverlayBoundary
          scopeLabel="Agent Quote Editor"
          size="compact"
          onClose={() => setQuoteTarget(null)}
        >
          <AgentQuoteEditorModal
            target={quoteTarget}
            existingQuote={getAgentQuoteForTarget(agentQuotes, quoteTarget.uid)}
            saveDate={gameDateIso || saveDate}
            clubName={clubName}
            wageBudgetWeekly={normalizedFinances.wageBudgetWeekly ?? null}
            onClose={() => setQuoteTarget(null)}
            onSave={handleSaveAgentQuote}
            onClear={handleClearAgentQuote}
          />
        </OverlayBoundary>
      )}

      <LazySelectionCompareDock
        auditPlayers={auditPlayers}
        shortlistAdviceByUid={shortlistAdviceByUid}
        trackedTargets={trackedTargets}
        onSingleShortlistTargetChange={setHasSingleShortlistCompareTarget}
        onOpenTargetCard={handleOpenTargetCard}
        onToggleTrack={handleToggleTrack}
        onAskAnalyst={onAskAnalyst}
      />
    </div>
  );
};

export const RecruitmentWorkspace = React.memo(RecruitmentWorkspaceInner);
