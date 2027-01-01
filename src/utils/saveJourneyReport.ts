/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Snapshot-to-snapshot diffing and the save-to-save journey report.
 * Moved out of src/services/saveCache.ts, which re-exports both so existing imports keep working.
 */
import { readValidAge } from './ageValidity';
import {
  computePositiveAverage,
  readValidAbility,
  readValidPotential,
  readValidRating,
} from './playerMetricGuards';
import { computeSquadWageSubtotal } from './squadWageSubtotal';
import { readValidMarketValue } from './valuationGuards';
import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  formatDisplayDate,
  formatExactWeeklyWage,
  formatSignedClubMoney,
  formatSignedWeeklyWageDelta,
  formatStarRating,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from './formatting';
import { formatAge } from './displayValue';
import { parseSaveDateMs } from './saveJourneyTimeline';
import {
  CompetitionBucketRecord,
  CompetitionScopeBreakdown,
  deriveFootballSeasonLabel,
  formatBucketCompactSummary,
  summarizeMatchesByScope,
} from './matchScopeHelpers';
import type { MatchLogEntry } from '../types/fm27';
import type {
  BoardObjectiveRecord,
  FormerPlayerRecord,
  FormerPlayerSeasonStats,
  FormerPlayerStatus,
} from '../types/fmSave';
import type { CompactPlayerSnapshot, SaveHistoryPoint } from '../services/saveCache';

export interface JourneyTimelinePoint {
  cacheKey: string;
  inGameDate: string;
  seasonLabel: string;
  clubName?: string;
  divisionName?: string | null;
  leaguePosition: number | null;
  points: number | null;
  played: number | null;
  ppg: number | null;
  xgDiff: number | null;
  leagueXgDiff: number | null;
  cupPlayed: number;
  friendlyPlayed: number;
  balanceNum: number | null;
  totalWagePw: number;
  clubWagePayrollWeekly?: number | null;
  avgAbility: number;
  avgAge: number;
  squadCount: number;
}

export interface JourneyFindingItem {
  category: 'results' | 'analytics' | 'finances' | 'squad' | 'tactics' | 'governance';
  title: string;
  detail: string;
  deltaLabel?: string;
}

export interface DeepJourneyReport {
  fromDate: string;
  toDate: string;
  fromSeason: string;
  toSeason: string;
  sameSeason: boolean;
  clubName: string;
  baseDiff: SnapshotDiffSummary;
  timeline: JourneyTimelinePoint[];
  competitionComparison: {
    from: CompetitionScopeBreakdown | null;
    to: CompetitionScopeBreakdown | null;
    league: {
      from: CompetitionBucketRecord | null;
      to: CompetitionBucketRecord | null;
    };
    cup: {
      from: CompetitionBucketRecord | null;
      to: CompetitionBucketRecord | null;
    };
    friendly: {
      from: CompetitionBucketRecord | null;
      to: CompetitionBucketRecord | null;
    };
    competitive: {
      from: CompetitionBucketRecord | null;
      to: CompetitionBucketRecord | null;
    };
  };
  improved: JourneyFindingItem[];
  worsened: JourneyFindingItem[];
  thingsToNote: JourneyFindingItem[];
  playerStatDeltas: Array<{
    uid: number;
    name: string;
    position: string;
    goalsDelta: number;
    assistsDelta: number;
    minutesDelta: number;
    ratingFrom: number | null;
    ratingTo: number | null;
    ratingDelta: number | null;
  }>;
  aiPayload: Record<string, unknown>;
}

export interface PlayerGrowthDelta {
  uid: number;
  name: string;
  position: string;
  age: number | null;
  abilityDelta: number;
  potentialDelta: number;
  valueDelta: number | null;
  isNewgen: boolean;
}

export interface PlayerValueDelta {
  uid: number;
  name: string;
  position: string;
  age: number | null;
  ability: number;
  abilityDelta: number;
  previousValue: number;
  currentValue: number;
  valueDelta: number;
  valueDeltaPct: number;
  isFlatAbility: boolean;
}

export interface ContractChangeDelta {
  uid: number;
  name: string;
  position: string;
  previousExpires: string;
  currentExpires: string;
  previousWagePw: number | null;
  currentWagePw: number | null;
  wageDeltaPw: number;
}

export interface SnapshotKpiDeltas {
  squadCountDelta: number;
  fromSquadCount: number;
  toSquadCount: number;
  avgAbilityDelta: number;
  fromAvgAbility: number;
  toAvgAbility: number;
  totalWageDeltaPw: number;
  fromTotalWagePw: number;
  toTotalWagePw: number;
  /** Players whose weekly wage did not decode; the totals above are known-wage sums only. */
  fromWageMissingCount?: number;
  toWageMissingCount?: number;
  fromClubWagePayrollWeekly?: number | null;
  toClubWagePayrollWeekly?: number | null;
  clubWagePayrollDeltaPw?: number | null;
  toWageBudgetWeekly?: number | null;
  fromBalance?: string;
  toBalance?: string;
  fromLeaguePosition?: number | null;
  toLeaguePosition?: number | null;
}

export interface DepartedFormerPlayerEntry {
  uid: number;
  name: string;
  position: string;
  ageAtExit: number | null;
  abilityAtExit: number | null;
  marketValueAtExit: number | null;
  wagePwAtExit: number | null;
  status: FormerPlayerStatus;
  hasPostExitRecord: boolean;
  currentClub: string | null;
  onLoan: boolean;
  parentClub: string | null;
  isFreeAgent: boolean;
  currentAge: number | null;
  currentStars: number | null;
  abilityDelta: number | null;
  currentMarketValue: number | null;
  marketValueDelta: number | null;
  currentWagePw: number | null;
  seasonStats: FormerPlayerSeasonStats | null;
}

