import { feedback } from '../utils/feedbackBus';
import { useDebouncedCallback } from '../hooks/useDebouncedCallback';
import { useSubtabTelemetry } from '../hooks/useSubtabTelemetry';
import React, { useCallback, useState, useMemo, useDeferredValue, useEffect, useRef } from 'react';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import { LazyBoundary } from './LazyBoundary';
import { Activity, BarChart3, Calendar, GitCompare, Table2, TrendingUp, Users } from 'lucide-react';
import { useInnerTabSwipe } from '../hooks/useMobileSwipeNav';
import { useInlineConfirm } from '../hooks/useInlineConfirm';
import { getMediaQuerySnapshot, subscribeToMediaQuery } from '../hooks/useIsMobileViewport';
import { isCompactTouchViewport, mediaQueryForBreakpoint } from '../utils/viewportBreakpoints';
import { getTabPanelProps } from '../hooks/useRovingTablist';
import { MobileSubTabBar } from './mobile/MobileSubTabBar';
import { EmptyStatePanel } from './EmptyStatePanel';
import { SectionHeading } from './ui/SectionHeading';
import { EMPTY_STATES, type ImportCoverage } from '../utils/emptyStateCopy';
import { PlayerRecord, ShortlistRecord } from '../types/fm27';
import type {
  ClubGovernanceState,
  DivisionBenchmarks,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
  SquadPlannerSlot,
} from '../types/fmSave';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import type { PersistedImportedTrainingSchedule } from '../services/fmStorage';
import type { DecodedMentoringGroup } from '../utils/mentoringOptimizer';
import {
  buildSquadTransferAudit,
  type ClubFinancialInput,
  type TransferActionVerdict,
} from '../utils/transferAudit';
import { clearProgressionArchive, computeProgressionDiff } from '../utils/progressionDiff';
import {
  captureEvent,
  type AnalystPromptSourceValue,
  type SquadListControlValue,
  type SquadListFilterControlValue,
  type SquadListStatusFilterValue,
  type SquadListUnitBucketValue,
} from '../utils/telemetry';
import { useDeferredProgressionArchive } from '../hooks/useDeferredProgressionArchive';
import { subscribeCrossTabStore } from '../services/crossTabSync';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { useOptionalCompareTrayActions } from '../context/CompareTrayContext';
import { buildCompareTargetFromSquadPlayer } from '../utils/recruitmentHelpers';
import {
  FM27_TOUCHLINE_ROLES,
  evaluateDualPhaseRoles,
  scoreTouchlineRole,
} from '../utils/dualPhaseRoleEngine';
import { evaluatePlayerMetaScore } from '../utils/metaScoreEngine';
import {
  AvailabilityFilter,
  EMPTY_SQUAD_NUMERIC_RANGES,
  EnrichedSquadRow,
  PersistedColumnMap,
  PositionGroupFilter,
  SQUAD_VIEW_PRESETS,
  SquadAttributeFilterRule,
  SquadColumnId,
  SquadNumericRangeFilters,
  SquadRoleMatchMode,
  SquadSortKey,
  SquadSummaryStats,
  SquadUnitFilter,
  SquadViewPresetId,
  buildEnrichedSquadRows,
  computeSquadSummary,
  isLoanedOutSquadPlayer,
  countActiveSecondaryFilters,
  countSquadPool,
  extractExpiryYear,
  filterAndSortSquadRows,
  getDefaultSortDirForKey,
  isSquadMissingMatchStats,
  loadPersistedSquadColumns,
  savePersistedSquadColumns,
} from '../utils/squadViewHelpers';
import {
  SQUAD_STATS_SORT_KEYS as STATS_SORT_KEYS,
  getSquadSortCategory,
} from '../utils/squadSortCatalog';
import { DEFAULT_SCATTER_EXPLORER_STATE } from './squad/squadTableConfig';
import type {
  ListDisplayMode,
  ScatterExplorerState,
  SquadViewMode,
} from './squad/squadTableConfig';
import {
  browserViewStorage,
  readViewPreference,
  writeViewPreference,
} from '../utils/viewPreferences';
import { coerceSquadViewMode } from './squad/squadTableConfig';
import { SquadListView } from './squad/SquadListView';
import { LazySelectionCompareDock } from './recruitment/LazySelectionCompareDock';
import { SquadSubViewSkeleton } from './WorkspaceSkeletons';
import { WorkspaceViewShell } from './shell/WorkspaceViewShell';

const EMPTY_EXTRA_SCORE_MAPS = {
  roleFitById: new Map<string, number>(),
  metaScoreById: new Map<string, number>(),
};

const EMPTY_ROLE_FILTER_FIT_MAPS = {
  ipRoleFitById: new Map<string, number>(),
  oopRoleFitById: new Map<string, number>(),
};

const EMPTY_ENRICHED_ROWS: EnrichedSquadRow[] = [];

const FILTER_TELEMETRY_DEBOUNCE_MS = 250;

function mapSquadUnitToTelemetryBucket(unit: SquadUnitFilter): SquadListUnitBucketValue {
  if (unit === 'FIRST_TEAM') return 'first_team';
  if (unit === 'YOUTH_RESERVES') return 'youth_reserves';
  if (unit === 'LOANED_OUT') return 'loaned_out';
  if (unit === 'ALL') return 'all';
  return 'custom_unit';
}

function normalizeStatusFilterForTelemetry(status: string): SquadListStatusFilterValue {
  if (status === 'Starter' || status === 'Rotation' || status === 'Youth' || status === 'Surplus') {
    return status;
  }
  return 'ALL';
}

function hasAnyActiveNumericRange(ranges: SquadNumericRangeFilters): boolean {
  return Object.values(ranges).some((range) =>
    Boolean(range && (range.min != null || range.max != null)),
  );
}

function computeRoleFitMapForPlayers(
  players: PlayerRecord[],
  roleName: string,
  phase: 'in' | 'out',
): Map<string, number> {
  const fitById = new Map<string, number>();
  if (roleName === 'ALL') return fitById;
  const roleDef = FM27_TOUCHLINE_ROLES.find((r) => r.phase === phase && r.name === roleName);
  if (!roleDef) return fitById;
  for (const p of players) {
    const scored = scoreTouchlineRole(roleDef, p);
    if (scored && Number.isFinite(scored.fit)) {
      fitById.set(p.id, scored.fit);
    }
  }
  return fitById;
}

const EMPTY_SQUAD_SUMMARY: SquadSummaryStats = {
  count: 0,
  avgAge: null,
  totalWagePw: 0,
  bannedCount: 0,
  injuredCount: 0,
  expiringSoonCount: 0,
};

const SquadAnalyticsView = createRetryableLazy(
  () =>
    import('./squad/SquadAnalyticsView').then((m) => ({
      default: m.SquadAnalyticsView,
    })),
  'SquadAnalyticsView',
);
const SquadCompareView = createRetryableLazy(
  () =>
    import('./squad/SquadCompareView').then((m) => ({
      default: m.SquadCompareView,
    })),
  'SquadCompareView',
);
const SquadTrainingView = createRetryableLazy(
  () =>
    import('./squad/SquadTrainingView').then((m) => ({
      default: m.SquadTrainingView,
    })),
  'SquadTrainingView',
);
const SquadProgressionView = createRetryableLazy(
  () =>
    import('./squad/SquadProgressionView').then((m) => ({
      default: m.SquadProgressionView,
    })),
  'SquadProgressionView',
);
const SquadMedicalFitnessView = createRetryableLazy(
  () =>
    import('./squad/SquadMedicalFitnessView').then((m) => ({
      default: m.SquadMedicalFitnessView,
    })),
  'SquadMedicalFitnessView',
);

