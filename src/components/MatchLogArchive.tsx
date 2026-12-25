import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import type { MatchesPanel } from '../utils/navigationUrl';
import { Calendar, ChevronDown, ChevronUp, Filter, Trophy } from 'lucide-react';
import { LazyBoundary } from './LazyBoundary';
import { ToggleButton } from './ToggleButton';
import { ChartStackSkeleton } from './WorkspaceSkeletons';
import { hubAuthFetch } from '../utils/hubAuth';
import {
  ApiResponseError,
  formatAiErrorMessage,
  isDeviceOffline,
  parseJsonApiResponse,
} from '../utils/apiResponse';
import { useInnerTabSwipe } from '../hooks/useMobileSwipeNav';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import { getTabPanelProps } from '../hooks/useRovingTablist';
import { isAbortError, useCancellableAiRequest } from '../hooks/useCancellableAiRequest';
import { EmptyStatePanel } from './EmptyStatePanel';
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
  parseScoreGoals,
  summarizeMatchesByScope,
  UNTAGGED_FORMATION,
} from '../utils/matchScopeHelpers';
import { MatchLogCard } from './MatchLogCard';
import { MatchSplitsBreakdown } from './MatchSplitsBreakdown';
import { OpponentConquestDexPanel } from './OpponentConquestDexPanel';
import { buildOpponentConquestSummary, matchesOpponentFilter } from '../utils/opponentConquest';
import { WorkspaceHeaderRow, WorkspaceViewShell } from './shell/WorkspaceViewShell';
import { MISSING_VALUE } from '../utils/formatting';
import { mergeAnalystCitations } from '../utils/analystCitations';
import { captureEvent, classifyAiFailure } from '../utils/telemetry';
import { useSubtabTelemetry } from '../hooks/useSubtabTelemetry';