export interface SnapshotDiffSummary {
  fromDate: string;
  toDate: string;
  totalTracked: number;
  risers: PlayerGrowthDelta[];
  fallers: PlayerGrowthDelta[];
  valueChanges: PlayerValueDelta[];
  newgens: PlayerGrowthDelta[];
  departed: CompactPlayerSnapshot[];
  /** R716: Departed players enriched with bounded visible-only post-exit club/loan/free-agent/retired records. */
  formerPlayers: DepartedFormerPlayerEntry[];
  contractChanges: ContractChangeDelta[];
  kpiDeltas: SnapshotKpiDeltas;
}

const toFiniteNumber = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

const toPositiveFiniteNumber = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;

const calcPpg = (s: SaveHistoryPoint): number | null =>
  typeof s.played === 'number' &&
  Number.isFinite(s.played) &&
  s.played > 0 &&
  typeof s.points === 'number' &&
  Number.isFinite(s.points)
    ? s.points / s.played
    : null;

const calcCompXgDiff = (
  s: SaveHistoryPoint,
  bd: CompetitionScopeBreakdown | null,
): number | null =>
  bd && bd.competitive.xgDiff !== null && Number.isFinite(bd.competitive.xgDiff)
    ? bd.competitive.xgDiff
    : typeof s.xgFor === 'number' &&
        Number.isFinite(s.xgFor) &&
        typeof s.xgAgainst === 'number' &&
        Number.isFinite(s.xgAgainst)
      ? Number((s.xgFor - s.xgAgainst).toFixed(2))
      : null;

/**
 * Compares two save history points to compute player growth deltas, contract/wage
 * changes, departed players, KPI deltas, and newly appeared players (Youth Intake Radar).
 */
