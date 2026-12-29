/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure fixture-filtering and opponent-resolution helpers for the inline
 * League Standings match-evidence drilldown tray.
 * Strictly read-only with zero raw CA/PA or hidden attributes.
 */

import type { DivisionFixture, LeagueTableRow } from '../types/fmSave';
import { normalizeClubUid } from './clubKey';
import { doesDateRangeSpanYears, formatShortChartDate } from './dateFormat';
import { MISSING_VALUE } from './displayValue';

export type MatchEvidenceFilter = 'all' | 'won' | 'drawn' | 'lost' | 'goalsFor' | 'goalsAgainst';
export type MatchEvidenceStatFilter = Exclude<MatchEvidenceFilter, 'all'>;
export type MatchEvidenceResult = 'W' | 'D' | 'L';
export type MatchEvidenceVenue = 'H' | 'A';

export interface ClubMatchEvidenceRow {
  readonly key: string;
  readonly dateIso: string | null;
  readonly dateLabel: string;
  readonly venue: MatchEvidenceVenue;
  readonly opponentClubUid: number;
  readonly opponentName: string;
  readonly homeGoals: number;
  readonly awayGoals: number;
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  readonly scoreline: string;
  readonly result: MatchEvidenceResult;
}

export interface ClubMatchEvidenceSummary {
  readonly allMatches: readonly ClubMatchEvidenceRow[];
  readonly matchCounts: Readonly<Record<MatchEvidenceFilter, number>>;
  readonly totalGoalsFor: number;
  readonly totalGoalsAgainst: number;
}

export type PlayedDivisionFixture = DivisionFixture & {
  readonly homeGoals: number;
  readonly awayGoals: number;
};

/**
 * Returns true when a division fixture has been played with valid finite scores
 * between two distinct positive club UIDs.
 */
export function isPlayedDivisionFixture(fx: DivisionFixture): fx is PlayedDivisionFixture {
  return (
    fx.played &&
    typeof fx.homeGoals === 'number' &&
    Number.isFinite(fx.homeGoals) &&
    typeof fx.awayGoals === 'number' &&
    Number.isFinite(fx.awayGoals) &&
    normalizeClubUid(fx.homeClubUid) !== null &&
    normalizeClubUid(fx.awayClubUid) !== null &&
    fx.homeClubUid !== fx.awayClubUid
  );
}

/**
 * Formats an optional fixture `dateIso` into a compact display label (`14 Dec`
 * or `14 Dec '26` when the season spans calendar years), returning
 * `MISSING_VALUE` when missing or empty.
 */
function formatFixtureDateLabel(dateIso: string | null, includeYear: boolean): string {
  const trimmed = typeof dateIso === 'string' ? dateIso.trim() : '';
  if (!trimmed) return MISSING_VALUE;
  const formatted = formatShortChartDate(trimmed, includeYear);
  return formatted || MISSING_VALUE;
}

/**
 * Resolves all played domestic league fixtures for `clubUid` from
 * `leagueStanding.fixtures`, resolves opponent names from `leagueStanding.rows`
 * by `clubUid`, sorts reverse-chronologically by `dateIso` (undated last), and
 * computes counts for all six drilldown filter modes.
 */
