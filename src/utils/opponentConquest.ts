/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure Opponent Conquest Dex & Nemesis selector (R800).
 * Derives per-opponent records, home/away conquest flags, active Nemesis,
 * and club-wide unbeaten/winless streaks strictly from decoded MatchLogEntry[]
 * data (zero raw CA/PA, zero parser changes, zero browser storage mutations).
 */

import type { MatchLogEntry } from '../types/fm27';
import { formatDisplayDate } from './dateFormat';
import { parseScoreGoals, sortMatchesChronologically } from './matchScopeHelpers';
import { normalizeNameKey } from './valueGuards';

/** `'unbeaten'` means the managed club has zero wins against this opponent in scope. */
export type OpponentConquestStatus = 'beaten' | 'unbeaten';
export type OpponentConquestFilter = 'all' | 'beaten' | 'unbeaten' | 'away_conquered';
export type OpponentConquestSortKey =
  'opponent' | 'status' | 'homeAway' | 'played' | 'wdl' | 'goalDiff' | 'ppg';

export interface OpponentConquestRow {
  normalizedKey: string;
  opponent: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
  ppg: number;
  status: OpponentConquestStatus;
  homePlayed: number;
  homeWins: number;
  homeConquered: boolean;
  awayPlayed: number;
  awayWins: number;
  awayConquered: boolean;
  lastFacedDate: string | null;
}

export interface OpponentConquestSummary {
  totalMatches: number;
  totalOpponents: number;
  beatenCount: number;
  unbeatenCount: number;
  awayConqueredCount: number;
  nemesis: OpponentConquestRow | null;
  longestUnbeatenStreak: number;
  longestWinlessStreak: number;
  rows: OpponentConquestRow[];
}

export const NEMESIS_MIN_MEETINGS = 2;

/**
 * Normalizes an opponent name for deterministic head-to-head grouping.
 * Collapses whitespace and lowercases so spacing/casing differences merge cleanly.
 */
export function normalizeOpponentName(name?: string | null): string {
  if (typeof name !== 'string') return '';
  return normalizeNameKey(name);
}

/**
 * Returns true when a match belongs to the selected normalized opponent key,
 * or always true when no opponent filter is active.
 */
export function matchesOpponentFilter(
  match: Pick<MatchLogEntry, 'opponent'>,
  normalizedOpponentKey: string | null,
): boolean {
  if (!normalizedOpponentKey) return true;
  return normalizeOpponentName(match.opponent) === normalizedOpponentKey;
}

interface MutableOpponentAccumulator {
  normalizedKey: string;
  opponent: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  homePlayed: number;
  homeWins: number;
  awayPlayed: number;
  awayWins: number;
  lastFacedDate: string | null;
}

/**
 * Builds the complete Opponent Conquest Dex, active Nemesis spotlight, and
 * club-wide unbeaten/winless streak metrics from a list of MatchLogEntry records.
 */
