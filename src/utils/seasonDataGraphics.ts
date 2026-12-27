/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure Season Data Graphics selector (R799): computes four FM27-Season-Recap-KR
 * v7.1.2 datasets strictly from active-season competitive MatchLogEntry[] and
 * DecodedFmSavePayload['leagueStanding']['rows'] (zero raw CA/PA values).
 */

import type { MatchLogEntry } from '../types/fm27';
import type { LeagueTableRow } from '../types/fmSave';
import { normalizeClubUid } from './clubKey';
import { parseFmDate } from './fmDate';
import { computeMedian, formatDisplayDate } from './formatting';
import {
  classifyMatchEntryBucket,
  filterMatchesForActiveSeason,
  parseScorePair,
  sortMatchesChronologically,
} from './matchScopeHelpers';

export interface GoalMarginPoint {
  id: string;
  matchNumber: number;
  date: string;
  opponent: string;
  competition: string;
  venue: 'H' | 'A';
  score: string;
  result: 'W' | 'D' | 'L';
  goalsFor: number;
  goalsAgainst: number;
  margin: number;
  points: number;
}

export interface MonthlyPointsBar {
  monthKey: string;
  label: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  ppg: number;
  goalsFor: number;
  goalsAgainst: number;
}

export interface RollingPpgPoint {
  id: string;
  matchNumber: number;
  date: string;
  opponent: string;
  score: string;
  rollingPpg: number;
  windowPoints: number;
}

export interface AttackDefenceClubPoint {
  id: string;
  clubName: string;
  clubUid: number | null;
  position: number;
  played: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
  isManagedClub: boolean;
}

export interface SeasonDataGraphics {
  clubName: string;
  competitiveCount: number;
  goalMargins: GoalMarginPoint[];
  maxAbsMargin: number;
  monthlyPoints: MonthlyPointsBar[];
  rollingPpg: RollingPpgPoint[];
  rollingWindowSize: number;
  rollingPeakPpg: number | null;
  rollingLowPpg: number | null;
  leagueAvgPpg: number | null;
  leagueLeaderPpg: number | null;
  leagueLeaderName: string | null;
  attackDefenceScatter: AttackDefenceClubPoint[];
  medianGoalsFor: number | null;
  medianGoalsAgainst: number | null;
}