export function buildClubMatchEvidence(params: {
  clubUid: number;
  fixtures: readonly DivisionFixture[] | null | undefined;
  rows: readonly Pick<LeagueTableRow, 'clubUid' | 'clubName'>[];
}): ClubMatchEvidenceSummary {
  const normalizedTargetUid = normalizeClubUid(params.clubUid);
  const emptyCounts: Record<MatchEvidenceFilter, number> = {
    all: 0,
    won: 0,
    drawn: 0,
    lost: 0,
    goalsFor: 0,
    goalsAgainst: 0,
  };

  if (normalizedTargetUid === null || !params.fixtures || params.fixtures.length === 0) {
    return {
      allMatches: [],
      matchCounts: emptyCounts,
      totalGoalsFor: 0,
      totalGoalsAgainst: 0,
    };
  }

  const clubNameByUid = new Map<number, string>();
  for (let i = 0; i < params.rows.length; i += 1) {
    const row = params.rows[i];
    const uid = normalizeClubUid(row.clubUid);
    const trimmedName = typeof row.clubName === 'string' ? row.clubName.trim() : '';
    if (uid !== null && trimmedName) {
      clubNameByUid.set(uid, trimmedName);
    }
  }

  const clubFixtures: PlayedDivisionFixture[] = [];
  const rawDates: string[] = [];
  for (let i = 0; i < params.fixtures.length; i += 1) {
    const fx = params.fixtures[i];
    if (!isPlayedDivisionFixture(fx)) continue;
    if (fx.homeClubUid !== normalizedTargetUid && fx.awayClubUid !== normalizedTargetUid) {
      continue;
    }
    clubFixtures.push(fx);
    if (typeof fx.dateIso === 'string' && fx.dateIso.trim()) {
      rawDates.push(fx.dateIso.trim());
    }
  }

  if (clubFixtures.length === 0) {
    return {
      allMatches: [],
      matchCounts: emptyCounts,
      totalGoalsFor: 0,
      totalGoalsAgainst: 0,
    };
  }

  const includeYear = doesDateRangeSpanYears(rawDates);

  const sorted = [...clubFixtures].sort((a, b) => {
    const dateA = typeof a.dateIso === 'string' ? a.dateIso.trim() : '';
    const dateB = typeof b.dateIso === 'string' ? b.dateIso.trim() : '';
    if (dateA && dateB && dateA !== dateB) {
      return dateB.localeCompare(dateA);
    }
    if (dateA && !dateB) return -1;
    if (!dateA && dateB) return 1;
    if (a.homeClubUid !== b.homeClubUid) return a.homeClubUid - b.homeClubUid;
    return a.awayClubUid - b.awayClubUid;
  });

  let won = 0;
  let drawn = 0;
  let lost = 0;
  let goalsForMatches = 0;
  let goalsAgainstMatches = 0;
  let totalGoalsFor = 0;
  let totalGoalsAgainst = 0;

  const allMatches: ClubMatchEvidenceRow[] = sorted.map((fx, idx) => {
    const isHome = fx.homeClubUid === normalizedTargetUid;
    const opponentClubUid = isHome ? fx.awayClubUid : fx.homeClubUid;
    const goalsFor = isHome ? fx.homeGoals : fx.awayGoals;
    const goalsAgainst = isHome ? fx.awayGoals : fx.homeGoals;
    const result: MatchEvidenceResult =
      goalsFor > goalsAgainst ? 'W' : goalsFor < goalsAgainst ? 'L' : 'D';

    if (result === 'W') won += 1;
    else if (result === 'D') drawn += 1;
    else lost += 1;

    if (goalsFor >= 1) goalsForMatches += 1;
    if (goalsAgainst >= 1) goalsAgainstMatches += 1;
    totalGoalsFor += goalsFor;
    totalGoalsAgainst += goalsAgainst;

    const normalizedDate =
      typeof fx.dateIso === 'string' && fx.dateIso.trim() ? fx.dateIso.trim() : null;
    const opponentName = clubNameByUid.get(opponentClubUid) ?? `Club #${opponentClubUid}`;

    return {
      key: `${normalizedDate ?? 'undated'}-${fx.homeClubUid}-${fx.awayClubUid}-${fx.homeGoals}-${fx.awayGoals}-${idx}`,
      dateIso: normalizedDate,
      dateLabel: formatFixtureDateLabel(normalizedDate, includeYear),
      venue: isHome ? 'H' : 'A',
      opponentClubUid,
      opponentName,
      homeGoals: fx.homeGoals,
      awayGoals: fx.awayGoals,
      goalsFor,
      goalsAgainst,
      scoreline: `${fx.homeGoals}\u2013${fx.awayGoals}`,
      result,
    };
  });

  return {
    allMatches,
    matchCounts: {
      all: allMatches.length,
      won,
      drawn,
      lost,
      goalsFor: goalsForMatches,
      goalsAgainst: goalsAgainstMatches,
    },
    totalGoalsFor,
    totalGoalsAgainst,
  };
}

/**
 * Filters a club's resolved played fixtures by the selected standings stat mode.
 */
export function filterClubMatchEvidence(
  matches: readonly ClubMatchEvidenceRow[],
  filter: MatchEvidenceFilter,
): readonly ClubMatchEvidenceRow[] {
  if (filter === 'all') return matches;
  if (filter === 'won') return matches.filter((m) => m.result === 'W');
  if (filter === 'drawn') return matches.filter((m) => m.result === 'D');
  if (filter === 'lost') return matches.filter((m) => m.result === 'L');
  if (filter === 'goalsFor') return matches.filter((m) => m.goalsFor >= 1);
  return matches.filter((m) => m.goalsAgainst >= 1);
}