export function diffSaveHistoryPoints(
  previous: SaveHistoryPoint,
  current: SaveHistoryPoint,
): SnapshotDiffSummary {
  const prevPermanent = previous.players.filter((p) => !p.onTrial);
  const currPermanent = current.players.filter((p) => !p.onTrial);
  const prevByUid = new Map<number, CompactPlayerSnapshot>();
  for (const p of prevPermanent) {
    prevByUid.set(p.uid, p);
  }
  const currByUid = new Map<number, CompactPlayerSnapshot>();
  for (const p of currPermanent) {
    currByUid.set(p.uid, p);
  }

  const risers: PlayerGrowthDelta[] = [];
  const fallers: PlayerGrowthDelta[] = [];
  const valueChanges: PlayerValueDelta[] = [];
  const newgens: PlayerGrowthDelta[] = [];
  const departed: CompactPlayerSnapshot[] = [];
  const formerPlayers: DepartedFormerPlayerEntry[] = [];
  const contractChanges: ContractChangeDelta[] = [];

  const formerByUid = new Map<number, FormerPlayerRecord>();
  for (const fp of current.formerPlayers ?? []) {
    if (typeof fp.uid === 'number' && Number.isFinite(fp.uid)) {
      formerByUid.set(fp.uid, fp);
    }
  }

  for (const prev of prevPermanent) {
    if (!currByUid.has(prev.uid)) {
      departed.push(prev);
      const matched = formerByUid.get(prev.uid);
      const prevAbility = readValidAbility(prev.ability);
      const matchedAbility = readValidAbility(matched?.ability);
      const currentStars = matchedAbility !== null ? Number(matchedAbility.toFixed(2)) : null;
      const abilityDelta =
        currentStars !== null && prevAbility !== null
          ? Number((currentStars - prevAbility).toFixed(2))
          : null;
      const prevValidValue = readValidMarketValue(prev, { requirePositive: true });
      const currValidValue = matched
        ? readValidMarketValue(matched, { requirePositive: true })
        : null;
      const currentMarketValue = currValidValue !== null ? Math.round(currValidValue) : null;
      const marketValueDelta =
        prevValidValue !== null && currentMarketValue !== null
          ? Math.round(currentMarketValue - prevValidValue)
          : null;
      const status: FormerPlayerStatus = matched?.status ?? 'retired_or_removed';

      formerPlayers.push({
        uid: prev.uid,
        name: prev.name,
        position: matched?.position || prev.position,
        ageAtExit: readValidAge(prev.age),
        abilityAtExit: prevAbility,
        marketValueAtExit: prevValidValue !== null ? Math.round(prevValidValue) : null,
        wagePwAtExit: toPositiveFiniteNumber(prev.wagePw),
        status,
        hasPostExitRecord: Boolean(matched),
        currentClub: matched?.currentClub ?? null,
        onLoan: Boolean(matched?.onLoan || status === 'on_loan'),
        parentClub: matched?.parentClub ?? null,
        isFreeAgent: Boolean(matched?.isFreeAgent || status === 'free_agent'),
        currentAge: readValidAge(matched?.age),
        currentStars,
        abilityDelta,
        currentMarketValue,
        marketValueDelta,
        currentWagePw: toPositiveFiniteNumber(matched?.wagePw),
        seasonStats: matched?.seasonStats ?? null,
      });
    }
  }

  for (const curr of currPermanent) {
    const prev = prevByUid.get(curr.uid);
    const currAge = readValidAge(curr.age);
    if (!prev) {
      newgens.push({
        uid: curr.uid,
        name: curr.name,
        position: curr.position,
        age: currAge,
        abilityDelta: 0,
        potentialDelta: 0,
        valueDelta: readValidMarketValue(curr, { requirePositive: true }),
        isNewgen: true,
      });
      continue;
    }

    const prevAbility = readValidAbility(prev.ability);
    const currAbility = readValidAbility(curr.ability);
    const prevPotential = readValidPotential(prev.potential);
    const currPotential = readValidPotential(curr.potential);
    const abilityDelta =
      prevAbility !== null && currAbility !== null
        ? Number((currAbility - prevAbility).toFixed(2))
        : null;
    const potentialDelta =
      prevPotential !== null && currPotential !== null
        ? Number((currPotential - prevPotential).toFixed(2))
        : 0;
    const prevValidValue = readValidMarketValue(prev, { requirePositive: true });
    const currValidValue = readValidMarketValue(curr, { requirePositive: true });
    const valueDelta =
      prevValidValue !== null && currValidValue !== null ? currValidValue - prevValidValue : null;

    if (prevValidValue !== null && currValidValue !== null) {
      const usableDelta = Math.round(currValidValue - prevValidValue);
      if (usableDelta !== 0) {
        valueChanges.push({
          uid: curr.uid,
          name: curr.name,
          position: curr.position,
          age: currAge,
          ability: currAbility ?? 0,
          abilityDelta: abilityDelta ?? 0,
          previousValue: Math.round(prevValidValue),
          currentValue: Math.round(currValidValue),
          valueDelta: usableDelta,
          valueDeltaPct: Math.round((usableDelta / prevValidValue) * 100),
          isFlatAbility: abilityDelta === 0,
        });
      }
    }

    if (abilityDelta !== null && abilityDelta !== 0) {
      (abilityDelta > 0 ? risers : fallers).push({
        uid: curr.uid,
        name: curr.name,
        position: curr.position,
        age: currAge,
        abilityDelta,
        potentialDelta,
        valueDelta,
        isNewgen: false,
      });
    }

    const prevExpires = (prev.expires || '--').trim();
    const currExpires = (curr.expires || '--').trim();
    const prevPositiveWage = toPositiveFiniteNumber(prev.wagePw);
    const currPositiveWage = toPositiveFiniteNumber(curr.wagePw);
    const wageDeltaPw =
      prevPositiveWage !== null && currPositiveWage !== null
        ? currPositiveWage - prevPositiveWage
        : 0;
    if (prevExpires !== currExpires || wageDeltaPw !== 0) {
      contractChanges.push({
        uid: curr.uid,
        name: curr.name,
        position: curr.position,
        previousExpires: prevExpires,
        currentExpires: currExpires,
        previousWagePw: prevPositiveWage,
        currentWagePw: currPositiveWage,
        wageDeltaPw,
      });
    }
  }

  const compareDescAbility = (a: number | null, b: number | null): number =>
    a === b ? 0 : (b ?? -Infinity) - (a ?? -Infinity);
  risers.sort((a, b) => b.abilityDelta - a.abilityDelta);
  fallers.sort((a, b) => a.abilityDelta - b.abilityDelta);
  valueChanges.sort((a, b) => Math.abs(b.valueDelta) - Math.abs(a.valueDelta));
  newgens.sort(
    (a, b) =>
      (a.age ?? Number.MAX_SAFE_INTEGER) - (b.age ?? Number.MAX_SAFE_INTEGER) || b.uid - a.uid,
  );
  departed.sort((a, b) =>
    compareDescAbility(readValidAbility(a.ability), readValidAbility(b.ability)),
  );
  formerPlayers.sort(
    (a, b) =>
      compareDescAbility(
        a.currentStars ?? readValidAbility(a.abilityAtExit),
        b.currentStars ?? readValidAbility(b.abilityAtExit),
      ) || a.name.localeCompare(b.name),
  );
  contractChanges.sort((a, b) => Math.abs(b.wageDeltaPw) - Math.abs(a.wageDeltaPw));

  const fromAvgAbility = computePositiveAverage(prevPermanent.map((p) => p.ability)) ?? 0;
  const toAvgAbility = computePositiveAverage(currPermanent.map((p) => p.ability)) ?? 0;
  const fromWageSubtotal = computeSquadWageSubtotal(prevPermanent.map((p) => p.wagePw));
  const toWageSubtotal = computeSquadWageSubtotal(currPermanent.map((p) => p.wagePw));
  const fromTotalWagePw = fromWageSubtotal.knownWeekly;
  const toTotalWagePw = toWageSubtotal.knownWeekly;
  const fromClubWagePayrollWeekly = toFiniteNumber(previous.wagePayrollWeekly);
  const toClubWagePayrollWeekly = toFiniteNumber(current.wagePayrollWeekly);
  const clubWagePayrollDeltaPw =
    fromClubWagePayrollWeekly !== null && toClubWagePayrollWeekly !== null
      ? toClubWagePayrollWeekly - fromClubWagePayrollWeekly
      : null;

  return {
    fromDate: previous.inGameDate,
    toDate: current.inGameDate,
    totalTracked: currPermanent.length,
    risers,
    fallers,
    valueChanges,
    newgens,
    departed,
    formerPlayers,
    contractChanges,
    kpiDeltas: {
      squadCountDelta: currPermanent.length - prevPermanent.length,
      fromSquadCount: prevPermanent.length,
      toSquadCount: currPermanent.length,
      avgAbilityDelta: Number((toAvgAbility - fromAvgAbility).toFixed(2)),
      fromAvgAbility,
      toAvgAbility,
      totalWageDeltaPw: toTotalWagePw - fromTotalWagePw,
      fromTotalWagePw,
      toTotalWagePw,
      fromWageMissingCount: fromWageSubtotal.missingWageCount,
      toWageMissingCount: toWageSubtotal.missingWageCount,
      fromClubWagePayrollWeekly,
      toClubWagePayrollWeekly,
      clubWagePayrollDeltaPw,
      toWageBudgetWeekly: toFiniteNumber(current.wageBudgetWeekly),
      fromBalance: previous.balance,
      toBalance: current.balance,
      fromLeaguePosition: toPositiveFiniteNumber(previous.leaguePosition),
      toLeaguePosition: toPositiveFiniteNumber(current.leaguePosition),
    },
  };
}

