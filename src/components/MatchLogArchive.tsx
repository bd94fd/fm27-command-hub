import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import type { MatchesFocusTarget, MatchesPanel } from '../utils/navigationUrl';
import { Calendar, ChevronDown, ChevronUp, Filter, Trophy, X } from 'lucide-react';
import { LazyBoundary } from './LazyBoundary';
import { DisclosureButton } from './DisclosureButton';
import { ToggleButton } from './ToggleButton';
import { ChartStackSkeleton } from './WorkspaceSkeletons';
import { hubAuthFetch } from '../utils/hubAuth';
import { useInnerTabSwipe } from '../hooks/useMobileSwipeNav';
import { resolveNeighborFocusKeys, useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import { getTabPanelProps } from '../hooks/useRovingTablist';
import { useCurrency } from '../context/CurrencyContext';
import { EmptyStatePanel } from './EmptyStatePanel';
import { FilterResultsStatus } from './ui/FilterResultsStatus';
import { FilteredEmptyState, type FilteredEmptyStateBadge } from './ui/FilteredEmptyState';
import { PartialSaveNotice } from './ui/PartialSaveNotice';
import { KpiStrip, KpiTile } from './KpiTile';
import { SectionHeading } from './ui/SectionHeading';
import {
  EMPTY_STATES,
  PARTIAL_IMPORT_EMPTY_STATES,
  type ImportCoverage,
} from '../utils/emptyStateCopy';
import { MobileSubTabBar } from './mobile/MobileSubTabBar';
import { MobileSummaryBar } from './mobile/MobileSummaryBar';
import { MatchLogEntry } from '../types/fm27';
import type { UpcomingFixtureRecord } from '../types/fmSave';
import { buildFixtureRunInSummary, type FixtureRunInStandingInput } from '../utils/fixtureRunIn';
import { FixtureRunInStrip } from './FixtureRunInStrip';
import { buildMatchMomentumSummary, buildSeasonChronicle } from '../utils/seasonInsights';
import {
  buildFormationSplits,
  buildVenueSplits,
  classifyMatchEntryBucket,
  deriveFootballSeasonLabel,
  extractMatchFormations,
  formatCompetitionFilterLabel,
  getCupOutcomeNote,
  MatchCompetitionFilter,
  matchesEntryCompetitionFilter,
  matchesFormationFilter,
  matchesVenueFilter,
  MatchFormationFilter,
  MatchVenueFilter,
  normalizeManagerNote,
  parseScoreGoals,
  summarizeMatchesByScope,
  UNTAGGED_FORMATION,
} from '../utils/matchScopeHelpers';
import { MatchLogCard } from './MatchLogCard';
import { MatchSplitsBreakdown } from './MatchSplitsBreakdown';
import { OpponentConquestDexPanel } from './OpponentConquestDexPanel';
import { SavedMatchTablesBar } from './SavedMatchTablesBar';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { subscribeCrossTabStore } from '../services/crossTabSync';
import { createMemoryStorage } from '../utils/browserStorage';
import { formatStorageWriteWarning } from '../utils/feedbackBus';
import {
  computeSavedMatchTableSummary,
  createSavedMatchTable,
  deleteSavedMatchTable,
  readSavedMatchTables,
  renameSavedMatchTable,
  writeSavedMatchTables,
  type SavedMatchTable,
  type SavedMatchTableFilters,
} from '../utils/savedMatchTables';
import { buildOpponentConquestSummary, matchesOpponentFilter } from '../utils/opponentConquest';
import { WorkspaceHeaderRow, WorkspaceViewShell } from './shell/WorkspaceViewShell';
import { MISSING_VALUE } from '../utils/formatting';
import {
  captureEvent,
  classifyAiFailure,
  reportStorageWriteFailure,
  type ConquestDexFilterSourceValue,
  type MatchLogCompetitionFilterValue,
  type MatchLogFilterControlValue,
  type MatchLogFilterSurfaceValue,
  type MatchLogSeasonScopeValue,
  type MatchLogVenueFilterValue,
} from '../utils/telemetry';

function resolveMatchLogSeasonScope(
  season: string,
  currentSeason: string,
): MatchLogSeasonScopeValue {
  if (season === 'ALL') return 'all';
  return season === currentSeason ? 'current' : 'historical';
}
import { useSubtabTelemetry } from '../hooks/useSubtabTelemetry';

const DEFAULT_AI_DEBRIEF_TIMEOUT_MS = 55_000;

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: unknown }).name === 'AbortError';
}

const EMPTY_VENUE_SPLITS = buildVenueSplits([]);
const EMPTY_FORMATION_SPLITS = buildFormationSplits([]);
const EMPTY_OPPONENT_CONQUEST_SUMMARY = buildOpponentConquestSummary([]);
const EMPTY_MOMENTUM_SUMMARY = buildMatchMomentumSummary([]);
const EMPTY_SEASON_CHRONICLE: ReturnType<typeof buildSeasonChronicle> = [];

const MatchXgMomentumChart = createRetryableLazy(
  () =>
    import('./charts/MatchXgMomentumChart').then((m) => ({
      default: m.MatchXgMomentumChart,
    })),
  'MatchLogArchive:MatchXgMomentumChart',
);
const MatchdayXgPulseRibbon = createRetryableLazy(
  () =>
    import('./charts/WageValueAndPulseCharts').then((m) => ({
      default: m.MatchdayXgPulseRibbon,
    })),
  'MatchLogArchive:MatchdayXgPulseRibbon',
);
const RollingXgTrendChart = createRetryableLazy(
  () =>
    import('./charts/RollingXgTrendChart').then((m) => ({
      default: m.RollingXgTrendChart,
    })),
  'MatchLogArchive:RollingXgTrendChart',
);
import { MOBILE_LIST_PAGE_SIZE, nextWindowLimit, takeLeadingWindow } from '../utils/listWindow';
import {
  browserViewStorage,
  readViewPreference,
  writeViewPreference,
} from '../utils/viewPreferences';

export interface PostMatchDebriefData {
  headlineVerdict: string;
  xgAndExecutionAudit: string;
  primaryTacticalFlaws: string[];
  subOptimalRoleCombinations: string[];
  inGameAdjustmentRecommendations: string[];
  sourceCitations?: string[];
  accuracyWarnings?: string[];
  source: 'Tactical Playbook' | 'Tactical Analyst';
}

