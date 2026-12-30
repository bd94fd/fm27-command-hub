/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure unified Player Leaders selector merging own-club PlayerRecord rows and
 * external RecruitmentTarget rows for League Report.
 * Strictly read-only, zero raw CA/PA values, and decoupled from clubFinances,
 * postDealBudgetLedger, and staffRatings.
 */

import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { computeMedian, MISSING_VALUE } from './formatting';
import { canRenewPlayerContract } from './loanSemantics';
import {
  classifyPositionGroup,
  type PositionGroup,
  type PositionGroupFilter,
} from './positionGroup';
import { isFiniteNumber } from './valueGuards';

export type PlayerLeaderboardScope = 'everyone' | 'my_club' | 'external';

export type PlayerLeaderboardMetric =
  | 'top_scorers'
  | 'goals_per_90'
  | 'assists_per_90'
  | 'finishing_vs_xg'
  | 'peer_adjusted_rating'
  | 'average_rating'
  | 'key_passes_per_90'
  | 'defensive_output';

export interface PlayerLeaderboardScopeOption {
  readonly id: PlayerLeaderboardScope;
  readonly label: string;
}

export const PLAYER_LEADERBOARD_SCOPES: ReadonlyArray<PlayerLeaderboardScopeOption> = [
  { id: 'everyone', label: 'Everyone' },
  { id: 'my_club', label: 'My Club' },
  { id: 'external', label: 'External' },
];

export const PLAYER_LEADERBOARD_POSITION_OPTIONS: ReadonlyArray<{
  readonly id: PositionGroupFilter;
  readonly label: string;
}> = (['ALL', 'GK', 'DEF', 'MID', 'FWD'] as const).map((id) => ({
  id,
  label: id === 'ALL' ? 'All' : id,
}));

export const PLAYER_LEADERBOARD_MIN_MINUTES_OPTIONS = [0, 270, 450, 900, 1350] as const;

export type PlayerLeaderboardMinMinutes = (typeof PLAYER_LEADERBOARD_MIN_MINUTES_OPTIONS)[number];

export interface PlayerLeaderboardMetricOption {
  readonly id: PlayerLeaderboardMetric;
  readonly label: string;
  readonly shortLabel: string;
  readonly pillLabel: string;
  readonly signed?: boolean;
}

export const PLAYER_LEADERBOARD_METRICS: ReadonlyArray<PlayerLeaderboardMetricOption> = [
  {
    id: 'finishing_vs_xg',
    label: 'Finishing vs xG',
    shortLabel: 'G-xG',
    pillLabel: 'G-xG',
    signed: true,
  },
  { id: 'top_scorers', label: 'Top Scorers', shortLabel: 'G', pillLabel: 'Goals' },
  { id: 'goals_per_90', label: 'Goals/90', shortLabel: 'G/90', pillLabel: 'G/90' },
  { id: 'assists_per_90', label: 'Assists/90', shortLabel: 'A/90', pillLabel: 'A/90' },
  {
    id: 'peer_adjusted_rating',
    label: 'Peer-Adjusted Rating',
    shortLabel: 'vs Peers',
    pillLabel: 'vs Peers',
    signed: true,
  },
  { id: 'average_rating', label: 'Average Rating', shortLabel: 'Rating', pillLabel: 'Rating' },
  { id: 'key_passes_per_90', label: 'Key Passes/90', shortLabel: 'KP/90', pillLabel: 'KP/90' },
  { id: 'defensive_output', label: 'Defensive Output', shortLabel: 'Def/90', pillLabel: 'Def/90' },
];

export interface PlayerLeaderboardRow {
  readonly key: string;
  readonly uid: number | null;
  readonly name: string;
  readonly clubName: string;
  readonly competitionLabel: string | null;
  readonly source: 'my_club' | 'external';
  readonly position: string;
  readonly positionGroup: PositionGroup;
  readonly minutes: number;
  readonly averageRating: number | null;
  readonly goals: number | null;
  readonly expectedGoals: number | null;
  readonly assists: number | null;
  readonly goalsPer90: number | null;
  readonly assistsPer90: number | null;
  readonly goalsMinusXg: number | null;
  readonly keyPassesPer90: number | null;
  readonly tacklesIntPer90: number | null;
  readonly ratingVsLeaguePeer: number | null;
  readonly playerRecord: PlayerRecord | null;
  readonly recruitmentTarget: RecruitmentTarget | null;
}

export interface RankedPlayerLeaderboardRow extends PlayerLeaderboardRow {
  readonly rank: number;
  readonly primaryValue: number | null;
}

