/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure per-90 match output percentile pizza selector (R115).
 * Ranks real decoded FM27 season per-90 metrics (0-100) against squad or
 * position-group cohorts, grouped into Attacking, Possession, and
 * Pressing & Defending (or Goalkeeping). Strictly zero fake data and zero raw CA/PA.
 */

import type { PlayerRecord } from '../types/fm27';
import type { DivisionBenchmarks } from '../types/fmSave';

export type OutputPizzaDomain =
  | 'Attacking'
  | 'Possession'
  | 'Pressing & Defending'
  | 'Goalkeeping';

export type OutputPizzaBaseline = 'squad' | 'position_group';
export type OutputPositionGroup = 'GK' | 'DEF' | 'MID' | 'FWD';

export interface OutputPizzaSlice {
  key: string;
  label: string;
  shortLabel: string;
  domain: OutputPizzaDomain;
  rawValue: number | null;
  formattedValue: string;
  percentile: number | null;
  cohortMedian: number | null;
  cohortMedianFormatted: string;
  cohortSampleSize: number;
}

export interface PlayerOutputPizzaModel {
  playerName: string;
  position: string;
  positionGroup: OutputPositionGroup;
  isGoalkeeper: boolean;
  minutes: number;
  minMinutesRequired: number;
  hasEnoughMinutes: boolean;
  requestedBaseline: OutputPizzaBaseline;
  baselineUsed: OutputPizzaBaseline;
  baselineFallbackReason: string | null;
  cohortSize: number;
  cohortLabel: string;
  divisionContextLabel: string | null;
  slices: OutputPizzaSlice[];
  standouts: OutputPizzaSlice[];
  verdict: string;
}

export const MIN_OUTPUT_PIZZA_MINUTES = 90;
const MIN_POSITION_GROUP_COHORT = 3;