const EMPTY_TRANSFER_VERDICT_MAP = new Map<string, TransferActionVerdict>();
const EMPTY_RECRUITMENT_TARGETS: RecruitmentTarget[] = [];

interface SquadAnalyticsTableProps {
  onRequestImport?: () => void;
  onRequestFullSync?: () => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  isColdStartHydrated?: boolean;
  players: PlayerRecord[];
  clubName?: string;
  saveDate?: string;
  finances?: ClubFinancialInput | null;
  divisionBenchmarks?: DivisionBenchmarks | null;
  governance?: ClubGovernanceState | null;
  lastMatchTactic?: LastMatchTacticBlueprint | null;
  squadPlanner?: SquadPlannerSlot[] | null;
  mentoringGroups?: DecodedMentoringGroup[];
  activeInjuries?: DecodedFmSavePayload['activeInjuries'];
  activeSuspensions?: DecodedFmSavePayload['activeSuspensions'];
  upcomingFixtures?: DecodedFmSavePayload['upcomingFixtures'];
  importedTrainingSchedule?: PersistedImportedTrainingSchedule | null;
  onChangeImportedTrainingSchedule?: (schedule: PersistedImportedTrainingSchedule | null) => void;
  nextCompetitionName?: string | null;
  isFastSync?: boolean;
  importCoverage?: ImportCoverage;
  playedMatchesCount?: number;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onAskAnalyst?: (prompt: string, source?: AnalystPromptSourceValue) => void;
  onOpenKnowledgeBase?: (topicQuery?: string) => void;
  shortlists?: ShortlistRecord[];
  onCreateShortlist?: (
    name: string,
    description: string,
    initialPlayerIds?: readonly string[],
  ) => void;
  onAddPlayersToShortlist?: (shortlistId: string, playerIds: readonly string[]) => void;
  recruitmentTargets?: RecruitmentTarget[];
  trackedTargets?: RecruitmentTarget[];
  onToggleTrackTarget?: (target: RecruitmentTarget) => void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  externalViewRequest?: { view: SquadViewMode; requestId: number } | null;
  onViewChange?: (view: SquadViewMode) => void;
  snapshotResetNonce?: number;
}