export interface PlayerLeaderboardSummary {
  readonly topWindowSize: number;
  readonly ownClubInTopCount: number;
  readonly ownClubTopSharePct: number;
  readonly ownClubTopRows: readonly RankedPlayerLeaderboardRow[];
}

export interface PlayerLeaderboardResult {
  readonly rows: readonly RankedPlayerLeaderboardRow[];
  readonly totalCandidates: number;
  readonly ownClubTotal: number;
  readonly externalTotal: number;
  readonly hasSeasonStats: boolean;
  readonly hasExternalComparison: boolean;
  readonly summary: PlayerLeaderboardSummary;
}

export interface NormalizePlayerLeaderboardInput {
  readonly players: readonly PlayerRecord[];
  readonly externalTargets?: readonly RecruitmentTarget[] | null;
  readonly clubName: string;
  readonly competitionName?: string | null;
}

export interface RankPlayerLeaderboardOptions {
  readonly scope: PlayerLeaderboardScope;
  readonly positionGroup: PositionGroupFilter;
  readonly minMinutes: number;
  readonly metric: PlayerLeaderboardMetric;
}

export interface BuildPlayerLeaderboardOptions
  extends NormalizePlayerLeaderboardInput, RankPlayerLeaderboardOptions {}

const NAME_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base' });

function readNonNegativeNumber(value: unknown): number | null {
  return isFiniteNumber(value) && value >= 0 ? value : null;
}