export function classifyOutputPositionGroup(position: string): OutputPositionGroup {
  const upper = String(position || '').toUpperCase().trim();
  if (!upper) return 'MID';
  const primary = upper.split(/[/,\s(]+/)[0] || upper;
  if (primary === 'GK' || upper.startsWith('GK')) return 'GK';
  if (
    primary === 'ST' ||
    primary === 'STC' ||
    primary === 'CF' ||
    primary === 'AML' ||
    primary === 'AMR' ||
    primary === 'LW' ||
    primary === 'RW'
  ) {
    return 'FWD';
  }
  if (
    primary === 'DC' ||
    primary === 'DL' ||
    primary === 'DR' ||
    primary === 'CB' ||
    primary === 'LB' ||
    primary === 'RB' ||
    primary === 'WBL' ||
    primary === 'WBR' ||
    primary === 'D'
  ) {
    return 'DEF';
  }
  return 'MID';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function computePer90(total: number | null | undefined, minutes: number): number | null {
  if (!isFiniteNumber(total) || !isFiniteNumber(minutes) || minutes <= 0) return null;
  return (total * 90) / minutes;
}

function computePercentileRank(value: number, cohortValues: readonly number[]): number | null {
  if (cohortValues.length < 2) return null;
  let below = 0;
  let equal = 0;
  for (const v of cohortValues) {
    if (v < value) below += 1;
    else if (v === value) equal += 1;
  }
  const denom = cohortValues.length - 1;
  const raw = ((below + Math.max(0, equal - 1) * 0.5) / denom) * 100;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

function computeMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

interface MetricSpec {
  key: string;
  label: string;
  shortLabel: string;
  domain: OutputPizzaDomain;
  extract: (p: PlayerRecord) => number | null;
  format: (v: number) => string;
}

const formatDec2 = (v: number): string => v.toFixed(2);
const formatDec1 = (v: number): string => v.toFixed(1);
const formatPct = (v: number): string => `${Math.round(v)}%`;
const formatSignedDec2 = (v: number): string => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;

const OUTFIELD_METRICS: readonly MetricSpec[] = [
  {
    key: 'xGPer90',
    label: 'xG per 90',
    shortLabel: 'xG/90',
    domain: 'Attacking',
    extract: (p) => (isFiniteNumber(p.xGPer90) ? p.xGPer90 : null),
    format: formatDec2,
  },
  {
    key: 'goalsPer90',
    label: 'Goals per 90',
    shortLabel: 'Gls/90',
    domain: 'Attacking',
    extract: (p) => computePer90(p.goals, p.minutes),
    format: formatDec2,
  },
  {
    key: 'xAPer90',
    label: 'xA per 90',
    shortLabel: 'xA/90',
    domain: 'Attacking',
    extract: (p) => (isFiniteNumber(p.xAPer90) ? p.xAPer90 : null),
    format: formatDec2,
  },
  {
    key: 'prPassesPer90',
    label: 'Prog. Passes / 90',
    shortLabel: 'PrgP/90',
    domain: 'Possession',
    extract: (p) => (isFiniteNumber(p.prPassesPer90) ? p.prPassesPer90 : null),
    format: formatDec1,
  },
  {
    key: 'drbPer90',
    label: 'Dribbles / 90',
    shortLabel: 'Drb/90',
    domain: 'Possession',
    extract: (p) => (isFiniteNumber(p.drbPer90) ? p.drbPer90 : null),
    format: formatDec1,
  },
  {
    key: 'rating',
    label: 'Avg Rating',
    shortLabel: 'Rating',
    domain: 'Possession',
    extract: (p) => (isFiniteNumber(p.rating) && p.rating > 0 ? p.rating : null),
    format: formatDec2,
  },
  {
    key: 'pressuresPer90',
    label: 'Pressures / 90',
    shortLabel: 'Press/90',
    domain: 'Pressing & Defending',
    extract: (p) =>
      isFiniteNumber(p.pressuresPer90) && p.pressuresPer90 >= 0
        ? p.pressuresPer90
        : computePer90(p.pressuresAttempted, p.minutes),
    format: formatDec1,
  },
  {
    key: 'pressureSuccessPct',
    label: 'Press Win %',
    shortLabel: 'Prs%',
    domain: 'Pressing & Defending',
    extract: (p) =>
      isFiniteNumber(p.pressureSuccessPct) && p.pressureSuccessPct >= 0
        ? p.pressureSuccessPct
        : null,
    format: formatPct,
  },
  {
    key: 'intPer90',
    label: 'Interceptions / 90',
    shortLabel: 'Int/90',
    domain: 'Pressing & Defending',
    extract: (p) => (isFiniteNumber(p.intPer90) ? p.intPer90 : null),
    format: formatDec1,
  },
  {
    key: 'tckPct',
    label: 'Tackle Win %',
    shortLabel: 'Tck%',
    domain: 'Pressing & Defending',
    extract: (p) => (isFiniteNumber(p.tckPct) && p.tckPct > 0 ? p.tckPct : null),
    format: formatPct,
  },
];

const GK_METRICS: readonly MetricSpec[] = [
  {
    key: 'xGPreventedPer90',
    label: 'xG Prevented / 90',
    shortLabel: 'xGP/90',
    domain: 'Goalkeeping',
    extract: (p) => computePer90(p.xGPrevented, p.minutes),
    format: formatSignedDec2,
  },
  {
    key: 'savesPer90',
    label: 'Saves / 90',
    shortLabel: 'Sav/90',
    domain: 'Goalkeeping',
    extract: (p) => computePer90(p.savesTotal, p.minutes),
    format: formatDec1,
  },
  {
    key: 'rating',
    label: 'Avg Rating',
    shortLabel: 'Rating',
    domain: 'Goalkeeping',
    extract: (p) => (isFiniteNumber(p.rating) && p.rating > 0 ? p.rating : null),
    format: formatDec2,
  },
  {
    key: 'prPassesPer90',
    label: 'Prog. Passes / 90',
    shortLabel: 'Dist/90',
    domain: 'Possession',
    extract: (p) => (isFiniteNumber(p.prPassesPer90) ? p.prPassesPer90 : null),
    format: formatDec1,
  },
];

function buildVerdict(
  playerName: string,
  hasEnoughMinutes: boolean,
  minutes: number,
  standouts: readonly OutputPizzaSlice[],
  cohortSize: number
): string {
  if (!hasEnoughMinutes) {
    return `${playerName} has ${minutes} mins played — needs at least ${MIN_OUTPUT_PIZZA_MINUTES} mins before per-90 percentiles are reliable.`;
  }
  if (cohortSize < 2 || standouts.length === 0) {
    return `Not enough teammates with ${MIN_OUTPUT_PIZZA_MINUTES}+ mins yet to rank per-90 output percentiles.`;
  }
  const top = standouts[0];
  const second = standouts[1];
  if (second && top.percentile !== null && second.percentile !== null) {
    return `Strongest in ${top.domain}: ${top.percentile}th pct ${top.label} (${top.formattedValue}) and ${second.percentile}th pct ${second.label} (${second.formattedValue}).`;
  }
  return `Top output metric: ${top.percentile}th pct ${top.label} (${top.formattedValue}).`;
}

export function buildPlayerOutputPizzaModel(
  player: PlayerRecord,
  squadPlayers: readonly PlayerRecord[],
  divisionBenchmarks: DivisionBenchmarks | null = null,
  requestedBaseline: OutputPizzaBaseline = 'squad'
): PlayerOutputPizzaModel {
  const positionGroup = classifyOutputPositionGroup(player.position);
  const isGoalkeeper = positionGroup === 'GK';
  const minutes = isFiniteNumber(player.minutes) ? Math.max(0, Math.round(player.minutes)) : 0;
  const hasEnoughMinutes = minutes >= MIN_OUTPUT_PIZZA_MINUTES;

  // Deduplicate squad pool and ensure the inspected player is included if eligible.
  const seenIds = new Set<string>();
  const allEligibleSameRoleType: PlayerRecord[] = [];
  for (const candidate of [player, ...squadPlayers]) {
    if (!candidate || seenIds.has(candidate.id)) continue;
    seenIds.add(candidate.id);
    const candGroup = classifyOutputPositionGroup(candidate.position);
    const sameBroadType = isGoalkeeper ? candGroup === 'GK' : candGroup !== 'GK';
    const candMins = isFiniteNumber(candidate.minutes) ? candidate.minutes : 0;
    if (sameBroadType && candMins >= MIN_OUTPUT_PIZZA_MINUTES) {
      allEligibleSameRoleType.push(candidate);
    }
  }

  const samePosGroupPool = allEligibleSameRoleType.filter(
    (c) => classifyOutputPositionGroup(c.position) === positionGroup
  );

  let baselineUsed: OutputPizzaBaseline = requestedBaseline;
  let baselineFallbackReason: string | null = null;
  let cohort = allEligibleSameRoleType;

  if (requestedBaseline === 'position_group') {
    if (samePosGroupPool.length >= MIN_POSITION_GROUP_COHORT) {
      cohort = samePosGroupPool;
    } else {
      baselineUsed = 'squad';
      baselineFallbackReason = `Only ${samePosGroupPool.length} ${positionGroup} teammate${samePosGroupPool.length === 1 ? '' : 's'} with ${MIN_OUTPUT_PIZZA_MINUTES}+ mins — showing full ${isGoalkeeper ? 'GK' : 'outfield'} squad instead.`;
    }
  }

  const metrics = isGoalkeeper ? GK_METRICS : OUTFIELD_METRICS;
  const slices: OutputPizzaSlice[] = metrics.map((spec) => {
    const rawValue = hasEnoughMinutes ? spec.extract(player) : null;
    const cohortValues = cohort
      .map((c) => spec.extract(c))
      .filter((v): v is number => isFiniteNumber(v));

    const percentile =
      hasEnoughMinutes && rawValue !== null
        ? computePercentileRank(rawValue, cohortValues)
        : null;
    const cohortMedian = cohortValues.length > 0 ? computeMedian(cohortValues) : null;

    return {
      key: spec.key,
      label: spec.label,
      shortLabel: spec.shortLabel,
      domain: spec.domain,
      rawValue,
      formattedValue: rawValue !== null ? spec.format(rawValue) : '--',
      percentile,
      cohortMedian,
      cohortMedianFormatted: cohortMedian !== null ? spec.format(cohortMedian) : '--',
      cohortSampleSize: cohortValues.length,
    };
  });

  const standouts = slices
    .filter((s) => s.percentile !== null)
    .sort((a, b) => (b.percentile ?? -1) - (a.percentile ?? -1))
    .slice(0, 3);

  const cohortLabel =
    baselineUsed === 'position_group'
      ? `${cohort.length} ${positionGroup} teammates (${MIN_OUTPUT_PIZZA_MINUTES}+ mins)`
      : `${cohort.length} ${isGoalkeeper ? 'goalkeepers' : 'outfield teammates'} (${MIN_OUTPUT_PIZZA_MINUTES}+ mins)`;

  const divisionContextLabel = divisionBenchmarks?.competitionName
    ? `${divisionBenchmarks.competitionName} (${divisionBenchmarks.clubCount} clubs) · per-90 stats are club-scoped`
    : null;

  return {
    playerName: player.name,
    position: player.position,
    positionGroup,
    isGoalkeeper,
    minutes,
    minMinutesRequired: MIN_OUTPUT_PIZZA_MINUTES,
    hasEnoughMinutes,
    requestedBaseline,
    baselineUsed,
    baselineFallbackReason,
    cohortSize: cohort.length,
    cohortLabel,
    divisionContextLabel,
    slices,
    standouts,
    verdict: buildVerdict(player.name, hasEnoughMinutes, minutes, standouts, cohort.length),
  };
}