const MatchXgMomentumChart = createRetryableLazy(() =>
  import('./charts/MatchXgMomentumChart').then((m) => ({
    default: m.MatchXgMomentumChart,
  })),
);
const MatchdayXgPulseRibbon = createRetryableLazy(() =>
  import('./charts/WageValueAndPulseCharts').then((m) => ({
    default: m.MatchdayXgPulseRibbon,
  })),
);
const RollingXgTrendChart = createRetryableLazy(() =>
  import('./charts/RollingXgTrendChart').then((m) => ({
    default: m.RollingXgTrendChart,
  })),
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
  const xgFor = typeof m.xGFor === 'number' ? m.xGFor : null;
  const xgAg = typeof m.xGAgainst === 'number' ? m.xGAgainst : null;
  const poss = typeof m.possession === 'number' ? m.possession : null;
  const passPct = typeof m.passCompletion === 'number' ? m.passCompletion : null;

  const [gfRaw, gaRaw] = (m.score || '0 - 0').split('-').map((s) => Number(s.trim()) || 0);
  const gf = gfRaw ?? 0;
  const ga = gaRaw ?? 0;

  const aetTag = m.wentToExtraTime ? ' AET' : '';
  const cupNote = getCupOutcomeNote(m);
  const xgDiff = xgFor !== null && xgAg !== null ? xgFor - xgAg : gf - ga;
  const headlineVerdict =
    m.result === 'W'
      ? xgDiff >= 0.4
        ? `Dominant ${m.score}${aetTag} win vs ${m.opponent} (+${xgDiff.toFixed(2)} xG margin).`
        : `Clinical ${m.score}${aetTag} win vs ${m.opponent} overcoming tight xG margins.`
      : m.result === 'D'
        ? xgDiff >= 0.5
          ? `Frustrating ${m.score}${aetTag} draw vs ${m.opponent} despite creating +${xgDiff.toFixed(2)} xG superiority.`
          : `Hard-fought ${m.score}${aetTag} draw vs ${m.opponent} (${m.venue === 'H' ? 'Home' : 'Away'}).`
        : xgDiff > 0.2
          ? `Unlucky ${m.score}${aetTag} defeat vs ${m.opponent} despite winning the xG battle (${xgFor?.toFixed(2) ?? gf} vs ${xgAg?.toFixed(2) ?? ga}).`
          : `Deserved ${m.score}${aetTag} defeat vs ${m.opponent}; defensive transition structure conceded high-quality chances.`;

  const xgAndExecutionAudit = [
    xgFor !== null && xgAg !== null
      ? `xG: ${xgFor.toFixed(2)} For vs ${xgAg.toFixed(2)} Against (Finishing delta ${(gf - xgFor >= 0 ? '+' : '') + (gf - xgFor).toFixed(2)}G)`
      : `Scoreline: ${m.score}${aetTag}`,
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
  externalViewRequest?: { view: MatchesPanel; requestId: number } | null;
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

  const currentSeason = useMemo(() => {
    if (saveDate && saveDate !== '--') {
      const fromSave = getFootballSeasonLabel(saveDate);
      if (seasons.includes(fromSave)) return fromSave;
    }
    return seasons[0] || 'ALL';
  }, [saveDate, seasons]);

  const [selectedSeason, setSelectedSeason] = useState<string>(
    () => readViewPreference(browserViewStorage(), 'matchesSeason') ?? '',
  );

  const handleSelectSeason = (season: string) => {
    setSelectedSeason(season);
    if (season) {
      writeViewPreference(browserViewStorage(), 'matchesSeason', season);
    }
  };
  const [compFilter, setCompFilter] = useState<MatchCompetitionFilter | null>(null);
  const [venueFilter, setVenueFilter] = useState<MatchVenueFilter>('all');
  const [formationFilter, setFormationFilter] = useState<MatchFormationFilter>('all');
  const [opponentFilter, setOpponentFilter] = useState<string | null>(null);
  const [openDebriefMatchId, setOpenDebriefMatchId] = useState<string | null>(null);
  const [aiDebriefByMatchId, setAiDebriefByMatchId] = useState<
    Record<string, PostMatchDebriefData>
  >({});
  const [aiDebriefErrorByMatchId, setAiDebriefErrorByMatchId] = useState<Record<string, string>>(
    {},
  );
  const [loadingAiMatchId, setLoadingAiMatchId] = useState<string | null>(null);
  const debriefContextKey = `${clubName ?? ''}::${liveSaveFileName ?? ''}::${saveDate ?? ''}::${isDemoMode ? 'demo' : 'real'}`;
  const { currencySymbol, beginRequest: beginDebriefRequest } = useCancellableAiRequest({
    contextKey: debriefContextKey,
    onContextReset: () => {
      setAiDebriefByMatchId({});
      setAiDebriefErrorByMatchId({});
      setLoadingAiMatchId(null);
    },
  });
  const [showMobileSummary, setShowMobileSummary] = useState(false);
  const [showDesktopAnalytics, setShowDesktopAnalytics] = useState<boolean>(
    () => readViewPreference(browserViewStorage(), 'matchesDesktopAnalytics') === 'expanded',
  );

  const handleToggleDesktopAnalytics = () => {
    setShowDesktopAnalytics((prev) => {
      const next = !prev;
      writeViewPreference(
        browserViewStorage(),
        'matchesDesktopAnalytics',
        next ? 'expanded' : 'collapsed',
      );
      return next;
    });
  };

  const handleDismissAiDebriefError = (matchId: string) => {
    setAiDebriefErrorByMatchId((prev) => {
      if (!(matchId in prev)) return prev;
      const next = { ...prev };
      delete next[matchId];
      return next;
    });
  };

  const handleRequestAiDebrief = async (m: MatchLogEntry) => {
    if (isDeviceOffline()) {
      const offlineError = new ApiResponseError('Device is offline', {
        status: 0,
        kind: 'network',
        retryable: true,
        reason: 'Device is offline',
      });
      setAiDebriefErrorByMatchId((prev) => ({
        ...prev,
        [m.id]: formatAiErrorMessage(offlineError, { surface: 'match-debrief' }),
      }));
      return;
    }
    const { signal, isCurrent, didTimeout, finish } = beginDebriefRequest();
    setLoadingAiMatchId(m.id);
    handleDismissAiDebriefError(m.id);
    captureEvent('ai_match_debrief_requested', {
      has_tactic_summary: Boolean(activeTacticSummary),
    });
    const normalizedShape = typeof activeShape === 'string' ? activeShape.trim() : '';
    const normalizedTacticSummary =
      typeof activeTacticSummary === 'string' ? activeTacticSummary.trim() : '';
    const normalizedBuild =
      typeof activeBuild === 'string' &&
      activeBuild.trim().length > 0 &&
      !/^unknown$/i.test(activeBuild.trim())
        ? activeBuild.trim()
        : '';
    const normalizedDivisionLevel = typeof divisionLevel === 'string' ? divisionLevel.trim() : '';
    const normalizedSquadProfile =
      typeof squadProfileSummary === 'string' ? squadProfileSummary.trim() : '';
    const normalizedPlaybookRules =
      typeof activePlaybookRules === 'string' ? activePlaybookRules.trim() : '';

    try {
      const res = await hubAuthFetch('/api/fm27/match-debrief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          clubName: clubName || 'Managed Club',
          currencySymbol,
          ...(normalizedShape ? { activeShape: normalizedShape } : {}),
          ...(normalizedTacticSummary ? { activeTacticSummary: normalizedTacticSummary } : {}),
          ...(normalizedBuild ? { activeBuild: normalizedBuild } : {}),
          ...(normalizedDivisionLevel ? { divisionLevel: normalizedDivisionLevel } : {}),
          ...(normalizedSquadProfile ? { squadProfileSummary: normalizedSquadProfile } : {}),
          ...(normalizedPlaybookRules ? { activePlaybookRules: normalizedPlaybookRules } : {}),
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
          },
        }),
      });
      if (!isCurrent()) return;
      if (res.status === 404) {
        captureEvent('ai_match_debrief_failed', {
          reason: 'endpoint_not_found',
          http_status: 404,
        });
        setAiDebriefErrorByMatchId((prev) => ({
          ...prev,
          [m.id]: formatAiErrorMessage({ status: 404 }, { surface: 'match-debrief' }),
        }));
        return;
      }
      const [{ parseMatchDebriefResponse }, rawData] = await Promise.all([
        import('../utils/analystResponse'),
        parseJsonApiResponse<unknown>(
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
        const accuracyWarnings = parsed.accuracyWarnings ?? [];
        setAiDebriefByMatchId((prev) => ({
          ...prev,
          [m.id]: {
            headlineVerdict: parsed.headlineVerdict,
            xgAndExecutionAudit: parsed.xgAndExecutionAudit,
            primaryTacticalFlaws: parsed.primaryTacticalFlaws,
            subOptimalRoleCombinations: parsed.subOptimalRoleCombinations,
            inGameAdjustmentRecommendations: parsed.inGameAdjustmentRecommendations,
            ...(sourceCitations.length > 0 ? { sourceCitations } : {}),
            ...(accuracyWarnings.length > 0 ? { accuracyWarnings } : {}),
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
        setAiDebriefErrorByMatchId((prev) => ({
          ...prev,
          [m.id]: 'AI debrief response was incomplete — showing deterministic Playbook audit.',
        }));
      }
    } catch (err) {
      if (!isCurrent()) return;
      const timedOut = didTimeout();
      if (!timedOut && (signal.aborted || isAbortError(err))) return;
      const effectiveError = timedOut
        ? new ApiResponseError('The AI request timed out before finishing.', {
            status: 408,
            kind: 'http',
            retryable: true,
            reason: 'Client request timeout',
          })
        : err;
      const classified = classifyAiFailure(effectiveError);
      captureEvent('ai_match_debrief_failed', {
        reason: classified.reason,
        http_status: classified.httpStatus,
      });
      setAiDebriefErrorByMatchId((prev) => ({
        ...prev,
        [m.id]: formatAiErrorMessage(effectiveError, { surface: 'match-debrief' }),
      }));
    } finally {
      finish();
      if (isCurrent()) {
        setLoadingAiMatchId(null);
      }
    }
  };

  const activeSeason =
    selectedSeason === 'ALL' || (selectedSeason && seasons.includes(selectedSeason))
      ? selectedSeason
      : currentSeason;

  const upcomingRunInSummary = useMemo(
    () => buildFixtureRunInSummary(upcomingFixtures, leagueStanding),
    [upcomingFixtures, leagueStanding],
  );

  const seasonScopedMatches = useMemo(() => {
    return matches.filter((m) => {
      const season = getFootballSeasonLabel(m.date);
      if (activeSeason !== 'ALL' && season !== activeSeason) return false;
      return true;
    });
  }, [matches, activeSeason]);

  const seasonScopeBreakdown = useMemo(
    () => summarizeMatchesByScope(matches, activeSeason === 'ALL' ? 'ALL' : activeSeason),
    [matches, activeSeason],
  );

  const seasonBucketCounts = useMemo(
    () => ({
      competitive: seasonScopeBreakdown.competitive.played,
      league: seasonScopeBreakdown.league.played,
      cup: seasonScopeBreakdown.cup.played,
      friendly: seasonScopeBreakdown.friendly.played,
      all: seasonScopeBreakdown.all.played,
    }),
    [seasonScopeBreakdown],
  );

  const activeCompFilter: MatchCompetitionFilter =
    compFilter ?? (seasonBucketCounts.competitive > 0 ? 'competitive' : 'all');

  const seasonAndCompMatches = useMemo(() => {
    return seasonScopedMatches.filter((m) =>
      matchesEntryCompetitionFilter(m, activeCompFilter, seasonScopedMatches),
    );
  }, [seasonScopedMatches, activeCompFilter]);

  const venueSplits = useMemo(() => buildVenueSplits(seasonAndCompMatches), [seasonAndCompMatches]);

  const formationSplits = useMemo(
    () => buildFormationSplits(seasonAndCompMatches),
    [seasonAndCompMatches],
  );

  const opponentConquestSummary = useMemo(
    () => buildOpponentConquestSummary(seasonAndCompMatches),
    [seasonAndCompMatches],
  );

  const activeOpponentRow = useMemo(() => {
    if (!opponentFilter) return null;
    return opponentConquestSummary.rows.find((row) => row.normalizedKey === opponentFilter) ?? null;
  }, [opponentConquestSummary.rows, opponentFilter]);

  const effectiveOpponentFilter = activeOpponentRow ? activeOpponentRow.normalizedKey : null;

  const { formations: availableFormations, hasUntagged: hasUntaggedMatches } = useMemo(
    () => extractMatchFormations(seasonAndCompMatches),
    [seasonAndCompMatches],
  );

  const allFormationSuggestions = useMemo(() => {
    const base = extractMatchFormations(matches).formations;
    if (activeShape && !base.includes(activeShape)) {
      return [activeShape, ...base];
    }
    return base;
  }, [matches, activeShape]);

  const effectiveFormationFilter: MatchFormationFilter = useMemo(() => {
    if (formationFilter === 'all') return 'all';
    if (formationFilter === UNTAGGED_FORMATION) {
      return hasUntaggedMatches ? UNTAGGED_FORMATION : 'all';
    }
    return availableFormations.includes(formationFilter) ? formationFilter : 'all';
  }, [formationFilter, availableFormations, hasUntaggedMatches]);

  const filteredMatches = useMemo(() => {
    return seasonAndCompMatches.filter(
      (m) =>
        matchesVenueFilter(m, venueFilter) &&
        matchesFormationFilter(m, effectiveFormationFilter) &&
        matchesOpponentFilter(m, effectiveOpponentFilter),
    );
  }, [seasonAndCompMatches, venueFilter, effectiveFormationFilter, effectiveOpponentFilter]);

  const handleToggleVenueFilter = (venue: 'H' | 'A') => {
    setVenueFilter((curr) => (curr === venue ? 'all' : venue));
  };

  const handleToggleFormationFilter = (formation: string) => {
    setFormationFilter((curr) => (curr === formation ? 'all' : formation));
  };

  const handleToggleOpponentFilter = (normalizedKey: string) => {
    setOpponentFilter((curr) => (curr === normalizedKey ? null : normalizedKey));
  };

  const handleClearOpponentFilter = () => {
    setOpponentFilter(null);
  };

  // A long career holds hundreds of matches. Rendering every card at once puts
  // thousands of nodes in the DOM and blocks the main thread on a phone.
  const isMobileViewport = useIsMobileViewport('compact');
  const [mobileSection, setMobileSection] = useState<MatchesPanel>(() =>
    externalViewRequest && externalViewRequest.requestId > 0 ? externalViewRequest.view : 'matches',
  );
  const lastHandledViewRequestIdRef = useRef<number>(externalViewRequest?.requestId ?? 0);
  useEffect(() => {
    if (!externalViewRequest || externalViewRequest.requestId === 0) return;
    if (externalViewRequest.requestId === lastHandledViewRequestIdRef.current) return;
    lastHandledViewRequestIdRef.current = externalViewRequest.requestId;
    setMobileSection(externalViewRequest.view);
  }, [externalViewRequest]);
  useSubtabTelemetry({
    workspace: 'matches',
    activeSubtab: mobileSection,
    emitOnMount: Boolean(externalViewRequest && externalViewRequest.requestId > 0),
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

  const filteredXgStats = useMemo(() => {
    const xgMatches = filteredMatches.filter(
      (m) => typeof m.xGFor === 'number' && typeof m.xGAgainst === 'number',
    );
    const totalXgFor = xgMatches.reduce((sum, m) => sum + (m.xGFor ?? 0), 0);
    const totalXgAgainst = xgMatches.reduce((sum, m) => sum + (m.xGAgainst ?? 0), 0);
    let xgGoalsFor = 0;
    let xgGoalsAgainst = 0;
    for (const m of xgMatches) {
      const [gf, ga] = parseScoreGoals(m.score);
      xgGoalsFor += gf;
      xgGoalsAgainst += ga;
    }
    let goalsFor = 0;
    let goalsAgainst = 0;
    let cleanSheets = 0;
    let homeW = 0;
    let homeD = 0;
    let homeL = 0;
    let awayW = 0;
    let awayD = 0;
    let awayL = 0;
    for (const m of filteredMatches) {
      const [gf, ga] = parseScoreGoals(m.score);
      goalsFor += gf;
      goalsAgainst += ga;
      if (ga === 0) cleanSheets += 1;
      if (m.venue === 'H') {
        if (m.result === 'W') homeW += 1;
        else if (m.result === 'D') homeD += 1;
        else homeL += 1;
      } else {
        if (m.result === 'W') awayW += 1;
        else if (m.result === 'D') awayD += 1;
        else awayL += 1;
      }
    }
    return {
      count: xgMatches.length,
      totalXgFor,
      totalXgAgainst,
      xgGoalsFor,
      xgGoalsAgainst,
      goalsFor,
      goalsAgainst,
      cleanSheets,
      homeRecord: `${homeW}W-${homeD}D-${homeL}L`,
      awayRecord: `${awayW}W-${awayD}D-${awayL}L`,
    };
  }, [filteredMatches]);

  const wins = filteredMatches.filter((m) => m.result === 'W').length;
  const draws = filteredMatches.filter((m) => m.result === 'D').length;
  const losses = filteredMatches.filter((m) => m.result === 'L').length;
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
    () => buildMatchMomentumSummary(filteredMatches),
    [filteredMatches],
  );

  const chronicleSourceMatches = useMemo(
    () => matches.filter((m) => matchesEntryCompetitionFilter(m, chronicleScope, matches)),
    [matches, chronicleScope],
  );

  const seasonChronicle = useMemo(
    () => buildSeasonChronicle(chronicleSourceMatches),
    [chronicleSourceMatches],
  );

  const activeScopeLabel = useMemo(() => {
    const compLabel = formatCompetitionFilterLabel(activeCompFilter);
    const seasonPart = activeSeason === 'ALL' ? 'All Seasons' : activeSeason;
    const extras: string[] = [];
    if (venueFilter === 'H') extras.push('Home');
    else if (venueFilter === 'A') extras.push('Away');
    if (effectiveFormationFilter !== 'all') extras.push(effectiveFormationFilter);
    if (activeOpponentRow) extras.push(`vs ${activeOpponentRow.opponent}`);
    const suffix = extras.length > 0 ? ` · ${extras.join(' · ')}` : '';
    return `${seasonPart} · ${compLabel}${suffix} (${filteredMatches.length} GP)`;
  }, [
    activeSeason,
    activeCompFilter,
    venueFilter,
    effectiveFormationFilter,
    activeOpponentRow,
    filteredMatches.length,
  ]);

  const leagueOnlyCountInSeason = seasonBucketCounts.league;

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
            className="sr-only desktop-shell:not-sr-only text-slate-900 dark:text-white truncate"
          >
            {matchesSectionTitle}
          </SectionHeading>
          {matches.length > 0 && (
            <span className="hidden desktop-shell:inline-flex items-center rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 px-3 py-0.5 font-mono type-meta font-semibold text-slate-700 dark:text-slate-200">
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
  const desktopAnalyticsPanelClass = showMobileSummary
    ? showDesktopAnalytics
      ? 'rounded-xl border surface-recessed p-3 desktop-shell:p-0 desktop-shell:border-0 desktop-shell:bg-transparent space-y-2 sm:space-y-3'
      : 'rounded-xl border surface-recessed p-3 desktop-shell:hidden space-y-2 sm:space-y-3'
    : showDesktopAnalytics
      ? 'hidden desktop-shell:block space-y-2 sm:space-y-3'
      : 'hidden space-y-2 sm:space-y-3';

  const matchAnalyticsOverview = matches.length > 0 && (
    <div
      data-surface="recessed"
      className={`space-y-2 sm:space-y-3 desktop-shell:rounded-xl desktop-shell:border desktop-shell:surface-recessed ${
        showDesktopAnalytics ? 'desktop-shell:p-4' : 'desktop-shell:px-4 desktop-shell:py-2'
      }`}
    >
      <MobileSummaryBar
        hideAt="desktop-shell"
        expanded={showMobileSummary}
        onToggle={() => setShowMobileSummary((prev) => !prev)}
        summaryTitle={mobileSummaryTitle}
        summaryContent={
          <>
            <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-300 shrink-0">
              {wins}W-{draws}D-{losses}L
            </span>
            <span className="text-slate-400 dark:text-slate-400 shrink-0">·</span>
            <span className="truncate text-slate-700 dark:text-slate-300">
              {ppg.toFixed(2)} PPG · {activeScopeLabel}
            </span>
          </>
        }
      />

      {/* Desktop one-row Match Analytics summary strip (collapsed by default so match rows appear above the fold) */}
      <div
        data-purpose="match-analytics-desktop-strip"
        className="hidden desktop-shell:flex items-center justify-between gap-3 text-xs"
      >
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <span className="font-semibold text-slate-900 dark:text-white shrink-0">
            Match Analytics
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
            ·
          </span>
          <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
            {wins}W-{draws}D-{losses}L
          </span>
          <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
            {ppg.toFixed(2)} PPG
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
            ·
          </span>
          <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
            Goals {filteredXgStats.goalsFor}:{filteredXgStats.goalsAgainst}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
            ·
          </span>
          <span
            className={`font-mono tabular-nums font-semibold shrink-0 ${
              filteredXgStats.count > 0
                ? desktopXgDiff >= 0
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-700 dark:text-rose-300'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {filteredXgStats.count > 0
              ? `xGD ${desktopXgDiff >= 0 ? '+' : ''}${desktopXgDiff.toFixed(2)}`
              : 'No xG'}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
            ·
          </span>
          <span className="font-mono type-meta text-slate-600 dark:text-slate-400 truncate">
            {activeScopeLabel}
          </span>
        </div>
        <button
          type="button"
          aria-expanded={showDesktopAnalytics}
          aria-controls="match-analytics-desktop-panel"
          onClick={handleToggleDesktopAnalytics}
          className="inline-flex items-center gap-1.5 min-h-[32px] [@media(pointer:coarse)]:min-h-[44px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <span>{showDesktopAnalytics ? 'Hide Analytics' : 'Expand Analytics'}</span>
          {showDesktopAnalytics ? (
            <ChevronUp aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          )}
        </button>
      </div>

      <div id="match-analytics-desktop-panel" className={desktopAnalyticsPanelClass}>
        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <SectionHeading level={2} scale="section" className="text-slate-900 dark:text-white">
                Match Analytics
              </SectionHeading>
              <span className="desktop-shell:hidden rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 px-3 py-0.5 font-mono text-xs font-semibold text-slate-700 dark:text-slate-200">
                {activeScopeLabel}
              </span>
            </div>
            <p className="hidden sm:block type-body text-slate-500 dark:text-slate-400 mt-1">
              Select League, Cup, or Friendlies below to filter the xG chart, momentum story, and
              match log together.
            </p>
          </div>
          {liveLeagueRecord && (
            <span className="rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-3 py-1 text-xs font-mono text-slate-700 dark:text-slate-200 font-semibold">
              {liveLeagueRecord}
            </span>
          )}
        </div>

        {/* Clickable Competition Scope Cards (stacked below sm, 3-up from sm upward) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 sm:gap-2 text-xs">
          {(
            [
              {
                id: 'league' as const,
                label: 'League',
                rec: seasonScopeBreakdown.league,
                activeCls:
                  'border-emerald-600 bg-emerald-50 dark:border-emerald-500/60 dark:bg-emerald-950/35',
                idleCls:
                  'surface-elevated hover:border-emerald-500/50 dark:hover:border-emerald-500/35',
                accent: 'text-emerald-700 dark:text-emerald-300',
              },
              {
                id: 'cup' as const,
                label: 'Cup',
                rec: seasonScopeBreakdown.cup,
                activeCls: 'border-sky-600 bg-sky-50 dark:border-sky-500/60 dark:bg-sky-950/35',
                idleCls: 'surface-elevated hover:border-sky-500/50 dark:hover:border-sky-500/35',
                accent: 'text-sky-700 dark:text-sky-300',
              },
              {
                id: 'friendly' as const,
                label: 'Friendlies',
                rec: seasonScopeBreakdown.friendly,
                activeCls:
                  'border-amber-600 bg-amber-50 dark:border-amber-500/60 dark:bg-amber-950/25',
                idleCls:
                  'surface-elevated hover:border-amber-500/50 dark:hover:border-amber-500/35',
                accent: 'text-amber-700 dark:text-amber-300',
              },
            ] as const
          ).map((card) => {
            const isActive = activeCompFilter === card.id;
            return (
              <ToggleButton
                key={card.id}
                pressed={isActive}
                onClick={() =>
                  setCompFilter((curr) => (curr === card.id ? 'competitive' : card.id))
                }
                className={`min-h-[44px] rounded-lg border px-2 sm:px-3 py-1.5 sm:py-2 text-left transition cursor-pointer min-w-0 ${
                  isActive ? card.activeCls : card.idleCls
                }`}
              >
                <div className="flex items-center justify-between gap-1 type-label">
                  <span className={`truncate ${card.accent}`}>{card.label}</span>
                  <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-200 shrink-0">
                    {card.rec.played}
                  </span>
                </div>
                {card.rec.played === 0 ? (
                  <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">0 GP</div>
                ) : (
                  <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 font-mono tabular-nums text-xs sm:text-sm">
                    <span className="text-slate-900 dark:text-white font-semibold">
                      {card.rec.won}W-{card.rec.drawn}D-{card.rec.lost}L ({card.rec.goalsFor}:
                      {card.rec.goalsAgainst})
                    </span>
                    <span className="type-meta text-slate-600 dark:text-slate-300">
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
              sublabelClassName="font-mono tabular-nums text-emerald-700 dark:text-emerald-300"
            />
            <KpiTile
              label="Goals & Clean Sheets"
              value={
                <>
                  {filteredXgStats.goalsFor} : {filteredXgStats.goalsAgainst}{' '}
                  <span className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                    ({filteredXgStats.goalsFor - filteredXgStats.goalsAgainst >= 0 ? '+' : ''}
                    {filteredXgStats.goalsFor - filteredXgStats.goalsAgainst})
                  </span>
                </>
              }
              sublabel={`${filteredXgStats.cleanSheets} Clean Sheet${filteredXgStats.cleanSheets === 1 ? '' : 's'}`}
              sublabelClassName="font-mono tabular-nums text-sky-700 dark:text-sky-300"
            />
            <KpiTile
              label="xG & Finishing"
              value={
                filteredXgStats.count > 0
                  ? `${filteredXgStats.totalXgFor.toFixed(2)} – ${filteredXgStats.totalXgAgainst.toFixed(2)}`
                  : '--'
              }
              valueClassName={
                filteredXgStats.count > 0 ? undefined : 'text-slate-500 dark:text-slate-400'
              }
              sublabel={
                filteredXgStats.count > 0
                  ? `xGD ${filteredXgStats.totalXgFor - filteredXgStats.totalXgAgainst >= 0 ? '+' : ''}${(filteredXgStats.totalXgFor - filteredXgStats.totalXgAgainst).toFixed(2)} · Fin ${filteredXgStats.xgGoalsFor - filteredXgStats.totalXgFor >= 0 ? '+' : ''}${(filteredXgStats.xgGoalsFor - filteredXgStats.totalXgFor).toFixed(2)}`
                  : 'No xG tracked'
              }
              sublabelClassName={
                filteredXgStats.count > 0
                  ? `font-mono tabular-nums ${
                      filteredXgStats.totalXgFor - filteredXgStats.totalXgAgainst >= 0
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-rose-700 dark:text-rose-300'
                    }`
                  : 'text-slate-500 dark:text-slate-400'
              }
            />
            <KpiTile
              label="Home vs Away"
              value={`H: ${filteredXgStats.homeRecord}`}
              sublabel={`A: ${filteredXgStats.awayRecord}`}
              sublabelClassName="font-mono tabular-nums text-slate-600 dark:text-slate-300"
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
            onToggleVenueFilter={handleToggleVenueFilter}
            onToggleFormationFilter={handleToggleFormationFilter}
          />
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      <WorkspaceViewShell header={matchesHeader} bareContent contentClassName="space-y-3">
        {matchAnalyticsOverview}
        {shouldMountTrends && (
          <div
            {...(matches.length >= 2 ? getTabPanelProps('matches-views', 'trends') : {})}
            className="space-y-4"
          >
            <LazyBoundary
              scopeLabel="Match xG Charts"
              fallback={
                <ChartStackSkeleton
                  label="Match xG charts"
                  cards={matches.length >= 2 ? 2 : 1}
                  showRibbon
                />
              }
            >
              <MatchdayXgPulseRibbon
                matches={filteredMatches}
                includeFriendlies={activeCompFilter === 'friendly' || activeCompFilter === 'all'}
                scopeLabel={activeScopeLabel}
                headingLevel={2}
              />
              <RollingXgTrendChart
                matches={filteredMatches}
                headingLevel={matches.length > 0 ? 3 : 2}
                includeFriendlies={activeCompFilter === 'friendly' || activeCompFilter === 'all'}
                scopeLabel={activeScopeLabel}
              />
              {matches.length >= 2 && (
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
              )}
            </LazyBoundary>

            {momentumSummary && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="type-label font-mono text-emerald-600 dark:text-emerald-400">
                        Match Momentum &amp; xG Story
                      </span>
                      <span className="rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-1.5 py-0.5 type-meta font-mono text-slate-600 dark:text-slate-300">
                        {activeScopeLabel}
                      </span>
                    </div>
                    <span className="type-meta font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {momentumSummary.actualPoints} pts vs {momentumSummary.expectedPoints} xPts (
                      {momentumSummary.pointsDelta >= 0 ? '+' : ''}
                      {momentumSummary.pointsDelta})
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {momentumSummary.verdictTitle}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {momentumSummary.verdictDetail}
                  </p>
                  {momentumSummary.matchesWithXg > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1 type-meta font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800">
                        Goals vs xG: {momentumSummary.goalsFor} vs {momentumSummary.xGFor} (
                        {momentumSummary.finishingDelta >= 0 ? '+' : ''}
                        {momentumSummary.finishingDelta})
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800">
                        Conceded vs xGA: {momentumSummary.goalsAgainst} vs{' '}
                        {momentumSummary.xGAgainst}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                        xG tracked: {momentumSummary.matchesWithXg}/{filteredMatches.length} GP
                      </span>
                    </div>
                  )}
                </div>

                {seasonChronicle.length > 0 && (
                  <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="type-label font-mono text-sky-600 dark:text-sky-400">
                          Season Chronicle
                        </span>
                        <span className="rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-1.5 py-0.5 type-meta font-mono text-slate-600 dark:text-slate-300">
                          {formatCompetitionFilterLabel(chronicleScope)}
                        </span>
                      </div>
                      <div className="inline-flex flex-wrap items-center rounded-lg surface-recessed border border-slate-300 dark:border-slate-800 p-0.5 type-meta font-semibold">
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
                                ? 'bg-emerald-500/15 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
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
                          className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1.5 text-xs px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/70"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-slate-900 dark:text-white">
                              {s.seasonLabel}
                            </span>
                            <span className="font-mono tabular-nums type-meta text-slate-500 dark:text-slate-400">
                              ({s.played} GP)
                            </span>
                            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                              {`${s.wins}W-${s.draws}D-${s.losses}L · ${s.goalsFor}:${s.goalsAgainst}`}
                            </span>
                          </div>
                          <div className="type-meta text-slate-500 dark:text-slate-400 break-words">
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
        <div
          {...(matches.length >= 2 ? getTabPanelProps('matches-views', 'matches') : {})}
          data-surface="elevated"
          className={`${matches.length < 2 || mobileSection === 'matches' ? 'block' : 'hidden'} min-w-0 overflow-x-clip p-3 sm:p-5 surface-elevated border rounded-xl space-y-3 sm:space-y-4`}
        >
          <div className="hidden desktop-shell:flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="min-w-0">
              <SectionHeading
                level={2}
                scale="section"
                className="text-slate-900 dark:text-slate-100"
              >
                {clubName && clubName !== '--'
                  ? `${clubName} · Match Log by Season & Competition`
                  : 'Match Log by Season & Competition'}
              </SectionHeading>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                {liveSaveFileName
                  ? `Synced from ${liveSaveFileName} · Separated by season (Jul–Jun) and competition`
                  : matches.length > 0
                    ? isDemoMode
                      ? `${clubName && clubName !== '--' ? `${clubName} sample` : 'Sample Club'} match log · Separated by season (Jul–Jun) and competition`
                      : `${matches.length} loaded ${matches.length === 1 ? 'match' : 'matches'} · Separated by season (Jul–Jun) and competition`
                    : importCoverage === 'squad_view'
                      ? 'Squad view loaded. Import a full .fm save to fill in results, scorers, and fixture history.'
                      : 'No save loaded yet. Import your save to fill in results and scorers.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
              {liveLeagueRecord && (
                <span className="rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-3 py-1 text-slate-700 dark:text-slate-200 font-semibold">
                  League Table Only: {liveLeagueRecord}
                </span>
              )}
              {filteredMatches.length > 0 && (
                <span className="rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-3 py-1 text-slate-700 dark:text-slate-200">
                  {`${formatCompetitionFilterLabel(activeCompFilter)} (${filteredMatches.length} GP${
                    activeCompFilter === 'all' &&
                    leagueOnlyCountInSeason > 0 &&
                    leagueOnlyCountInSeason !== filteredMatches.length
                      ? ` · ${leagueOnlyCountInSeason} League`
                      : ''
                  })`}
                  {`: ${wins}W-${draws}D-${losses}L`}
                  {filteredXgStats.count > 0
                    ? ` · xG ${filteredXgStats.totalXgFor.toFixed(2)}-${filteredXgStats.totalXgAgainst.toFixed(2)}${
                        filteredXgStats.count < filteredMatches.length
                          ? ` (${filteredXgStats.count}/${filteredMatches.length} tracked)`
                          : ''
                      }`
                    : ''}
                </span>
              )}
            </div>
          </div>

          {/* Compact Upcoming Run-In strip alongside played match history */}
          {upcomingRunInSummary.items.length > 0 && (
            <FixtureRunInStrip summary={upcomingRunInSummary} compact headingLevel={2} />
          )}

          {/* Season & Competition Filter Controls — single non-wrapping horizontal scroll row on mobile */}
          {matches.length > 0 && (
            <div className="min-w-0 max-w-full flex flex-nowrap overflow-x-auto no-scrollbar desktop-shell:flex-wrap desktop-shell:overflow-visible items-center desktop-shell:justify-between gap-1.5 sm:gap-3 pb-0.5">
              <div className="flex flex-nowrap desktop-shell:flex-wrap items-center gap-1.5 shrink-0">
                <span className="inline-flex items-center gap-1 type-meta font-semibold text-slate-500 dark:text-slate-400 mr-0.5 whitespace-nowrap shrink-0">
                  <Calendar className="w-3.5 h-3.5" /> Season:
                </span>
                {seasons.map((s) => (
                  <ToggleButton
                    key={s}
                    pressed={activeSeason === s}
                    onClick={() => handleSelectSeason(s)}
                    className={`min-h-[44px] desktop-shell:min-h-[30px] rounded-lg px-3 py-1 text-xs font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                      activeSeason === s
                        ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                        : 'surface-recessed text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {s}
                    {s === currentSeason ? ' (Current)' : ''}
                  </ToggleButton>
                ))}
                {seasons.length > 1 && (
                  <ToggleButton
                    pressed={activeSeason === 'ALL'}
                    onClick={() => handleSelectSeason('ALL')}
                    className={`min-h-[44px] desktop-shell:min-h-[30px] rounded-lg px-3 py-1 text-xs font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                      activeSeason === 'ALL'
                        ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                        : 'surface-recessed text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    All Seasons
                  </ToggleButton>
                )}
              </div>

              <span
                aria-hidden="true"
                className="desktop-shell:hidden text-slate-300 dark:text-slate-700 shrink-0"
              >
                |
              </span>

              <div className="flex flex-nowrap desktop-shell:flex-wrap items-center gap-1.5 shrink-0">
                <span className="inline-flex items-center gap-1 type-meta font-semibold text-slate-500 dark:text-slate-400 mr-0.5 whitespace-nowrap shrink-0">
                  <Filter className="w-3.5 h-3.5" /> Comp:
                </span>
                {(
                  [
                    {
                      id: 'competitive',
                      label: 'Competitive',
                      count: seasonBucketCounts.competitive,
                    },
                    { id: 'league', label: 'League', count: seasonBucketCounts.league },
                    { id: 'cup', label: 'Cup', count: seasonBucketCounts.cup },
                    { id: 'friendly', label: 'Friendlies', count: seasonBucketCounts.friendly },
                    { id: 'all', label: 'All', count: seasonBucketCounts.all },
                  ] as const
                ).map((c) => (
                  <ToggleButton
                    key={c.id}
                    pressed={activeCompFilter === c.id}
                    onClick={() => setCompFilter(c.id)}
                    className={`min-h-[44px] desktop-shell:min-h-[30px] rounded-lg px-3 py-1 text-xs font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                      activeCompFilter === c.id
                        ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                        : 'surface-recessed text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {c.label} <span className="font-mono type-meta opacity-75">({c.count})</span>
                  </ToggleButton>
                ))}
              </div>

              <span
                aria-hidden="true"
                className="desktop-shell:hidden text-slate-300 dark:text-slate-700 shrink-0"
              >
                |
              </span>

              <div
                className="flex flex-nowrap desktop-shell:flex-wrap items-center gap-1.5 shrink-0"
                data-purpose="venue-filter"
              >
                <span className="inline-flex items-center gap-1 type-meta font-semibold text-slate-500 dark:text-slate-400 mr-0.5 whitespace-nowrap shrink-0">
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
                    onClick={() => setVenueFilter(v.id)}
                    className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 inline-flex items-center justify-center rounded-lg px-3 py-1 text-xs font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                      venueFilter === v.id
                        ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                        : 'surface-recessed text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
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
                    className="desktop-shell:hidden text-slate-300 dark:text-slate-700 shrink-0"
                  >
                    |
                  </span>

                  <div
                    className="flex flex-nowrap desktop-shell:flex-wrap items-center gap-1.5 shrink-0"
                    data-purpose="formation-filter"
                  >
                    <span className="inline-flex items-center gap-1 type-meta font-semibold text-slate-500 dark:text-slate-400 mr-0.5 whitespace-nowrap shrink-0">
                      Formation:
                    </span>
                    <ToggleButton
                      pressed={effectiveFormationFilter === 'all'}
                      onClick={() => setFormationFilter('all')}
                      className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 inline-flex items-center justify-center rounded-lg px-3 py-1 text-xs font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                        effectiveFormationFilter === 'all'
                          ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                          : 'surface-recessed text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      All
                    </ToggleButton>
                    {availableFormations.map((formation) => (
                      <ToggleButton
                        key={formation}
                        pressed={effectiveFormationFilter === formation}
                        onClick={() => setFormationFilter(formation)}
                        className={`min-h-[44px] desktop-shell:min-h-[36px] rounded-lg px-3 py-1 text-xs font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                          effectiveFormationFilter === formation
                            ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                            : 'surface-recessed text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {formation}
                      </ToggleButton>
                    ))}
                    {hasUntaggedMatches && (
                      <ToggleButton
                        pressed={effectiveFormationFilter === UNTAGGED_FORMATION}
                        onClick={() => setFormationFilter(UNTAGGED_FORMATION)}
                        className={`min-h-[44px] desktop-shell:min-h-[36px] rounded-lg px-3 py-1 text-xs font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                          effectiveFormationFilter === UNTAGGED_FORMATION
                            ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                            : 'surface-recessed text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {UNTAGGED_FORMATION}
                      </ToggleButton>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Opponent Conquest Dex & Nemesis Panel */}
          {matches.length > 0 && (
            <OpponentConquestDexPanel
              summary={opponentConquestSummary}
              activeOpponentKey={effectiveOpponentFilter}
              activeOpponentName={activeOpponentRow?.opponent ?? null}
              onToggleOpponentFilter={handleToggleOpponentFilter}
              onClearOpponentFilter={handleClearOpponentFilter}
            />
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
              <FilteredEmptyState
                title="No matches match these filters"
                description="Try clearing one of the active filters or reset all filters to view your loaded matches."
                activeFilters={(() => {
                  const badges: FilteredEmptyStateBadge[] = [];
                  if (activeSeason && activeSeason !== 'ALL') {
                    badges.push({
                      label: `Season: ${activeSeason}`,
                      tone: 'sky',
                      onRemove:
                        seasons.length > 1 && activeSeason !== currentSeason
                          ? () => handleSelectSeason(currentSeason)
                          : undefined,
                    });
                  }
                  if (activeCompFilter !== 'all') {
                    badges.push({
                      label: `Competition: ${formatCompetitionFilterLabel(activeCompFilter)}`,
                      tone: 'emerald',
                      onRemove: () => setCompFilter('all'),
                    });
                  }
                  if (venueFilter !== 'all') {
                    badges.push({
                      label: `Venue: ${venueFilter === 'H' ? 'Home' : 'Away'}`,
                      tone: 'amber',
                      onRemove: () => setVenueFilter('all'),
                    });
                  }
                  if (effectiveFormationFilter !== 'all') {
                    badges.push({
                      label: `Formation: ${effectiveFormationFilter}`,
                      tone: 'slate',
                      onRemove: () => setFormationFilter('all'),
                    });
                  }
                  if (activeOpponentRow) {
                    badges.push({
                      label: `Opponent: ${activeOpponentRow.opponent}`,
                      tone: 'emerald',
                      onRemove: handleClearOpponentFilter,
                    });
                  }
                  return badges;
                })()}
                onReset={() => {
                  handleSelectSeason(currentSeason);
                  setCompFilter('all');
                  setVenueFilter('all');
                  setFormationFilter('all');
                  setOpponentFilter(null);
                }}
              />
            </div>
          ) : (
            <div className="space-y-3" data-purpose="match-log-cards">
              {visibleMatches.map((m) => {
                const seasonLabel = getFootballSeasonLabel(m.date);
                const compBucket = classifyMatchEntryBucket(m, seasonScopedMatches);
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
                    onToggleDebrief={() =>
                      setOpenDebriefMatchId((curr) => (curr === m.id ? null : m.id))
                    }
                    debrief={debrief}
                    hasAiDebrief={Boolean(aiDebriefByMatchId[m.id])}
                    isLoadingAi={loadingAiMatchId === m.id}
                    aiError={aiDebriefErrorByMatchId[m.id]}
                    onRequestAiDebrief={() => handleRequestAiDebrief(m)}
                    onDismissAiError={() => handleDismissAiDebriefError(m.id)}
                    onUpdateMatch={onUpdateMatch}
                    onDeleteMatch={onDeleteMatch}
                    formationSuggestions={allFormationSuggestions}
                  />
                );
              })}
              {filteredMatches.length > visibleMatches.length &&
                (() => {
                  const remaining = filteredMatches.length - visibleMatches.length;
                  const nextStep = Math.min(MATCH_ROW_PAGE_SIZE, remaining);
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <span className="type-meta text-slate-500 dark:text-slate-400">
                        Showing {visibleMatches.length} of {filteredMatches.length} matches
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setVisibleMatchLimit((prev) =>
                              nextWindowLimit(prev, MATCH_ROW_PAGE_SIZE, filteredMatches.length),
                            )
                          }
                          className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer transition"
                        >
                          Show {nextStep} More
                        </button>
                        {remaining > MATCH_ROW_PAGE_SIZE && (
                          <button
                            type="button"
                            onClick={() => setVisibleMatchLimit(filteredMatches.length)}
                            className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/25 cursor-pointer transition"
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
      </WorkspaceViewShell>
    </div>
  );
};

export const MatchLogArchive = React.memo(MatchLogArchiveInner);
