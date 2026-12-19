import React, {
  lazy,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
import { formatAge, formatNation } from '../utils/squadViewHelpers';
import {
  buildSquadTransferAudit,
  ClubFinancialInput,
  ClubLeagueContextInput,
  TransferActionVerdict,
} from '../utils/transferAudit';
import { evaluateInGameShortlist } from '../utils/shortlistAdviceEngine';
import { attachBidRealismToShortlistAudit } from '../utils/shortlistBidRealism';
import { formatWeeklyWage } from '../utils/squadViewHelpers';
import {
  buildTargetVsStarterComparison,
  computeTargetBestRoleFit,
  findTopSeniorStarterForPosition,
} from '../utils/recruitmentHelpers';
import {
  isScoutTargetTracked,
  loadTrackedScoutTargets,
  toggleTrackedScoutTarget,
} from '../services/fmStorage';
import { ClubDnaPillarWeights, loadPersistedClubDnaWeights } from '../utils/clubDnaEngine';
import { RecruitmentHeader } from './recruitment/RecruitmentHeader';
import { WorkspaceViewShell } from './shell/WorkspaceViewShell';
import { TransferDecisionsView } from './recruitment/TransferDecisionsView';
import { buildTransferDecisionsSummary } from '../utils/transferDecisionsQueues';
import { buildLoanWatchSummary } from '../utils/loanWatch';
import { evaluateSellHighTiming } from '../utils/sellHighTiming';
import { loadProgressionArchive } from '../utils/progressionDiff';
import { isActiveClubPlayer } from '../utils/loanSemantics';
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
import { captureEvent } from '../utils/telemetry';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';

const SquadAdviceView = lazy(() =>
  import('./recruitment/SquadAdviceView').then((m) => ({
    default: m.SquadAdviceView,
  })),
);
const ShortlistView = lazy(() =>
  import('./recruitment/ShortlistView').then((m) => ({
    default: m.ShortlistView,
  })),
);
const AgentQuoteEditorModal = lazy(() =>
  import('./recruitment/AgentQuoteEditorModal').then((m) => ({
    default: m.AgentQuoteEditorModal,
  })),
);
const ScoutTargetDetailModal = lazy(() =>
  import('./ScoutTargetDetailModal').then((m) => ({
    default: m.ScoutTargetDetailModal,
  })),
);
import {
  SHORTLIST_AGENT_QUOTES_KEY,
  applyAgentQuotesToTargets,
  getAgentQuoteForTarget,
  readShortlistAgentQuotes,
  removeShortlistAgentQuote,
  upsertShortlistAgentQuote,
  writeShortlistAgentQuotes,
  type ShortlistAgentQuote,
  type ShortlistAgentQuoteMap,
} from '../utils/shortlistAgentQuotes';
import { CompareTargetModal } from './recruitment/CompareTargetModal';
import { SelectionCompareDock } from './recruitment/SelectionCompareDock';
import { useCompareTray } from '../context/CompareTrayContext';
import { useCurrency } from '../context/CurrencyContext';
import { MISSING_VALUE } from '../utils/formatting';
import type { AuditView, ShortlistDrilldownState } from './recruitment/recruitmentTypes';
import { coerceAuditView } from './recruitment/recruitmentTypes';

export type { ShortlistDrilldownState };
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
  clubReputation?: number | null;
  finances?: ClubFinancialInput | null;
  leagueContext?: ClubLeagueContextInput | null;
  financialRunway?: FinancialRunway | null;
  transferWindows?: TransferWindowInfo | null;
  activeTransferOffers?: ActiveTransferOffer[];
  agreedDeals?: AgreedIncomingDeal[];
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
  onAskAnalyst?: (prompt: string) => void;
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
  onViewSaveDiff?: () => void;
  externalShortlistDrilldown?: ShortlistDrilldownState | null;
  snapshotResetNonce?: number;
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
  clubReputation = null,
  finances,
  leagueContext = null,
  financialRunway = null,
  transferWindows = null,
  activeTransferOffers = [],
  agreedDeals = [],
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
  onViewSaveDiff,
  externalShortlistDrilldown = null,
  snapshotResetNonce = 0,
}) => {
  const { currencySymbol } = useCurrency();
  const [view, setView] = useState<AuditView>(() =>
    externalShortlistDrilldown && externalShortlistDrilldown.requestId > 0
      ? 'shortlist'
      : coerceAuditView(readViewPreference(browserViewStorage(), 'recruitmentView')),
  );
  useInnerTabSwipe(['decisions', 'shortlist', 'audit'] as const, view, setView);

  useEffect(() => {
    writeViewPreference(browserViewStorage(), 'recruitmentView', view);
  }, [view]);
  const [shortlistDrilldown, setShortlistDrilldown] = useState<ShortlistDrilldownState>(() =>
    externalShortlistDrilldown && externalShortlistDrilldown.requestId > 0
      ? externalShortlistDrilldown
      : {
          tier: 'ALL',
          position: 'ALL',
          requestId: 0,
        },
  );
  useEffect(() => {
    if (!externalShortlistDrilldown || externalShortlistDrilldown.requestId === 0) return;
    setView('shortlist');
    setShortlistDrilldown(externalShortlistDrilldown);
  }, [externalShortlistDrilldown]);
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
  const [clubDnaWeights, setClubDnaWeights] = useState<ClubDnaPillarWeights>(() =>
    loadPersistedClubDnaWeights(sessionStorage),
  );
  const [contractHorizonTier, setContractHorizonTier] = useState<
    'ALL' | 'CRITICAL_6M' | 'WARNING_12M' | 'WATCH_18M' | 'SECURE_18M_PLUS'
  >('ALL');
  const [localTrackedTargets, setLocalTrackedTargets] = useState<RecruitmentTarget[]>(() =>
    loadTrackedScoutTargets(sessionStorage),
  );
  useEffect(() => {
    setLocalTrackedTargets(loadTrackedScoutTargets(sessionStorage));
  }, [sessionStorage, snapshotResetNonce, sessionResetNonce]);
  const [compareTarget, setCompareTarget] = useState<RecruitmentTarget | null>(null);
  const [deepScoutTarget, setDeepScoutTarget] = useState<RecruitmentTarget | null>(null);

  const compareTray = useCompareTray();

  const handleToggleCompareTray = (target: RecruitmentTarget) => {
    if (compareTray.toggle(target) === 'full') {
      feedback.info('Compare tray holds up to 3 players — remove one first.');
    }
  };

  const firstTeamPlayers = useMemo(
    () =>
      players.filter(
        (p) =>
          (p.teamSlot === undefined || p.teamSlot === 0) &&
          isActiveClubPlayer(p) &&
          p.status !== 'Youth',
      ),
    [players],
  );
  const youthReservesCount = players.length - firstTeamPlayers.length;
  const auditPlayers = useMemo(
    () => (includeYouthInAudit || firstTeamPlayers.length === 0 ? players : firstTeamPlayers),
    [includeYouthInAudit, firstTeamPlayers, players],
  );

  const trackedTargets = controlledTrackedTargets ?? localTrackedTargets;

  const handleToggleTrack = (target: RecruitmentTarget) => {
    if (onToggleTrackTarget) {
      onToggleTrackTarget(target);
      return;
    }
    const { targets: next, tracked } = toggleTrackedScoutTarget(
      target,
      localTrackedTargets,
      sessionStorage,
    );
    setLocalTrackedTargets(next);
    if (tracked && !cases.some((c) => c.playerName.toLowerCase() === target.name.toLowerCase())) {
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
        notes: `In-Game Shortlist (${formatNation(target.nationality)}) · ${bestRole.roleName} (${bestRole.fitPct}% Fit)`,
      });
    }
    if (tracked) {
      feedback.success(`Pinned ${target.name} as Priority Target`);
    } else {
      feedback.info(`Unpinned ${target.name}`);
    }
  };

  const handleOpenTargetCard = (target: RecruitmentTarget) => {
    setDeepScoutTarget(target);
  };

  const financesBalanceNum = finances?.balanceNum;
  const financesWagePayrollWeekly = finances?.wagePayrollWeekly;
  const financesWageBudgetWeekly = finances?.wageBudgetWeekly;
  const financesTransferBudgetRemaining = finances?.transferBudgetRemaining;
  const resolvedMonthlyBurnRate =
    finances?.monthlyBurnRate ?? financialRunway?.monthlyBurnRate ?? null;

  const normalizedFinances = useMemo<ClubFinancialInput>(
    () => ({
      balanceNum: financesBalanceNum,
      wagePayrollWeekly: financesWagePayrollWeekly,
      wageBudgetWeekly: financesWageBudgetWeekly,
      transferBudgetRemaining: financesTransferBudgetRemaining,
      balanceLabel: balance,
      wageSpendLabel: wageSpend,
      monthlyBurnRate: resolvedMonthlyBurnRate,
    }),
    [
      financesBalanceNum,
      financesWagePayrollWeekly,
      financesWageBudgetWeekly,
      financesTransferBudgetRemaining,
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

  const filteredAdvice = useMemo(() => {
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
  }, [scopedPlayerAdvice, verdictFilter, deferredSearch]);

  const scopedCountsByVerdict = useMemo(() => {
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
  }, [scopedPlayerAdvice]);

  // Phase 2.3 (v3.0): Longer-term contract horizon (12-18m / 18m+) alongside Expiring Soon (<=12m)
  const contractHorizonSummary = useMemo(() => {
    const signedClubAdvice = audit.playerAdvice.filter(
      (i) => i.squadTier !== 'on_trial' && !i.player.onTrial,
    );
    const critical6m = signedClubAdvice.filter((i) => i.monthsLeft !== null && i.monthsLeft <= 6);
    const warning12m = signedClubAdvice.filter(
      (i) => i.monthsLeft !== null && i.monthsLeft > 6 && i.monthsLeft <= 12,
    );
    const watch18m = signedClubAdvice.filter(
      (i) => i.monthsLeft !== null && i.monthsLeft > 12 && i.monthsLeft <= 18,
    );
    const secure18mPlus = signedClubAdvice.filter(
      (i) => i.monthsLeft === null || i.monthsLeft > 18,
    );

    const wageAtRisk12m = [...critical6m, ...warning12m].reduce(
      (sum, i) => sum + (i.player.wagePw || 0),
      0,
    );
    const keyAssetsAtRisk = [...critical6m, ...warning12m].filter(
      (i) =>
        i.verdict === 'Renew Now' || i.verdict === 'Protect Youth Asset' || i.player.ability >= 3.5,
    );
    const projectedWageFreed = [...critical6m, ...warning12m]
      .filter((i) => i.verdict === 'Let Expire' || i.verdict === 'Sell / Transfer List')
      .reduce((sum, i) => sum + (i.player.wagePw || 0), 0);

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
  }, [audit.playerAdvice, contractHorizonTier]);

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

  const thinPositions = useMemo(
    () => audit.positionalNeeds.filter((b) => b.status === 'Need Signing'),
    [audit.positionalNeeds],
  );

  const promoteInternalPositions = useMemo(
    () => audit.positionalNeeds.filter((b) => b.status === 'Promote Internal'),
    [audit.positionalNeeds],
  );

  const successionGapPositions = useMemo(
    () => audit.positionalNeeds.filter((b) => b.hasSuccessionGap),
    [audit.positionalNeeds],
  );

  const overstockedPositions = useMemo(
    () => audit.positionalNeeds.filter((b) => b.status === 'Overstocked'),
    [audit.positionalNeeds],
  );

  const [agentQuotes, setAgentQuotes] = useState<ShortlistAgentQuoteMap>(() =>
    readShortlistAgentQuotes(sessionStorage),
  );
  const agentQuotesRef = useRef<ShortlistAgentQuoteMap>(agentQuotes);
  agentQuotesRef.current = agentQuotes;
  useEffect(() => {
    setClubDnaWeights(loadPersistedClubDnaWeights(sessionStorage));
    setAgentQuotes(readShortlistAgentQuotes(sessionStorage));
  }, [sessionStorage, snapshotResetNonce, sessionResetNonce]);

  useEffect(() => {
    if (isSessionDemoMode) return;
    const unsubQuotes = subscribeCrossTabStore('shortlistAgentQuotes', () => {
      setAgentQuotes(readShortlistAgentQuotes(sessionStorage));
      emitFeedback({ text: 'Shortlist agent quotes updated from another tab.', tone: 'info' });
    });
    const unsubDna = subscribeCrossTabStore('clubDnaWeights', () => {
      setClubDnaWeights(loadPersistedClubDnaWeights(sessionStorage));
      emitFeedback({ text: 'Club DNA weights updated from another tab.', tone: 'info' });
    });
    return () => {
      unsubQuotes();
      unsubDna();
    };
  }, [isSessionDemoMode, sessionStorage]);
  const [quoteTarget, setQuoteTarget] = useState<RecruitmentTarget | null>(null);

  const handleSaveAgentQuote = useCallback(
    (quote: ShortlistAgentQuote) => {
      setAgentQuotes((prev) => {
        const next = upsertShortlistAgentQuote(prev, quote);
        const result = writeShortlistAgentQuotes(next, sessionStorage);
        if (!result.ok) {
          emitStorageQuotaWarning({
            storeKey: SHORTLIST_AGENT_QUOTES_KEY,
            featureLabel: 'Shortlist agent quotes',
            quotaExceeded: result.quotaExceeded,
          });
        }
        return next;
      });
    },
    [sessionStorage],
  );

  const handleClearAgentQuote = useCallback(
    (targetUid: number) => {
      const existing = agentQuotesRef.current[String(targetUid)];
      const priorQuote: ShortlistAgentQuote | null = existing ? { ...existing } : null;
      const targetStorage = sessionStorage;
      setAgentQuotes((prev) => {
        const next = removeShortlistAgentQuote(prev, targetUid);
        const result = writeShortlistAgentQuotes(next, targetStorage);
        if (!result.ok) {
          emitStorageQuotaWarning({
            storeKey: SHORTLIST_AGENT_QUOTES_KEY,
            featureLabel: 'Shortlist agent quotes',
            quotaExceeded: result.quotaExceeded,
          });
        }
        return next;
      });
      if (!priorQuote) return;
      const targetName = scoutedTargets.find((t) => t.uid === targetUid)?.name;
      const toastLabel = targetName
        ? `Cleared agent quote for ${targetName}`
        : 'Cleared agent quote';
      let undone = false;
      feedback.undo(toastLabel, () => {
        if (undone) return;
        undone = true;
        handleSaveAgentQuote(priorQuote);
      });
    },
    [handleSaveAgentQuote, scoutedTargets, sessionStorage],
  );

  const prevScoutedTargetsRef = useRef<readonly RecruitmentTarget[] | null>(null);
  const prevTargetsWithQuotesRef = useRef<RecruitmentTarget[] | null>(null);
  const targetsWithQuotes = useMemo(() => {
    const rawNext = applyAgentQuotesToTargets(scoutedTargets, agentQuotes);
    const prevScouted = prevScoutedTargetsRef.current;
    const prevQuoted = prevTargetsWithQuotesRef.current;
    let next = rawNext;
    if (prevScouted && prevQuoted && prevQuoted.length === rawNext.length) {
      let allSameRef = true;
      const stabilized = new Array<RecruitmentTarget>(rawNext.length);
      for (let i = 0; i < rawNext.length; i++) {
        const candidate = rawNext[i];
        const prior = prevQuoted[i];
        if (candidate === prior) {
          stabilized[i] = prior;
          continue;
        }
        if (
          prevScouted[i] === scoutedTargets[i] &&
          candidate.uid === prior.uid &&
          candidate.demandedWageEur === prior.demandedWageEur &&
          candidate.isFreeAgent === prior.isFreeAgent &&
          candidate.transferValue === prior.transferValue &&
          candidate.transferValueState === prior.transferValueState &&
          candidate.isLoanCandidate === prior.isLoanCandidate
        ) {
          stabilized[i] = prior;
          continue;
        }
        stabilized[i] = candidate;
        allSameRef = false;
      }
      if (allSameRef) {
        prevScoutedTargetsRef.current = scoutedTargets;
        return prevQuoted;
      }
      next = stabilized;
    }
    prevScoutedTargetsRef.current = scoutedTargets;
    prevTargetsWithQuotesRef.current = next;
    return next;
  }, [scoutedTargets, agentQuotes]);

  const shortlistAudit = useMemo(
    () =>
      attachBidRealismToShortlistAudit(
        evaluateInGameShortlist({
          shortlistTargets: targetsWithQuotes,
          squadPlayers: players,
          audit,
          divisionBenchmarks,
          lastMatchTactic,
          clubDnaWeights,
          transferBudgetRemaining: normalizedFinances.transferBudgetRemaining ?? null,
        }),
        {
          audit,
          transferBudgetRemaining: normalizedFinances.transferBudgetRemaining ?? null,
          managedClubReputation: clubReputation,
        },
      ),
    [
      targetsWithQuotes,
      players,
      audit,
      divisionBenchmarks,
      lastMatchTactic,
      clubDnaWeights,
      normalizedFinances.transferBudgetRemaining,
      clubReputation,
    ],
  );

  const shortlistAdviceByUid = useMemo(() => {
    const map = new Map<number, (typeof shortlistAudit.items)[number]>();
    for (const item of shortlistAudit.items) {
      map.set(item.target.uid, item);
    }
    return map;
  }, [shortlistAudit.items]);

  const handleAskAnalystCompareShortlist = () => {
    if (!onAskAnalyst || shortlistAudit.items.length === 0) return;
    const summaryLines = shortlistAudit.items.slice(0, 10).map((item) => {
      const t = item.target;
      const inc = item.targetIncumbent
        ? `${item.targetIncumbent.name} (${item.targetIncumbent.ability.toFixed(1)}★, ${formatWeeklyWage(item.targetIncumbent.wagePw, currencySymbol)})`
        : 'Open Gap';
      return `- ${t.name} (${t.primaryPosition}, Age ${formatAge(t.age)}, ${t.currentClub || 'Free Agent'}) | ${item.tierLabel} | ${item.bestIpRole}/${item.bestOopRole} (${item.ipRoleFitPct}%) | ${item.budget.feeLabel} · ${formatWeeklyWage(item.budget.expectedWagePw, currencySymbol)} | ${item.character.personalityLabel} | vs ${inc}`;
    });
    const prompt = `Review my In-Game FM27 Shortlist (${shortlistAudit.items.length} players, ${shortlistAudit.actionableCount} passing our Strict Club Budget Gate). Rank the top moves to sign or loan first — covering Direct First-Team Upgrades, Immediate Gap Fillers, and Future U23 Successors — and tell me who to remove from my shortlist:\n${summaryLines.join('\n')}`;
    onAskAnalyst(prompt);
  };

  const activeComparison = useMemo(() => {
    if (!compareTarget) return null;
    const advice = shortlistAdviceByUid.get(compareTarget.uid) ?? null;
    const starter =
      advice?.targetIncumbent ??
      findTopSeniorStarterForPosition(compareTarget.primaryPosition, auditPlayers);
    if (!starter) return { target: compareTarget, starter: null, comparison: null };
    return {
      target: compareTarget,
      starter,
      comparison: buildTargetVsStarterComparison(compareTarget, starter),
    };
  }, [compareTarget, shortlistAdviceByUid, auditPlayers]);

  const loanWatch = useMemo(
    () => buildLoanWatchSummary({ players, loansOut, saveDate, fastSync }),
    [players, loansOut, saveDate, fastSync],
  );

  const sellHighReport = useMemo(() => {
    void snapshotResetNonce;
    const archive = loadProgressionArchive(sessionStorage);
    return evaluateSellHighTiming({
      players,
      saveDate,
      progressionArchive: archive,
      clubName,
    });
  }, [players, saveDate, clubName, sessionStorage, snapshotResetNonce]);

  const decisionsSummary = useMemo(
    () =>
      buildTransferDecisionsSummary({
        scopedPlayerAdvice,
        audit,
        loansOutCount: loanWatch.loansOut.length,
        sellHighCount: sellHighReport.candidates.length,
        expiringPlayerCount: contractCentre.playerCount,
        expiringStaffCount: contractCentre.staffCount,
        thinPositions,
        successionGapPositions,
      }),
    [
      scopedPlayerAdvice,
      audit,
      loanWatch.loansOut.length,
      sellHighReport.candidates.length,
      contractCentre.playerCount,
      contractCentre.staffCount,
      thinPositions,
      successionGapPositions,
    ],
  );

  const headerSharedProps = {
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
    financialRunway,
    audit,
    registrationCheck,
    competitionRules,
    thinPositions,
    successionGapPositions,
    view,
    setView: (nextView: AuditView) => {
      if (nextView === 'shortlist') {
        setShortlistDrilldown((prev) => ({
          tier: 'ALL',
          position: 'ALL',
          requestId: prev.requestId + 1,
        }));
      }
      setView(nextView);
    },
    scopedPlayerAdvice,
    expiringPlayerCount: contractCentre.playerCount,
    expiringStaffCount: contractCentre.staffCount,
    decisionsCount: decisionsSummary.totalActionableCount,
    scoutedTargets,
    trackedTargets,
    tabIdPrefix: 'transfers-views',
    showSubTabs: players.length > 0 || scoutedTargets.length > 0 || shortlists.length > 0,
    onOpenKnowledgeBase,
  } as const;

  const hasTransfersSubTabs =
    players.length > 0 || scoutedTargets.length > 0 || shortlists.length > 0;

  return (
    <div className="space-y-3">
      <WorkspaceViewShell
        header={<RecruitmentHeader {...headerSharedProps} layoutMode="header" />}
        rail={
          players.length > 0 ? (
            <RecruitmentHeader {...headerSharedProps} layoutMode="rail" />
          ) : undefined
        }
        railLabel="Club Strategy and Finances"
        railClassName="hidden lg:block"
        contentClassName={players.length === 0 ? 'p-4' : view === 'decisions' ? '' : 'p-3 sm:p-4'}
      >
        <div {...(hasTransfersSubTabs ? getTabPanelProps('transfers-views', view) : {})}>
          {players.length === 0 &&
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
                  onSetContractDecision={handleSetContractDecision}
                  onClearContractPlan={handleClearContractPlan}
                  onSelectPlayerById={handleSelectPlayerById}
                  onSelectPlayer={onSelectPlayer}
                  onFindSimilar={onFindSimilar}
                  onFindSimilarById={onFindSimilar ? handleFindSimilarById : undefined}
                  onOpenShortlistTarget={handleOpenTargetCard}
                  onJumpToLoanTargets={(bucketCode?: string) => {
                    const normalizedPos =
                      bucketCode && bucketCode.trim() ? bucketCode.trim() : 'ALL';
                    setShortlistDrilldown((prev) => ({
                      tier: 'LOAN',
                      position: normalizedPos,
                      requestId: prev.requestId + 1,
                    }));
                    setView('shortlist');
                  }}
                  onAskAnalyst={onAskAnalyst}
                  loanWatch={loanWatch}
                  sellHighReport={sellHighReport}
                  onViewSaveDiff={onViewSaveDiff}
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
                    setCompareTarget={setCompareTarget}
                    handleToggleTrack={handleToggleTrack}
                    handleToggleCompareTray={handleToggleCompareTray}
                    compareTrayTargets={compareTray.targets}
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
                    onCompareShortlistTarget={setCompareTarget}
                  />
                </LazyBoundary>
              )}
            </>
          )}
        </div>
      </WorkspaceViewShell>

      <CompareTargetModal
        activeComparison={activeComparison}
        shortlistAdvice={
          compareTarget ? (shortlistAdviceByUid.get(compareTarget.uid) ?? null) : null
        }
        setCompareTarget={setCompareTarget}
        handleOpenTargetCard={handleOpenTargetCard}
        handleToggleTrack={handleToggleTrack}
        trackedTargets={trackedTargets}
        onAskAnalyst={onAskAnalyst}
      />

      {quoteTarget && (
        <OverlayBoundary
          scopeLabel="Agent Quote Editor"
          size="compact"
          onClose={() => setQuoteTarget(null)}
        >
          <AgentQuoteEditorModal
            target={quoteTarget}
            existingQuote={getAgentQuoteForTarget(agentQuotes, quoteTarget.uid)}
            onClose={() => setQuoteTarget(null)}
            onSave={handleSaveAgentQuote}
            onClear={handleClearAgentQuote}
          />
        </OverlayBoundary>
      )}

      <SelectionCompareDock auditPlayers={auditPlayers} onAskAnalyst={onAskAnalyst} />

      {/* Deep Shortlist Player Profile & Squad Fit Dossier */}
      {deepScoutTarget && (
        <OverlayBoundary
          scopeLabel="Scout Target Dossier"
          size="lg"
          onClose={() => setDeepScoutTarget(null)}
        >
          <ScoutTargetDetailModal
            target={deepScoutTarget}
            shortlistAdvice={shortlistAdviceByUid.get(deepScoutTarget.uid) ?? null}
            agentQuote={getAgentQuoteForTarget(agentQuotes, deepScoutTarget.uid)}
            squadPlayers={players}
            divisionBenchmarks={divisionBenchmarks}
            lastMatchTactic={lastMatchTactic}
            governance={governance}
            clubDnaWeights={clubDnaWeights}
            isTracked={isScoutTargetTracked(trackedTargets, deepScoutTarget)}
            onToggleTrack={handleToggleTrack}
            onAskAnalyst={onAskAnalyst}
            onClose={() => setDeepScoutTarget(null)}
          />
        </OverlayBoundary>
      )}
    </div>
  );
};

export const RecruitmentWorkspace = React.memo(RecruitmentWorkspaceInner);
