/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure shared selectors for R113: Pressing & Position-Played Insights (fmsave 0.16.0).
 * Consumed identically by Squad Analytics, Play vs Instructions, Player Detail, and the AI Analyst.
 * Strict zero fake data, zero raw CA/PA, zero invented defaults.
 */

import type { PlayerRecord } from '../types/fm27';
import type { PlayerMatchRating } from '../types/fmSave';
import { MISSING_VALUE } from './displayValue';
import { isGoalkeeperPlayer } from './goalkeeperHelpers';
import { isActiveClubPlayer } from './loanSemantics';

export interface PressingLeaderRow {
  playerId: string;
  name: string;
  position: string;
  minutes: number;
  pressuresAttempted: number;
  pressuresCompleted: number | null;
  pressuresPer90: number;
  pressureSuccessPct: number | null;
  workRate: number;
}

export interface SquadPressingLeaderboard {
  rows: PressingLeaderRow[];
  totalPlayersWithData: number;
  teamAvgPressuresPer90: number | null;
  teamAvgSuccessPct: number | null;
  topPresser: PressingLeaderRow | null;
  headline: string;
}

export interface RecentMatchPositionBreakdown {
  position: string;
  count: number;
}

export interface RecentMatchPositionsSummary {
  totalWithPosition: number;
  breakdown: RecentMatchPositionBreakdown[];
  label: string | null;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

/**
 * Ranks active outfield squad players (including active incoming loans) by real
 * fmsave 0.16.0 pressing intensity (`pressuresPer90`).
 * Excludes goalkeepers, trialists, and anyone without decoded pressing counts.
 */
export function buildSquadPressingLeaderboard(
  players: PlayerRecord[],
  maxRows = 10,
): SquadPressingLeaderboard {
  const candidates: PressingLeaderRow[] = [];

  for (const p of players) {
    if (!isActiveClubPlayer(p)) continue;
    if (isGoalkeeperPlayer(p)) continue;
    const attempted = p.pressuresAttempted;
    const per90 = p.pressuresPer90;
    if (
      typeof attempted !== 'number' ||
      !Number.isFinite(attempted) ||
      attempted <= 0 ||
      typeof per90 !== 'number' ||
      !Number.isFinite(per90) ||
      per90 <= 0
    ) {
      continue;
    }
    const completed =
      typeof p.pressuresCompleted === 'number' && Number.isFinite(p.pressuresCompleted)
        ? p.pressuresCompleted
        : null;
    const successPct =
      typeof p.pressureSuccessPct === 'number' && Number.isFinite(p.pressureSuccessPct)
        ? Math.round(p.pressureSuccessPct)
        : completed !== null && attempted > 0
          ? Math.round((completed / attempted) * 100)
          : null;

    candidates.push({
      playerId: p.id,
      name: p.name,
      position: p.position || MISSING_VALUE,
      minutes: typeof p.minutes === 'number' && Number.isFinite(p.minutes) ? p.minutes : 0,
      pressuresAttempted: attempted,
      pressuresCompleted: completed,
      pressuresPer90: round1(per90),
      pressureSuccessPct: successPct,
      workRate: p.attributes?.workRate ?? 0,
    });
  }

  if (candidates.length === 0) {
    return {
      rows: [],
      totalPlayersWithData: 0,
      teamAvgPressuresPer90: null,
      teamAvgSuccessPct: null,
      topPresser: null,
      headline:
        'No decoded pressing data yet — play competitive matches on FM27 and re-import your .fm save.',
    };
  }

  // Prefer players with at least 90 minutes for fair per-90 rankings when enough exist
  const qualified = candidates.filter((c) => c.minutes >= 90);
  const pool = qualified.length >= 3 ? qualified : candidates;

  pool.sort(
    (a, b) =>
      b.pressuresPer90 - a.pressuresPer90 ||
      (b.pressureSuccessPct ?? -1) - (a.pressureSuccessPct ?? -1) ||
      b.pressuresAttempted - a.pressuresAttempted ||
      a.name.localeCompare(b.name),
  );

  const minuteWeightedPool = pool.filter((r) => r.minutes > 0);
  const totalMinutes = minuteWeightedPool.reduce((sum, r) => sum + r.minutes, 0);
  const totalAttempted = minuteWeightedPool.reduce((sum, r) => sum + r.pressuresAttempted, 0);
  const teamAvgPressuresPer90 =
    totalMinutes > 0
      ? round1((totalAttempted * 90) / totalMinutes)
      : round1(pool.reduce((sum, r) => sum + r.pressuresPer90, 0) / pool.length);
  const avgPlayerCount = totalMinutes > 0 ? minuteWeightedPool.length : pool.length;
  const avgPlayerLabel = avgPlayerCount === 1 ? '1 player' : `${avgPlayerCount} players`;

  let completedSum = 0;
  let attemptedWithCompleted = 0;
  for (const r of pool) {
    if (r.pressuresCompleted !== null) {
      completedSum += r.pressuresCompleted;
      attemptedWithCompleted += r.pressuresAttempted;
    }
  }
  const teamAvgSuccessPct =
    attemptedWithCompleted > 0 ? Math.round((completedSum / attemptedWithCompleted) * 100) : null;

  const rows = pool.slice(0, Math.max(1, maxRows));
  const topPresser = rows[0] ?? null;
  const topPct =
    topPresser?.pressureSuccessPct !== null && topPresser?.pressureSuccessPct !== undefined
      ? ` (${topPresser.pressureSuccessPct}% won)`
      : '';
  const avgPctText = teamAvgSuccessPct !== null ? `, ${teamAvgSuccessPct}% won` : '';
  const headline = topPresser
    ? `${topPresser.name} leads the press at ${topPresser.pressuresPer90.toFixed(1)}/90${topPct} · Outfield avg ${teamAvgPressuresPer90.toFixed(1)}/90${avgPctText} across ${avgPlayerLabel}.`
    : `Outfield pressing average ${teamAvgPressuresPer90.toFixed(1)}/90 across ${avgPlayerLabel}.`;

  return {
    rows,
    totalPlayersWithData: pool.length,
    teamAvgPressuresPer90,
    teamAvgSuccessPct,
    topPresser,
    headline,
  };
}

/**
 * Compact 1-line pressing leaders block for live AI Analyst context (exact same selector as UI).
 */
export function formatSquadPressingForAnalyst(
  leaderboard: SquadPressingLeaderboard,
): string | null {
  if (leaderboard.rows.length === 0 || leaderboard.teamAvgPressuresPer90 === null) {
    return null;
  }
  const avgPct =
    leaderboard.teamAvgSuccessPct !== null ? `, ${leaderboard.teamAvgSuccessPct}% won` : '';
  const topLines = leaderboard.rows
    .slice(0, 5)
    .map((r, idx) => {
      const pct = r.pressureSuccessPct !== null ? ` (${r.pressureSuccessPct}%)` : '';
      return `${idx + 1}. ${r.name} (${r.position}) ${r.pressuresPer90.toFixed(1)}/90${pct}`;
    })
    .join('; ');
  return `PRESSING LEADERS (${leaderboard.totalPlayersWithData} outfielders · avg ${leaderboard.teamAvgPressuresPer90.toFixed(1)}/90${avgPct}): ${topLines}`;
}

/**
 * Summarises real decoded FM27 per-match positions from `player.last5Ratings[].position`.
 * Returns `label: null` when the save build did not name outfield positions (never invents labels).
 */
export function summarizeRecentMatchPositions(
  ratings: PlayerMatchRating[] | null | undefined,
): RecentMatchPositionsSummary {
  if (!Array.isArray(ratings) || ratings.length === 0) {
    return { totalWithPosition: 0, breakdown: [], label: null };
  }
  const counts = new Map<string, number>();
  let total = 0;
  for (const r of ratings) {
    const pos = typeof r.position === 'string' ? r.position.trim().toUpperCase() : '';
    if (!pos || pos === 'UNKNOWN') continue;
    counts.set(pos, (counts.get(pos) ?? 0) + 1);
    total += 1;
  }
  if (total === 0) {
    return { totalWithPosition: 0, breakdown: [], label: null };
  }
  const breakdown: RecentMatchPositionBreakdown[] = [...counts.entries()]
    .map(([position, count]) => ({ position, count }))
    .sort((a, b) => b.count - a.count || a.position.localeCompare(b.position));
  const summaryParts = breakdown.map((b) =>
    b.count > 1 ? `${b.position} ×${b.count}` : b.position,
  );
  return {
    totalWithPosition: total,
    breakdown,
    label: `Played recently: ${summaryParts.join(', ')}`,
  };
}