export interface SeasonDataGraphicsInput {
  clubName: string;
  saveDate: string;
  matches: ReadonlyArray<MatchLogEntry>;
  leagueRows?: ReadonlyArray<LeagueTableRow> | null;
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const ROLLING_WINDOW_SIZE = 6;

function normalizeClubName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function resolveResultPoints(result: 'W' | 'D' | 'L'): number {
  if (result === 'W') return 3;
  if (result === 'D') return 1;
  return 0;
}

export function buildSeasonDataGraphics(input: SeasonDataGraphicsInput): SeasonDataGraphics {
  const clubName = input.clubName || 'Your Club';
  const activeSeasonMatches = filterMatchesForActiveSeason(input.matches, input.saveDate);
  const competitive = sortMatchesChronologically(
    activeSeasonMatches.filter(
      (m) => classifyMatchEntryBucket(m, activeSeasonMatches) !== 'friendly',
    ),
  );

  const goalMargins: GoalMarginPoint[] = [];
  let maxAbsMargin = 1;

  for (let i = 0; i < competitive.length; i += 1) {
    const m = competitive[i];
    const parsed = parseScorePair(m.score);
    const goalsFor = parsed ? parsed[0] : m.result === 'W' ? 1 : 0;
    const goalsAgainst = parsed ? parsed[1] : m.result === 'L' ? 1 : 0;
    const margin = goalsFor - goalsAgainst;
    if (Math.abs(margin) > maxAbsMargin) {
      maxAbsMargin = Math.abs(margin);
    }
    goalMargins.push({
      id: m.id || `match-${i + 1}`,
      matchNumber: i + 1,
      date: formatDisplayDate(m.date),
      opponent: m.opponent,
      competition: m.competition,
      venue: m.venue,
      score: m.score || `${goalsFor}-${goalsAgainst}`,
      result: m.result,
      goalsFor,
      goalsAgainst,
      margin,
      points: resolveResultPoints(m.result),
    });
  }

  // Monthly Points Bars grouped by calendar month
  const monthMap = new Map<string, MonthlyPointsBar>();
  for (const pt of goalMargins) {
    const dt = parseFmDate(pt.date, { allowBareYear: false });
    const monthKey = dt
      ? `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
      : 'unknown';
    const label = dt
      ? `${MONTH_SHORT[dt.getUTCMonth()]} '${String(dt.getUTCFullYear()).slice(-2)}`
      : 'Undated';
    let bucket = monthMap.get(monthKey);
    if (!bucket) {
      bucket = {
        monthKey,
        label,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        points: 0,
        ppg: 0,
        goalsFor: 0,
        goalsAgainst: 0,
      };
      monthMap.set(monthKey, bucket);
    }
    bucket.played += 1;
    if (pt.result === 'W') bucket.wins += 1;
    else if (pt.result === 'D') bucket.draws += 1;
    else bucket.losses += 1;
    bucket.points += pt.points;
    bucket.goalsFor += pt.goalsFor;
    bucket.goalsAgainst += pt.goalsAgainst;
    bucket.ppg = Number((bucket.points / bucket.played).toFixed(2));
  }
  const monthlyPoints = [...monthMap.values()].sort((a, b) => a.monthKey.localeCompare(b.monthKey));

  // 6-Match Rolling PPG Wave
  const rollingPpg: RollingPpgPoint[] = [];
  if (goalMargins.length >= ROLLING_WINDOW_SIZE) {
    let windowSum = 0;
    for (let i = 0; i < goalMargins.length; i += 1) {
      windowSum += goalMargins[i].points;
      if (i >= ROLLING_WINDOW_SIZE) {
        windowSum -= goalMargins[i - ROLLING_WINDOW_SIZE].points;
      }
      if (i >= ROLLING_WINDOW_SIZE - 1) {
        const pt = goalMargins[i];
        rollingPpg.push({
          id: pt.id,
          matchNumber: pt.matchNumber,
          date: pt.date,
          opponent: pt.opponent,
          score: pt.score,
          windowPoints: windowSum,
          rollingPpg: Number((windowSum / ROLLING_WINDOW_SIZE).toFixed(2)),
        });
      }
    }
  }
  const rollingPeakPpg =
    rollingPpg.length > 0 ? Math.max(...rollingPpg.map((p) => p.rollingPpg)) : null;
  const rollingLowPpg =
    rollingPpg.length > 0 ? Math.min(...rollingPpg.map((p) => p.rollingPpg)) : null;

  // League benchmarks & Attack vs Defence Scatter from leagueStanding.rows
  const rawRows = Array.isArray(input.leagueRows) ? input.leagueRows : [];
  const validRows = rawRows.filter(
    (r) =>
      Number.isFinite(r.played) &&
      r.played > 0 &&
      Number.isFinite(r.points) &&
      Number.isFinite(r.goalsFor) &&
      Number.isFinite(r.goalsAgainst),
  );

  let leagueAvgPpg: number | null = null;
  let leagueLeaderPpg: number | null = null;
  let leagueLeaderName: string | null = null;

  if (validRows.length > 0) {
    const ppgList = validRows.map((r) => ({
      name: r.clubName,
      ppg: r.points / r.played,
    }));
    const avg = ppgList.reduce((sum, r) => sum + r.ppg, 0) / ppgList.length;
    leagueAvgPpg = Number(avg.toFixed(2));
    const leader = [...ppgList].sort((a, b) => b.ppg - a.ppg)[0];
    if (leader) {
      leagueLeaderPpg = Number(leader.ppg.toFixed(2));
      leagueLeaderName = leader.name;
    }
  }

  const normalizedTarget = normalizeClubName(clubName);
  const seenScatterIds = new Set<string>();
  const attackDefenceScatter: AttackDefenceClubPoint[] = validRows.map((r, idx) => {
    const validUid = normalizeClubUid(r.clubUid);
    const candidateId = validUid !== null ? `club-${validUid}` : `row-${idx}`;
    const id = seenScatterIds.has(candidateId) ? `row-${idx}` : candidateId;
    seenScatterIds.add(id);
    return {
      id,
      clubName: r.clubName,
      clubUid: r.clubUid,
      position: r.position,
      played: r.played,
      goalsFor: r.goalsFor,
      goalsAgainst: r.goalsAgainst,
      points: r.points,
      isManagedClub: normalizeClubName(r.clubName) === normalizedTarget,
    };
  });

  const rawMedGf =
    attackDefenceScatter.length > 0
      ? computeMedian(attackDefenceScatter.map((c) => c.goalsFor))
      : null;
  const rawMedGa =
    attackDefenceScatter.length > 0
      ? computeMedian(attackDefenceScatter.map((c) => c.goalsAgainst))
      : null;
  const medianGoalsFor = rawMedGf !== null ? Number(rawMedGf.toFixed(1)) : null;
  const medianGoalsAgainst = rawMedGa !== null ? Number(rawMedGa.toFixed(1)) : null;

  return {
    clubName,
    competitiveCount: goalMargins.length,
    goalMargins,
    maxAbsMargin,
    monthlyPoints,
    rollingPpg,
    rollingWindowSize: ROLLING_WINDOW_SIZE,
    rollingPeakPpg,
    rollingLowPpg,
    leagueAvgPpg,
    leagueLeaderPpg,
    leagueLeaderName,
    attackDefenceScatter,
    medianGoalsFor,
    medianGoalsAgainst,
  };
}
