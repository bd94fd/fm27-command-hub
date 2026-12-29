/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure division standings and squad-vs-division benchmark comparison helpers.
 * Strictly read-only and uses only visible 1–20 attributes, 1.0–5.0 star ratings,
 * weekly wages, and match table metrics.
 */

import type { PlayerRecord } from '../types/fm27';
import type {
  CompetitionRegistrationRules,
  DivisionBenchmarks,
  DivisionClubSummary,
  LeagueTableRow,
} from '../types/fmSave';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import { readPlayerAttribute } from './attributeValidity';
import { normalizeClubUid } from './clubKey';
import { FM27_ATTRIBUTE_LABELS, type PlayerAttributeKey } from './fm27AttributeRegistry';
import {
  DEFAULT_CURRENCY_SYMBOL,
  computeMedian,
  formatClubMoney,
  formatDisplayDate,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';
import { resolveClubWeeklyWageShare } from './loanSemantics';
import { classifyPositionGroup, type PositionGroup } from './positionGroup';
import { isFirstTeamPlayer, isLoanedOutSquadPlayer } from './squadPoolSummary';

export type LeagueComparisonScope = 'firstTeam' | 'startingXI';

export type StandingsZone = 'promotion' | 'playoff' | 'relegation' | 'none';

export const POSITION_GROUP_ORDER: readonly PositionGroup[] = ['GK', 'DEF', 'MID', 'FWD'] as const;

export const POSITION_GROUP_TITLES: Readonly<Record<PositionGroup, string>> = {
  GK: 'Goalkeepers',
  DEF: 'Defenders',
  MID: 'Midfielders',
  FWD: 'Forwards',
};

/**
 * Preferred visible 1–20 attributes per position group.
 * Ordered so decoder-populated benchmark keys appear first while supporting
 * any additional visible attribute keys supplied by divisionBenchmarks.
 */
const PREFERRED_GROUP_ATTRIBUTES: Readonly<Record<PositionGroup, readonly PlayerAttributeKey[]>> = {
  GK: ['reflexes', 'handling', 'positioning', 'decisions', 'aerialReach', 'oneOnOnes'],
  DEF: ['tackling', 'jumpingReach', 'pace', 'marking', 'passing', 'decisions', 'stamina'],
  MID: ['passing', 'stamina', 'decisions', 'vision', 'tackling', 'pace', 'workRate'],
  FWD: ['finishing', 'pace', 'acceleration', 'offTheBall', 'composure', 'decisions', 'passing'],
};

const MAX_ATTRIBUTES_PER_GROUP = 4;

export interface AttributeComparisonRow {
  key: PlayerAttributeKey;
  label: string;
  clubAvg: number | null;
  divisionMedian: number;
  delta: number | null;
  clubSampleSize: number;
}

export interface PositionGroupComparison {
  group: PositionGroup;
  title: string;
  clubSampleSize: number;
  divisionSampleSize: number;
  clubMedianWeeklyWage: number | null;
  divisionMedianWeeklyWage: number | null;
  wageDelta: number | null;
  attributes: AttributeComparisonRow[];
}

export interface DivisionComparisonReport {
  competitionName: string;
  scope: LeagueComparisonScope;
  clubCount: number;
  cohortSize: number;
  groups: PositionGroupComparison[];
}

export interface NormalizedStandingRow {
  position: number;
  clubUid: number | null;
  clubName: string;
  played: number;
  won: number | null;
  drawn: number | null;
  lost: number | null;
  goalsFor: number | null;
  goalsAgainst: number | null;
  goalDifference: number;
  points: number;
  ppg: number;
  form: string[];
  isManagedClub: boolean;
  isNextOpponent: boolean;
  zone: StandingsZone;
  reputation: number | null;
  squadValue: number | null;
  weeklyWageBill: number | null;
  avgAge: number | null;
  rosterCount: number;
  hasRivalDrilldown: boolean;
}

export interface NormalizedStandingsResult {
  rows: NormalizedStandingRow[];
  isFallbackTop5: boolean;
  totalTeams: number;
}

function isKnownAttributeKey(key: string): key is PlayerAttributeKey {
  return Object.hasOwn(FM27_ATTRIBUTE_LABELS, key);
}

function hasExplicitSquadUnitMeta(player: PlayerRecord): boolean {
  const hasTeamType =
    typeof player.teamType === 'number' && Number.isFinite(player.teamType) && player.teamType >= 0;
  const hasOwnerTeamType =
    typeof player.ownerTeamType === 'number' &&
    Number.isFinite(player.ownerTeamType) &&
    player.ownerTeamType >= 0;
  const hasSquadUnit = typeof player.squadUnit === 'string' && player.squadUnit.trim().length > 0;
  return hasTeamType || hasOwnerTeamType || hasSquadUnit;
}

function isDivisionFirstTeamEligible(player: PlayerRecord): boolean {
  if (!isFirstTeamPlayer(player)) return false;
  if (!hasExplicitSquadUnitMeta(player) && player.status === 'Youth') return false;
  return true;
}

/**
 * Selects the First Team or Starting XI cohort from squad players using only
 * visible squad metadata (squad unit, starter status, minutes, and 1.0–5.0 star ratings).
 */
export function selectCohortPlayers(
  players: readonly PlayerRecord[],
  scope: LeagueComparisonScope,
  startingXiIds?: ReadonlySet<string> | readonly string[] | null,
): PlayerRecord[] {
  const activePool = players.filter((p) => !p.onTrial && !isLoanedOutSquadPlayer(p));
  if (activePool.length === 0) return [];

  const firstTeamCandidates = activePool.filter(isDivisionFirstTeamEligible);
  const firstTeamPool = firstTeamCandidates.length > 0 ? firstTeamCandidates : activePool;

  if (scope === 'firstTeam') {
    return firstTeamPool;
  }

  // Starting XI cohort: prefer explicit tactic slot IDs when supplied
  if (startingXiIds) {
    const idSet = startingXiIds instanceof Set ? startingXiIds : new Set(startingXiIds);
    if (idSet.size > 0) {
      const bySlot = firstTeamPool.filter((p) => idSet.has(p.id));
      if (bySlot.length > 0) {
        return bySlot.slice(0, 11);
      }
    }
  }

  // Otherwise rank by Starter status, minutes played, and 1.0–5.0 star ability rating
  const ranked = [...firstTeamPool].sort((a, b) => {
    const aStarter = a.status === 'Starter' ? 1 : 0;
    const bStarter = b.status === 'Starter' ? 1 : 0;
    if (bStarter !== aStarter) return bStarter - aStarter;
    const aMin = Number.isFinite(a.minutes) ? a.minutes : 0;
    const bMin = Number.isFinite(b.minutes) ? b.minutes : 0;
    if (bMin !== aMin) return bMin - aMin;
    const aStars = Number.isFinite(a.ability) ? a.ability : 0;
    const bStars = Number.isFinite(b.ability) ? b.ability : 0;
    if (bStars !== aStars) return bStars - aStars;
    return a.name.localeCompare(b.name);
  });

  if (ranked.length <= 11) {
    return ranked;
  }

  const top11 = ranked.slice(0, 11);
  const hasGk = top11.some(
    (p) => classifyPositionGroup(p.position, { wingersAsForward: true }) === 'GK',
  );
  if (!hasGk) {
    const bestGk = ranked.find(
      (p) => classifyPositionGroup(p.position, { wingersAsForward: true }) === 'GK',
    );
    if (bestGk) {
      return [bestGk, ...top11.slice(0, 10)];
    }
  }
  return top11;
}

/**
 * Builds the position-group (`GK`, `DEF`, `MID`, `FWD`) comparison matrix against
 * `divisionBenchmarks.byPositionGroup` using only visible 1–20 attributes and weekly wages.
 */
export function buildDivisionComparison(
  players: readonly PlayerRecord[],
  divisionBenchmarks: DivisionBenchmarks | null | undefined,
  scope: LeagueComparisonScope,
  options?: {
    startingXiIds?: ReadonlySet<string> | readonly string[] | null;
    maxAttributesPerGroup?: number;
  },
): DivisionComparisonReport | null {
  if (!divisionBenchmarks?.byPositionGroup) return null;

  const cohort = selectCohortPlayers(players, scope, options?.startingXiIds);
  const maxAttrs = options?.maxAttributesPerGroup ?? MAX_ATTRIBUTES_PER_GROUP;

  const grouped: Record<PositionGroup, PlayerRecord[]> = {
    GK: [],
    DEF: [],
    MID: [],
    FWD: [],
  };

  for (const player of cohort) {
    const grp = classifyPositionGroup(player.position, { wingersAsForward: true });
    grouped[grp].push(player);
  }

  const groups: PositionGroupComparison[] = POSITION_GROUP_ORDER.map((group) => {
    const bench = divisionBenchmarks.byPositionGroup[group];
    const groupPlayers = grouped[group];

    const validWages = groupPlayers
      .map((p) => resolveClubWeeklyWageShare(p))
      .filter((w): w is number => typeof w === 'number' && Number.isFinite(w) && w >= 0);
    const clubMedianWeeklyWage = computeMedian(validWages);
    const divisionMedianWeeklyWage =
      bench && typeof bench.medianWeeklyWage === 'number' && bench.medianWeeklyWage > 0
        ? bench.medianWeeklyWage
        : null;
    const wageDelta =
      clubMedianWeeklyWage !== null && divisionMedianWeeklyWage !== null
        ? Math.round(clubMedianWeeklyWage - divisionMedianWeeklyWage)
        : null;

    const medianAttrs = bench?.medianAttributes ?? {};
    const orderedKeys: PlayerAttributeKey[] = [];

    // 1. Preferred keys for this position group that exist in division benchmarks
    for (const key of PREFERRED_GROUP_ATTRIBUTES[group]) {
      const val = medianAttrs[key];
      if (typeof val === 'number' && Number.isFinite(val) && val >= 1 && val <= 20) {
        orderedKeys.push(key);
      }
    }
    // 2. Any additional visible FM27 attributes present in division benchmarks
    for (const rawKey of Object.keys(medianAttrs)) {
      if (!isKnownAttributeKey(rawKey)) continue;
      if (orderedKeys.includes(rawKey)) continue;
      const val = medianAttrs[rawKey];
      if (typeof val === 'number' && Number.isFinite(val) && val >= 1 && val <= 20) {
        orderedKeys.push(rawKey);
      }
    }

    const selectedKeys = orderedKeys.slice(0, maxAttrs);

    const attributes: AttributeComparisonRow[] = selectedKeys.map((key) => {
      const divMed = Number(medianAttrs[key].toFixed(1));
      const playerVals = groupPlayers
        .map((p) => readPlayerAttribute(p, key))
        .filter((v): v is number => v !== null);
      const clubAvg =
        playerVals.length > 0
          ? Number((playerVals.reduce((sum, v) => sum + v, 0) / playerVals.length).toFixed(1))
          : null;
      const delta = clubAvg !== null ? Number((clubAvg - divMed).toFixed(1)) : null;
      return {
        key,
        label: FM27_ATTRIBUTE_LABELS[key],
        clubAvg,
        divisionMedian: divMed,
        delta,
        clubSampleSize: playerVals.length,
      };
    });

    return {
      group,
      title: POSITION_GROUP_TITLES[group],
      clubSampleSize: groupPlayers.length,
      divisionSampleSize:
        bench && typeof bench.sampleSize === 'number' && bench.sampleSize >= 0
          ? bench.sampleSize
          : 0,
      clubMedianWeeklyWage: clubMedianWeeklyWage !== null ? Math.round(clubMedianWeeklyWage) : null,
      divisionMedianWeeklyWage:
        divisionMedianWeeklyWage !== null ? Math.round(divisionMedianWeeklyWage) : null,
      wageDelta,
      attributes,
    };
  });

  return {
    competitionName: divisionBenchmarks.competitionName,
    scope,
    clubCount: divisionBenchmarks.clubCount,
    cohortSize: cohort.length,
    groups,
  };
}

/**
 * Resolves promotion, playoff, or relegation zone for a table position when
 * `competitionRules` supplies those counts.
 */
export function resolveStandingsZone(
  position: number,
  totalTeams: number,
  rules?: CompetitionRegistrationRules | null,
): StandingsZone {
  if (!rules || !Number.isFinite(position) || position <= 0) return 'none';
  const promo =
    typeof rules.promotionPlaces === 'number' && rules.promotionPlaces > 0
      ? rules.promotionPlaces
      : 0;
  const playoff =
    typeof rules.playoffPlaces === 'number' && rules.playoffPlaces > 0 ? rules.playoffPlaces : 0;
  const releg =
    typeof rules.relegationPlaces === 'number' && rules.relegationPlaces > 0
      ? rules.relegationPlaces
      : 0;

  if (promo > 0 && position <= promo) {
    return 'promotion';
  }
  if (playoff > 0 && position > promo && position <= promo + playoff) {
    return 'playoff';
  }
  if (releg > 0 && totalTeams > 0 && position > totalTeams - releg) {
    return 'relegation';
  }
  return 'none';
}

function clubNamesMatch(a: string, b: string): boolean {
  const normA = a.trim().toLowerCase();
  const normB = b.trim().toLowerCase();
  if (!normA || !normB) return false;
  return normA === normB;
}

/**
 * Finds the matching `DivisionClubSummary` for a standing row by UID first, then club name.
 */
export function findDivisionClubSummary(
  row: Pick<NormalizedStandingRow, 'clubUid' | 'clubName'>,
  divisionBenchmarks?: DivisionBenchmarks | null,
): DivisionClubSummary | null {
  const summaries = divisionBenchmarks?.clubSummaries;
  if (!Array.isArray(summaries) || summaries.length === 0) return null;
  const rowUid = normalizeClubUid(row.clubUid);
  if (rowUid !== null) {
    const byUid = summaries.find((s) => normalizeClubUid(s.clubUid) === rowUid);
    if (byUid) return byUid;
  }
  const byName = summaries.find((s) => clubNamesMatch(s.clubName, row.clubName));
  return byName ?? null;
}

/**
 * Normalizes `leagueStanding.rows` (or falls back to `leagueStanding.top5`) with
 * PPG, managed-club flag, next-opponent flag, competition zone classification,
 * and optional per-club reputation, squad value, weekly wages, and average age.
 */
export function normalizeStandingRows(options: {
  leagueStanding: DecodedFmSavePayload['leagueStanding'] | null | undefined;
  divisionBenchmarks?: DivisionBenchmarks | null;
  managedClubName?: string | null;
  managedClubUid?: number | null;
  nextOpponentName?: string | null;
  competitionRules?: CompetitionRegistrationRules | null;
}): NormalizedStandingsResult {
  const {
    leagueStanding,
    divisionBenchmarks,
    managedClubName,
    managedClubUid,
    nextOpponentName,
    competitionRules,
  } = options;
  if (!leagueStanding) {
    return { rows: [], isFallbackTop5: false, totalTeams: 0 };
  }

  const resolvedNextOpponent =
    nextOpponentName?.trim() || leagueStanding.nextOpponentStanding?.clubName?.trim() || null;

  const validManagedClubUid = normalizeClubUid(managedClubUid);
  const isManaged = (rowUid: number | null, rowClub: string): boolean => {
    const validRowUid = normalizeClubUid(rowUid);
    if (validManagedClubUid !== null && validRowUid !== null) {
      return validManagedClubUid === validRowUid;
    }
    return Boolean(managedClubName && clubNamesMatch(rowClub, managedClubName));
  };

  const isOpponent = (rowClub: string, managed: boolean): boolean => {
    if (managed || !resolvedNextOpponent) return false;
    return clubNamesMatch(rowClub, resolvedNextOpponent);
  };

  const finOrNull = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;

  const attachClubMeta = (clubUid: number | null, clubName: string) => {
    const summary = findDivisionClubSummary({ clubUid, clubName }, divisionBenchmarks);
    const rosterCount = summary?.roster?.length ?? 0;
    return {
      reputation: finOrNull(summary?.reputation),
      squadValue: finOrNull(summary?.squadValue),
      weeklyWageBill: finOrNull(summary?.weeklyWageBill),
      avgAge: finOrNull(summary?.avgAge),
      rosterCount,
      hasRivalDrilldown: rosterCount > 0,
    };
  };

  const rawRows: LeagueTableRow[] = Array.isArray(leagueStanding.rows) ? leagueStanding.rows : [];
  if (rawRows.length > 0) {
    const totalTeams = Math.max(leagueStanding.totalTeams || 0, rawRows.length);
    const rows: NormalizedStandingRow[] = rawRows.map((row) => {
      const managed = isManaged(row.clubUid, row.clubName);
      const played = Number.isFinite(row.played) ? row.played : 0;
      const points = Number.isFinite(row.points) ? row.points : 0;
      return {
        position: row.position,
        clubUid: row.clubUid,
        clubName: row.clubName,
        played,
        won: row.won,
        drawn: row.drawn,
        lost: row.lost,
        goalsFor: row.goalsFor,
        goalsAgainst: row.goalsAgainst,
        goalDifference: row.goalDifference,
        points,
        ppg: played > 0 ? points / played : 0,
        form: Array.isArray(row.form) ? row.form.slice(-5) : [],
        isManagedClub: managed,
        isNextOpponent: isOpponent(row.clubName, managed),
        zone: resolveStandingsZone(row.position, totalTeams, competitionRules),
        ...attachClubMeta(row.clubUid, row.clubName),
      };
    });
    return { rows, isFallbackTop5: false, totalTeams };
  }

  const top5 = Array.isArray(leagueStanding.top5) ? leagueStanding.top5 : [];
  if (top5.length > 0) {
    const totalTeams = Math.max(leagueStanding.totalTeams || 0, top5.length);
    const rows: NormalizedStandingRow[] = top5.map((row) => {
      const managed = isManaged(null, row.club);
      const played = Number.isFinite(row.played) ? row.played : 0;
      const points = Number.isFinite(row.pts) ? row.pts : 0;
      return {
        position: row.pos,
        clubUid: null,
        clubName: row.club,
        played,
        won: null,
        drawn: null,
        lost: null,
        goalsFor: null,
        goalsAgainst: null,
        goalDifference: row.gd,
        points,
        ppg: played > 0 ? points / played : 0,
        form: [],
        isManagedClub: managed,
        isNextOpponent: isOpponent(row.club, managed),
        zone: resolveStandingsZone(row.pos, totalTeams, competitionRules),
        ...attachClubMeta(null, row.club),
      };
    });
    return { rows, isFallbackTop5: true, totalTeams };
  }

  return { rows: [], isFallbackTop5: false, totalTeams: leagueStanding.totalTeams || 0 };
}

/**
 * Builds a Tactical Analyst handoff prompt for scouting a specific division rival
 * using strictly visible club metrics, contract expiry dates, wages, and 1–20 attributes.
 */
export function buildRivalClubAnalystPrompt(options: {
  managedClubName: string;
  rival: DivisionClubSummary;
  standing?: NormalizedStandingRow | null;
  currencySymbol?: CurrencySymbol;
}): string {
  const {
    managedClubName,
    rival,
    standing = null,
    currencySymbol = DEFAULT_CURRENCY_SYMBOL,
  } = options;
  const parts: string[] = [`Scout division rival ${rival.clubName} for ${managedClubName}`];
  const metaBits: string[] = [];
  if (standing) {
    metaBits.push(`#${standing.position} (${standing.points} pts, ${standing.played} GP)`);
  }
  if (typeof rival.reputation === 'number') {
    metaBits.push(`Rep ${rival.reputation.toLocaleString()}`);
  }
  if (typeof rival.squadValue === 'number' && rival.squadValue > 0) {
    metaBits.push(`Squad Value ${formatClubMoney(rival.squadValue, currencySymbol)}`);
  }
  if (typeof rival.weeklyWageBill === 'number' && rival.weeklyWageBill > 0) {
    metaBits.push(`Wages ${formatWeeklyWage(rival.weeklyWageBill, currencySymbol)}`);
  }
  if (typeof rival.avgAge === 'number') {
    metaBits.push(`Avg Age ${rival.avgAge.toFixed(1)}`);
  }
  if (metaBits.length > 0) {
    parts.push(`(${metaBits.join(' · ')})`);
  }
  const keyPlayers = rival.roster
    .slice(0, 6)
    .map((p) => {
      const attrTxt = p.keyAttributes.map((a) => `${a.label} ${a.value}`).join('/');
      const wageTxt =
        typeof p.wagePw === 'number' && p.wagePw > 0
          ? formatWeeklyWage(p.wagePw, currencySymbol)
          : '';
      const expTxt = p.contractEnd ? `exp ${formatDisplayDate(p.contractEnd)}` : '';
      return `${p.name} (${p.position}${p.age ? `, ${p.age}y` : ''}${wageTxt ? `, ${wageTxt}` : ''}${expTxt ? `, ${expTxt}` : ''}${attrTxt ? `, ${attrTxt}` : ''})`;
    })
    .join('; ');
  if (keyPlayers) {
    parts.push(`Key visible squad players: ${keyPlayers}.`);
  }
  parts.push(
    'Highlight their tactical threats, weaknesses to exploit, and any realistic transfer or expiring-contract targets worth monitoring.',
  );
  return parts.join(' ');
}

/**
 * Builds a concise Analyst handoff prompt summarizing league standing and
 * squad-vs-division benchmark gaps (using strictly visible attributes and wages).
 */
export function buildLeagueReportAnalystPrompt(options: {
  clubName: string;
  report: DivisionComparisonReport | null;
  leagueStanding: DecodedFmSavePayload['leagueStanding'] | null | undefined;
  currencySymbol?: CurrencySymbol;
}): string {
  const { clubName, report, leagueStanding, currencySymbol = DEFAULT_CURRENCY_SYMBOL } = options;
  const lines: string[] = [];
  const compName =
    leagueStanding?.competitionName || report?.competitionName || 'our domestic league';

  if (leagueStanding) {
    const gdStr =
      leagueStanding.goalDiff > 0 ? `+${leagueStanding.goalDiff}` : `${leagueStanding.goalDiff}`;
    lines.push(
      `Review ${clubName}'s League Report in ${compName}: currently #${leagueStanding.position} of ${leagueStanding.totalTeams} (${leagueStanding.played} GP, ${leagueStanding.won}W-${leagueStanding.drawn}D-${leagueStanding.lost}L, ${leagueStanding.points} pts, GD ${gdStr}).`,
    );
    if (leagueStanding.homeSplit && leagueStanding.awaySplit) {
      const h = leagueStanding.homeSplit;
      const a = leagueStanding.awaySplit;
      lines.push(
        `Splits: Home ${h.played}GP ${h.won}W-${h.drawn}D-${h.lost}L (${h.points} pts) | Away ${a.played}GP ${a.won}W-${a.drawn}D-${a.lost}L (${a.points} pts).`,
      );
    }
  } else {
    lines.push(`Review ${clubName}'s squad benchmarks against ${compName}.`);
  }

  if (report) {
    const scopeLabel = report.scope === 'startingXI' ? 'Starting XI' : 'First Team';
    const gapBullets: string[] = [];
    for (const grp of report.groups) {
      const negAttrs = grp.attributes
        .filter((a) => a.delta !== null && a.delta < 0)
        .map(
          (a) =>
            `${a.label} ${a.clubAvg?.toFixed(1)} vs ${a.divisionMedian.toFixed(1)} (${a.delta?.toFixed(1)})`,
        );
      const wageSummary =
        grp.clubMedianWeeklyWage !== null && grp.divisionMedianWeeklyWage !== null
          ? `wage ${formatWeeklyWage(grp.clubMedianWeeklyWage, currencySymbol)} vs ${formatWeeklyWage(grp.divisionMedianWeeklyWage, currencySymbol)}`
          : null;
      if (negAttrs.length > 0 || wageSummary) {
        gapBullets.push(
          `${grp.group} (n=${grp.clubSampleSize}): ${[...negAttrs, wageSummary].filter(Boolean).join(', ')}`,
        );
      }
    }
    if (gapBullets.length > 0) {
      lines.push(`${scopeLabel} vs division medians: ${gapBullets.join(' | ')}.`);
    }
  }

  lines.push(
    'Identify our biggest position-group gaps vs the division, suggest tactical adjustments for the upcoming match, and prioritize transfer targets to close the weakest areas.',
  );

  return lines.join(' ');
}