export function buildDeterministicPostMatchDebrief(m: MatchLogEntry): PostMatchDebriefData {
  const finite = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  const xgFor = finite(m.xGFor);
  const xgAg = finite(m.xGAgainst);
  const poss = finite(m.possession);
  const passPct = finite(m.passCompletion);

  const [gf, ga] = parseScoreGoals(m.score);

  const scoreTag = `${m.score}${m.wentToExtraTime ? ' AET' : ''}`;
  const cupNote = getCupOutcomeNote(m);
  const venueLabel = m.venue === 'H' ? 'Home' : 'Away';
  const baseDraw = `Hard-fought ${scoreTag} draw vs ${m.opponent} (${venueLabel}).`;
  let headlineVerdict: string;
  if (xgFor !== null && xgAg !== null) {
    const xgDiff = xgFor - xgAg;
    headlineVerdict =
      m.result === 'W'
        ? xgDiff >= 0.4
          ? `Dominant ${scoreTag} win vs ${m.opponent} (+${xgDiff.toFixed(2)} xG margin).`
          : `Clinical ${scoreTag} win vs ${m.opponent} overcoming tight xG margins.`
        : m.result === 'D'
          ? xgDiff >= 0.5
            ? `Frustrating ${scoreTag} draw vs ${m.opponent} despite creating +${xgDiff.toFixed(2)} xG superiority.`
            : baseDraw
          : xgDiff > 0.2
            ? `Unlucky ${scoreTag} defeat vs ${m.opponent} despite winning the xG battle (${xgFor.toFixed(2)} vs ${xgAg.toFixed(2)}).`
            : `Deserved ${scoreTag} defeat vs ${m.opponent}; defensive transition structure conceded high-quality chances.`;
  } else {
    headlineVerdict =
      m.result === 'D'
        ? baseDraw
        : `${scoreTag} ${m.result === 'W' ? 'win' : 'defeat'} vs ${m.opponent} (${venueLabel}).`;
  }

  const xgAndExecutionAudit = [
    xgFor !== null && xgAg !== null
      ? `xG: ${xgFor.toFixed(2)} For vs ${xgAg.toFixed(2)} Against (Finishing delta ${(gf - xgFor >= 0 ? '+' : '') + (gf - xgFor).toFixed(2)}G)`
      : `Scoreline: ${scoreTag}`,
    cupNote,
    m.shotsFor && m.shotsFor !== '—'
      ? `Shots: ${m.shotsFor} vs ${m.shotsAgainst || MISSING_VALUE}`
      : null,
    poss !== null ? `Possession: ${poss}%` : null,
    passPct !== null ? `Pass Completion: ${passPct}%` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const primaryTacticalFlaws: string[] = [];
  if ((xgAg !== null && xgAg >= 1.35) || ga >= 2) {
    primaryTacticalFlaws.push(
      `Defensive transition leakage (${xgAg !== null ? `${xgAg.toFixed(2)} xGA` : `${ga} GA`}): opponent exploited half-space or wide overload behind full-backs.`,
    );
  }
  if ((xgFor !== null && xgFor < 0.95) || gf === 0) {
    primaryTacticalFlaws.push(
      `Low final-third box penetration (${xgFor !== null ? `${xgFor.toFixed(2)} xG` : '0 goals'}): striker isolated from wide & channel runners.`,
    );
  }
  if (poss !== null && poss < 45) {
    primaryTacticalFlaws.push(
      `Progression turnovers (${poss}% possession): midfield pivot bypassed under opponent counter-press.`,
    );
  }
  if (primaryTacticalFlaws.length === 0) {
    primaryTacticalFlaws.push(
      'Controlled both boxes cleanly; monitor 62m–75m wide stamina drop-off to prevent late set-piece concessions.',
    );
  }

  const subOptimalRoleCombinations: string[] = [
    'Ensure both AML and AMR remain on Tracking Winger OOP (never Wide Outlet Winger OOP) when protecting parity or leads.',
    'Maintain a 2-3 or 3-2 Rest-Defence Base (Screening DM + Holding Full-Backs) so both flanks never vacate simultaneously.',
  ];

  const inGameAdjustmentRecommendations: string[] = [
    ga >= 2
      ? 'Drop OOP Defensive Line 1 notch & lock DM to Screening Defensive Midfielder OOP for the next fixture.'
      : 'Keep Balanced Ground Build-Up + Short/Mixed GK Distribution to protect Zone 5 rest-defence.',
    gf === 0
      ? 'At 60m if level/behind: trigger "Play With More Urgency" + "Swap Wings" while keeping 3 midfielders on pitch.'
      : 'Execute 2-Window Substitution Script (62m lowest-stamina wide/CM runners; 75m closer window without touching both CBs).',
  ];

  return {
    headlineVerdict,
    xgAndExecutionAudit,
    primaryTacticalFlaws,
    subOptimalRoleCombinations,
    inGameAdjustmentRecommendations,
    source: 'Tactical Playbook',
  };
}

const MATCH_ROW_PAGE_SIZE = MOBILE_LIST_PAGE_SIZE;

interface MatchLogArchiveProps {
  matches: MatchLogEntry[];
  upcomingFixtures?: UpcomingFixtureRecord[] | null;
  leagueStanding?: FixtureRunInStandingInput | null;
  importCoverage?: ImportCoverage;
  liveLeagueRecord?: string | null;
  liveSaveFileName?: string | null;
  clubName?: string;
  isDemoMode?: boolean;
  saveDate?: string;
  activeShape?: string | null;
  activeTacticSummary?: string | null;
  activeBuild?: string | null;
  divisionLevel?: string | null;
  squadProfileSummary?: string | null;
  activePlaybookRules?: string | null;
  onRequestImport?: () => void;
  onRequestFullSync?: () => void;
  isFastSync?: boolean;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  isColdStartHydrated?: boolean;
  onUpdateMatch?: (updatedMatch: MatchLogEntry) => void;
  onDeleteMatch?: (matchId: string) => void;
  externalViewRequest?: {
    view: MatchesPanel;
    requestId: number;
    focus?: MatchesFocusTarget;
  } | null;
  onViewChange?: (view: MatchesPanel) => void;
}

export function getFootballSeasonLabel(dateStr: string): string {
  return deriveFootballSeasonLabel(dateStr);
}

const MatchLogArchiveInner: React.FC<MatchLogArchiveProps> = ({
  matches,
  upcomingFixtures = null,
  leagueStanding = null,
  importCoverage = 'none',
  liveLeagueRecord,
  liveSaveFileName,
  clubName,
  isDemoMode = false,
  saveDate,
  activeShape = null,
  activeTacticSummary = null,
  activeBuild = null,
  divisionLevel = null,
  squadProfileSummary = null,
  activePlaybookRules = null,
  onRequestImport,
  onRequestFullSync,
  isFastSync = false,
  onTrySampleClub,
  isLoadingSampleClub = false,
  isColdStartHydrated = true,
  onUpdateMatch,
  onDeleteMatch,
  externalViewRequest = null,
  onViewChange,
}) => {
  const seasons = useMemo(() => {
    const set = new Set<string>();
    for (const m of matches) {
      set.add(getFootballSeasonLabel(m.date));
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [matches]);

  const currentSeason =
    saveDate && saveDate !== '--' && seasons.includes(getFootballSeasonLabel(saveDate))
      ? getFootballSeasonLabel(saveDate)
      : seasons[0] || 'ALL';

  const [selectedSeason, setSelectedSeason] = useState<string>(
    () => readViewPreference(browserViewStorage(), 'matchesSeason') ?? '',
  );
  const [compFilter, setCompFilter] = useState<MatchCompetitionFilter | null>(null);
  const [venueFilter, setVenueFilter] = useState<MatchVenueFilter>('all');
  const [formationFilter, setFormationFilter] = useState<MatchFormationFilter>('all');
  const [opponentFilter, setOpponentFilter] = useState<string | null>(null);
  const workspaceSession = useWorkspaceSession();
  const fallbackDemoStorage = useMemo(
    () => (isDemoMode && !workspaceSession.isDemoMode ? createMemoryStorage() : null),
    [isDemoMode, workspaceSession.isDemoMode],
  );
  const savedTablesStorage = fallbackDemoStorage ?? workspaceSession.storage;
  const [savedTables, setSavedTables] = useState<SavedMatchTable[]>(() =>
    readSavedMatchTables(savedTablesStorage),
  );
  useEffect(() => {
    setSavedTables(readSavedMatchTables(savedTablesStorage));
  }, [savedTablesStorage, isDemoMode, workspaceSession.sessionResetNonce]);
  useEffect(() => {
    if (isDemoMode || workspaceSession.isDemoMode) return;
    return subscribeCrossTabStore('savedMatchTables', () => {
      setSavedTables(readSavedMatchTables(savedTablesStorage));
    });
  }, [isDemoMode, workspaceSession.isDemoMode, savedTablesStorage]);
  const [openDebriefMatchId, setOpenDebriefMatchId] = useState<string | null>(null);
  const [aiDebriefByMatchId, setAiDebriefByMatchId] = useState<
    Record<string, PostMatchDebriefData>
  >({});
  const [aiDebriefErrorByMatchId, setAiDebriefErrorByMatchId] = useState<Record<string, string>>(
    {},
  );
  const [loadingAiMatchId, setLoadingAiMatchId] = useState<string | null>(null);
  const debriefContextKey = `${clubName ?? ''}::${liveSaveFileName ?? ''}::${saveDate ?? ''}::${isDemoMode ? 'demo' : 'real'}`;
  const { currencySymbol } = useCurrency();
  const debriefAbortRef = useRef<AbortController | null>(null);
  const debriefTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debriefEpochRef = useRef(0);
  const isMountedRef = useRef(true);
  const prevDebriefContextKeyRef = useRef<string>(debriefContextKey);

  const cancelDebriefRequest = useCallback(() => {
    if (debriefTimeoutRef.current !== null) {
      clearTimeout(debriefTimeoutRef.current);
      debriefTimeoutRef.current = null;
    }
    debriefEpochRef.current += 1;
    const controller = debriefAbortRef.current;
    debriefAbortRef.current = null;
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }
  }, []);

  const beginDebriefRequest = useCallback(() => {
    cancelDebriefRequest();
    const epoch = debriefEpochRef.current;
    const controller = new AbortController();
    debriefAbortRef.current = controller;
    let timedOut = false;
    let localTimerId: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      localTimerId = null;
      debriefTimeoutRef.current = null;
      if (isMountedRef.current && debriefEpochRef.current === epoch && !controller.signal.aborted) {
        timedOut = true;
        controller.abort();
      }
    }, DEFAULT_AI_DEBRIEF_TIMEOUT_MS);
    debriefTimeoutRef.current = localTimerId;

    const finish = () => {
      if (localTimerId !== null) {
        clearTimeout(localTimerId);
        if (debriefTimeoutRef.current === localTimerId) {
          debriefTimeoutRef.current = null;
        }
        localTimerId = null;
      }
    };

    const isCurrent = () =>
      isMountedRef.current &&
      debriefEpochRef.current === epoch &&
      (!controller.signal.aborted || timedOut);

    return {
      signal: controller.signal,
      isCurrent,
      didTimeout: () => timedOut,
      finish,
    };
  }, [cancelDebriefRequest]);

  useEffect(() => {
    if (debriefContextKey !== prevDebriefContextKeyRef.current) {
      prevDebriefContextKeyRef.current = debriefContextKey;
      cancelDebriefRequest();
      setAiDebriefByMatchId({});
      setAiDebriefErrorByMatchId({});
      setLoadingAiMatchId(null);
    }
  }, [debriefContextKey, cancelDebriefRequest]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      cancelDebriefRequest();
    };
  }, [cancelDebriefRequest]);
  const formationSelectId = useId();
  const [showMobileSummary, setShowMobileSummary] = useState(false);
  type DesktopUtilityDrawer = 'analytics' | 'runIn' | 'savedTables' | 'conquestDex';
  const [activeDesktopDrawer, setActiveDesktopDrawer] = useState<DesktopUtilityDrawer | null>(() =>
    externalViewRequest?.focus === 'conquest-dex' ? 'conquestDex' : null,
  );
  const [showMobileConquestDex, setShowMobileConquestDex] = useState<boolean>(
    () => externalViewRequest?.focus === 'conquest-dex',
  );
  const showDesktopAnalytics = activeDesktopDrawer === 'analytics';

  const handleToggleDesktopDrawer = useCallback((drawer: DesktopUtilityDrawer) => {
    setActiveDesktopDrawer((prev) => (prev === drawer ? null : drawer));
  }, []);
  const handleToggleMobileConquestDex = useCallback(() => {
    setShowMobileConquestDex((prev) => !prev);
  }, []);

  const handleDismissAiDebriefError = useCallback((matchId: string) => {
    setAiDebriefErrorByMatchId((prev) => {
      if (!(matchId in prev)) return prev;
      const next = { ...prev };
      delete next[matchId];
      return next;
    });
  }, []);

  const openDebriefMatchIdRef = useRef<string | null>(openDebriefMatchId);
  openDebriefMatchIdRef.current = openDebriefMatchId;
  const aiDebriefByMatchIdRef = useRef(aiDebriefByMatchId);
  aiDebriefByMatchIdRef.current = aiDebriefByMatchId;

  const handleToggleDebrief = useCallback((matchId: string) => {
    const expanded = openDebriefMatchIdRef.current !== matchId;
    const hasAiDebrief = Boolean(aiDebriefByMatchIdRef.current[matchId]);
    openDebriefMatchIdRef.current = expanded ? matchId : null;
    setOpenDebriefMatchId(expanded ? matchId : null);
    captureEvent('match_log_debrief_toggled', {
      expanded,
      has_ai_debrief: hasAiDebrief,
    });
  }, []);

  const handleRequestAiDebrief = useCallback(
    async (m: MatchLogEntry) => {
      const setDebriefError = (msg: string) =>
        setAiDebriefErrorByMatchId((prev) => ({ ...prev, [m.id]: msg }));
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        try {
          const { ApiResponseError, formatAiErrorMessage } = await import('../utils/apiResponse');
          if (!isMountedRef.current) return;
          setDebriefError(
            formatAiErrorMessage(
              new ApiResponseError('Device is offline', {
                status: 0,
                kind: 'network',
                retryable: true,
                reason: 'Device is offline',
              }),
              { surface: 'match-debrief' },
            ),
          );
        } catch {
          if (!isMountedRef.current) return;
          setDebriefError(
            'You are currently offline. Reconnect to run Live AI Match Debrief — deterministic Playbook audit remains available.',
          );
        }
        return;
      }
      const { signal, isCurrent, didTimeout, finish } = beginDebriefRequest();
      setLoadingAiMatchId(m.id);
      handleDismissAiDebriefError(m.id);
      captureEvent('ai_match_debrief_requested', {
        has_tactic_summary: Boolean(activeTacticSummary),
      });
      const trimOpt = (v?: string | null) => (typeof v === 'string' && v.trim()) || undefined;
      const rawBuild = trimOpt(activeBuild);
      const normalizedManagerNote = normalizeManagerNote(m.managerNote);
      const apiResponsePromise = import('../utils/apiResponse');

      try {
        const res = await hubAuthFetch('/api/fm27/match-debrief', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            clubName: clubName || 'Managed Club',
            currencySymbol,
            activeShape: trimOpt(activeShape),
            activeTacticSummary: trimOpt(activeTacticSummary),
            activeBuild: rawBuild && !/^unknown$/i.test(rawBuild) ? rawBuild : undefined,
            divisionLevel: trimOpt(divisionLevel),
            squadProfileSummary: trimOpt(squadProfileSummary),
            activePlaybookRules: trimOpt(activePlaybookRules),
            matchSummary: {
              date: m.date,
              competition: m.competition,
              opponent: m.opponent,
              venue: m.venue,
              result: m.result,
              score: m.score,
              xGFor: m.xGFor,
              xGAgainst: m.xGAgainst,
              possession: m.possession,
              passCompletion: m.passCompletion,
              shotsFor: m.shotsFor,
              shotsAgainst: m.shotsAgainst,
              cccFor: m.cccFor,
              cccAgainst: m.cccAgainst,
              ...(normalizedManagerNote ? { managerNote: normalizedManagerNote } : {}),
            },
          }),
        });
        if (!isCurrent()) return;
        const apiResponseMod = await apiResponsePromise;
        if (!isCurrent()) return;
        if (res.status === 404) {
          captureEvent('ai_match_debrief_failed', {
            reason: 'endpoint_not_found',
            http_status: 404,
          });
          setDebriefError(
            apiResponseMod.formatAiErrorMessage({ status: 404 }, { surface: 'match-debrief' }),
          );
          return;
        }
        const [
          { parseMatchDebriefResponse },
          mergeAnalystCitations,
          { mergeFm27AccuracyWarnings },
          rawData,
        ] = await Promise.all([
          import('../utils/analystResponse'),
          import('../utils/analystCitations').then((m) => m.mergeAnalystCitations),
          import('../utils/fm27AccuracyCheck'),
          apiResponseMod.parseJsonApiResponse<unknown>(
            res,
            'Live AI Match Debrief could not complete this request.',
          ),
        ]);
        if (!isCurrent()) return;
        const parsed = parseMatchDebriefResponse(rawData);
        if (parsed) {
          const debriefProse = [
            parsed.headlineVerdict,
            parsed.xgAndExecutionAudit,
            ...parsed.primaryTacticalFlaws,
            ...parsed.subOptimalRoleCombinations,
            ...parsed.inGameAdjustmentRecommendations,
          ]
            .filter(Boolean)
            .join('\n');
          const sourceCitations = mergeAnalystCitations(parsed.sourceCitations, debriefProse);
          const mergedAccuracyWarnings = mergeFm27AccuracyWarnings(
            parsed.accuracyWarnings,
            debriefProse,
            { expectedCurrencySymbol: currencySymbol },
          );
          setAiDebriefByMatchId((prev) => ({
            ...prev,
            [m.id]: {
              ...parsed,
              sourceCitations: sourceCitations.length ? sourceCitations : undefined,
              accuracyWarnings: mergedAccuracyWarnings.length ? mergedAccuracyWarnings : undefined,
              source: 'Tactical Analyst',
            },
          }));
          captureEvent('ai_match_debrief_completed', {
            flaw_count: parsed.primaryTacticalFlaws.length,
            recommendation_count: parsed.inGameAdjustmentRecommendations.length,
            citation_count: sourceCitations.length,
          });
        } else {
          captureEvent('ai_match_debrief_incomplete');
          setDebriefError(
            'AI debrief response was incomplete — showing deterministic Playbook audit.',
          );
        }
      } catch (err) {
        if (!isCurrent()) return;
        if (!didTimeout() && (signal.aborted || isAbortError(err))) return;
        const apiResponseMod = await apiResponsePromise.catch(() => null);
        if (!isCurrent()) return;
        const error = didTimeout()
          ? apiResponseMod
            ? new apiResponseMod.ApiResponseError('The AI request timed out before finishing.', {
                status: 408,
                kind: 'http',
                retryable: true,
                reason: 'Client request timeout',
              })
            : { status: 408 }
          : err;
        const classified = classifyAiFailure(error);
        captureEvent('ai_match_debrief_failed', {
          reason: classified.reason,
          http_status: classified.httpStatus,
        });
        setDebriefError(
          apiResponseMod
            ? apiResponseMod.formatAiErrorMessage(error, { surface: 'match-debrief' })
            : 'Live AI Match Debrief could not complete this request.',
        );
      } finally {
        finish();
        if (isCurrent()) {
          setLoadingAiMatchId(null);
        }
      }
    },
    [
      activeBuild,
      activePlaybookRules,
      activeShape,
      activeTacticSummary,
      beginDebriefRequest,
      clubName,
      currencySymbol,
      divisionLevel,
      handleDismissAiDebriefError,
      squadProfileSummary,
    ],
  );

  const activeSeason =
    selectedSeason === 'ALL' || (selectedSeason && seasons.includes(selectedSeason))
      ? selectedSeason
      : currentSeason;

  const upcomingRunInSummary = useMemo(
    () => buildFixtureRunInSummary(upcomingFixtures, leagueStanding),
    [upcomingFixtures, leagueStanding],
  );

  const seasonScopedMatches = useMemo(
    () =>
      activeSeason === 'ALL'
        ? matches
        : matches.filter((m) => getFootballSeasonLabel(m.date) === activeSeason),
    [matches, activeSeason],
  );

  const seasonScopeBreakdown = useMemo(
    () => summarizeMatchesByScope(matches, activeSeason),
    [matches, activeSeason],
  );

  const activeCompFilter: MatchCompetitionFilter =
    compFilter ?? (seasonScopeBreakdown.competitive.played > 0 ? 'competitive' : 'all');

  const seasonAndCompMatches = useMemo(() => {
    return seasonScopedMatches.filter((m) =>
      matchesEntryCompetitionFilter(m, activeCompFilter, seasonScopedMatches),
    );
  }, [seasonScopedMatches, activeCompFilter]);

  const isMobileViewport = useIsMobileViewport('compact');
  const [mobileSection, setMobileSection] = useState<MatchesPanel>(() =>
    externalViewRequest?.requestId ? externalViewRequest.view : 'matches',
  );
  const lastHandledViewRequestIdRef = useRef<number>(externalViewRequest?.requestId ?? 0);
  useEffect(() => {
    if (
      !externalViewRequest?.requestId ||
      externalViewRequest.requestId === lastHandledViewRequestIdRef.current
    ) {
      return;
    }
    lastHandledViewRequestIdRef.current = externalViewRequest.requestId;
    setMobileSection(externalViewRequest.view);
  }, [externalViewRequest]);
  useSubtabTelemetry({
    workspace: 'matches',
    activeSubtab: mobileSection,
    emitOnMount: Boolean(externalViewRequest?.requestId),
    mountRequestKey: externalViewRequest?.requestId
      ? `matches:${externalViewRequest.requestId}`
      : null,
  });
  const handleSelectMobileSection = useCallback(
    (next: MatchesPanel) => {
      setMobileSection(next);
      setShowMobileSummary(false);
      onViewChange?.(next);
    },
    [onViewChange],
  );
  const shouldMountTrends =
    matches.length === 0
      ? false
      : matches.length < 2
        ? !isMobileViewport
        : mobileSection === 'trends';
  const shouldMountMatchList = matches.length < 2 || mobileSection === 'matches';
  const shouldMountAnalyticsPanel = showDesktopAnalytics || showMobileSummary;
  const needsOpponentConquestSummary = shouldMountMatchList || opponentFilter !== null;

  const venueSplits = useMemo(
    () => (shouldMountAnalyticsPanel ? buildVenueSplits(seasonAndCompMatches) : EMPTY_VENUE_SPLITS),
    [shouldMountAnalyticsPanel, seasonAndCompMatches],
  );

  const formationSplits = useMemo(
    () =>
      shouldMountAnalyticsPanel
        ? buildFormationSplits(seasonAndCompMatches)
        : EMPTY_FORMATION_SPLITS,
    [shouldMountAnalyticsPanel, seasonAndCompMatches],
  );

  const opponentConquestSummary = useMemo(
    () =>
      needsOpponentConquestSummary
        ? buildOpponentConquestSummary(seasonAndCompMatches)
        : EMPTY_OPPONENT_CONQUEST_SUMMARY,
    [needsOpponentConquestSummary, seasonAndCompMatches],
  );

  const activeOpponentRow = opponentFilter
    ? (opponentConquestSummary.rows.find((row) => row.normalizedKey === opponentFilter) ?? null)
    : null;

  const effectiveOpponentFilter = activeOpponentRow ? activeOpponentRow.normalizedKey : null;

  const { formations: availableFormations, hasUntagged: hasUntaggedMatches } = useMemo(
    () => extractMatchFormations(seasonAndCompMatches),
    [seasonAndCompMatches],
  );

  const allFormationSuggestions = useMemo(() => {
    const base = extractMatchFormations(matches).formations;
    return activeShape && !base.includes(activeShape) ? [activeShape, ...base] : base;
  }, [matches, activeShape]);

  const effectiveFormationFilter: MatchFormationFilter =
    formationFilter === 'all' ||
    (formationFilter === UNTAGGED_FORMATION
      ? !hasUntaggedMatches
      : !availableFormations.includes(formationFilter))
      ? 'all'
      : formationFilter;

  const filteredMatches = useMemo(() => {
    return seasonAndCompMatches.filter(
      (m) =>
        matchesVenueFilter(m, venueFilter) &&
        matchesFormationFilter(m, effectiveFormationFilter) &&
        matchesOpponentFilter(m, effectiveOpponentFilter),
    );
  }, [seasonAndCompMatches, venueFilter, effectiveFormationFilter, effectiveOpponentFilter]);

  const emitMatchLogFiltered = (
    control: MatchLogFilterControlValue,
    surface: MatchLogFilterSurfaceValue,
    next: {
      season: string;
      competition: MatchLogCompetitionFilterValue;
      venue: MatchLogVenueFilterValue;
      formation: MatchFormationFilter;
      opponent: string | null;
    },
  ) => {
    const nextSeasonMatches =
      next.season === 'ALL'
        ? matches
        : matches.filter((m) => getFootballSeasonLabel(m.date) === next.season);
    const nextSeasonAndComp = nextSeasonMatches.filter((m) =>
      matchesEntryCompetitionFilter(m, next.competition, nextSeasonMatches),
    );
    const { formations: nextFormations, hasUntagged: nextHasUntagged } =
      extractMatchFormations(nextSeasonAndComp);
    const nextEffectiveFormation: MatchFormationFilter =
      next.formation === 'all' ||
      (next.formation === UNTAGGED_FORMATION
        ? !nextHasUntagged
        : !nextFormations.includes(next.formation))
        ? 'all'
        : next.formation;
    const resultCount = nextSeasonAndComp.filter(
      (m) =>
        matchesVenueFilter(m, next.venue) &&
        matchesFormationFilter(m, nextEffectiveFormation) &&
        matchesOpponentFilter(m, next.opponent),
    ).length;
    captureEvent('match_log_filtered', {
      control,
      surface,
      season_scope: resolveMatchLogSeasonScope(next.season, currentSeason),
      competition: next.competition,
      venue: next.venue,
      has_formation_filter: nextEffectiveFormation !== 'all',
      result_count: resultCount,
    });
  };

  const handleSelectSeason = (season: string, surface: MatchLogFilterSurfaceValue = 'toolbar') => {
    if (season === activeSeason) return;
    setSelectedSeason(season);
    if (season) {
      writeViewPreference(browserViewStorage(), 'matchesSeason', season);
    }
    const nextComp: MatchLogCompetitionFilterValue =
      compFilter ??
      (summarizeMatchesByScope(matches, season).competitive.played > 0 ? 'competitive' : 'all');
    emitMatchLogFiltered('season', surface, {
      season,
      competition: nextComp,
      venue: venueFilter,
      formation: formationFilter,
      opponent: effectiveOpponentFilter,
    });
  };

  const handleSelectCompFilter = (
    nextComp: MatchCompetitionFilter,
    surface: MatchLogFilterSurfaceValue = 'toolbar',
  ) => {
    if (nextComp === activeCompFilter) return;
    setCompFilter(nextComp);
    emitMatchLogFiltered('competition', surface, {
      season: activeSeason,
      competition: nextComp,
      venue: venueFilter,
      formation: formationFilter,
      opponent: effectiveOpponentFilter,
    });
  };

  const handleSelectVenueFilter = (
    nextVenue: MatchVenueFilter,
    surface: MatchLogFilterSurfaceValue = 'toolbar',
  ) => {
    if (nextVenue === venueFilter) return;
    setVenueFilter(nextVenue);
    emitMatchLogFiltered('venue', surface, {
      season: activeSeason,
      competition: activeCompFilter,
      venue: nextVenue,
      formation: effectiveFormationFilter,
      opponent: effectiveOpponentFilter,
    });
  };

  const handleSelectFormationFilter = (
    nextFormation: MatchFormationFilter,
    surface: MatchLogFilterSurfaceValue = 'toolbar',
  ) => {
    if (nextFormation === effectiveFormationFilter) return;
    setFormationFilter(nextFormation);
    emitMatchLogFiltered('formation', surface, {
      season: activeSeason,
      competition: activeCompFilter,
      venue: venueFilter,
      formation: nextFormation,
      opponent: effectiveOpponentFilter,
    });
  };

  const activeSavedTableFilters = useMemo<SavedMatchTableFilters>(
    () => ({
      season: activeSeason,
      competition: activeCompFilter,
      venue: venueFilter,
      formation: effectiveFormationFilter,
      opponent: effectiveOpponentFilter,
    }),
    [
      activeSeason,
      activeCompFilter,
      venueFilter,
      effectiveFormationFilter,
      effectiveOpponentFilter,
    ],
  );

  const savedTableSummaries = useMemo(
    () => savedTables.map((table) => computeSavedMatchTableSummary(matches, table)),
    [matches, savedTables],
  );

  const handleSaveCurrentView = useCallback(
    (name: string) => {
      const { tables, created, error } = createSavedMatchTable(savedTables, {
        ...activeSavedTableFilters,
        name,
      });
      if (!created) {
        return { ok: false, error };
      }
      const writeResult = writeSavedMatchTables(tables, savedTablesStorage);
      if (!writeResult.ok) {
        reportStorageWriteFailure('saved_match_tables', 'save_table', 'put');
        return {
          ok: false,
          error: formatStorageWriteWarning('Saved match tables', {
            quotaExceeded: writeResult.quotaExceeded,
          }),
        };
      }
      setSavedTables(tables);
      captureEvent('match_log_saved_table_action', {
        action: 'saved',
        saved_count: tables.length,
        has_opponent_filter: created.opponent !== null,
        has_formation_filter: created.formation !== 'all',
      });
      return { ok: true };
    },
    [savedTables, activeSavedTableFilters, savedTablesStorage],
  );

  const handleApplySavedTable = useCallback(
    (table: SavedMatchTable) => {
      setSelectedSeason(table.season);
      if (table.season) {
        writeViewPreference(browserViewStorage(), 'matchesSeason', table.season);
      }
      setCompFilter(table.competition);
      setVenueFilter(table.venue);
      setFormationFilter(table.formation);
      setOpponentFilter(table.opponent);
      captureEvent('match_log_saved_table_action', {
        action: 'applied',
        saved_count: savedTables.length,
        has_opponent_filter: table.opponent !== null,
        has_formation_filter: table.formation !== 'all',
      });
    },
    [savedTables.length],
  );

  const handleRenameSavedTable = useCallback(
    (id: string, nextName: string) => {
      const next = renameSavedMatchTable(savedTables, id, nextName);
      if (next === savedTables) return;
      const writeResult = writeSavedMatchTables(next, savedTablesStorage);
      if (!writeResult.ok) {
        reportStorageWriteFailure('saved_match_tables', 'rename_table', 'put');
        return;
      }
      const renamedTable = next.find((table) => table.id === id);
      setSavedTables(next);
      captureEvent('match_log_saved_table_action', {
        action: 'renamed',
        saved_count: next.length,
        has_opponent_filter: renamedTable ? renamedTable.opponent !== null : false,
        has_formation_filter: renamedTable ? renamedTable.formation !== 'all' : false,
      });
    },
    [savedTables, savedTablesStorage],
  );

  const handleDeleteSavedTable = useCallback(
    (id: string) => {
      const deletedTable = savedTables.find((table) => table.id === id);
      const next = deleteSavedMatchTable(savedTables, id);
      const writeResult = writeSavedMatchTables(next, savedTablesStorage);
      if (!writeResult.ok) {
        reportStorageWriteFailure('saved_match_tables', 'delete_table', 'delete');
        return;
      }
      setSavedTables(next);
      captureEvent('match_log_saved_table_action', {
        action: 'deleted',
        saved_count: next.length,
        has_opponent_filter: deletedTable ? deletedTable.opponent !== null : false,
        has_formation_filter: deletedTable ? deletedTable.formation !== 'all' : false,
      });
    },
    [savedTables, savedTablesStorage],
  );

  const emitOpponentFilterTelemetry = useCallback(
    (
      action: 'apply' | 'clear',
      source: ConquestDexFilterSourceValue,
      targetKey: string | null,
      visibleCount: number,
    ) => {
      const row = targetKey
        ? opponentConquestSummary.rows.find((entry) => entry.normalizedKey === targetKey)
        : undefined;
      captureEvent('conquest_dex_opponent_filter_changed', {
        action,
        source,
        is_nemesis: Boolean(
          row && opponentConquestSummary.nemesis?.normalizedKey === row.normalizedKey,
        ),
        ...(row ? { opponent_status: row.status } : {}),
        visible_count: visibleCount,
      });
    },
    [opponentConquestSummary],
  );

  const countMatchesForOpponent = useCallback(
    (nextOpponentKey: string | null) =>
      seasonAndCompMatches.filter(
        (m) =>
          matchesVenueFilter(m, venueFilter) &&
          matchesFormationFilter(m, effectiveFormationFilter) &&
          matchesOpponentFilter(m, nextOpponentKey),
      ).length,
    [seasonAndCompMatches, venueFilter, effectiveFormationFilter],
  );

  const handleToggleOpponentFilter = useCallback(
    (normalizedKey: string, source: ConquestDexFilterSourceValue = 'table_row') => {
      const isActivating = opponentFilter !== normalizedKey;
      const nextKey = isActivating ? normalizedKey : null;
      setOpponentFilter(nextKey);
      if (isActivating) {
        setActiveDesktopDrawer((prev) => (prev === 'conquestDex' ? null : prev));
        setShowMobileConquestDex(false);
      }
      emitOpponentFilterTelemetry(
        isActivating ? 'apply' : 'clear',
        source,
        normalizedKey,
        countMatchesForOpponent(nextKey),
      );
    },
    [opponentFilter, emitOpponentFilterTelemetry, countMatchesForOpponent],
  );

  const {
    registerTarget: registerOpponentFilterFocusTarget,
    requestFocus: requestOpponentFilterFocus,
  } = useInlineFocusHandoff();

  const conquestDexSectionRef = useRef<HTMLElement | null>(null);
  const lastHandledConquestDexFocusRequestIdRef = useRef<number>(0);

  const conquestDexToggleRef = useMemo(
    () => registerOpponentFilterFocusTarget('conquest-dex-toggle'),
    [registerOpponentFilterFocusTarget],
  );

  useEffect(() => {
    if (
      externalViewRequest?.focus !== 'conquest-dex' ||
      !externalViewRequest.requestId ||
      externalViewRequest.requestId === lastHandledConquestDexFocusRequestIdRef.current
    ) {
      return;
    }
    setMobileSection('matches');
    setActiveDesktopDrawer('conquestDex');
    setShowMobileConquestDex(true);
    if (matches.length === 0) {
      lastHandledConquestDexFocusRequestIdRef.current = externalViewRequest.requestId;
      return;
    }
    if (!shouldMountMatchList) {
      return;
    }
    lastHandledConquestDexFocusRequestIdRef.current = externalViewRequest.requestId;
    const section = conquestDexSectionRef.current;
    if (section && typeof section.scrollIntoView === 'function') {
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      section.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    }
    requestOpponentFilterFocus('conquest-dex-toggle');
  }, [externalViewRequest, matches.length, shouldMountMatchList, requestOpponentFilterFocus]);

  const handleClearOpponentFilter = (
    source: Exclude<ConquestDexFilterSourceValue, 'table_row' | 'nemesis_spotlight'>,
    visibleCountOverride?: number,
    skipFocusRequest = false,
  ) => {
    const clearedKey = effectiveOpponentFilter;
    if (!skipFocusRequest) {
      requestOpponentFilterFocus(['conquest-dex-toggle', 'match-filter-comp-all']);
    }
    setOpponentFilter(null);
    if (!clearedKey) return;
    emitOpponentFilterTelemetry(
      'clear',
      source,
      clearedKey,
      visibleCountOverride ?? countMatchesForOpponent(null),
    );
  };

  // A long career holds hundreds of matches. Rendering every card at once puts
  // thousands of nodes in the DOM and blocks the main thread on a phone.
  useInnerTabSwipe(['matches', 'trends'] as const, mobileSection, handleSelectMobileSection);
  useEffect(() => {
    setShowMobileSummary(false);
  }, [mobileSection]);
  const [visibleMatchLimit, setVisibleMatchLimit] = useState(MATCH_ROW_PAGE_SIZE);
  useEffect(() => {
    setVisibleMatchLimit(MATCH_ROW_PAGE_SIZE);
  }, [
    activeSeason,
    activeCompFilter,
    venueFilter,
    effectiveFormationFilter,
    effectiveOpponentFilter,
  ]);
  const visibleMatches = useMemo(
    () => takeLeadingWindow(filteredMatches, visibleMatchLimit),
    [filteredMatches, visibleMatchLimit],
  );
  const visibleMatchEntries = useMemo(
    () =>
      shouldMountMatchList
        ? visibleMatches.map((m) => ({
            match: m,
            seasonLabel: getFootballSeasonLabel(m.date),
            compBucket: classifyMatchEntryBucket(m, seasonScopedMatches),
          }))
        : [],
    [shouldMountMatchList, visibleMatches, seasonScopedMatches],
  );

  const filteredXgStats = useMemo(() => {
    let count = 0;
    let totalXgFor = 0;
    let totalXgAgainst = 0;
    let xgGoalsFor = 0;
    let goalsFor = 0;
    let goalsAgainst = 0;
    let cleanSheets = 0;
    const rec = { H: [0, 0, 0], A: [0, 0, 0] };
    for (const m of filteredMatches) {
      const [gf, ga] = parseScoreGoals(m.score);
      goalsFor += gf;
      goalsAgainst += ga;
      if (ga === 0) cleanSheets += 1;
      if (typeof m.xGFor === 'number' && typeof m.xGAgainst === 'number') {
        count += 1;
        totalXgFor += m.xGFor;
        totalXgAgainst += m.xGAgainst;
        xgGoalsFor += gf;
      }
      rec[m.venue === 'H' ? 'H' : 'A'][m.result === 'W' ? 0 : m.result === 'D' ? 1 : 2] += 1;
    }
    const fmt = ([w, d, l]: number[]) => `${w}W-${d}D-${l}L`;
    return {
      count,
      totalXgFor,
      totalXgAgainst,
      xgGoalsFor,
      goalsFor,
      goalsAgainst,
      cleanSheets,
      homeRecord: fmt(rec.H),
      awayRecord: fmt(rec.A),
      wins: rec.H[0] + rec.A[0],
      draws: rec.H[1] + rec.A[1],
      losses: rec.H[2] + rec.A[2],
    };
  }, [filteredMatches]);

  const { wins, draws, losses } = filteredXgStats;
  const points = wins * 3 + draws;
  const ppg = filteredMatches.length > 0 ? points / filteredMatches.length : 0;
  const winPct = filteredMatches.length > 0 ? Math.round((wins / filteredMatches.length) * 100) : 0;

  // Scope chip on the KPI strip: PPG/Win% are only meaningful next to the filter that produced them,
  // and "All" silently includes friendlies (pre-season defaults to All).
  const ppgScopeLabel =
    activeCompFilter === 'all'
      ? 'All incl. Friendlies'
      : formatCompetitionFilterLabel(activeCompFilter);

  const [chronicleScope, setChronicleScope] = useState<MatchCompetitionFilter>('competitive');

  const momentumSummary = useMemo(
    () => (shouldMountTrends ? buildMatchMomentumSummary(filteredMatches) : EMPTY_MOMENTUM_SUMMARY),
    [shouldMountTrends, filteredMatches],
  );

  const seasonChronicle = useMemo(
    () =>
      shouldMountTrends
        ? buildSeasonChronicle(
            matches.filter((m) => matchesEntryCompetitionFilter(m, chronicleScope, matches)),
          )
        : EMPTY_SEASON_CHRONICLE,
    [shouldMountTrends, matches, chronicleScope],
  );

  const activeScopeLabel = `${[
    activeSeason === 'ALL' ? 'All Seasons' : activeSeason,
    formatCompetitionFilterLabel(activeCompFilter),
    venueFilter === 'H' ? 'Home' : venueFilter === 'A' ? 'Away' : null,
    effectiveFormationFilter !== 'all' ? effectiveFormationFilter : null,
    activeOpponentRow ? `vs ${activeOpponentRow.opponent}` : null,
  ]
    .filter(Boolean)
    .join(' · ')} (${filteredMatches.length} GP)`;

  const mobileSummaryTitle = `${wins}W-${draws}D-${losses}L · ${ppg.toFixed(2)} PPG · ${activeScopeLabel}`;

  const matchesSectionTitle =
    clubName && clubName !== '--' ? `${clubName} · Matches & Analytics` : 'Matches & Analytics';

  const matchesHeader = (
    <WorkspaceHeaderRow
      leading={
        <>
          <SectionHeading
            level={1}
            scale="page"
            className="sr-only desktop-shell:not-sr-only text-white truncate"
          >
            {matchesSectionTitle}
          </SectionHeading>
          {matches.length > 0 && (
            <span className="hidden desktop-shell:inline-flex items-center rounded-md border border-slate-700 bg-slate-800/70 px-3 py-0.5 font-mono type-meta font-semibold text-slate-200">
              {activeScopeLabel}
            </span>
          )}
        </>
      }
      trailing={
        matches.length >= 2 ? (
          <MobileSubTabBar
            idPrefix="matches-views"
            ariaLabel="Matches views"
            layout="grid2"
            activeId={mobileSection}
            onChange={handleSelectMobileSection}
            className="w-full desktop-shell:w-auto desktop-shell:shrink-0"
            items={[
              { id: 'matches', label: `Match Log (${filteredMatches.length})` },
              { id: 'trends', label: 'Trends & xG' },
            ]}
          />
        ) : undefined
      }
    />
  );

  const desktopXgDiff = filteredXgStats.totalXgFor - filteredXgStats.totalXgAgainst;

  const analyticsPanelContent = shouldMountAnalyticsPanel ? (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <SectionHeading level={2} scale="section" className="text-white">
              Match Analytics
            </SectionHeading>
            <span className="desktop-shell:hidden rounded-md border border-slate-700 bg-slate-800/70 px-3 py-0.5 font-mono text-xs font-semibold text-slate-200">
              {activeScopeLabel}
            </span>
          </div>
          <p className="hidden sm:block type-body text-slate-400 mt-1">
            Select League, Cup, or Friendlies below to filter the xG chart, momentum story, and
            match log together.
          </p>
        </div>
        {liveLeagueRecord && (
          <span className="rounded-lg bg-slate-800 border border-slate-700 px-3 py-1 text-xs font-mono text-slate-200 font-semibold">
            League Table Only: {liveLeagueRecord}
          </span>
        )}
      </div>

      {/* Clickable Competition Scope Cards (stacked below sm, 3-up from sm upward) */}
      <div
        role="group"
        aria-label="Competition scope filter"
        className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 sm:gap-2 text-xs"
      >
        {(
          [
            {
              id: 'league' as const,
              label: 'League',
              rec: seasonScopeBreakdown.league,
              activeCls: 'border-emerald-500/60 bg-emerald-950/35',
              idleCls: 'surface-elevated hover:border-emerald-500/35',
              accent: 'text-emerald-300',
            },
            {
              id: 'cup' as const,
              label: 'Cup',
              rec: seasonScopeBreakdown.cup,
              activeCls: 'border-sky-500/60 bg-sky-950/35',
              idleCls: 'surface-elevated hover:border-sky-500/35',
              accent: 'text-sky-300',
            },
            {
              id: 'friendly' as const,
              label: 'Friendlies',
              rec: seasonScopeBreakdown.friendly,
              activeCls: 'border-amber-500/60 bg-amber-950/25',
              idleCls: 'surface-elevated hover:border-amber-500/35',
              accent: 'text-amber-300',
            },
          ] as const
        ).map((card) => {
          const isActive = activeCompFilter === card.id;
          return (
            <ToggleButton
              key={card.id}
              pressed={isActive}
              onClick={() => setCompFilter((curr) => (curr === card.id ? 'competitive' : card.id))}
              className={`min-h-[44px] rounded-lg border px-2 sm:px-3 py-1.5 sm:py-2 text-left transition cursor-pointer min-w-0 ${
                isActive ? card.activeCls : card.idleCls
              }`}
            >
              <div className="flex items-center justify-between gap-1 type-label">
                <span className={`truncate ${card.accent}`}>{card.label}</span>
                <span className="font-mono text-sm font-bold text-slate-200 shrink-0">
                  {card.rec.played}
                </span>
              </div>
              {card.rec.played === 0 ? (
                <div className="mt-1 text-xs text-slate-400">0 GP</div>
              ) : (
                <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 font-mono tabular-nums text-xs sm:text-sm">
                  <span className="text-white font-semibold">
                    {card.rec.won}W-{card.rec.drawn}D-{card.rec.lost}L ({card.rec.goalsFor}:
                    {card.rec.goalsAgainst})
                  </span>
                  <span className="type-meta text-slate-300">
                    {card.rec.xgDiff !== null
                      ? `xGD ${card.rec.xgDiff >= 0 ? '+' : ''}${card.rec.xgDiff.toFixed(2)}`
                      : 'No xG'}
                  </span>
                </div>
              )}
            </ToggleButton>
          );
        })}
      </div>

      {/* 4-Card Synced KPI Strip */}
      {filteredMatches.length > 0 && (
        <KpiStrip columns={4}>
          <KpiTile
            label="Record & Pace"
            value={`${wins}W-${draws}D-${losses}L`}
            sublabel={`${ppg.toFixed(2)} PPG · ${winPct}% Win · ${ppgScopeLabel}`}
            sublabelClassName="font-mono tabular-nums text-emerald-300"
          />
          <KpiTile
            label="Goals & Clean Sheets"
            value={
              <>
                {filteredXgStats.goalsFor} : {filteredXgStats.goalsAgainst}{' '}
                <span className="text-sm font-semibold text-slate-400">
                  ({filteredXgStats.goalsFor - filteredXgStats.goalsAgainst >= 0 ? '+' : ''}
                  {filteredXgStats.goalsFor - filteredXgStats.goalsAgainst})
                </span>
              </>
            }
            sublabel={`${filteredXgStats.cleanSheets} Clean Sheet${filteredXgStats.cleanSheets === 1 ? '' : 's'}`}
            sublabelClassName="font-mono tabular-nums text-sky-300"
          />
          <KpiTile
            label="xG & Finishing"
            value={
              filteredXgStats.count > 0
                ? `${filteredXgStats.totalXgFor.toFixed(2)} – ${filteredXgStats.totalXgAgainst.toFixed(2)}`
                : '--'
            }
            valueClassName={filteredXgStats.count > 0 ? undefined : 'text-slate-400'}
            sublabel={
              filteredXgStats.count > 0
                ? `xGD ${desktopXgDiff >= 0 ? '+' : ''}${desktopXgDiff.toFixed(2)} · Fin ${filteredXgStats.xgGoalsFor - filteredXgStats.totalXgFor >= 0 ? '+' : ''}${(filteredXgStats.xgGoalsFor - filteredXgStats.totalXgFor).toFixed(2)}`
                : 'No xG tracked'
            }
            sublabelClassName={
              filteredXgStats.count > 0
                ? `font-mono tabular-nums ${
                    desktopXgDiff >= 0 ? 'text-emerald-300' : 'text-rose-300'
                  }`
                : 'text-slate-400'
            }
          />
          <KpiTile
            label="Home vs Away"
            value={`H: ${filteredXgStats.homeRecord}`}
            sublabel={`A: ${filteredXgStats.awayRecord}`}
            sublabelClassName="font-mono tabular-nums text-slate-300"
          />
        </KpiStrip>
      )}

      {/* Venue & Formation Breakdown Panel */}
      {seasonAndCompMatches.length > 0 && (
        <MatchSplitsBreakdown
          venueSplits={venueSplits}
          formationSplits={formationSplits}
          activeVenueFilter={venueFilter}
          activeFormationFilter={effectiveFormationFilter}
          onToggleVenueFilter={(v) =>
            handleSelectVenueFilter(venueFilter === v ? 'all' : v, 'splits_panel')
          }
          onToggleFormationFilter={(f) =>
            handleSelectFormationFilter(effectiveFormationFilter === f ? 'all' : f, 'splits_panel')
          }
        />
      )}
    </>
  ) : null;

  const mobileAnalyticsOverview = matches.length > 0 && (
    <div className="desktop-shell:hidden space-y-2">
      <MobileSummaryBar
        hideAt="desktop-shell"
        expanded={showMobileSummary}
        onToggle={() => setShowMobileSummary((prev) => !prev)}
        summaryTitle={mobileSummaryTitle}
        summaryContent={
          <>
            <span className="font-mono tabular-nums text-emerald-300 shrink-0">
              {wins}W-{draws}D-{losses}L
            </span>
            <span className="text-slate-400 shrink-0">·</span>
            <span className="min-w-0 break-words text-slate-300">
              {ppg.toFixed(2)} PPG · {activeScopeLabel}
            </span>
          </>
        }
      />

      {showMobileSummary && (
        <div
          id="match-analytics-mobile-panel"
          className="rounded-xl border surface-recessed p-3 space-y-2 sm:space-y-3"
        >
          {analyticsPanelContent}
        </div>
      )}
    </div>
  );

  const desktopCommandToggleBaseClass =
    'inline-flex items-center gap-1 min-h-[32px] [@media(pointer:coarse)]:min-h-[44px] px-3 py-1 text-xs font-semibold transition cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500';
  const desktopCommandToggleActiveClass =
    'bg-emerald-500/15 border-emerald-500/40 text-emerald-300';
  const desktopCommandToggleIdleClass = 'text-slate-300 hover:bg-slate-800 hover:text-white';

  const desktopSourceLabel = liveSaveFileName
    ? liveSaveFileName
    : isDemoMode
      ? `${clubName && clubName !== '--' ? `${clubName} sample` : 'Sample Club'} match log`
      : `${matches.length} loaded ${matches.length === 1 ? 'match' : 'matches'}`;

  return (
    <div className="space-y-3">
      <WorkspaceViewShell header={matchesHeader} bareContent contentClassName="space-y-3">
        {mobileAnalyticsOverview}
        {shouldMountTrends && !shouldMountMatchList && showDesktopAnalytics && (
          <div
            id="match-analytics-desktop-panel"
            className="hidden desktop-shell:block rounded-xl border surface-recessed p-4 space-y-3"
          >
            {analyticsPanelContent}
          </div>
        )}
        {shouldMountTrends && (
          <div
            {...(matches.length >= 2 ? getTabPanelProps('matches-views', 'trends') : {})}
            className="space-y-4"
          >
            <LazyBoundary
              scopeLabel="Matchday xG Pulse"
              fallback={<ChartStackSkeleton label="Matchday xG Pulse" cards={0} showRibbon />}
            >
              <MatchdayXgPulseRibbon
                matches={filteredMatches}
                includeFriendlies={activeCompFilter === 'friendly' || activeCompFilter === 'all'}
                scopeLabel={activeScopeLabel}
                headingLevel={2}
              />
            </LazyBoundary>
            <LazyBoundary
              scopeLabel="Rolling xG Trend"
              fallback={
                <ChartStackSkeleton label="Rolling xG Trend" cards={1} showRibbon={false} />
              }
            >
              <RollingXgTrendChart
                matches={filteredMatches}
                headingLevel={matches.length > 0 ? 3 : 2}
                includeFriendlies={activeCompFilter === 'friendly' || activeCompFilter === 'all'}
                scopeLabel={activeScopeLabel}
              />
            </LazyBoundary>
            {matches.length >= 2 && (
              <LazyBoundary
                scopeLabel="Match xG Momentum"
                fallback={
                  <ChartStackSkeleton label="Match xG Momentum" cards={1} showRibbon={false} />
                }
              >
                <MatchXgMomentumChart
                  matches={matches}
                  saveDate={saveDate}
                  title="Match xG Momentum & Finishing Trends"
                  controlledSeason={activeSeason}
                  onSeasonChange={handleSelectSeason}
                  controlledScope={activeCompFilter}
                  onScopeChange={setCompFilter}
                  controlledVenue={venueFilter}
                  controlledFormation={effectiveFormationFilter}
                  hideRankedListToggle
                />
              </LazyBoundary>
            )}

            {momentumSummary && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 bg-slate-900 border border-slate-800 rounded-xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="type-label font-mono text-emerald-400">
                        Match Momentum &amp; xG Story
                      </span>
                      <span className="rounded-md bg-slate-800 border border-slate-700 px-1.5 py-0.5 type-meta font-mono text-slate-300">
                        {activeScopeLabel}
                      </span>
                    </div>
                    <span className="type-meta font-mono tabular-nums text-slate-400">
                      {momentumSummary.actualPoints} pts vs {momentumSummary.expectedPoints} xPts (
                      {momentumSummary.pointsDelta >= 0 ? '+' : ''}
                      {momentumSummary.pointsDelta})
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-white">
                    {momentumSummary.verdictTitle}
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {momentumSummary.verdictDetail}
                  </p>
                  {momentumSummary.matchesWithXg > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1 type-meta font-mono tabular-nums text-slate-300">
                      <span className="px-2 py-0.5 rounded-md bg-slate-800">
                        Goals vs xG: {momentumSummary.goalsFor} vs {momentumSummary.xGFor} (
                        {momentumSummary.finishingDelta >= 0 ? '+' : ''}
                        {momentumSummary.finishingDelta})
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-800">
                        Conceded vs xGA: {momentumSummary.goalsAgainst} vs{' '}
                        {momentumSummary.xGAgainst}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-400">
                        xG tracked: {momentumSummary.matchesWithXg}/{filteredMatches.length} GP
                      </span>
                    </div>
                  )}
                </div>

                {seasonChronicle.length > 0 && (
                  <div className="p-4 bg-slate-900 border border-slate-800 rounded-xl space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="type-label font-mono text-sky-400">Season Chronicle</span>
                        <span className="rounded-md bg-slate-800 border border-slate-700 px-1.5 py-0.5 type-meta font-mono text-slate-300">
                          {formatCompetitionFilterLabel(chronicleScope)}
                        </span>
                      </div>
                      <div
                        role="group"
                        aria-label="Season chronicle competition scope"
                        className="inline-flex flex-wrap items-center rounded-lg surface-recessed border border-slate-800 p-0.5 type-meta font-semibold"
                      >
                        {(
                          [
                            { id: 'competitive', label: 'Comp' },
                            { id: 'league', label: 'League' },
                            { id: 'cup', label: 'Cup' },
                            { id: 'friendly', label: 'Friendlies' },
                            { id: 'all', label: 'All' },
                          ] as const
                        ).map((opt) => (
                          <ToggleButton
                            key={opt.id}
                            pressed={chronicleScope === opt.id}
                            onClick={() => setChronicleScope(opt.id)}
                            className={`inline-flex items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[26px] desktop-shell:min-w-0 px-3 desktop-shell:px-2 py-1 desktop-shell:py-0.5 rounded-md transition cursor-pointer ${
                              chronicleScope === opt.id
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {opt.label}
                          </ToggleButton>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      {seasonChronicle.slice(0, 3).map((s) => (
                        <div
                          key={s.seasonLabel}
                          className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1.5 text-xs px-3 py-2 rounded-lg bg-slate-800/70"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-white">
                              {s.seasonLabel}
                            </span>
                            <span className="font-mono tabular-nums type-meta text-slate-400">
                              ({s.played} GP)
                            </span>
                            <span className="font-mono tabular-nums text-slate-200">
                              {`${s.wins}W-${s.draws}D-${s.losses}L · ${s.goalsFor}:${s.goalsAgainst}`}
                            </span>
                          </div>
                          <div className="type-meta text-slate-400 break-words">
                            {`${s.cleanSheets} CS · ${s.longestUnbeatenRun} unbeaten${s.biggestWin ? ` · Best: ${s.biggestWin}` : ''}`}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {shouldMountMatchList && (
          <div
            {...(matches.length >= 2 ? getTabPanelProps('matches-views', 'matches') : {})}
            data-surface="elevated"
            className="block min-w-0 overflow-x-clip p-3 sm:p-4 surface-elevated border rounded-xl space-y-3"
          >
            <FilterResultsStatus
              message={
                filteredMatches.length === 0
                  ? 'No matches match the selected filters.'
                  : `${filteredMatches.length} ${filteredMatches.length === 1 ? 'match' : 'matches'} shown (${formatCompetitionFilterLabel(activeCompFilter)}).`
              }
              changeKey={`${filteredMatches.length}|${activeSeason}|${activeCompFilter}|${venueFilter}|${effectiveFormationFilter}|${effectiveOpponentFilter ?? 'none'}`}
              testId="match-log-filter-status"
            />
            {/* Unified Desktop Command Bar & Mutually Exclusive Utility Drawer */}
            {!isMobileViewport && matches.length > 0 && (
              <>
                <div
                  data-purpose="match-log-desktop-command-bar"
                  className="hidden desktop-shell:flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0 text-xs">
                    <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                      <span className="font-semibold text-emerald-300">
                        {wins}W-{draws}D-{losses}L
                      </span>
                      <span aria-hidden="true" className="text-slate-600">
                        ·
                      </span>
                      <span className="font-medium text-slate-200">{ppg.toFixed(2)} PPG</span>
                      <span aria-hidden="true" className="text-slate-600">
                        ·
                      </span>
                      <span className="text-slate-300">
                        Goals{' '}
                        <span className="font-semibold text-white">
                          {filteredXgStats.goalsFor}:{filteredXgStats.goalsAgainst}
                        </span>
                      </span>
                      <span aria-hidden="true" className="text-slate-600">
                        ·
                      </span>
                      <span
                        className={`font-semibold ${
                          filteredXgStats.count > 0
                            ? desktopXgDiff >= 0
                              ? 'text-emerald-300'
                              : 'text-rose-300'
                            : 'text-slate-400'
                        }`}
                      >
                        {filteredXgStats.count > 0
                          ? `xGD ${desktopXgDiff >= 0 ? '+' : ''}${desktopXgDiff.toFixed(2)}`
                          : 'No xG'}
                      </span>
                    </div>
                    <span className="type-meta text-slate-400 truncate">{desktopSourceLabel}</span>
                  </div>

                  <div
                    role="group"
                    aria-label="Match Log tools"
                    className="inline-flex items-center divide-x divide-slate-800 overflow-hidden rounded-lg border border-slate-700 surface-recessed shrink-0"
                  >
                    <DisclosureButton
                      expanded={activeDesktopDrawer === 'analytics'}
                      controlsId="match-analytics-desktop-panel"
                      data-purpose="desktop-drawer-toggle-analytics"
                      onClick={() => handleToggleDesktopDrawer('analytics')}
                      className={`${desktopCommandToggleBaseClass} ${
                        activeDesktopDrawer === 'analytics'
                          ? desktopCommandToggleActiveClass
                          : desktopCommandToggleIdleClass
                      }`}
                    >
                      <span>Analytics</span>
                      {activeDesktopDrawer === 'analytics' ? (
                        <ChevronUp aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                      )}
                    </DisclosureButton>
                    <DisclosureButton
                      expanded={activeDesktopDrawer === 'runIn'}
                      controlsId="match-run-in-desktop-panel"
                      data-purpose="desktop-drawer-toggle-run-in"
                      onClick={() => handleToggleDesktopDrawer('runIn')}
                      className={`${desktopCommandToggleBaseClass} ${
                        activeDesktopDrawer === 'runIn'
                          ? desktopCommandToggleActiveClass
                          : desktopCommandToggleIdleClass
                      }`}
                    >
                      <span>Run-In ({upcomingRunInSummary.items.length})</span>
                      {activeDesktopDrawer === 'runIn' ? (
                        <ChevronUp aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                      )}
                    </DisclosureButton>
                    <DisclosureButton
                      expanded={activeDesktopDrawer === 'savedTables'}
                      controlsId="match-saved-tables-desktop-panel"
                      data-purpose="desktop-drawer-toggle-saved-tables"
                      onClick={() => handleToggleDesktopDrawer('savedTables')}
                      className={`${desktopCommandToggleBaseClass} ${
                        activeDesktopDrawer === 'savedTables'
                          ? desktopCommandToggleActiveClass
                          : desktopCommandToggleIdleClass
                      }`}
                    >
                      <span>Saved Tables ({savedTableSummaries.length})</span>
                      {activeDesktopDrawer === 'savedTables' ? (
                        <ChevronUp aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                      )}
                    </DisclosureButton>
                    <DisclosureButton
                      ref={conquestDexToggleRef}
                      expanded={activeDesktopDrawer === 'conquestDex'}
                      controlsId="match-conquest-dex-desktop-panel"
                      data-purpose="desktop-drawer-toggle-conquest-dex"
                      onClick={() => handleToggleDesktopDrawer('conquestDex')}
                      className={`${desktopCommandToggleBaseClass} ${
                        activeDesktopDrawer === 'conquestDex'
                          ? desktopCommandToggleActiveClass
                          : desktopCommandToggleIdleClass
                      }`}
                    >
                      <span>
                        Conquest Dex ({opponentConquestSummary.beatenCount}/
                        {opponentConquestSummary.totalOpponents})
                      </span>
                      {activeDesktopDrawer === 'conquestDex' ? (
                        <ChevronUp aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                      )}
                    </DisclosureButton>
                  </div>
                </div>

                {activeDesktopDrawer === 'analytics' && (
                  <div
                    id="match-analytics-desktop-panel"
                    className="hidden desktop-shell:block rounded-xl border surface-recessed p-4 space-y-3"
                  >
                    {analyticsPanelContent}
                  </div>
                )}

                {activeDesktopDrawer === 'runIn' && (
                  <div
                    id="match-run-in-desktop-panel"
                    data-purpose="match-log-upcoming-run-in"
                    className="hidden desktop-shell:block"
                  >
                    {upcomingRunInSummary.items.length > 0 ? (
                      <FixtureRunInStrip summary={upcomingRunInSummary} compact headingLevel={2} />
                    ) : (
                      <div className="rounded-xl border border-slate-800 surface-recessed p-4 text-xs text-slate-400">
                        No upcoming fixtures loaded for this save.
                      </div>
                    )}
                  </div>
                )}

                {activeDesktopDrawer === 'savedTables' && (
                  <div id="match-saved-tables-desktop-panel" className="hidden desktop-shell:block">
                    <SavedMatchTablesBar
                      summaries={savedTableSummaries}
                      activeFilters={activeSavedTableFilters}
                      activeOpponentLabel={activeOpponentRow?.opponent ?? null}
                      defaultExpanded={true}
                      onSaveCurrentView={handleSaveCurrentView}
                      onApplyTable={handleApplySavedTable}
                      onRenameTable={handleRenameSavedTable}
                      onDeleteTable={handleDeleteSavedTable}
                    />
                  </div>
                )}

                {activeDesktopDrawer === 'conquestDex' && (
                  <div id="match-conquest-dex-desktop-panel" className="hidden desktop-shell:block">
                    <OpponentConquestDexPanel
                      summary={opponentConquestSummary}
                      activeOpponentKey={effectiveOpponentFilter}
                      onToggleOpponentFilter={handleToggleOpponentFilter}
                      expanded={true}
                      onToggleExpanded={() => handleToggleDesktopDrawer('conquestDex')}
                      sectionRef={conquestDexSectionRef}
                    />
                  </div>
                )}
              </>
            )}

            {/* Mobile stacked Run-In and Saved Record Tables bars */}
            {isMobileViewport && upcomingRunInSummary.items.length > 0 && (
              <FixtureRunInStrip
                summary={upcomingRunInSummary}
                compact
                collapsible
                headingLevel={2}
              />
            )}

            {isMobileViewport && matches.length > 0 && (
              <SavedMatchTablesBar
                summaries={savedTableSummaries}
                activeFilters={activeSavedTableFilters}
                activeOpponentLabel={activeOpponentRow?.opponent ?? null}
                onSaveCurrentView={handleSaveCurrentView}
                onApplyTable={handleApplySavedTable}
                onRenameTable={handleRenameSavedTable}
                onDeleteTable={handleDeleteSavedTable}
              />
            )}

            {/* Season & Competition Filter Controls — single non-wrapping horizontal row */}
            {matches.length > 0 && (
              <div
                data-purpose="match-log-filter-toolbar"
                className="min-w-0 max-w-full flex flex-nowrap overflow-x-auto no-scrollbar items-center desktop-shell:justify-between gap-1.5 desktop-shell:gap-2 pb-0.5"
              >
                <div
                  role="group"
                  aria-label="Season filter"
                  className="flex flex-nowrap items-center gap-1.5 desktop-shell:gap-1 shrink-0"
                >
                  <span className="inline-flex items-center gap-1 type-meta font-semibold text-slate-400 mr-0.5 whitespace-nowrap shrink-0">
                    <Calendar className="w-3.5 h-3.5" aria-hidden="true" /> Season:
                  </span>
                  {[...seasons, ...(seasons.length > 1 ? ['ALL'] : [])].map((s) => (
                    <ToggleButton
                      key={s}
                      pressed={activeSeason === s}
                      onClick={() => handleSelectSeason(s)}
                      className={`min-h-[44px] desktop-shell:min-h-[36px] rounded-lg px-3 desktop-shell:px-2 py-1 text-xs font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                        activeSeason === s
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : 'surface-recessed text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {s === 'ALL'
                        ? 'All Seasons'
                        : `${s}${s === currentSeason ? ' (Current)' : ''}`}
                    </ToggleButton>
                  ))}
                </div>

                <span aria-hidden="true" className="desktop-shell:hidden text-slate-700 shrink-0">
                  |
                </span>

                <div
                  role="group"
                  aria-label="Competition filter"
                  className="flex flex-nowrap items-center gap-1.5 desktop-shell:gap-1 shrink-0"
                >
                  <span className="inline-flex items-center gap-1 type-meta font-semibold text-slate-400 mr-0.5 whitespace-nowrap shrink-0">
                    <Filter className="w-3.5 h-3.5" aria-hidden="true" /> Comp:
                  </span>
                  {(
                    [
                      {
                        id: 'competitive',
                        label: 'Competitive',
                        count: seasonScopeBreakdown.competitive.played,
                      },
                      { id: 'league', label: 'League', count: seasonScopeBreakdown.league.played },
                      { id: 'cup', label: 'Cup', count: seasonScopeBreakdown.cup.played },
                      {
                        id: 'friendly',
                        label: 'Friendlies',
                        count: seasonScopeBreakdown.friendly.played,
                      },
                      { id: 'all', label: 'All', count: seasonScopeBreakdown.all.played },
                    ] as const
                  ).map((c) => (
                    <ToggleButton
                      key={c.id}
                      ref={
                        c.id === 'all'
                          ? registerOpponentFilterFocusTarget('match-filter-comp-all')
                          : undefined
                      }
                      pressed={activeCompFilter === c.id}
                      onClick={() => handleSelectCompFilter(c.id)}
                      className={`min-h-[44px] desktop-shell:min-h-[36px] rounded-lg px-3 desktop-shell:px-2 py-1 text-xs font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                        activeCompFilter === c.id
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : 'surface-recessed text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {c.label} <span className="font-mono type-meta opacity-75">({c.count})</span>
                    </ToggleButton>
                  ))}
                </div>

                <span aria-hidden="true" className="desktop-shell:hidden text-slate-700 shrink-0">
                  |
                </span>

                <div
                  role="group"
                  aria-label="Venue filter"
                  className="flex flex-nowrap items-center gap-1.5 desktop-shell:gap-1 shrink-0"
                  data-purpose="venue-filter"
                >
                  <span className="inline-flex items-center gap-1 type-meta font-semibold text-slate-400 mr-0.5 whitespace-nowrap shrink-0">
                    Venue:
                  </span>
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'H', label: 'Home' },
                      { id: 'A', label: 'Away' },
                    ] as const
                  ).map((v) => (
                    <ToggleButton
                      key={v.id}
                      pressed={venueFilter === v.id}
                      onClick={() => handleSelectVenueFilter(v.id)}
                      className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 inline-flex items-center justify-center rounded-lg px-3 desktop-shell:px-2 py-1 text-xs font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                        venueFilter === v.id
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : 'surface-recessed text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {v.label}
                    </ToggleButton>
                  ))}
                </div>

                {(availableFormations.length > 0 || hasUntaggedMatches) && (
                  <>
                    <span
                      aria-hidden="true"
                      className="desktop-shell:hidden text-slate-700 shrink-0"
                    >
                      |
                    </span>

                    <div
                      role="group"
                      aria-label="Formation filter"
                      className="flex flex-nowrap items-center gap-1.5 shrink-0"
                      data-purpose="formation-filter"
                    >
                      <span className="desktop-shell:hidden inline-flex items-center gap-1 type-meta font-semibold text-slate-400 mr-0.5 whitespace-nowrap shrink-0">
                        Formation:
                      </span>
                      <label
                        htmlFor={formationSelectId}
                        className="hidden desktop-shell:inline-flex items-center gap-1 type-meta font-semibold text-slate-400 whitespace-nowrap shrink-0"
                      >
                        Formation:
                      </label>
                      <select
                        id={formationSelectId}
                        value={effectiveFormationFilter}
                        onChange={(e) => handleSelectFormationFilter(e.target.value)}
                        className="hidden desktop-shell:inline-flex min-h-[36px] max-w-[168px] rounded-lg border border-slate-700 surface-recessed px-2 py-1 text-xs font-semibold text-slate-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <option value="all">All Formations</option>
                        {availableFormations.map((f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        ))}
                        {hasUntaggedMatches && (
                          <option value={UNTAGGED_FORMATION}>{UNTAGGED_FORMATION}</option>
                        )}
                      </select>
                      {[
                        { id: 'all', label: 'All', minW: true },
                        ...availableFormations.map((f) => ({ id: f, label: f, minW: false })),
                        ...(hasUntaggedMatches
                          ? [{ id: UNTAGGED_FORMATION, label: UNTAGGED_FORMATION, minW: false }]
                          : []),
                      ].map((opt) => (
                        <ToggleButton
                          key={opt.id}
                          pressed={effectiveFormationFilter === opt.id}
                          onClick={() => handleSelectFormationFilter(opt.id)}
                          className={`desktop-shell:hidden ${
                            opt.minW
                              ? 'min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 inline-flex items-center justify-center'
                              : 'min-h-[44px] desktop-shell:min-h-[36px]'
                          } rounded-lg px-3 py-1 text-xs font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                            effectiveFormationFilter === opt.id
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              : 'surface-recessed text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {opt.label}
                        </ToggleButton>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Mobile Opponent Conquest Dex & Nemesis Panel */}
            {isMobileViewport && matches.length > 0 && (
              <OpponentConquestDexPanel
                summary={opponentConquestSummary}
                activeOpponentKey={effectiveOpponentFilter}
                onToggleOpponentFilter={handleToggleOpponentFilter}
                expanded={showMobileConquestDex}
                onToggleExpanded={handleToggleMobileConquestDex}
                toggleButtonRef={conquestDexToggleRef}
                sectionRef={conquestDexSectionRef}
              />
            )}

            {/* Active Opponent Filter Clear Bar (outside collapsible Conquest Dex) */}
            {effectiveOpponentFilter && activeOpponentRow && filteredMatches.length > 0 && (
              <div
                data-purpose="opponent-filter-active-bar"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2"
              >
                <span className="text-xs font-semibold text-emerald-200">
                  Match Log filtered to{' '}
                  <span className="font-bold">{activeOpponentRow.opponent}</span>
                </span>
                <button
                  type="button"
                  onClick={() => handleClearOpponentFilter('active_filter_bar')}
                  className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-emerald-500/40 bg-slate-900 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/10 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Clear opponent filter</span>
                </button>
              </div>
            )}

            {matches.length === 0 ? (
              <div className="py-6">
                {isFastSync ? (
                  <PartialSaveNotice
                    variant="card"
                    tone="amber"
                    headingLevel={2}
                    testId="match-log-fast-sync-notice"
                    icon={<Trophy aria-hidden="true" className="h-5 w-5" />}
                    title="Match history skipped in Fast Sync"
                    description="Fast Sync loads your squad and tactics quickly by skipping past match logs and xG trends. Run a Full Sync of your .fm save to load results, scorers, and form."
                    onAction={onRequestFullSync}
                    telemetryEventName="full_sync_cta_clicked"
                    telemetrySource="match_log_archive"
                  />
                ) : (
                  <EmptyStatePanel
                    copy={
                      importCoverage === 'squad_view'
                        ? PARTIAL_IMPORT_EMPTY_STATES.matches
                        : EMPTY_STATES.matches
                    }
                    onRequestImport={onRequestImport}
                    onTrySampleClub={onTrySampleClub}
                    isLoadingSampleClub={isLoadingSampleClub}
                    isColdStartHydrated={isColdStartHydrated}
                    icon={<Trophy className="h-5 w-5" />}
                    headingLevel={2}
                  />
                )}
              </div>
            ) : filteredMatches.length === 0 ? (
              <div className="py-6">
                {(() => {
                  const chipDefs: Array<{
                    key: string;
                    label: string;
                    tone: 'sky' | 'emerald' | 'amber' | 'slate';
                    onRemove?: () => void;
                  }> = [];
                  if (activeSeason && activeSeason !== 'ALL') {
                    chipDefs.push({
                      key: 'empty-chip:season',
                      label: `Season: ${activeSeason}`,
                      tone: 'sky',
                      onRemove:
                        seasons.length > 1 && activeSeason !== currentSeason
                          ? () => handleSelectSeason(currentSeason, 'empty_state_badge')
                          : undefined,
                    });
                  }
                  if (activeCompFilter !== 'all') {
                    chipDefs.push({
                      key: 'empty-chip:comp',
                      label: `Competition: ${formatCompetitionFilterLabel(activeCompFilter)}`,
                      tone: 'emerald',
                      onRemove: () => handleSelectCompFilter('all', 'empty_state_badge'),
                    });
                  }
                  if (venueFilter !== 'all') {
                    chipDefs.push({
                      key: 'empty-chip:venue',
                      label: `Venue: ${venueFilter === 'H' ? 'Home' : 'Away'}`,
                      tone: 'amber',
                      onRemove: () => handleSelectVenueFilter('all', 'empty_state_badge'),
                    });
                  }
                  if (effectiveFormationFilter !== 'all') {
                    chipDefs.push({
                      key: 'empty-chip:formation',
                      label: `Formation: ${effectiveFormationFilter}`,
                      tone: 'slate',
                      onRemove: () => handleSelectFormationFilter('all', 'empty_state_badge'),
                    });
                  }
                  if (activeOpponentRow) {
                    chipDefs.push({
                      key: 'empty-chip:opponent',
                      label: `Opponent: ${activeOpponentRow.opponent}`,
                      tone: 'emerald',
                      onRemove: () =>
                        handleClearOpponentFilter('empty_state_badge', undefined, true),
                    });
                  }
                  const removableChipKeys = chipDefs
                    .filter((chip) => Boolean(chip.onRemove))
                    .map((chip) => chip.key);
                  const activeFilterBadges: FilteredEmptyStateBadge[] = chipDefs.map((chip) => {
                    const removeFn = chip.onRemove;
                    if (!removeFn) {
                      return { label: chip.label, tone: chip.tone };
                    }
                    return {
                      label: chip.label,
                      tone: chip.tone,
                      buttonRef: registerOpponentFilterFocusTarget(chip.key),
                      onRemove: () => {
                        const neighborKeys = resolveNeighborFocusKeys(removableChipKeys, chip.key);
                        requestOpponentFilterFocus([
                          ...neighborKeys,
                          'empty-reset-btn',
                          'match-filter-comp-all',
                          'conquest-dex-toggle',
                        ]);
                        removeFn();
                      },
                    };
                  });
                  return (
                    <FilteredEmptyState
                      title="No matches match these filters"
                      description="Try clearing one of the active filters or reset all filters to view your loaded matches."
                      activeFilters={activeFilterBadges}
                      resetButtonRef={registerOpponentFilterFocusTarget('empty-reset-btn')}
                      onReset={() => {
                        const resetVisibleCount =
                          currentSeason === 'ALL'
                            ? matches.length
                            : matches.filter(
                                (m) => getFootballSeasonLabel(m.date) === currentSeason,
                              ).length;
                        requestOpponentFilterFocus([
                          'match-filter-comp-all',
                          'conquest-dex-toggle',
                        ]);
                        setSelectedSeason(currentSeason);
                        if (currentSeason) {
                          writeViewPreference(browserViewStorage(), 'matchesSeason', currentSeason);
                        }
                        setCompFilter('all');
                        setVenueFilter('all');
                        setFormationFilter('all');
                        handleClearOpponentFilter('empty_state_reset', resetVisibleCount, true);
                        captureEvent('match_log_filtered', {
                          control: 'reset',
                          surface: 'empty_state_reset',
                          season_scope: resolveMatchLogSeasonScope(currentSeason, currentSeason),
                          competition: 'all',
                          venue: 'all',
                          has_formation_filter: false,
                          result_count: resetVisibleCount,
                        });
                      }}
                    />
                  );
                })()}
              </div>
            ) : (
              <div className="space-y-3" data-purpose="match-log-cards">
                {visibleMatchEntries.map(({ match: m, seasonLabel, compBucket }) => {
                  const isDebriefOpen = openDebriefMatchId === m.id;
                  const debrief = isDebriefOpen
                    ? aiDebriefByMatchId[m.id] || buildDeterministicPostMatchDebrief(m)
                    : null;

                  return (
                    <MatchLogCard
                      key={m.id}
                      match={m}
                      seasonLabel={seasonLabel}
                      compBucket={compBucket}
                      isDebriefOpen={isDebriefOpen}
                      onToggleDebrief={handleToggleDebrief}
                      debrief={debrief}
                      hasAiDebrief={Boolean(aiDebriefByMatchId[m.id])}
                      isLoadingAi={loadingAiMatchId === m.id}
                      aiError={aiDebriefErrorByMatchId[m.id]}
                      onRequestAiDebrief={handleRequestAiDebrief}
                      onDismissAiError={handleDismissAiDebriefError}
                      onUpdateMatch={onUpdateMatch}
                      onDeleteMatch={onDeleteMatch}
                      formationSuggestions={allFormationSuggestions}
                      cardFocusRef={registerOpponentFilterFocusTarget(`match-card:${m.id}`)}
                    />
                  );
                })}
                {filteredMatches.length > visibleMatches.length &&
                  (() => {
                    const expandMatchesWindow = (nextLimit: number) => {
                      const firstRevealed = filteredMatches[visibleMatches.length];
                      requestOpponentFilterFocus(
                        firstRevealed
                          ? [
                              `match-card:${firstRevealed.id}`,
                              'match-filter-comp-all',
                              'conquest-dex-toggle',
                            ]
                          : ['match-filter-comp-all', 'conquest-dex-toggle'],
                      );
                      setVisibleMatchLimit(nextLimit);
                    };
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                        <span className="type-meta text-slate-400">
                          Showing {visibleMatches.length} of {filteredMatches.length} matches
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              expandMatchesWindow(
                                nextWindowLimit(
                                  visibleMatchLimit,
                                  MATCH_ROW_PAGE_SIZE,
                                  filteredMatches.length,
                                ),
                              )
                            }
                            className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer transition"
                          >
                            Show{' '}
                            {Math.min(
                              MATCH_ROW_PAGE_SIZE,
                              filteredMatches.length - visibleMatches.length,
                            )}{' '}
                            More
                          </button>
                          {filteredMatches.length - visibleMatches.length > MATCH_ROW_PAGE_SIZE && (
                            <button
                              type="button"
                              onClick={() => expandMatchesWindow(filteredMatches.length)}
                              className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/25 cursor-pointer transition"
                            >
                              Show All ({filteredMatches.length})
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}
              </div>
            )}
          </div>
        )}
      </WorkspaceViewShell>
    </div>
  );
};

export const MatchLogArchive = React.memo(MatchLogArchiveInner);