const SquadAnalyticsTableInner: React.FC<SquadAnalyticsTableProps> = ({
  onRequestImport,
  onRequestFullSync,
  onTrySampleClub,
  isLoadingSampleClub = false,
  isColdStartHydrated = true,
  onAskAnalyst,
  onOpenKnowledgeBase,
  shortlists = [],
  onCreateShortlist,
  onAddPlayersToShortlist,
  recruitmentTargets = EMPTY_RECRUITMENT_TARGETS,
  trackedTargets = EMPTY_RECRUITMENT_TARGETS,
  onToggleTrackTarget,
  onOpenShortlistTarget,
  externalViewRequest = null,
  onViewChange,
  snapshotResetNonce = 0,
  players,
  clubName,
  saveDate = '--',
  finances = null,
  divisionBenchmarks = null,
  governance = null,
  lastMatchTactic = null,
  squadPlanner = null,
  mentoringGroups = [],
  activeInjuries = [],
  activeSuspensions = [],
  upcomingFixtures = [],
  importedTrainingSchedule,
  onChangeImportedTrainingSchedule,
  nextCompetitionName = null,
  isFastSync = false,
  importCoverage,
  playedMatchesCount,
  onSelectPlayer,
}) => {
  const [viewMode, setViewMode] = useState<SquadViewMode>(() =>
    externalViewRequest && externalViewRequest.requestId > 0
      ? externalViewRequest.view
      : coerceSquadViewMode(readViewPreference(browserViewStorage(), 'squadView')),
  );
  const lastHandledViewRequestIdRef = useRef<number>(externalViewRequest?.requestId ?? 0);
  useEffect(() => {
    if (!externalViewRequest || externalViewRequest.requestId === 0) return;
    if (externalViewRequest.requestId === lastHandledViewRequestIdRef.current) return;
    lastHandledViewRequestIdRef.current = externalViewRequest.requestId;
    setViewMode(externalViewRequest.view);
  }, [externalViewRequest]);
  const handleSelectViewMode = useCallback(
    (nextView: SquadViewMode) => {
      setViewMode(nextView);
      onViewChange?.(nextView);
    },
    [onViewChange],
  );
  useInnerTabSwipe(
    ['table', 'analytics', 'compare', 'training', 'progression', 'medical'] as const,
    viewMode,
    handleSelectViewMode,
  );

  useEffect(() => {
    writeViewPreference(browserViewStorage(), 'squadView', viewMode);
  }, [viewMode]);
  useSubtabTelemetry({
    workspace: 'squad',
    activeSubtab: viewMode,
    emitOnMount: Boolean(externalViewRequest && externalViewRequest.requestId > 0),
    mountRequestKey:
      externalViewRequest && externalViewRequest.requestId > 0
        ? `squad:${externalViewRequest.requestId}`
        : null,
  });
  const { isDemoMode, sessionResetNonce, storage: sessionStorage } = useWorkspaceSession();
  const [activePresetId, setActivePresetId] = useState<SquadViewPresetId>('overview');
  const [customColumnsMap, setCustomColumnsMap] = useState<PersistedColumnMap>(() =>
    loadPersistedSquadColumns(sessionStorage),
  );
  const lastColumnSessionKeyRef = useRef<string>(`${isDemoMode}::${sessionResetNonce}`);
  const lastColumnStorageRef = useRef(sessionStorage);

  useEffect(() => {
    const nextSessionKey = `${isDemoMode}::${sessionResetNonce}`;
    if (
      lastColumnSessionKeyRef.current !== nextSessionKey ||
      lastColumnStorageRef.current !== sessionStorage
    ) {
      lastColumnSessionKeyRef.current = nextSessionKey;
      lastColumnStorageRef.current = sessionStorage;
      setCustomColumnsMap(loadPersistedSquadColumns(sessionStorage));
    }
  }, [isDemoMode, sessionResetNonce, sessionStorage]);
  const [displayMode, setDisplayMode] = useState<ListDisplayMode>(() =>
    isCompactTouchViewport() ? 'cards' : 'table',
  );
  const [displayManuallySet, setDisplayManuallySet] = useState(false);

  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [squadUnitFilter, setSquadUnitFilter] = useState<SquadUnitFilter>('FIRST_TEAM');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [posFilter, setPosFilter] = useState<PositionGroupFilter>('ALL');
  const [expiryYearFilter, setExpiryYearFilter] = useState<string>('ALL');
  const [availabilityFilter, setAvailabilityFilter] = useState<AvailabilityFilter>('ALL');
  const [numericRanges, setNumericRanges] = useState<SquadNumericRangeFilters>(
    EMPTY_SQUAD_NUMERIC_RANGES,
  );
  const [ipRoleFilter, setIpRoleFilter] = useState<string>('ALL');
  const [oopRoleFilter, setOopRoleFilter] = useState<string>('ALL');
  const [roleMatchMode, setRoleMatchMode] = useState<SquadRoleMatchMode>('assigned');
  const [roleFitMinPct, setRoleFitMinPct] = useState<number>(75);
  const [attributeRules, setAttributeRules] = useState<SquadAttributeFilterRule[]>([]);
  const [sortBy, setSortBy] = useState<SquadSortKey>('position');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);

  const [radarPlayerId, setRadarPlayerId] = useState<string>('');
  const [scatterState, setScatterState] = useState<ScatterExplorerState>(
    DEFAULT_SCATTER_EXPLORER_STATE,
  );
  const prevSnapshotResetNonceRef = useRef<number>(snapshotResetNonce);
  useEffect(() => {
    if (prevSnapshotResetNonceRef.current === snapshotResetNonce) return;
    prevSnapshotResetNonceRef.current = snapshotResetNonce;
    setScatterState(DEFAULT_SCATTER_EXPLORER_STATE);
  }, [snapshotResetNonce]);
  const compareTray = useOptionalCompareTrayActions();
  const [baselineIdx, setBaselineIdx] = useState<number>(0);
  const [showMinorProgressionShifts, setShowMinorProgressionShifts] = useState<boolean>(false);
  const [progressionDirection, setProgressionDirection] = useState<
    'ALL' | 'RISERS' | 'FALLERS' | 'STALLED_U23'
  >('ALL');
  const [expandedMinorUids, setExpandedMinorUids] = useState<Record<number, boolean>>({});
  const [progressionRefreshNonce, setProgressionRefreshNonce] = useState<number>(0);
  const progressionClearConfirm = useInlineConfirm({
    armedMessage:
      'Confirm clearing progression snapshots. Activate the confirm button to clear, or press Escape or Cancel.',
    cancelledMessage: 'Clear progression snapshots cancelled.',
    confirmedMessage: 'Progression archive cleared.',
    focusConfirmOnArm: false,
    restoreFocusOnCancel: true,
  });
  const cancelClearProgression = progressionClearConfirm.cancel;

  useEffect(() => {
    if (displayManuallySet || typeof window === 'undefined') return;
    const handleResize = () => {
      setDisplayMode(isCompactTouchViewport(window) ? 'cards' : 'table');
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [displayManuallySet]);

  const activePreset = useMemo(
    () => SQUAD_VIEW_PRESETS.find((p) => p.id === activePresetId) || SQUAD_VIEW_PRESETS[0],
    [activePresetId],
  );

  const activeColumns = useMemo<SquadColumnId[]>(() => {
    const custom = customColumnsMap[activePresetId];
    return custom && custom.length > 0 ? custom : activePreset.defaultColumns;
  }, [customColumnsMap, activePresetId, activePreset]);

  const hasCustomColumnsForPreset = Boolean(
    customColumnsMap[activePresetId] && customColumnsMap[activePresetId]!.length > 0,
  );

  const cardMetricColumns = useMemo<SquadColumnId[]>(() => {
    if (hasCustomColumnsForPreset) {
      return activeColumns.filter((c) => c !== 'pos' && c !== 'age' && c !== 'stars').slice(0, 4);
    }
    return activePreset.cardMetrics;
  }, [hasCustomColumnsForPreset, activeColumns, activePreset]);

  const needsTableData = viewMode === 'table';
  const needsRoleFit = needsTableData && sortBy === 'roleFit';
  const needsMetaScore = needsTableData && sortBy === 'metaScore';

  const extraScoreMaps = useMemo(() => {
    if (!needsTableData || (!needsRoleFit && !needsMetaScore)) {
      return EMPTY_EXTRA_SCORE_MAPS;
    }
    const roleFitById = new Map<string, number>();
    const metaScoreById = new Map<string, number>();
    for (const p of players) {
      if (needsRoleFit) {
        const dual = evaluateDualPhaseRoles(p, 1);
        const ipFit = dual.bestInPossession?.fit;
        const oopFit = dual.bestOutOfPossession?.fit;
        if (typeof ipFit === 'number' && typeof oopFit === 'number') {
          roleFitById.set(p.id, Math.round((ipFit + oopFit) / 2));
        } else if (typeof ipFit === 'number') {
          roleFitById.set(p.id, Math.round(ipFit));
        }
      }
      if (needsMetaScore) {
        const meta = evaluatePlayerMetaScore(p);
        if (typeof meta.metaScore === 'number') {
          metaScoreById.set(p.id, meta.metaScore);
        }
      }
    }
    return { roleFitById, metaScoreById };
  }, [needsTableData, players, needsRoleFit, needsMetaScore]);

  const enrichedRows = useMemo(
    () =>
      needsTableData
        ? buildEnrichedSquadRows(
            players,
            undefined,
            nextCompetitionName,
            divisionBenchmarks,
            extraScoreMaps,
            saveDate,
          )
        : EMPTY_ENRICHED_ROWS,
    [needsTableData, players, nextCompetitionName, divisionBenchmarks, extraScoreMaps, saveDate],
  );

  const squadPoolCounts = useMemo(() => countSquadPool(players), [players]);
  const firstTeamCount = squadPoolCounts.firstTeam;
  const youthReservesCount = squadPoolCounts.youthReserves;
  const hasLoanedOutPlayers = useMemo(
    () => players.some((p) => isLoanedOutSquadPlayer(p)),
    [players],
  );
  const effectiveUnitFilter: SquadUnitFilter =
    !hasLoanedOutPlayers && (youthReservesCount === 0 || firstTeamCount === 0)
      ? 'ALL'
      : squadUnitFilter;

  const missingMatchStats = useMemo(() => isSquadMissingMatchStats(players), [players]);

  const availableExpiryYears = useMemo(() => {
    const years = new Set<string>();
    for (const p of players) {
      const y = extractExpiryYear(p.expires);
      if (y) years.add(y);
    }
    return Array.from(years).sort();
  }, [players]);

  const needsIpRoleFit = needsTableData && roleMatchMode === 'fit' && ipRoleFilter !== 'ALL';
  const needsOopRoleFit = needsTableData && roleMatchMode === 'fit' && oopRoleFilter !== 'ALL';

  const roleFilterFitMaps = useMemo(() => {
    if (!needsTableData || (!needsIpRoleFit && !needsOopRoleFit)) {
      return EMPTY_ROLE_FILTER_FIT_MAPS;
    }
    return {
      ipRoleFitById: needsIpRoleFit
        ? computeRoleFitMapForPlayers(players, ipRoleFilter, 'in')
        : EMPTY_ROLE_FILTER_FIT_MAPS.ipRoleFitById,
      oopRoleFitById: needsOopRoleFit
        ? computeRoleFitMapForPlayers(players, oopRoleFilter, 'out')
        : EMPTY_ROLE_FILTER_FIT_MAPS.oopRoleFitById,
    };
  }, [needsTableData, players, needsIpRoleFit, needsOopRoleFit, ipRoleFilter, oopRoleFilter]);

  const filteredRows = useMemo(
    () =>
      needsTableData
        ? filterAndSortSquadRows(enrichedRows, {
            unit: effectiveUnitFilter,
            search: deferredSearch,
            posGroup: posFilter,
            status: statusFilter,
            expiryYear: expiryYearFilter,
            availability: availabilityFilter,
            ranges: numericRanges,
            ipRole: ipRoleFilter,
            oopRole: oopRoleFilter,
            roleMatchMode,
            roleFitMinPct,
            ipRoleFitById: roleFilterFitMaps.ipRoleFitById,
            oopRoleFitById: roleFilterFitMaps.oopRoleFitById,
            attributeRules,
            sortKey: sortBy,
            sortDir,
          })
        : EMPTY_ENRICHED_ROWS,
    [
      needsTableData,
      enrichedRows,
      effectiveUnitFilter,
      deferredSearch,
      posFilter,
      statusFilter,
      expiryYearFilter,
      availabilityFilter,
      numericRanges,
      ipRoleFilter,
      oopRoleFilter,
      roleMatchMode,
      roleFitMinPct,
      roleFilterFitMaps,
      attributeRules,
      sortBy,
      sortDir,
    ],
  );

  const defaultRowLimit = () =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 12 : 35;

  const [visibleRowLimit, setVisibleRowLimit] = useState<number>(defaultRowLimit);

  // Keep the mobile DOM cap effective: a new search/filter/sort starts from the
  // first page of results instead of retaining an expanded "Show All" limit.
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setVisibleRowLimit(12);
    } else {
      setVisibleRowLimit(35);
    }
  }, [
    search,
    effectiveUnitFilter,
    posFilter,
    statusFilter,
    expiryYearFilter,
    availabilityFilter,
    numericRanges,
    ipRoleFilter,
    oopRoleFilter,
    roleMatchMode,
    roleFitMinPct,
    attributeRules,
    sortBy,
    sortDir,
  ]);

  const visibleRows = useMemo(
    () => (needsTableData ? filteredRows.slice(0, visibleRowLimit) : EMPTY_ENRICHED_ROWS),
    [needsTableData, filteredRows, visibleRowLimit],
  );

  const summary = useMemo(
    () => (needsTableData ? computeSquadSummary(filteredRows) : EMPTY_SQUAD_SUMMARY),
    [needsTableData, filteredRows],
  );

  const activeSecondaryFilterCount = countActiveSecondaryFilters({
    posGroup: posFilter,
    status: statusFilter,
    expiryYear: expiryYearFilter,
    availability: availabilityFilter,
    ranges: numericRanges,
    ipRole: ipRoleFilter,
    oopRole: oopRoleFilter,
    attributeRules,
  });

  const sortByRef = useRef(sortBy);
  sortByRef.current = sortBy;
  const prevHasSearchRef = useRef(false);

  const squadListStateRef = useRef({
    players,
    enrichedRows,
    activePresetId,
    squadUnitFilter,
    effectiveUnitFilter,
    hasLoanedOutPlayers,
    youthReservesCount,
    firstTeamCount,
    displayMode,
    search,
    posFilter,
    statusFilter,
    expiryYearFilter,
    availabilityFilter,
    numericRanges,
    ipRoleFilter,
    oopRoleFilter,
    roleMatchMode,
    roleFitMinPct,
    roleFilterFitMaps,
    attributeRules,
    sortBy,
    sortDir,
    filtersOpen,
    columnsOpen,
    activeSecondaryFilterCount,
    filteredCount: filteredRows.length,
  });
  squadListStateRef.current = {
    players,
    enrichedRows,
    activePresetId,
    squadUnitFilter,
    effectiveUnitFilter,
    hasLoanedOutPlayers,
    youthReservesCount,
    firstTeamCount,
    displayMode,
    search,
    posFilter,
    statusFilter,
    expiryYearFilter,
    availabilityFilter,
    numericRanges,
    ipRoleFilter,
    oopRoleFilter,
    roleMatchMode,
    roleFitMinPct,
    roleFilterFitMaps,
    attributeRules,
    sortBy,
    sortDir,
    filtersOpen,
    columnsOpen,
    activeSecondaryFilterCount,
    filteredCount: filteredRows.length,
  };

  const computeNextFilteredCount = useCallback(
    (overrides: {
      unit?: SquadUnitFilter;
      search?: string;
      posGroup?: PositionGroupFilter;
      status?: string;
      expiryYear?: string;
      availability?: AvailabilityFilter;
      ranges?: SquadNumericRangeFilters;
      ipRole?: string;
      oopRole?: string;
      roleMatchMode?: SquadRoleMatchMode;
      roleFitMinPct?: number;
      attributeRules?: SquadAttributeFilterRule[];
    }): number => {
      const s = squadListStateRef.current;
      const unit: SquadUnitFilter =
        !s.hasLoanedOutPlayers && (s.youthReservesCount === 0 || s.firstTeamCount === 0)
          ? 'ALL'
          : (overrides.unit ?? s.squadUnitFilter);
      const nextIpRole = overrides.ipRole ?? s.ipRoleFilter;
      const nextOopRole = overrides.oopRole ?? s.oopRoleFilter;
      const nextMode = overrides.roleMatchMode ?? s.roleMatchMode;
      const fitMap = (
        role: string,
        prevRole: string,
        prevMap: Map<string, number>,
        phase: 'in' | 'out',
      ) =>
        nextMode === 'fit' && role !== 'ALL'
          ? role === prevRole && s.roleMatchMode === 'fit'
            ? prevMap
            : computeRoleFitMapForPlayers(s.players, role, phase)
          : EMPTY_ROLE_FILTER_FIT_MAPS.ipRoleFitById;
      return filterAndSortSquadRows(s.enrichedRows, {
        unit,
        search: overrides.search ?? s.search,
        posGroup: overrides.posGroup ?? s.posFilter,
        status: overrides.status ?? s.statusFilter,
        expiryYear: overrides.expiryYear ?? s.expiryYearFilter,
        availability: overrides.availability ?? s.availabilityFilter,
        ranges: overrides.ranges ?? s.numericRanges,
        ipRole: nextIpRole,
        oopRole: nextOopRole,
        roleMatchMode: nextMode,
        roleFitMinPct: overrides.roleFitMinPct ?? s.roleFitMinPct,
        ipRoleFitById: fitMap(nextIpRole, s.ipRoleFilter, s.roleFilterFitMaps.ipRoleFitById, 'in'),
        oopRoleFitById: fitMap(
          nextOopRole,
          s.oopRoleFilter,
          s.roleFilterFitMaps.oopRoleFitById,
          'out',
        ),
        attributeRules: overrides.attributeRules ?? s.attributeRules,
        sortKey: s.sortBy,
        sortDir: s.sortDir,
      }).length;
    },
    [],
  );

  const emitControlsChanged = useCallback(
    (
      control: SquadListControlValue,
      overrides?: {
        preset?: SquadViewPresetId;
        unit?: SquadUnitFilter;
        displayMode?: ListDisplayMode;
        sortKey?: SquadSortKey;
        sortDir?: 'asc' | 'desc';
        hasSearch?: boolean;
        resultCount?: number;
        expanded?: boolean;
      },
    ) => {
      const s = squadListStateRef.current;
      const nextUnit = overrides?.unit ?? s.squadUnitFilter;
      const nextSortKey = overrides?.sortKey ?? s.sortBy;
      captureEvent('squad_list_controls_changed', {
        control,
        preset: overrides?.preset ?? s.activePresetId,
        unit_bucket: mapSquadUnitToTelemetryBucket(nextUnit),
        display_mode: overrides?.displayMode ?? s.displayMode,
        sort_category: getSquadSortCategory(nextSortKey),
        direction: overrides?.sortDir ?? s.sortDir,
        has_search: overrides?.hasSearch ?? s.search.trim().length > 0,
        active_filter_count: s.activeSecondaryFilterCount,
        result_count: overrides?.resultCount ?? s.filteredCount,
        ...(overrides?.expanded !== undefined ? { expanded: overrides.expanded } : {}),
      });
    },
    [],
  );

  const emitListFiltered = useCallback(
    (
      control: SquadListFilterControlValue,
      overrides?: {
        posGroup?: PositionGroupFilter;
        status?: string;
        expiryYear?: string;
        availability?: AvailabilityFilter;
        ranges?: SquadNumericRangeFilters;
        ipRole?: string;
        oopRole?: string;
        roleMatchMode?: SquadRoleMatchMode;
        roleFitMinPct?: number;
        attributeRules?: SquadAttributeFilterRule[];
        search?: string;
      },
    ) => {
      const s = squadListStateRef.current;
      const nextPos = overrides?.posGroup ?? s.posFilter;
      const nextStatus = overrides?.status ?? s.statusFilter;
      const nextExpiryYear = overrides?.expiryYear ?? s.expiryYearFilter;
      const nextAvailability = overrides?.availability ?? s.availabilityFilter;
      const nextRanges = overrides?.ranges ?? s.numericRanges;
      const nextIpRole = overrides?.ipRole ?? s.ipRoleFilter;
      const nextOopRole = overrides?.oopRole ?? s.oopRoleFilter;
      const nextAttributeRules = overrides?.attributeRules ?? s.attributeRules;
      const activeFilterCount = countActiveSecondaryFilters({
        posGroup: nextPos,
        status: nextStatus,
        expiryYear: nextExpiryYear,
        availability: nextAvailability,
        ranges: nextRanges,
        ipRole: nextIpRole,
        oopRole: nextOopRole,
        attributeRules: nextAttributeRules,
      });
      const resultCount = computeNextFilteredCount({
        posGroup: nextPos,
        status: nextStatus,
        expiryYear: nextExpiryYear,
        availability: nextAvailability,
        ranges: nextRanges,
        ipRole: nextIpRole,
        oopRole: nextOopRole,
        roleMatchMode: overrides?.roleMatchMode ?? s.roleMatchMode,
        roleFitMinPct: overrides?.roleFitMinPct ?? s.roleFitMinPct,
        attributeRules: nextAttributeRules,
        search: overrides?.search,
      });
      captureEvent('squad_list_filtered', {
        control,
        position_group: nextPos,
        status_filter: normalizeStatusFilterForTelemetry(nextStatus),
        availability: nextAvailability,
        has_expiry_year: nextExpiryYear !== 'ALL',
        has_numeric_range: hasAnyActiveNumericRange(nextRanges),
        has_role_filter: nextIpRole !== 'ALL' || nextOopRole !== 'ALL',
        attribute_rule_count: nextAttributeRules.length,
        active_filter_count: activeFilterCount,
        result_count: resultCount,
      });
    },
    [computeNextFilteredCount],
  );

  const { schedule: scheduleDebouncedFilterEvent, cancel: cancelDebouncedFilterEvent } =
    useDebouncedCallback((control: SquadListFilterControlValue) => {
      emitListFiltered(control);
    }, FILTER_TELEMETRY_DEBOUNCE_MS);

  const handleSquadUnitFilterChange = useCallback(
    (next: React.SetStateAction<SquadUnitFilter>) => {
      const prev = squadListStateRef.current.squadUnitFilter;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setSquadUnitFilter(resolved);
      if (resolved === prev) return;
      emitControlsChanged('unit', {
        unit: resolved,
        resultCount: computeNextFilteredCount({ unit: resolved }),
      });
    },
    [computeNextFilteredCount, emitControlsChanged],
  );

  const handleActivePresetChange = useCallback(
    (next: React.SetStateAction<SquadViewPresetId>) => {
      const prev = squadListStateRef.current.activePresetId;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setActivePresetId(resolved);
      if (resolved === prev) return;
      emitControlsChanged('preset', { preset: resolved });
    },
    [emitControlsChanged],
  );

  const handleSearchChange = useCallback(
    (next: React.SetStateAction<string>) => {
      const prev = squadListStateRef.current.search;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setSearch(resolved);
      const nextHasSearch = resolved.trim().length > 0;
      if (nextHasSearch !== prevHasSearchRef.current) {
        prevHasSearchRef.current = nextHasSearch;
        emitControlsChanged('search', {
          hasSearch: nextHasSearch,
          resultCount: computeNextFilteredCount({ search: resolved }),
        });
      }
    },
    [computeNextFilteredCount, emitControlsChanged],
  );

  const handleDisplayModeChange = useCallback(
    (next: React.SetStateAction<ListDisplayMode>) => {
      const prev = squadListStateRef.current.displayMode;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setDisplayMode(resolved);
      if (resolved === prev) return;
      emitControlsChanged('display_mode', { displayMode: resolved });
    },
    [emitControlsChanged],
  );

  const handleSortDirChange = useCallback(
    (next: React.SetStateAction<'asc' | 'desc'>) => {
      const prev = squadListStateRef.current.sortDir;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setSortDir(resolved);
      if (resolved === prev) return;
      emitControlsChanged('sort_dir', { sortDir: resolved });
    },
    [emitControlsChanged],
  );

  const handleFiltersOpenChange = useCallback(
    (next: React.SetStateAction<boolean>) => {
      const prev = squadListStateRef.current.filtersOpen;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setFiltersOpen(resolved);
      if (typeof next === 'function' && resolved !== prev) {
        emitControlsChanged('filters_drawer', { expanded: resolved });
      }
    },
    [emitControlsChanged],
  );

  const handleColumnsOpenChange = useCallback(
    (next: React.SetStateAction<boolean>) => {
      const prev = squadListStateRef.current.columnsOpen;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setColumnsOpen(resolved);
      if (typeof next === 'function' && resolved !== prev) {
        emitControlsChanged('columns_drawer', { expanded: resolved });
      }
    },
    [emitControlsChanged],
  );

  const handlePosFilterChange = useCallback(
    (next: React.SetStateAction<PositionGroupFilter>) => {
      const prev = squadListStateRef.current.posFilter;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setPosFilter(resolved);
      if (resolved === prev) return;
      emitListFiltered('position', { posGroup: resolved });
    },
    [emitListFiltered],
  );

  const handleStatusFilterChange = useCallback(
    (next: React.SetStateAction<string>) => {
      const prev = squadListStateRef.current.statusFilter;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setStatusFilter(resolved);
      if (resolved === prev) return;
      emitListFiltered('status', { status: resolved });
    },
    [emitListFiltered],
  );

  const handleAvailabilityFilterChange = useCallback(
    (next: React.SetStateAction<AvailabilityFilter>) => {
      const prev = squadListStateRef.current.availabilityFilter;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setAvailabilityFilter(resolved);
      if (resolved === prev) return;
      emitListFiltered('availability', { availability: resolved });
    },
    [emitListFiltered],
  );

  const handleExpiryYearFilterChange = useCallback(
    (next: React.SetStateAction<string>) => {
      const prev = squadListStateRef.current.expiryYearFilter;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setExpiryYearFilter(resolved);
      if (resolved === prev) return;
      emitListFiltered('expiry_year', { expiryYear: resolved });
    },
    [emitListFiltered],
  );

  const handleNumericRangesChange = useCallback(
    (next: React.SetStateAction<SquadNumericRangeFilters>) => {
      setNumericRanges(next);
      scheduleDebouncedFilterEvent('numeric_range');
    },
    [scheduleDebouncedFilterEvent],
  );

  const handleIpRoleFilterChange = useCallback(
    (next: React.SetStateAction<string>) => {
      const prev = squadListStateRef.current.ipRoleFilter;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setIpRoleFilter(resolved);
      if (resolved === prev) return;
      emitListFiltered('role_filter', { ipRole: resolved });
    },
    [emitListFiltered],
  );

  const handleOopRoleFilterChange = useCallback(
    (next: React.SetStateAction<string>) => {
      const prev = squadListStateRef.current.oopRoleFilter;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setOopRoleFilter(resolved);
      if (resolved === prev) return;
      emitListFiltered('role_filter', { oopRole: resolved });
    },
    [emitListFiltered],
  );

  const handleRoleMatchModeChange = useCallback(
    (next: React.SetStateAction<SquadRoleMatchMode>) => {
      const prev = squadListStateRef.current.roleMatchMode;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setRoleMatchMode(resolved);
      if (resolved === prev) return;
      emitListFiltered('role_filter', { roleMatchMode: resolved });
    },
    [emitListFiltered],
  );

  const handleRoleFitMinPctChange = useCallback(
    (next: React.SetStateAction<number>) => {
      setRoleFitMinPct(next);
      scheduleDebouncedFilterEvent('role_filter');
    },
    [scheduleDebouncedFilterEvent],
  );

  const handleAttributeRulesChange = useCallback(
    (next: React.SetStateAction<SquadAttributeFilterRule[]>) => {
      const prev = squadListStateRef.current.attributeRules;
      const resolved = typeof next === 'function' ? next(prev) : next;
      setAttributeRules(resolved);
      if (resolved.length !== prev.length) {
        cancelDebouncedFilterEvent();
        emitListFiltered('attribute_rule', { attributeRules: resolved });
      } else {
        scheduleDebouncedFilterEvent('attribute_rule');
      }
    },
    [emitListFiltered, scheduleDebouncedFilterEvent],
  );

  const handleSortSelect = useCallback(
    (nextKey: SquadSortKey) => {
      const nextDir = getDefaultSortDirForKey(nextKey);
      setSortBy(nextKey);
      setSortDir(nextDir);
      emitControlsChanged('sort_key', { sortKey: nextKey, sortDir: nextDir });
    },
    [emitControlsChanged],
  );

  const handleHeaderSortClick = useCallback(
    (nextKey: SquadSortKey) => {
      if (sortByRef.current === nextKey) {
        const nextDir = squadListStateRef.current.sortDir === 'asc' ? 'desc' : 'asc';
        setSortDir(nextDir);
        emitControlsChanged('sort_dir', { sortKey: nextKey, sortDir: nextDir });
      } else {
        const nextDir = getDefaultSortDirForKey(nextKey);
        setSortBy(nextKey);
        setSortDir(nextDir);
        emitControlsChanged('sort_key', { sortKey: nextKey, sortDir: nextDir });
      }
    },
    [emitControlsChanged],
  );

  const handleToggleColumn = useCallback(
    (colId: SquadColumnId) => {
      const current = activeColumns;
      let next: SquadColumnId[];
      let action: 'column_added' | 'column_removed';
      if (current.includes(colId)) {
        if (current.length <= 1) return; // keep at least 1 column
        next = current.filter((c) => c !== colId);
        action = 'column_removed';
      } else {
        next = [...current, colId];
        action = 'column_added';
      }
      const updatedMap: PersistedColumnMap = { ...customColumnsMap, [activePresetId]: next };
      setCustomColumnsMap(updatedMap);
      savePersistedSquadColumns(updatedMap, sessionStorage);
      captureEvent('squad_list_columns_changed', {
        action,
        preset: activePresetId,
        column_count: next.length,
        is_custom: true,
      });
    },
    [activeColumns, customColumnsMap, activePresetId, sessionStorage],
  );

  const handleResetPresetColumns = useCallback(() => {
    const updatedMap: PersistedColumnMap = { ...customColumnsMap };
    delete updatedMap[activePresetId];
    setCustomColumnsMap(updatedMap);
    savePersistedSquadColumns(updatedMap, sessionStorage);
    captureEvent('squad_list_columns_changed', {
      action: 'preset_reset',
      preset: activePresetId,
      column_count: activePreset.defaultColumns.length,
      is_custom: false,
    });
  }, [customColumnsMap, activePresetId, activePreset.defaultColumns.length, sessionStorage]);

  const handleResetFilters = useCallback(() => {
    cancelDebouncedFilterEvent();
    prevHasSearchRef.current = false;
    setPosFilter('ALL');
    setStatusFilter('ALL');
    setExpiryYearFilter('ALL');
    setAvailabilityFilter('ALL');
    setNumericRanges(EMPTY_SQUAD_NUMERIC_RANGES);
    setIpRoleFilter('ALL');
    setOopRoleFilter('ALL');
    setRoleMatchMode('assigned');
    setRoleFitMinPct(75);
    setAttributeRules([]);
    setSearch('');
    emitListFiltered('reset', {
      posGroup: 'ALL',
      status: 'ALL',
      expiryYear: 'ALL',
      availability: 'ALL',
      ranges: EMPTY_SQUAD_NUMERIC_RANGES,
      ipRole: 'ALL',
      oopRole: 'ALL',
      roleMatchMode: 'assigned',
      roleFitMinPct: 75,
      attributeRules: [],
      search: '',
    });
  }, [emitListFiltered]);

  const handleComparePlayer = useCallback(
    (target: PlayerRecord) => {
      const primaryPos = (target.position || '').split(/[/,\s(]+/)[0];
      const samePosPeer = players.find(
        (other) =>
          other.id !== target.id &&
          primaryPos &&
          (other.position || '').split(/[/,\s(]+/)[0] === primaryPos,
      );
      const peer = samePosPeer ?? players.find((other) => other.id !== target.id) ?? null;
      if (compareTray) {
        const nextTargets = [buildCompareTargetFromSquadPlayer(target, clubName)];
        if (peer) {
          nextTargets.push(buildCompareTargetFromSquadPlayer(peer, clubName));
        }
        compareTray.setTargets(nextTargets);
      }
      handleSelectViewMode('compare');
    },
    [players, compareTray, clubName, handleSelectViewMode],
  );

  const handleClearProgressionSnapshots = () => {
    if (!progressionClearConfirm.armed) {
      progressionClearConfirm.arm();
      return;
    }
    const clearedCount = progressionArchive.length;
    const ok = clearProgressionArchive(sessionStorage);
    if (!ok) {
      progressionClearConfirm.cancel({ restoreFocus: false, silent: true });
      feedback.error('Could not clear progression archive — storage is unavailable.');
      return;
    }
    captureEvent('squad_progression_snapshots_cleared', { cleared_count: clearedCount });
    progressionClearConfirm.complete('Progression archive cleared.');
    setBaselineIdx(0);
    setProgressionRefreshNonce((n) => n + 1);
    feedback.success('Progression archive cleared');
  };

  const needsProgression = viewMode === 'progression';
  const needsTransferAudit =
    viewMode === 'analytics' || (viewMode === 'table' && displayMode === 'cards');

  useEffect(() => {
    if (isDemoMode) return;
    const unsubColumns = subscribeCrossTabStore('squadCustomColumns', () => {
      setCustomColumnsMap(loadPersistedSquadColumns(sessionStorage));
    });
    return () => {
      unsubColumns();
    };
  }, [isDemoMode, sessionStorage]);

  const progressionArchive = useDeferredProgressionArchive({
    storage: sessionStorage,
    enabled: needsProgression,
    isDemoMode,
    subscribeCrossTab: true,
    sessionResetNonce,
    snapshotResetNonce,
    refreshNonce: progressionRefreshNonce,
    refreshToken: players,
  });

  useEffect(() => {
    if (viewMode !== 'progression' || progressionArchive.length === 0) {
      cancelClearProgression({ restoreFocus: false, silent: true });
    }
  }, [viewMode, progressionArchive.length, cancelClearProgression]);

  const hasFinances = finances !== null && finances !== undefined;
  const financesBalanceNum = finances?.balanceNum;
  const financesWagePayrollWeekly = finances?.wagePayrollWeekly;
  const financesWageBudgetWeekly = finances?.wageBudgetWeekly;
  const financesTransferBudgetRemaining = finances?.transferBudgetRemaining;
  const financesBalanceLabel = finances?.balanceLabel;
  const financesWageSpendLabel = finances?.wageSpendLabel;
  const financesMonthlyBurnRate = finances?.monthlyBurnRate;

  const normalizedFinances = useMemo<ClubFinancialInput | undefined>(
    () =>
      hasFinances
        ? {
            balanceNum: financesBalanceNum,
            wagePayrollWeekly: financesWagePayrollWeekly,
            wageBudgetWeekly: financesWageBudgetWeekly,
            transferBudgetRemaining: financesTransferBudgetRemaining,
            balanceLabel: financesBalanceLabel,
            wageSpendLabel: financesWageSpendLabel,
            monthlyBurnRate: financesMonthlyBurnRate,
          }
        : undefined,
    [
      hasFinances,
      financesBalanceNum,
      financesWagePayrollWeekly,
      financesWageBudgetWeekly,
      financesTransferBudgetRemaining,
      financesBalanceLabel,
      financesWageSpendLabel,
      financesMonthlyBurnRate,
    ],
  );

  const captainName = governance?.captaincy?.captainName ?? null;
  const viceCaptainName = governance?.captaincy?.viceCaptainName ?? null;

  const squadTransferAudit = useMemo(
    () =>
      needsTransferAudit
        ? buildSquadTransferAudit(players, saveDate, normalizedFinances, divisionBenchmarks, {
            captainNames: [captainName, viceCaptainName].filter((n): n is string =>
              Boolean(n && n.trim()),
            ),
          })
        : null,
    [
      needsTransferAudit,
      players,
      saveDate,
      normalizedFinances,
      divisionBenchmarks,
      captainName,
      viceCaptainName,
    ],
  );

  const transferVerdictById = useMemo(
    () =>
      squadTransferAudit
        ? new Map(squadTransferAudit.playerAdvice.map((item) => [item.player.id, item.verdict]))
        : EMPTY_TRANSFER_VERDICT_MAP,
    [squadTransferAudit],
  );

  const progressionDiff = useMemo(() => {
    if (!needsProgression || progressionArchive.length < 2) return null;
    const safeBaselineIdx = Math.max(0, Math.min(baselineIdx, progressionArchive.length - 2));
    const baseline = progressionArchive[safeBaselineIdx];
    const latest = progressionArchive[progressionArchive.length - 1];
    return computeProgressionDiff(baseline, latest, {
      players,
      snapshotSpanCount: progressionArchive.length - safeBaselineIdx,
    });
  }, [needsProgression, progressionArchive, baselineIdx, players]);

  const activeRadarPlayer = useMemo(() => {
    if (players.length === 0) return null;
    return players.find((p) => p.id === radarPlayerId) || players[0];
  }, [players, radarPlayerId]);

  const showStatsNotice =
    missingMatchStats && (activePresetId === 'stats' || STATS_SORT_KEYS.has(sortBy));
  const statsNoticeMode: 'fast_sync' | 'preseason' | 'unavailable' | 'squad_view' =
    importCoverage === 'squad_view'
      ? 'squad_view'
      : isFastSync
        ? 'fast_sync'
        : typeof playedMatchesCount === 'number' && playedMatchesCount === 0
          ? 'preseason'
          : 'unavailable';

  const [isMobileSm, setIsMobileSm] = useState(() =>
    getMediaQuerySnapshot(mediaQueryForBreakpoint('sm')),
  );
  useEffect(() => {
    const query = mediaQueryForBreakpoint('sm');
    setIsMobileSm(getMediaQuerySnapshot(query));
    return subscribeToMediaQuery(query, () => setIsMobileSm(getMediaQuerySnapshot(query)));
  }, []);
  const sectionTitle = clubName && clubName !== '--' ? `${clubName} Squad` : 'Squad Database';

  const shellHeader = (
    <div className="flex flex-col desktop-shell:flex-row desktop-shell:items-center desktop-shell:justify-between gap-2 min-w-0">
      {isMobileSm && (
        <SectionHeading level={1} scale="page" className="sr-only sm:hidden">
          {sectionTitle}
        </SectionHeading>
      )}
      <div className="hidden sm:flex items-center justify-between sm:justify-start gap-2 min-w-0">
        <SectionHeading level={isMobileSm ? 2 : 1} scale="page" className="text-slate-100 truncate">
          {sectionTitle}
        </SectionHeading>
        {players.length > 0 && (
          <div className="flex shrink-0 items-center gap-1">
            <span className="rounded-md bg-slate-800 border border-slate-700 px-2 py-0.5 type-meta font-mono font-semibold text-slate-200">
              {firstTeamCount} 1st Team
            </span>
            <span className="rounded-md bg-slate-800 px-2 py-0.5 type-meta font-mono font-semibold text-slate-300">
              {squadPoolCounts.fullPool} Pool
            </span>
          </div>
        )}
      </div>

      {players.length > 0 && (
        <MobileSubTabBar
          idPrefix="squad-views"
          ariaLabel="Squad views"
          layout="wrap"
          className="desktop-shell:shrink-0"
          activeId={viewMode}
          onChange={handleSelectViewMode}
          items={[
            {
              id: 'table',
              label: 'Players',
              icon: <Table2 className="w-3.5 h-3.5 hidden sm:inline" />,
            },
            {
              id: 'analytics',
              label: 'Analytics',
              icon: <BarChart3 className="w-3.5 h-3.5 hidden sm:inline" />,
            },
            {
              id: 'compare',
              label: 'Compare',
              icon: <GitCompare className="w-3.5 h-3.5 hidden sm:inline" />,
            },
            {
              id: 'training',
              label: 'Training',
              icon: <Calendar className="w-3.5 h-3.5 hidden sm:inline" />,
            },
            {
              id: 'progression',
              label: 'Progress',
              icon: <TrendingUp className="w-3.5 h-3.5 hidden sm:inline" />,
            },
            {
              id: 'medical',
              label: 'Medical',
              icon: <Activity className="w-3.5 h-3.5 hidden sm:inline" />,
            },
          ]}
        />
      )}
    </div>
  );

  return (
    <div className="space-y-3">
      <WorkspaceViewShell header={shellHeader} contentClassName="p-3">
        <div {...(players.length > 0 ? getTabPanelProps('squad-views', viewMode) : {})}>
          {players.length === 0 ? (
            <div className="py-6">
              <EmptyStatePanel
                copy={EMPTY_STATES.squad}
                onRequestImport={onRequestImport}
                onTrySampleClub={onTrySampleClub}
                isLoadingSampleClub={isLoadingSampleClub}
                isColdStartHydrated={isColdStartHydrated}
                icon={<Users className="h-5 w-5" />}
                headingLevel={2}
              />
            </div>
          ) : viewMode === 'analytics' && squadTransferAudit ? (
            <LazyBoundary
              key="analytics"
              scopeLabel="Squad Analytics"
              fallback={<SquadSubViewSkeleton variant="analytics" />}
            >
              <SquadAnalyticsView
                players={players}
                lastMatchTactic={lastMatchTactic}
                squadPlanner={squadPlanner}
                onSelectPlayer={onSelectPlayer}
                activeRadarPlayer={activeRadarPlayer}
                setRadarPlayerId={setRadarPlayerId}
                squadTransferAudit={squadTransferAudit}
                recruitmentTargets={recruitmentTargets}
                scatterState={scatterState}
                onChangeScatterState={setScatterState}
                missingMatchStats={missingMatchStats}
                statsNoticeMode={statsNoticeMode}
                importCoverage={importCoverage}
                isFastSync={isFastSync}
                onRequestImport={onRequestImport}
                onRequestFullSync={onRequestFullSync}
              />
            </LazyBoundary>
          ) : viewMode === 'compare' ? (
            <LazyBoundary
              key="compare"
              scopeLabel="Player Comparison"
              fallback={<SquadSubViewSkeleton variant="compare" />}
            >
              <SquadCompareView players={players} clubName={clubName} onAskAnalyst={onAskAnalyst} />
            </LazyBoundary>
          ) : viewMode === 'training' ? (
            <LazyBoundary
              key="training"
              scopeLabel="Squad Training"
              fallback={<SquadSubViewSkeleton variant="analytics" />}
            >
              <SquadTrainingView
                players={players}
                mentoringGroups={mentoringGroups}
                recruitmentTargets={recruitmentTargets}
                finances={finances}
                trackedTargets={trackedTargets}
                onToggleTrackTarget={onToggleTrackTarget}
                activeInjuries={activeInjuries}
                clubName={clubName}
                snapshotResetNonce={snapshotResetNonce}
                saveDate={saveDate}
                upcomingFixtures={upcomingFixtures}
                importedSchedule={importedTrainingSchedule}
                onChangeImportedSchedule={onChangeImportedTrainingSchedule}
                onSelectPlayer={onSelectPlayer}
                isFastSync={isFastSync}
                importCoverage={importCoverage}
                onRequestFullSync={onRequestFullSync}
                onRequestImport={onRequestImport}
                onTrySampleClub={onTrySampleClub}
                isLoadingSampleClub={isLoadingSampleClub}
                isColdStartHydrated={isColdStartHydrated}
                onAskAnalyst={onAskAnalyst}
                onOpenKnowledgeBase={onOpenKnowledgeBase}
              />
            </LazyBoundary>
          ) : viewMode === 'progression' ? (
            <LazyBoundary
              key="progression"
              scopeLabel="Squad Progression"
              fallback={<SquadSubViewSkeleton variant="progression" />}
            >
              <SquadProgressionView
                progressionArchive={progressionArchive}
                progressionDiff={progressionDiff}
                baselineIdx={baselineIdx}
                setBaselineIdx={setBaselineIdx}
                confirmClearProgression={progressionClearConfirm.armed}
                handleClearProgressionSnapshots={handleClearProgressionSnapshots}
                onCancelClearProgression={() =>
                  progressionClearConfirm.cancel({ restoreFocus: true })
                }
                clearTriggerRef={progressionClearConfirm.triggerRef}
                clearStatusMessage={progressionClearConfirm.statusMessage}
                clearStatusRegionProps={progressionClearConfirm.statusRegionProps}
                progressionDirection={progressionDirection}
                setProgressionDirection={setProgressionDirection}
                showMinorProgressionShifts={showMinorProgressionShifts}
                setShowMinorProgressionShifts={setShowMinorProgressionShifts}
                expandedMinorUids={expandedMinorUids}
                setExpandedMinorUids={setExpandedMinorUids}
                players={players}
                onSelectPlayer={onSelectPlayer}
                onOpenShortlistTarget={onOpenShortlistTarget}
                recruitmentTargets={recruitmentTargets}
                trackedTargets={trackedTargets}
                onToggleTrackTarget={onToggleTrackTarget}
                onRequestImport={onRequestImport}
              />
            </LazyBoundary>
          ) : viewMode === 'medical' ? (
            <LazyBoundary
              key="medical"
              scopeLabel="Squad Medical & Fitness"
              fallback={<SquadSubViewSkeleton variant="analytics" />}
            >
              <SquadMedicalFitnessView
                players={players}
                activeInjuries={activeInjuries}
                activeSuspensions={activeSuspensions}
                upcomingFixtures={upcomingFixtures}
                onSelectPlayer={onSelectPlayer}
                isFastSync={isFastSync}
                onRequestFullSync={onRequestFullSync}
                importCoverage={importCoverage}
                onRequestImport={onRequestImport}
              />
            </LazyBoundary>
          ) : (
            /* ── MAIN SQUAD LIST VIEW ── */
            <SquadListView
              youthReservesCount={youthReservesCount}
              firstTeamCount={firstTeamCount}
              players={players}
              squadUnitFilter={squadUnitFilter}
              setSquadUnitFilter={handleSquadUnitFilterChange}
              activePresetId={activePresetId}
              setActivePresetId={handleActivePresetChange}
              search={search}
              setSearch={handleSearchChange}
              sortBy={sortBy}
              sortDir={sortDir}
              setSortDir={handleSortDirChange}
              handleSortSelect={handleSortSelect}
              filtersOpen={filtersOpen}
              setFiltersOpen={handleFiltersOpenChange}
              columnsOpen={columnsOpen}
              setColumnsOpen={handleColumnsOpenChange}
              activeSecondaryFilterCount={activeSecondaryFilterCount}
              hasCustomColumnsForPreset={hasCustomColumnsForPreset}
              displayMode={displayMode}
              setDisplayMode={handleDisplayModeChange}
              setDisplayManuallySet={setDisplayManuallySet}
              posFilter={posFilter}
              setPosFilter={handlePosFilterChange}
              statusFilter={statusFilter}
              setStatusFilter={handleStatusFilterChange}
              availabilityFilter={availabilityFilter}
              setAvailabilityFilter={handleAvailabilityFilterChange}
              availableExpiryYears={availableExpiryYears}
              expiryYearFilter={expiryYearFilter}
              setExpiryYearFilter={handleExpiryYearFilterChange}
              numericRanges={numericRanges}
              setNumericRanges={handleNumericRangesChange}
              ipRoleFilter={ipRoleFilter}
              setIpRoleFilter={handleIpRoleFilterChange}
              oopRoleFilter={oopRoleFilter}
              setOopRoleFilter={handleOopRoleFilterChange}
              roleMatchMode={roleMatchMode}
              setRoleMatchMode={handleRoleMatchModeChange}
              roleFitMinPct={roleFitMinPct}
              setRoleFitMinPct={handleRoleFitMinPctChange}
              attributeRules={attributeRules}
              setAttributeRules={handleAttributeRulesChange}
              handleResetFilters={handleResetFilters}
              activePreset={activePreset}
              handleResetPresetColumns={handleResetPresetColumns}
              activeColumns={activeColumns}
              handleToggleColumn={handleToggleColumn}
              summary={summary}
              showStatsNotice={showStatsNotice}
              statsNoticeMode={statsNoticeMode}
              onRequestImport={onRequestImport}
              onRequestFullSync={onRequestFullSync}
              filteredRows={filteredRows}
              visibleRows={visibleRows}
              onSelectPlayer={onSelectPlayer}
              onComparePlayer={handleComparePlayer}
              divisionBenchmarks={divisionBenchmarks}
              lastMatchTactic={lastMatchTactic}
              governance={governance}
              transferVerdictById={transferVerdictById}
              cardMetricColumns={cardMetricColumns}
              handleHeaderSortClick={handleHeaderSortClick}
              setVisibleRowLimit={setVisibleRowLimit}
              clubName={clubName}
              shortlists={shortlists}
              onCreateShortlist={onCreateShortlist}
              onAddPlayersToShortlist={onAddPlayersToShortlist}
            />
          )}
        </div>
      </WorkspaceViewShell>
      {/* Same shared tray as Transfers, hidden on Squad Compare to avoid duplicate controls. */}
      {viewMode !== 'compare' && (
        <LazySelectionCompareDock auditPlayers={players} onAskAnalyst={onAskAnalyst} />
      )}
    </div>
  );
};

export const SquadAnalyticsTable = React.memo(SquadAnalyticsTableInner);

export default SquadAnalyticsTable;