function normalizePositiveUid(uid: unknown): number | null {
  if (!isFiniteNumber(uid)) return null;
  const rounded = Math.trunc(uid);
  return rounded > 0 ? rounded : null;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function compareNullableDesc(a: number | null, b: number | null): number {
  const aValid = isFiniteNumber(a);
  const bValid = isFiniteNumber(b);
  return aValid && bValid ? b - a : aValid ? -1 : bValid ? 1 : 0;
}

const METRIC_FIELDS = {
  top_scorers: 'goals',
  goals_per_90: 'goalsPer90',
  assists_per_90: 'assistsPer90',
  finishing_vs_xg: 'goalsMinusXg',
  peer_adjusted_rating: 'ratingVsLeaguePeer',
  average_rating: 'averageRating',
  key_passes_per_90: 'keyPassesPer90',
  defensive_output: 'tacklesIntPer90',
} as const;

export function getPlayerLeaderboardMetricValue(
  row: PlayerLeaderboardRow,
  metric: PlayerLeaderboardMetric,
): number | null {
  return row[METRIC_FIELDS[metric]];
}

export function formatPlayerLeaderboardMetricValue(
  metric: PlayerLeaderboardMetric,
  value: number | null | undefined,
): string {
  if (!isFiniteNumber(value)) return MISSING_VALUE;
  switch (metric) {
    case 'top_scorers':
      return String(Math.round(value));
    case 'finishing_vs_xg':
    case 'peer_adjusted_rating': {
      const rounded = roundTo(value, 2);
      const formatted = Math.abs(rounded).toFixed(2);
      return rounded > 0 ? `+${formatted}` : rounded < 0 ? `-${formatted}` : formatted;
    }
    case 'goals_per_90':
    case 'assists_per_90':
    case 'average_rating':
    case 'key_passes_per_90':
    case 'defensive_output':
      return value.toFixed(2);
  }
}

/**
 * Merges own-club PlayerRecord rows and external RecruitmentTarget rows into
 * one deduplicated, normalized leaderboard dataset. Own-club records always
 * win UID collisions, and own-club peer-adjusted rating deltas are computed
 * against the position-group median rating across all merged players.
 */
export function normalizePlayerLeaderboardRows({
  players,
  externalTargets,
  clubName,
  competitionName,
}: NormalizePlayerLeaderboardInput): PlayerLeaderboardRow[] {
  const safeClubName = clubName.trim() || 'My Club';
  const safeCompetition = competitionName?.trim() || null;
  const ownClubUids = new Set<number>();
  const seenExternalUids = new Set<number>();

  interface DraftRow {
    readonly key: string;
    readonly uid: number | null;
    readonly name: string;
    readonly clubName: string;
    readonly competitionLabel: string | null;
    readonly source: 'my_club' | 'external';
    readonly position: string;
    readonly positionGroup: PositionGroup;
    readonly minutes: number;
    readonly averageRating: number | null;
    readonly goals: number | null;
    readonly expectedGoals: number | null;
    readonly assists: number | null;
    readonly goalsPer90: number | null;
    readonly assistsPer90: number | null;
    readonly goalsMinusXg: number | null;
    readonly keyPassesPer90: number | null;
    readonly tacklesIntPer90: number | null;
    readonly ratingVsLeaguePeer: number | null;
    readonly playerRecord: PlayerRecord | null;
    readonly recruitmentTarget: RecruitmentTarget | null;
  }

  const drafts: DraftRow[] = [];

  for (const player of players) {
    if (!canRenewPlayerContract(player)) {
      continue;
    }
    const uid = normalizePositiveUid(player.uid);
    if (uid !== null) {
      ownClubUids.add(uid);
    }
    const minutes =
      isFiniteNumber(player.minutes) && player.minutes > 0 ? Math.round(player.minutes) : 0;
    const hasMinutes = minutes > 0;
    const goals = hasMinutes ? readNonNegativeNumber(player.goals) : null;
    const expectedGoals = hasMinutes ? readNonNegativeNumber(player.xG) : null;
    const assists = hasMinutes ? readNonNegativeNumber(player.assists) : null;
    const averageRating =
      hasMinutes && isFiniteNumber(player.rating) && player.rating > 0 ? player.rating : null;
    const goalsPer90 = hasMinutes && goals !== null ? (goals * 90) / minutes : null;
    const assistsPer90 = hasMinutes && assists !== null ? (assists * 90) / minutes : null;
    const goalsMinusXg =
      hasMinutes && goals !== null && expectedGoals !== null ? goals - expectedGoals : null;
    const tacklesIntPer90 = hasMinutes ? readNonNegativeNumber(player.intPer90) : null;

    drafts.push({
      key: uid !== null ? `uid-${uid}` : `own-${player.id}`,
      uid,
      name: player.name.trim() || 'Unknown Player',
      clubName: safeClubName,
      competitionLabel: safeCompetition,
      source: 'my_club',
      position: player.position || MISSING_VALUE,
      positionGroup: classifyPositionGroup(player.position),
      minutes,
      averageRating,
      goals,
      expectedGoals,
      assists,
      goalsPer90,
      assistsPer90,
      goalsMinusXg,
      keyPassesPer90: null,
      tacklesIntPer90,
      ratingVsLeaguePeer: null,
      playerRecord: player,
      recruitmentTarget: null,
    });
  }

  for (const target of externalTargets ?? []) {
    const uid = normalizePositiveUid(target.uid);
    if (uid !== null) {
      if (ownClubUids.has(uid) || seenExternalUids.has(uid)) {
        continue;
      }
      seenExternalUids.add(uid);
    }

    const stats = target.seasonStats ?? null;
    const minutes =
      stats && isFiniteNumber(stats.minutes) && stats.minutes > 0 ? Math.round(stats.minutes) : 0;
    const s = minutes > 0 ? stats : null;
    const per90 = (raw: unknown, count: number | null): number | null =>
      readNonNegativeNumber(raw) ?? (minutes > 0 && count !== null ? (count * 90) / minutes : null);
    const averageRating =
      s && isFiniteNumber(s.averageRating) && s.averageRating > 0 ? s.averageRating : null;
    const goals = readNonNegativeNumber(s?.goals);
    const expectedGoals = readNonNegativeNumber(s?.expectedGoals);
    const assists = readNonNegativeNumber(s?.assists);
    const goalsPer90 = per90(s?.goalsPer90, goals);
    const assistsPer90 = per90(s?.assistsPer90, assists);
    const goalsMinusXg = s
      ? isFiniteNumber(s.goalsMinusXg)
        ? s.goalsMinusXg
        : goals !== null && expectedGoals !== null
          ? goals - expectedGoals
          : null
      : null;
    const keyPassesPer90 = per90(s?.keyPassesPer90, readNonNegativeNumber(s?.keyPasses));
    const tacklesCompleted = readNonNegativeNumber(s?.tacklesCompleted);
    const interceptions = readNonNegativeNumber(s?.interceptions);
    const tacklesIntPer90 = per90(
      s?.tacklesIntPer90,
      tacklesCompleted !== null && interceptions !== null ? tacklesCompleted + interceptions : null,
    );
    const ratingVsLeaguePeer = s
      ? isFiniteNumber(s.ratingVsLeaguePeer)
        ? s.ratingVsLeaguePeer
        : averageRating !== null &&
            isFiniteNumber(s.leaguePeerMedianRating) &&
            s.leaguePeerMedianRating > 0
          ? averageRating - s.leaguePeerMedianRating
          : null
      : null;

    const targetClub =
      target.currentClub?.trim() || (target.isFreeAgent ? 'Free Agent' : 'External');

    drafts.push({
      key: uid !== null ? `uid-${uid}` : `ext-${target.name}-${targetClub}`,
      uid,
      name: target.name.trim() || 'Unknown Player',
      clubName: targetClub,
      competitionLabel: target.clubCountry?.trim() || null,
      source: 'external',
      position: target.primaryPosition || MISSING_VALUE,
      positionGroup: classifyPositionGroup(target.primaryPosition),
      minutes,
      averageRating,
      goals,
      expectedGoals,
      assists,
      goalsPer90,
      assistsPer90,
      goalsMinusXg,
      keyPassesPer90,
      tacklesIntPer90,
      ratingVsLeaguePeer,
      playerRecord: null,
      recruitmentTarget: target,
    });
  }

  // Compute position-group median ratings across all merged rows with valid ratings
  // so rows without a precomputed peer delta or valid league peer median get an
  // accurate peer-adjusted delta.
  const medianByGroup = (['GK', 'DEF', 'MID', 'FWD'] as const).reduce(
    (acc, group) => {
      acc[group] = computeMedian(
        drafts
          .filter((r) => r.positionGroup === group && r.averageRating !== null)
          .map((r) => r.averageRating!),
      );
      return acc;
    },
    {} as Record<PositionGroup, number | null>,
  );

  return drafts.map((row) => {
    if (row.ratingVsLeaguePeer !== null || row.averageRating === null) {
      return row;
    }
    const groupMedian = medianByGroup[row.positionGroup];
    return groupMedian === null
      ? row
      : { ...row, ratingVsLeaguePeer: roundTo(row.averageRating - groupMedian, 2) };
  });
}

/**
 * Filters, ranks, and summarizes pre-normalized player leaderboard rows for a
 * given scope, position group, minimum minutes threshold, and metric preset.
 */
export function rankPlayerLeaderboardRows(
  normalized: readonly PlayerLeaderboardRow[],
  options: RankPlayerLeaderboardOptions,
): PlayerLeaderboardResult {
  const minMinutes = Math.max(0, Number.isFinite(options.minMinutes) ? options.minMinutes : 0);

  let ownClubTotal = 0;
  let externalTotal = 0;
  let hasSeasonStats = false;
  let hasExternalComparison = false;
  for (const row of normalized) {
    if (row.source === 'my_club') ownClubTotal += 1;
    else externalTotal += 1;
    if (row.minutes > 0) {
      hasSeasonStats = true;
      if (row.source === 'external') hasExternalComparison = true;
    }
  }

  const combinedFiltered = normalized.filter((row) => {
    if (options.positionGroup !== 'ALL' && row.positionGroup !== options.positionGroup) {
      return false;
    }
    return row.minutes >= minMinutes;
  });

  const combinedSorted = [...combinedFiltered].sort((a, b) => {
    const valA = getPlayerLeaderboardMetricValue(a, options.metric);
    const valB = getPlayerLeaderboardMetricValue(b, options.metric);
    const primaryDiff = compareNullableDesc(valA, valB);
    if (primaryDiff !== 0) return primaryDiff;

    const minDiff = b.minutes - a.minutes;
    if (minDiff !== 0) return minDiff;

    const ratingDiff = compareNullableDesc(a.averageRating, b.averageRating);
    if (ratingDiff !== 0) return ratingDiff;

    return NAME_COLLATOR.compare(a.name, b.name);
  });

  const combinedRanked: RankedPlayerLeaderboardRow[] = combinedSorted.map((row, idx) => ({
    ...row,
    rank: idx + 1,
    primaryValue: getPlayerLeaderboardMetricValue(row, options.metric),
  }));
  const ranked =
    options.scope === 'everyone'
      ? combinedRanked
      : combinedRanked
          .filter((row) => row.source === options.scope)
          .map((row, idx) => ({ ...row, rank: idx + 1 }));

  const qualifiedTopCandidates = combinedRanked.filter((row) => row.primaryValue !== null);
  const topWindowSize = Math.min(10, qualifiedTopCandidates.length);
  const topWindow = qualifiedTopCandidates.slice(0, topWindowSize);
  const ownClubTopRows = topWindow.filter((row) => row.source === 'my_club');
  const ownClubTopSharePct =
    topWindowSize > 0 ? Math.round((ownClubTopRows.length / topWindowSize) * 100) : 0;

  return {
    rows: ranked,
    totalCandidates: normalized.length,
    ownClubTotal,
    externalTotal,
    hasSeasonStats,
    hasExternalComparison,
    summary: {
      topWindowSize,
      ownClubInTopCount: ownClubTopRows.length,
      ownClubTopSharePct,
      ownClubTopRows,
    },
  };
}

/**
 * Normalizes, filters, ranks, and summarizes unified player leaderboard rows
 * for a given scope, position group, minimum minutes threshold, and metric preset.
 */
export function buildPlayerLeaderboard(
  options: BuildPlayerLeaderboardOptions,
): PlayerLeaderboardResult {
  const normalized = normalizePlayerLeaderboardRows(options);
  return rankPlayerLeaderboardRows(normalized, options);
}