export function buildOpponentConquestSummary(
  matches: ReadonlyArray<MatchLogEntry>,
): OpponentConquestSummary {
  if (!Array.isArray(matches) || matches.length === 0) {
    return {
      totalMatches: 0,
      totalOpponents: 0,
      beatenCount: 0,
      unbeatenCount: 0,
      awayConqueredCount: 0,
      nemesis: null,
      longestUnbeatenStreak: 0,
      longestWinlessStreak: 0,
      rows: [],
    };
  }

  const chronological = sortMatchesChronologically(matches);

  let currentUnbeaten = 0;
  let longestUnbeatenStreak = 0;
  let currentWinless = 0;
  let longestWinlessStreak = 0;

  const byOpponent = new Map<string, MutableOpponentAccumulator>();

  for (const match of chronological) {
    if (match.result === 'W' || match.result === 'D') {
      currentUnbeaten += 1;
      if (currentUnbeaten > longestUnbeatenStreak) {
        longestUnbeatenStreak = currentUnbeaten;
      }
    } else {
      currentUnbeaten = 0;
    }

    if (match.result === 'D' || match.result === 'L') {
      currentWinless += 1;
      if (currentWinless > longestWinlessStreak) {
        longestWinlessStreak = currentWinless;
      }
    } else {
      currentWinless = 0;
    }

    const normalizedKey = normalizeOpponentName(match.opponent);
    if (!normalizedKey) continue;

    const displayName = match.opponent.trim().replace(/\s+/g, ' ');
    const [gf, ga] = parseScoreGoals(match.score);
    const trimmedDate =
      typeof match.date === 'string' && match.date.trim() ? formatDisplayDate(match.date) : null;

    let acc = byOpponent.get(normalizedKey);
    if (!acc) {
      acc = {
        normalizedKey,
        opponent: displayName,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        homePlayed: 0,
        homeWins: 0,
        awayPlayed: 0,
        awayWins: 0,
        lastFacedDate: trimmedDate,
      };
      byOpponent.set(normalizedKey, acc);
    } else {
      acc.opponent = displayName;
      if (trimmedDate) {
        acc.lastFacedDate = trimmedDate;
      }
    }

    acc.played += 1;
    acc.goalsFor += gf;
    acc.goalsAgainst += ga;

    if (match.result === 'W') {
      acc.wins += 1;
    } else if (match.result === 'D') {
      acc.draws += 1;
    } else {
      acc.losses += 1;
    }

    if (match.venue === 'H') {
      acc.homePlayed += 1;
      if (match.result === 'W') {
        acc.homeWins += 1;
      }
    } else {
      acc.awayPlayed += 1;
      if (match.result === 'W') {
        acc.awayWins += 1;
      }
    }
  }

  const rows: OpponentConquestRow[] = Array.from(byOpponent.values()).map((acc) => {
    const points = acc.wins * 3 + acc.draws;
    const ppg = acc.played > 0 ? points / acc.played : 0;
    const goalDiff = acc.goalsFor - acc.goalsAgainst;
    const status: OpponentConquestStatus = acc.wins > 0 ? 'beaten' : 'unbeaten';
    return {
      normalizedKey: acc.normalizedKey,
      opponent: acc.opponent,
      played: acc.played,
      wins: acc.wins,
      draws: acc.draws,
      losses: acc.losses,
      goalsFor: acc.goalsFor,
      goalsAgainst: acc.goalsAgainst,
      goalDiff,
      points,
      ppg,
      status,
      homePlayed: acc.homePlayed,
      homeWins: acc.homeWins,
      homeConquered: acc.homeWins > 0,
      awayPlayed: acc.awayPlayed,
      awayWins: acc.awayWins,
      awayConquered: acc.awayWins > 0,
      lastFacedDate: acc.lastFacedDate,
    };
  });

  // Default order: most meetings played first, then highest PPG, then best GD, then alphabetical.
  rows.sort((a, b) => {
    if (b.played !== a.played) return b.played - a.played;
    if (b.ppg !== a.ppg) return b.ppg - a.ppg;
    if (b.goalDiff !== a.goalDiff) return b.goalDiff - a.goalDiff;
    return a.opponent.localeCompare(b.opponent);
  });

  let beatenCount = 0;
  let unbeatenCount = 0;
  let awayConqueredCount = 0;
  for (const row of rows) {
    if (row.status === 'beaten') {
      beatenCount += 1;
    } else {
      unbeatenCount += 1;
    }
    if (row.awayConquered) {
      awayConqueredCount += 1;
    }
  }

  // Nemesis: opponent with zero wins across 2+ meetings, ranked by most meetings played,
  // then worst goal difference (most negative first), then most losses, then fewest GF, then name.
  const nemesisCandidates = rows.filter(
    (row) => row.wins === 0 && row.played >= NEMESIS_MIN_MEETINGS,
  );
  nemesisCandidates.sort((a, b) => {
    if (b.played !== a.played) return b.played - a.played;
    if (a.goalDiff !== b.goalDiff) return a.goalDiff - b.goalDiff;
    if (b.losses !== a.losses) return b.losses - a.losses;
    if (a.goalsFor !== b.goalsFor) return a.goalsFor - b.goalsFor;
    return a.opponent.localeCompare(b.opponent);
  });

  return {
    totalMatches: chronological.length,
    totalOpponents: rows.length,
    beatenCount,
    unbeatenCount,
    awayConqueredCount,
    nemesis: nemesisCandidates[0] ?? null,
    longestUnbeatenStreak,
    longestWinlessStreak,
    rows,
  };
}

/**
 * Filters opponent conquest rows by conquest status chip.
 */
export function filterOpponentConquestRows(
  rows: ReadonlyArray<OpponentConquestRow>,
  filter: OpponentConquestFilter,
): OpponentConquestRow[] {
  if (filter === 'all') return [...rows];
  if (filter === 'beaten') return rows.filter((row) => row.status === 'beaten');
  if (filter === 'unbeaten') return rows.filter((row) => row.status === 'unbeaten');
  return rows.filter((row) => row.awayConquered);
}

function getHomeAwayConquestRank(row: OpponentConquestRow): number {
  if (row.homeConquered && row.awayConquered) return 3;
  if (row.awayConquered) return 2;
  if (row.homeConquered) return 1;
  return 0;
}

/**
 * Returns a deterministically sorted copy of opponent conquest rows.
 */
export function sortOpponentConquestRows(
  rows: ReadonlyArray<OpponentConquestRow>,
  sortBy: OpponentConquestSortKey,
  sortDir: 'asc' | 'desc',
): OpponentConquestRow[] {
  const dir = sortDir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    let diff = 0;
    if (sortBy === 'opponent') {
      diff = a.opponent.localeCompare(b.opponent);
    } else if (sortBy === 'status') {
      diff = (a.status === 'beaten' ? 1 : 0) - (b.status === 'beaten' ? 1 : 0);
    } else if (sortBy === 'homeAway') {
      diff = getHomeAwayConquestRank(a) - getHomeAwayConquestRank(b);
    } else if (sortBy === 'played') {
      diff = a.played - b.played;
    } else if (sortBy === 'wdl') {
      diff = a.points - b.points || a.wins - b.wins || a.draws - b.draws || b.losses - a.losses;
    } else if (sortBy === 'goalDiff') {
      diff = a.goalDiff - b.goalDiff;
    } else {
      diff = a.ppg - b.ppg;
    }
    if (diff !== 0) return diff * dir;
    if (b.played !== a.played) return b.played - a.played;
    return a.opponent.localeCompare(b.opponent);
  });
}

/**
 * Formats the compact Home / Away venue conquest label for a single opponent row.
 */
export function formatOpponentHomeAwayLabel(row: OpponentConquestRow): string {
  if (row.status === 'unbeaten') {
    return 'H: 0W · A: 0W';
  }
  const homeLabel = row.homeConquered ? 'Conquered' : 'Pending';
  const awayLabel = row.awayConquered ? 'Conquered' : 'Pending';
  return `H: ${homeLabel} · A: ${awayLabel}`;
}