/**
 * Maps chronologically ordered SaveHistoryPoint snapshots into JourneyTimelinePoint records.
 * Strictly ZERO raw CA/PA values.
 */
function mapSnapshotsToJourneyTimeline(
  orderedSnapshots: ReadonlyArray<SaveHistoryPoint>,
  currentCacheKey?: string,
  liveToBreakdown?: CompetitionScopeBreakdown | null,
): JourneyTimelinePoint[] {
  return orderedSnapshots.map((s) => {
    const snapSeason = s.seasonLabel || deriveFootballSeasonLabel(s.inGameDate);
    const snapBreakdown =
      currentCacheKey && s.cacheKey === currentCacheKey && liveToBreakdown
        ? liveToBreakdown
        : (s.competitionBreakdown ?? null);
    const permanentPlayers = s.players.filter((p) => !p.onTrial);
    const squadCount = permanentPlayers.length;
    const avgAbility = computePositiveAverage(permanentPlayers.map((p) => p.ability)) ?? 0;
    const avgAge =
      computePositiveAverage(
        permanentPlayers.map((p) => p.age),
        1,
      ) ?? 0;
    const totalWagePw = computeSquadWageSubtotal(permanentPlayers.map((p) => p.wagePw)).knownWeekly;
    const rawPpg = calcPpg(s);
    const ppg = rawPpg !== null ? Number(rawPpg.toFixed(2)) : null;
    // Prefer competitive (League + Cup) xG diff when available so friendlies don't distort trajectory
    const xgDiff = calcCompXgDiff(s, snapBreakdown);
    const leagueXgDiff = toFiniteNumber(snapBreakdown?.league.xgDiff);
    return {
      cacheKey: s.cacheKey,
      inGameDate: s.inGameDate,
      seasonLabel: snapSeason,
      ...(s.clubName ? { clubName: s.clubName } : {}),
      divisionName: s.divisionName ?? null,
      leaguePosition: toPositiveFiniteNumber(s.leaguePosition),
      points: toFiniteNumber(s.points),
      played: toFiniteNumber(s.played),
      ppg,
      xgDiff,
      leagueXgDiff,
      cupPlayed: snapBreakdown?.cup.played ?? 0,
      friendlyPlayed: snapBreakdown?.friendly.played ?? 0,
      balanceNum: toFiniteNumber(s.balanceNum),
      totalWagePw,
      clubWagePayrollWeekly: toFiniteNumber(s.wagePayrollWeekly),
      avgAbility,
      avgAge,
      squadCount,
    };
  });
}

/**
 * Builds a chronological cross-club career trajectory timeline from all cached
 * SaveHistoryPoint snapshots so a single snapshot at a new club still surfaces
 * prior club trajectory alongside clubName and divisionName metadata.
 */
export function buildCareerTrajectoryTimeline(
  allSnapshots: ReadonlyArray<SaveHistoryPoint>,
  liveMatches?: MatchLogEntry[],
  currentCacheKey?: string,
): JourneyTimelinePoint[] {
  const ordered = [...allSnapshots].sort((a, b) => {
    const da = parseSaveDateMs(a.inGameDate);
    const db = parseSaveDateMs(b.inGameDate);
    return da !== db ? da - db : a.capturedAt.localeCompare(b.capturedAt);
  });
  const currentSnap = currentCacheKey
    ? ordered.find((s) => s.cacheKey === currentCacheKey)
    : ordered[ordered.length - 1];
  const toSeason = currentSnap
    ? currentSnap.seasonLabel || deriveFootballSeasonLabel(currentSnap.inGameDate)
    : 'Unknown Season';
  const liveToBreakdown =
    Array.isArray(liveMatches) && liveMatches.length > 0
      ? summarizeMatchesByScope(liveMatches, toSeason !== 'Unknown Season' ? toSeason : undefined)
      : null;
  return mapSnapshotsToJourneyTimeline(
    ordered,
    currentSnap?.cacheKey,
    liveToBreakdown && liveToBreakdown.all.played > 0 ? liveToBreakdown : null,
  );
}

/**
 * Builds the deep save-to-save journey report comparing `previous` to `current`.
 */
export function buildDeepJourneyReport(
  previous: SaveHistoryPoint,
  current: SaveHistoryPoint,
  allSnapshots: SaveHistoryPoint[] = [previous, current],
  liveMatches?: MatchLogEntry[],
  explicitCurrencySymbol?: CurrencySymbol,
  options?: {
    includeAllClubsTimeline?: boolean;
    liveBoardObjectives?: BoardObjectiveRecord[];
  },
): DeepJourneyReport {
  const currencySymbol =
    explicitCurrencySymbol ??
    resolveCurrencySymbol(current.balance, previous.balance) ??
    DEFAULT_CURRENCY_SYMBOL;
  const baseDiff = diffSaveHistoryPoints(previous, current);

  const fromSeason = previous.seasonLabel || deriveFootballSeasonLabel(previous.inGameDate);
  const toSeason = current.seasonLabel || deriveFootballSeasonLabel(current.inGameDate);
  const sameSeason =
    fromSeason === toSeason || fromSeason === 'Unknown Season' || toSeason === 'Unknown Season';

  // Resolve competition breakdowns: always prefer freshly classified liveMatches for active save so stale cache fixes automatically
  const fromBreakdown: CompetitionScopeBreakdown | null = previous.competitionBreakdown ?? null;
  const liveToBreakdown: CompetitionScopeBreakdown | null =
    Array.isArray(liveMatches) && liveMatches.length > 0
      ? summarizeMatchesByScope(liveMatches, toSeason !== 'Unknown Season' ? toSeason : undefined)
      : null;
  const toBreakdown: CompetitionScopeBreakdown | null =
    liveToBreakdown && liveToBreakdown.all.played > 0
      ? liveToBreakdown
      : (current.competitionBreakdown ?? null);

  // Build chronological timeline across all unique saves for this club (or all clubs when opted in)
  const timelineSnaps = allSnapshots
    .filter(
      (s) =>
        Boolean(options?.includeAllClubsTimeline) ||
        !current.clubName ||
        s.clubName === current.clubName,
    )
    .sort((a, b) => {
      const da = parseSaveDateMs(a.inGameDate);
      const db = parseSaveDateMs(b.inGameDate);
      return da !== db ? da - db : a.capturedAt.localeCompare(b.capturedAt);
    });

  const timeline = mapSnapshotsToJourneyTimeline(timelineSnaps, current.cacheKey, toBreakdown);

  // Player match-stat deltas between saves (only subtract within the same football season!)
  const prevByUid = new Map(previous.players.filter((p) => !p.onTrial).map((p) => [p.uid, p]));
  const playerStatDeltas: DeepJourneyReport['playerStatDeltas'] = [];
  if (sameSeason) {
    for (const curr of current.players) {
      if (curr.onTrial) continue;
      const prev = prevByUid.get(curr.uid);
      if (!prev) continue;
      const rawGoalsDelta = (curr.goals ?? 0) - (prev.goals ?? 0);
      const rawAssistsDelta = (curr.assists ?? 0) - (prev.assists ?? 0);
      const rawMinutesDelta = (curr.minutes ?? 0) - (prev.minutes ?? 0);
      // Within one football season, cumulative minutes/goals/assists cannot decrease;
      // a negative delta indicates an older snapshot counted a wider match scope (e.g. friendlies).
      const goalsDelta = Math.max(0, rawGoalsDelta);
      const assistsDelta = Math.max(0, rawAssistsDelta);
      const minutesDelta = Math.max(0, rawMinutesDelta);
      const ratingFrom = readValidRating(prev.rating);
      const ratingTo = readValidRating(curr.rating);
      const ratingDelta =
        ratingFrom !== null && ratingTo !== null
          ? Number((ratingTo - ratingFrom).toFixed(2))
          : null;
      if (
        goalsDelta > 0 ||
        assistsDelta > 0 ||
        minutesDelta >= 90 ||
        (ratingDelta !== null && Math.abs(ratingDelta) >= 0.15)
      ) {
        playerStatDeltas.push({
          uid: curr.uid,
          name: curr.name,
          position: curr.position,
          goalsDelta,
          assistsDelta,
          minutesDelta,
          ratingFrom,
          ratingTo,
          ratingDelta,
        });
      }
    }
    playerStatDeltas.sort(
      (a, b) =>
        b.goalsDelta * 3 +
        b.assistsDelta * 2 +
        (b.ratingDelta ?? 0) * 4 -
        (a.goalsDelta * 3 + a.assistsDelta * 2 + (a.ratingDelta ?? 0) * 4),
    );
  }

  const improved: JourneyFindingItem[] = [];
  const worsened: JourneyFindingItem[] = [];
  const thingsToNote: JourneyFindingItem[] = [];

  if (!sameSeason) {
    thingsToNote.push({
      category: 'results',
      title: `Cross-season comparison (${fromSeason} → ${toSeason})`,
      detail: `Comparing checkpoints across two different football seasons. League table, competitive xG, and player season match totals reset between seasons.`,
      deltaLabel: `${fromSeason} → ${toSeason}`,
    });
  }

  // 1. League standing & PPG (only compare league position & PPG directly when same season)
  if (
    sameSeason &&
    previous.leaguePosition != null &&
    previous.leaguePosition > 0 &&
    current.leaguePosition != null &&
    current.leaguePosition > 0
  ) {
    const posChange = previous.leaguePosition - current.leaguePosition; // positive = climbed
    if (posChange !== 0) {
      const climbed = posChange > 0;
      const absPos = Math.abs(posChange);
      (climbed ? improved : worsened).push({
        category: 'results',
        title: `${climbed ? 'Climbed' : 'Dropped'} ${absPos} league place${absPos === 1 ? '' : 's'} (${toSeason})`,
        detail: `${climbed ? 'Moved' : 'Slipped'} from #${previous.leaguePosition} to #${current.leaguePosition} in league standings${
          current.points != null
            ? ` (${current.points} pts in ${current.played ?? '?'} league GP)`
            : ''
        }.`,
        deltaLabel: `${climbed ? '+' : ''}${posChange} pos`,
      });
    }
  }

  const prevPpg = calcPpg(previous);
  const currPpg = calcPpg(current);
  if (sameSeason && prevPpg !== null && currPpg !== null && Math.abs(currPpg - prevPpg) >= 0.1) {
    const delta = Number((currPpg - prevPpg).toFixed(2));
    (delta > 0 ? improved : worsened).push({
      category: 'results',
      title: delta > 0 ? 'League PPG pace accelerated' : 'League PPG pace slowed',
      detail: `League PPG shifted from ${prevPpg.toFixed(2)} to ${currPpg.toFixed(2)} across ${current.played} league matches (${toSeason}).`,
      deltaLabel: `${delta > 0 ? '+' : ''}${delta.toFixed(2)} PPG`,
    });
  }

  // 2. Competitive xG Differential (League + Cup ONLY, never polluted by friendlies)
  const prevCompXgDiff = calcCompXgDiff(previous, fromBreakdown);
  const currCompXgDiff = calcCompXgDiff(current, toBreakdown);
  if (sameSeason && prevCompXgDiff !== null && currCompXgDiff !== null) {
    const xgDelta = Number((currCompXgDiff - prevCompXgDiff).toFixed(2));
    if (Math.abs(xgDelta) >= 0.4) {
      const scopeTag =
        toBreakdown && toBreakdown.competitive.xgMatchesCount > 0
          ? 'Competitive (League + Cup)'
          : 'Tracked matches';
      (xgDelta > 0 ? improved : worsened).push({
        category: 'analytics',
        title:
          xgDelta > 0 ? 'Competitive xG balance strengthened' : 'Competitive xG margin softened',
        detail: `${scopeTag} xG diff moved from ${prevCompXgDiff >= 0 ? '+' : ''}${prevCompXgDiff.toFixed(2)} to ${currCompXgDiff >= 0 ? '+' : ''}${currCompXgDiff.toFixed(2)} (${toSeason}).`,
        deltaLabel: `${xgDelta > 0 ? '+' : ''}${xgDelta.toFixed(2)} xGD`,
      });
    }
  }

  // 2b. Competition Scope Breakdown Note (League vs Cup vs Friendlies)
  if (
    toBreakdown &&
    (toBreakdown.league.played > 0 || toBreakdown.cup.played > 0 || toBreakdown.friendly.played > 0)
  ) {
    const parts: string[] = [];
    if (toBreakdown.league.played > 0)
      parts.push(`League: ${formatBucketCompactSummary(toBreakdown.league)}`);
    if (toBreakdown.cup.played > 0)
      parts.push(`Cup: ${formatBucketCompactSummary(toBreakdown.cup)}`);
    if (toBreakdown.friendly.played > 0)
      parts.push(`Friendlies: ${formatBucketCompactSummary(toBreakdown.friendly)}`);
    thingsToNote.push({
      category: 'analytics',
      title: `${toSeason} Competition Split (League · Cup · Friendlies)`,
      detail: parts.join(' | '),
      deltaLabel: `${toBreakdown.competitive.played} Comp · ${toBreakdown.friendly.played} Frd`,
    });
  }

  // 3. Bank balance & weekly wage bill
  if (previous.balanceNum != null && current.balanceNum != null) {
    const balDelta = current.balanceNum - previous.balanceNum;
    if (Math.abs(balDelta) >= 15_000) {
      const item: JourneyFindingItem = {
        category: 'finances',
        title: balDelta > 0 ? 'Club bank balance improved' : 'Cash balance declined',
        detail: `Balance shifted from ${previous.balance || MISSING_VALUE} to ${current.balance || MISSING_VALUE}.`,
        deltaLabel: formatSignedClubMoney(balDelta, currencySymbol),
      };
      (balDelta > 0 ? improved : worsened).push(item);
    }
  }
  const wageDelta = baseDiff.kpiDeltas.totalWageDeltaPw;
  if (Math.abs(wageDelta) >= 150) {
    const trimmed = wageDelta < 0;
    (trimmed ? improved : worsened).push({
      category: 'finances',
      title: trimmed ? 'Playing squad wage bill trimmed' : 'Playing squad wage bill increased',
      detail: `Weekly squad wages ${trimmed ? 'reduced' : 'rose'} from ${formatExactWeeklyWage(baseDiff.kpiDeltas.fromTotalWagePw, currencySymbol)} to ${formatExactWeeklyWage(baseDiff.kpiDeltas.toTotalWagePw, currencySymbol)}.`,
      deltaLabel: formatSignedWeeklyWageDelta(wageDelta, currencySymbol),
    });
  }

  // 4. Squad rating progression (relative star rating, zero CA/PA)
  const avgAbilityDelta = baseDiff.kpiDeltas.avgAbilityDelta;
  if (Math.abs(avgAbilityDelta) >= 0.05) {
    const climbed = avgAbilityDelta > 0;
    (climbed ? improved : worsened).push({
      category: 'squad',
      title: climbed ? 'Average squad star rating climbed' : 'Average squad star rating dipped',
      detail: `Squad rating ${climbed ? 'moved' : 'slipped'} from ${formatStarRating(baseDiff.kpiDeltas.fromAvgAbility)} to ${formatStarRating(baseDiff.kpiDeltas.toAvgAbility)} (${climbed ? `${baseDiff.risers.length} risers` : `${baseDiff.fallers.length} fallers`}).`,
      deltaLabel: formatStarRating(avgAbilityDelta, { signed: true }),
    });
  }

  if (baseDiff.risers.length > 0) {
    const topRisers = baseDiff.risers
      .slice(0, 3)
      .map((r) => `${r.name} (+${r.abilityDelta.toFixed(1)}★)`)
      .join(', ');
    improved.push({
      category: 'squad',
      title: 'Top squad developers',
      detail: topRisers,
      deltaLabel: `${baseDiff.risers.length} rising`,
    });
  }
  if (baseDiff.fallers.length > 0) {
    const topFallers = baseDiff.fallers
      .slice(0, 3)
      .map((f) => `${f.name} (${f.abilityDelta.toFixed(1)}★)`)
      .join(', ');
    worsened.push({
      category: 'squad',
      title: 'Players showing rating decline',
      detail: topFallers,
      deltaLabel: `${baseDiff.fallers.length} dipping`,
    });
  }

  // 5. Breakout production between saves
  const topProd = playerStatDeltas.filter((p) => p.goalsDelta + p.assistsDelta >= 2).slice(0, 3);
  if (topProd.length > 0) {
    improved.push({
      category: 'analytics',
      title: 'Standout goal-involvement surge',
      detail: topProd
        .map(
          (p) =>
            `${p.name} (+${p.goalsDelta}G/+${p.assistsDelta}A${p.ratingTo ? `, ${p.ratingTo.toFixed(2)}rt` : ''})`,
        )
        .join(', '),
    });
  }

  // 6. Governance & Promises delta
  if (previous.promisesAtRiskCount != null && current.promisesAtRiskCount != null) {
    const pDelta = current.promisesAtRiskCount - previous.promisesAtRiskCount;
    if (pDelta > 0) {
      worsened.push({
        category: 'governance',
        title: 'Playing-time promise pressure increased',
        detail: `At-risk/breached squad promises rose from ${previous.promisesAtRiskCount} to ${current.promisesAtRiskCount}.`,
        deltaLabel: `+${pDelta} at risk`,
      });
    } else if (pDelta < 0) {
      improved.push({
        category: 'governance',
        title: 'Squad promise pressure eased',
        detail: `At-risk promises fell from ${previous.promisesAtRiskCount} to ${current.promisesAtRiskCount}.`,
        deltaLabel: `${pDelta} at risk`,
      });
    }
  }

  // 7. Things to note (tactical shift, roster turnover, contracts, manager tenure)
  if (
    previous.tacticFormation &&
    current.tacticFormation &&
    (previous.tacticFormation !== current.tacticFormation ||
      previous.tacticMentality !== current.tacticMentality)
  ) {
    thingsToNote.push({
      category: 'tactics',
      title: 'Tactical blueprint changed between saves',
      detail: `Shifted from ${previous.tacticFormation} (${previous.tacticMentality || 'Balanced'}) to ${current.tacticFormation} (${current.tacticMentality || 'Balanced'}).`,
    });
  }
  if (baseDiff.newgens.length > 0 || baseDiff.departed.length > 0) {
    thingsToNote.push({
      category: 'squad',
      title: 'Squad roster turnover',
      detail: `${baseDiff.newgens.length} arrival(s)/intake (${
        baseDiff.newgens
          .slice(0, 3)
          .map((n) => n.name)
          .join(', ') || 'None'
      }) and ${baseDiff.departed.length} departure(s) (${
        baseDiff.departed
          .slice(0, 3)
          .map((d) => d.name)
          .join(', ') || 'None'
      }).`,
    });
  }
  if (baseDiff.contractChanges.length > 0) {
    thingsToNote.push({
      category: 'finances',
      title: `${baseDiff.contractChanges.length} contract/wage adjustment(s)`,
      detail: baseDiff.contractChanges
        .slice(0, 3)
        .map(
          (c) =>
            `${c.name} (${formatSignedWeeklyWageDelta(c.wageDeltaPw, currencySymbol)}, exp ${formatDisplayDate(c.currentExpires)})`,
        )
        .join(' · '),
    });
  }
  if (current.managerExpires || current.boardGrade || current.supporterGrade) {
    thingsToNote.push({
      category: 'governance',
      title: 'Manager & Club Standing checkpoint',
      detail: [
        current.managerExpires ? `Manager deal expires ${current.managerExpires}` : null,
        current.boardGrade ? `Board: ${current.boardGrade}` : null,
        current.supporterGrade ? `Supporters: ${current.supporterGrade}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    });
  }

  const competitionComparison: DeepJourneyReport['competitionComparison'] = {
    from: fromBreakdown,
    to: toBreakdown,
    league: {
      from: fromBreakdown?.league ?? null,
      to: toBreakdown?.league ?? null,
    },
    cup: {
      from: fromBreakdown?.cup ?? null,
      to: toBreakdown?.cup ?? null,
    },
    friendly: {
      from: fromBreakdown?.friendly ?? null,
      to: toBreakdown?.friendly ?? null,
    },
    competitive: {
      from: fromBreakdown?.competitive ?? null,
      to: toBreakdown?.competitive ?? null,
    },
  };

  // Strip league-style points from non-league buckets (Cup knockout ties, Friendlies, and combined
  // Competitive totals) so AI narratives NEVER cite fake combined points (e.g. "8 pts from 6 matches"
  // when 2 of those matches were Cup knockout draws worth 0 league points).
  const stripNonLeaguePoints = (rec: CompetitionBucketRecord) => {
    const { points: _omittedNonLeaguePoints, ...rest } = rec;
    return rest;
  };
  const sanitizeBreakdownForAi = (bd: CompetitionScopeBreakdown | null) =>
    bd
      ? {
          seasonLabel: bd.seasonLabel,
          league: bd.league,
          cup: stripNonLeaguePoints(bd.cup),
          friendly: stripNonLeaguePoints(bd.friendly),
          competitive: stripNonLeaguePoints(bd.competitive),
        }
      : null;

  const buildLeagueSnapshot = (s: SaveHistoryPoint, bd: CompetitionScopeBreakdown | null) => ({
    position: toPositiveFiniteNumber(s.leaguePosition),
    played: s.played ?? bd?.league.played ?? null,
    won: s.won ?? bd?.league.won ?? null,
    drawn: s.drawn ?? bd?.league.drawn ?? null,
    lost: s.lost ?? bd?.league.lost ?? null,
    points: s.points ?? bd?.league.points ?? null,
    goalsFor: s.goalsFor ?? bd?.league.goalsFor ?? null,
    goalsAgainst: s.goalsAgainst ?? bd?.league.goalsAgainst ?? null,
  });
  const mapGrowthForAi = (list: PlayerGrowthDelta[]) =>
    list.slice(0, 6).map((r) => ({
      name: r.name,
      pos: r.position,
      age: r.age,
      starDelta: r.abilityDelta,
    }));

  const normalizedBoardObjectives = (options?.liveBoardObjectives ?? [])
    .filter((o) => Boolean(o && (o.title?.trim() || o.target?.trim())))
    .slice(0, 6)
    .map((o) => ({
      title: o.title?.trim() ?? '',
      target: o.target?.trim() ?? '',
      category: o.category,
      importance: o.importance ?? null,
      status: o.status ?? null,
      source: o.source,
    }));

  const aiPayload = {
    clubName: current.clubName,
    fromDate: previous.inGameDate,
    toDate: current.inGameDate,
    fromSeason,
    toSeason,
    sameSeason,
    totalSavesTracked: timeline.length,
    leagueTableSnapshot: {
      previous: buildLeagueSnapshot(previous, fromBreakdown),
      current: buildLeagueSnapshot(current, toBreakdown),
      strictRule:
        'ONLY league matches award league points. Cup knockout ties award ZERO league points — NEVER quote combined League+Cup points or claim Cup draws contribute to league points.',
    },
    competitionBreakdown: {
      previousSave: sanitizeBreakdownForAi(fromBreakdown),
      currentSave: sanitizeBreakdownForAi(toBreakdown),
      strictRule:
        'competitive = league + cup ONLY (for total competitive match counts and competitive xG). NEVER add friendly totals into competitive xG, and NEVER sum Cup results into League points.',
      currentCompetitiveOnly: toBreakdown ? stripNonLeaguePoints(toBreakdown.competitive) : null,
      currentFriendlyOnly: toBreakdown ? stripNonLeaguePoints(toBreakdown.friendly) : null,
    },
    wageBreakdown: {
      clubPayrollWeeklyFrom: baseDiff.kpiDeltas.fromClubWagePayrollWeekly ?? null,
      clubPayrollWeeklyTo: baseDiff.kpiDeltas.toClubWagePayrollWeekly ?? null,
      clubPayrollDeltaPw: baseDiff.kpiDeltas.clubWagePayrollDeltaPw ?? null,
      clubWageBudgetWeeklyTo: baseDiff.kpiDeltas.toWageBudgetWeekly ?? null,
      playerBasicWagesWeeklyFrom: baseDiff.kpiDeltas.fromTotalWagePw,
      playerBasicWagesWeeklyTo: baseDiff.kpiDeltas.toTotalWagePw,
      playerBasicWagesDeltaPw: baseDiff.kpiDeltas.totalWageDeltaPw,
      playerBasicWagesMissingFrom: baseDiff.kpiDeltas.fromWageMissingCount ?? 0,
      playerBasicWagesMissingTo: baseDiff.kpiDeltas.toWageMissingCount ?? 0,
      strictRule:
        "clubPayrollWeekly is FM27's player wage bill from the finance table, measured against clubWageBudgetWeekly. It does NOT include staff wages, which are separate and can exceed it. playerBasicWagesWeekly is the sum of basic weekly contracts for tracked playing squad members ONLY. Always distinguish them and NEVER call either total club weekly wages.",
    },
    kpiDeltas: baseDiff.kpiDeltas,
    timeline: timeline.slice(-8),
    tacticalShift: {
      from: {
        name: previous.tacticName ?? null,
        formation: previous.tacticFormation ?? null,
        mentality: previous.tacticMentality ?? null,
      },
      to: {
        name: current.tacticName ?? null,
        formation: current.tacticFormation ?? null,
        mentality: current.tacticMentality ?? null,
      },
    },
    governanceCheckpoint: {
      managerExpires: current.managerExpires ?? null,
      boardGrade: current.boardGrade ?? 'Not exposed in save binary',
      supporterGrade: current.supporterGrade ?? 'Not exposed in save binary',
      competitionObjectives:
        normalizedBoardObjectives.length > 0
          ? normalizedBoardObjectives
          : 'Not exposed in save binary',
      promisesAtRiskFrom: previous.promisesAtRiskCount ?? null,
      promisesAtRiskTo: current.promisesAtRiskCount ?? null,
    },
    improved: improved.map((i) => `${i.title}: ${i.detail}`),
    worsened: worsened.map((w) => `${w.title}: ${w.detail}`),
    thingsToNote: thingsToNote.map((n) => `${n.title}: ${n.detail}`),
    topRisers: mapGrowthForAi(baseDiff.risers),
    topFallers: mapGrowthForAi(baseDiff.fallers),
    topProductionDeltas: playerStatDeltas.slice(0, 8),
    arrivals: baseDiff.newgens
      .slice(0, 6)
      .map((n) => `${n.name} (${n.position}, ${formatAge(n.age)}y)`),
    departures: baseDiff.departed
      .slice(0, 6)
      .map((d) => `${d.name} (${d.position}, ${formatAge(d.age)}y)`),
    contractChanges: baseDiff.contractChanges.slice(0, 6),
  };

  return {
    fromDate: previous.inGameDate,
    toDate: current.inGameDate,
    fromSeason,
    toSeason,
    sameSeason,
    clubName: current.clubName,
    baseDiff,
    timeline,
    competitionComparison,
    improved,
    worsened,
    thingsToNote,
    playerStatDeltas,
    aiPayload,
  };
}
