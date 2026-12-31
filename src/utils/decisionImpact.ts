/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { MatchLogEntry } from '../types/fm27';
import type { LeagueTableRow } from '../types/fmSave';
import type { CompactPlayerSnapshot, SaveHistoryPoint } from '../services/saveCache';
import { formatDisplayDate } from './dateFormat';
import { parseFmDate } from './fmDate';
import {
  classifyMatchCompetitionBucket,
  normalizeMatchFormation,
  normalizeOpponentName,
  parseScoreGoals,
  sortMatchesChronologically,
} from './matchScopeHelpers';

export const DECISION_WINDOW_SIZES = [3, 5, 8] as const;
export type DecisionWindowSize = (typeof DECISION_WINDOW_SIZES)[number];
export const DEFAULT_DECISION_WINDOW_SIZE: DecisionWindowSize = 5;

export const OPPONENT_RANK_SKEW_THRESHOLD = 2.0;
export const VENUE_SKEW_HOME_DELTA_THRESHOLD = 2;

export type DecisionPivotSource = 'snapshot' | 'match_log' | 'manual';
export type DecisionPivotKind =
  'formation_shift' | 'tactic_shift' | 'squad_change' | 'manual_match';

export interface DecisionPivot {
  id: string;
  date: string;
  timestamp: number;
  source: DecisionPivotSource;
  kind: DecisionPivotKind;
  label: string;
  shortLabel: string;
  beforeContext: string | null;
  afterContext: string | null;
  matchId?: string;
  arrivalsCount?: number;
  departuresCount?: number;
}

export interface DecisionWindowMetrics {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  ppg: number | null;
  goalsFor: number;
  goalsAgainst: number;
  xgMatchCount: number;
  xgForPerMatch: number | null;
  xgAgainstPerMatch: number | null;
  xgDiffPerMatch: number | null;
  homeCount: number;
  awayCount: number;
  avgOpponentRank: number | null;
  matchedOpponentCount: number;
  dominantFormation: string | null;
}

export interface DecisionImpactDeltas {
  ppgDelta: number | null;
  winsDelta: number;
  drawsDelta: number;
  lossesDelta: number;
  goalsForDelta: number;
  goalsAgainstDelta: number;
  xgForPerMatchDelta: number | null;
  xgAgainstPerMatchDelta: number | null;
  xgDiffPerMatchDelta: number | null;
}

export type ScheduleFairnessTone = 'positive' | 'warning' | 'neutral';

export interface ScheduleFairnessReport {
  avgOpponentRankBefore: number | null;
  avgOpponentRankAfter: number | null;
  opponentRankGap: number | null;
  isScheduleSkewed: boolean;
  scheduleLabel: string;
  scheduleTone: ScheduleFairnessTone;
  beforeHome: number;
  beforeAway: number;
  afterHome: number;
  afterAway: number;
  homeDelta: number;
  isVenueSkewed: boolean;
  overlappingPivots: DecisionPivot[];
}

export type SampleWarningLevel = 'insufficient' | 'small_sample' | 'caution' | 'ok';

export interface DecisionImpactAnalysis {
  pivot: DecisionPivot;
  requestedWindow: DecisionWindowSize;
  effectiveWindow: number;
  availableBefore: number;
  availableAfter: number;
  isClamped: boolean;
  sampleWarningLevel: SampleWarningLevel;
  before: DecisionWindowMetrics;
  after: DecisionWindowMetrics;
  deltas: DecisionImpactDeltas;
  fairness: ScheduleFairnessReport;
  beforeMatches: MatchLogEntry[];
  afterMatches: MatchLogEntry[];
}

function parseTimestamp(dateStr?: string | null): number | null {
  const parsed = parseFmDate(dateStr, { allowBareYear: false });
  return parsed ? parsed.getTime() : null;
}

function normalizeLabel(value?: string | null): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeClubKey(name?: string | null): string {
  return (name ?? '').trim().toLowerCase();
}

function filterPermanentPlayers(
  players: readonly CompactPlayerSnapshot[],
): CompactPlayerSnapshot[] {
  return players.filter((p) => !p.onTrial);
}

/**
 * Filters a match log down to dated domestic league fixtures ordered chronologically
 * (oldest -> newest) using `classifyMatchCompetitionBucket` and `sortMatchesChronologically`.
 */
export function filterAndSortLeagueMatches(matches: readonly MatchLogEntry[]): MatchLogEntry[] {
  const datedLeague = matches.filter(
    (m) =>
      classifyMatchCompetitionBucket(m.competition) === 'league' && parseTimestamp(m.date) !== null,
  );
  return sortMatchesChronologically(datedLeague);
}

/**
 * Auto-detects dated managerial decision pivots from:
 * 1. Consecutive same-club `SaveHistoryPoint` snapshots whenever `tacticFormation`,
 *    `tacticMentality`, `tacticName`, or permanent squad arrivals/departures change.
 * 2. Consecutive chronological league `MatchLogEntry` records whenever `formation` changes.
 *
 * Returns pivots sorted newest-first with deterministic tie-breaking.
 */
export function detectDecisionPivots(
  snapshots: readonly SaveHistoryPoint[],
  matches: readonly MatchLogEntry[],
  activeClubName?: string | null,
): DecisionPivot[] {
  const pivots: DecisionPivot[] = [];
  const seenFormationKeys = new Set<string>();

  // 1. Consecutive SaveHistoryPoint tactical & squad pivots
  const normalizedActiveClub = normalizeClubKey(activeClubName);
  const datedSnapshots = snapshots
    .map((snap, index) => ({
      snap,
      index,
      timestamp: parseTimestamp(snap.inGameDate),
      clubKey: normalizeClubKey(snap.clubName),
    }))
    .filter((item): item is typeof item & { timestamp: number } => item.timestamp !== null);

  const matchingClubSnapshots =
    normalizedActiveClub.length > 0
      ? datedSnapshots.filter((item) => item.clubKey === normalizedActiveClub)
      : datedSnapshots;
  const scopedSnapshots =
    matchingClubSnapshots.length >= 2 ? matchingClubSnapshots : datedSnapshots;

  const sortedSnapshots = [...scopedSnapshots].sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
    const capDiff = a.snap.capturedAt.localeCompare(b.snap.capturedAt);
    if (capDiff !== 0) return capDiff;
    return a.index - b.index;
  });

  for (let i = 1; i < sortedSnapshots.length; i += 1) {
    const prevEntry = sortedSnapshots[i - 1];
    const currEntry = sortedSnapshots[i];
    if (prevEntry.clubKey !== currEntry.clubKey) continue;
    if (prevEntry.timestamp === currEntry.timestamp) continue;

    const prev = prevEntry.snap;
    const curr = currEntry.snap;

    const prevFormation = normalizeMatchFormation(prev.tacticFormation) || null;
    const currFormation = normalizeMatchFormation(curr.tacticFormation) || null;
    const prevMentality = normalizeLabel(prev.tacticMentality);
    const currMentality = normalizeLabel(curr.tacticMentality);
    const prevTacticName = normalizeLabel(prev.tacticName);
    const currTacticName = normalizeLabel(curr.tacticName);

    const formationChanged = Boolean(
      prevFormation && currFormation && prevFormation !== currFormation,
    );
    const mentalityChanged = Boolean(
      prevMentality && currMentality && prevMentality !== currMentality,
    );
    const tacticNameChanged = Boolean(
      prevTacticName && currTacticName && prevTacticName !== currTacticName,
    );

    if (formationChanged || mentalityChanged || tacticNameChanged) {
      let label: string;
      let shortLabel: string;
      let kind: DecisionPivotKind = 'tactic_shift';
      let beforeContext: string | null = prevFormation ?? prevTacticName ?? prevMentality;
      let afterContext: string | null = currFormation ?? currTacticName ?? currMentality;

      if (formationChanged && prevFormation && currFormation) {
        kind = 'formation_shift';
        label = `Formation Shift: ${prevFormation} → ${currFormation}`;
        shortLabel = `${prevFormation} → ${currFormation}`;
        beforeContext = prevFormation;
        afterContext = currFormation;
        seenFormationKeys.add(`${currEntry.timestamp}|${prevFormation}|${currFormation}`);
      } else if (mentalityChanged && prevMentality && currMentality) {
        label = `Mentality Shift: ${prevMentality} → ${currMentality}`;
        shortLabel = `${prevMentality} → ${currMentality}`;
        beforeContext = prevMentality;
        afterContext = currMentality;
      } else {
        label = `Tactic Shift: ${prevTacticName ?? 'Previous'} → ${currTacticName ?? 'Updated'}`;
        shortLabel = `${prevTacticName ?? 'Previous'} → ${currTacticName ?? 'Updated'}`;
      }

      pivots.push({
        id: `snap-tactic-${curr.cacheKey}`,
        date: curr.inGameDate,
        timestamp: currEntry.timestamp,
        source: 'snapshot',
        kind,
        label,
        shortLabel,
        beforeContext,
        afterContext,
      });
    }

    const prevPlayers = filterPermanentPlayers(prev.players);
    const currPlayers = filterPermanentPlayers(curr.players);
    if (prevPlayers.length > 0 && currPlayers.length > 0) {
      const prevUids = new Set(prevPlayers.map((p) => p.uid));
      const currUids = new Set(currPlayers.map((p) => p.uid));
      const arrivals = currPlayers.filter((p) => !prevUids.has(p.uid));
      const departures = prevPlayers.filter((p) => !currUids.has(p.uid));

      if (arrivals.length > 0 || departures.length > 0) {
        const parts: string[] = [];
        if (arrivals.length > 0) {
          parts.push(
            arrivals.length === 1
              ? `1 squad arrival (${arrivals[0].name})`
              : `${arrivals.length} squad arrivals`,
          );
        }
        if (departures.length > 0) {
          parts.push(
            departures.length === 1
              ? `1 departure (${departures[0].name})`
              : `${departures.length} departures`,
          );
        }
        const summary = parts.join(' & ');
        pivots.push({
          id: `snap-squad-${curr.cacheKey}`,
          date: curr.inGameDate,
          timestamp: currEntry.timestamp,
          source: 'snapshot',
          kind: 'squad_change',
          label: `Squad Change: ${summary}`,
          shortLabel: summary,
          beforeContext: prevFormation,
          afterContext: currFormation,
          arrivalsCount: arrivals.length,
          departuresCount: departures.length,
        });
      }
    }
  }

  // 2. Consecutive league MatchLogEntry formation shifts
  const leagueMatches = filterAndSortLeagueMatches(matches);
  let lastFormation: string | null = null;
  for (const match of leagueMatches) {
    const currFormation = normalizeMatchFormation(match.formation);
    if (!currFormation) continue;
    if (lastFormation && currFormation !== lastFormation) {
      const ts = parseTimestamp(match.date);
      if (ts !== null) {
        const dedupeKey = `${ts}|${lastFormation}|${currFormation}`;
        if (!seenFormationKeys.has(dedupeKey)) {
          seenFormationKeys.add(dedupeKey);
          pivots.push({
            id: `match-formation-${match.id}`,
            date: match.date,
            timestamp: ts,
            source: 'match_log',
            kind: 'formation_shift',
            label: `Formation Shift: ${lastFormation} → ${currFormation}`,
            shortLabel: `${lastFormation} → ${currFormation}`,
            beforeContext: lastFormation,
            afterContext: currFormation,
            matchId: match.id,
          });
        }
      }
    }
    lastFormation = currFormation;
  }

  // Sort newest-first; tactical/formation shifts precede squad changes on identical dates
  const kindOrder: Record<DecisionPivotKind, number> = {
    formation_shift: 0,
    tactic_shift: 1,
    squad_change: 2,
    manual_match: 3,
  };

  return pivots.sort((a, b) => {
    if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
    if (kindOrder[a.kind] !== kindOrder[b.kind]) return kindOrder[a.kind] - kindOrder[b.kind];
    return a.id.localeCompare(b.id);
  });
}

/**
 * Builds selectable manual league-match pivots (newest-first) so single-save users
 * or managers testing a custom date can audit any fixture in the league log.
 */
export function buildManualPivotOptions(leagueMatches: readonly MatchLogEntry[]): DecisionPivot[] {
  const sorted = filterAndSortLeagueMatches(leagueMatches);
  const options: DecisionPivot[] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const match = sorted[i];
    const ts = parseTimestamp(match.date);
    if (ts === null) continue;
    const prevFormation = i > 0 ? normalizeMatchFormation(sorted[i - 1].formation) || null : null;
    const currFormation = normalizeMatchFormation(match.formation) || null;
    const venueTag = match.venue === 'H' ? 'H' : 'A';
    const scoreTag = match.score ? ` (${match.score})` : '';
    options.push({
      id: `manual-match-${match.id}`,
      date: match.date,
      timestamp: ts,
      source: 'manual',
      kind: 'manual_match',
      label: `vs ${match.opponent} (${venueTag})${scoreTag}`,
      shortLabel: `vs ${match.opponent}`,
      beforeContext: prevFormation,
      afterContext: currFormation,
      matchId: match.id,
    });
  }
  return options;
}

function buildOpponentRankMap(
  leagueStandingRows?: readonly LeagueTableRow[] | null,
): Map<string, number> {
  const map = new Map<string, number>();
  if (!leagueStandingRows) return map;
  for (const row of leagueStandingRows) {
    const key = normalizeOpponentName(row.clubName);
    if (!key) continue;
    if (typeof row.position === 'number' && Number.isFinite(row.position) && row.position > 0) {
      map.set(key, row.position);
    }
  }
  return map;
}

function resolveDominantFormation(
  matches: readonly MatchLogEntry[],
  fallback: string | null,
): string | null {
  const counts = new Map<string, number>();
  for (const m of matches) {
    const f = normalizeMatchFormation(m.formation);
    if (!f) continue;
    counts.set(f, (counts.get(f) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [formation, count] of counts.entries()) {
    if (count > bestCount) {
      best = formation;
      bestCount = count;
    }
  }
  return best ?? fallback;
}

function computeWindowMetrics(
  matches: readonly MatchLogEntry[],
  opponentRankMap: Map<string, number>,
  fallbackFormation: string | null,
): DecisionWindowMetrics {
  const played = matches.length;
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let goalsFor = 0;
  let goalsAgainst = 0;
  let xgForSum = 0;
  let xgForCount = 0;
  let xgAgainstSum = 0;
  let xgAgainstCount = 0;
  let xgBothCount = 0;
  let homeCount = 0;
  let awayCount = 0;
  let rankSum = 0;
  let matchedOpponentCount = 0;

  for (const m of matches) {
    if (m.result === 'W') wins += 1;
    else if (m.result === 'D') draws += 1;
    else if (m.result === 'L') losses += 1;

    const [gf, ga] = parseScoreGoals(m.score);
    goalsFor += gf;
    goalsAgainst += ga;

    const hasXgFor = typeof m.xGFor === 'number' && Number.isFinite(m.xGFor);
    const hasXgAgainst = typeof m.xGAgainst === 'number' && Number.isFinite(m.xGAgainst);
    if (hasXgFor) {
      xgForSum += m.xGFor as number;
      xgForCount += 1;
    }
    if (hasXgAgainst) {
      xgAgainstSum += m.xGAgainst as number;
      xgAgainstCount += 1;
    }
    if (hasXgFor && hasXgAgainst) {
      xgBothCount += 1;
    }

    if (m.venue === 'H') homeCount += 1;
    else awayCount += 1;

    const rank = opponentRankMap.get(normalizeOpponentName(m.opponent));
    if (typeof rank === 'number') {
      rankSum += rank;
      matchedOpponentCount += 1;
    }
  }

  const points = wins * 3 + draws;
  const ppg = played > 0 ? points / played : null;
  const xgForPerMatch = xgForCount > 0 ? xgForSum / xgForCount : null;
  const xgAgainstPerMatch = xgAgainstCount > 0 ? xgAgainstSum / xgAgainstCount : null;
  const xgDiffPerMatch =
    xgForPerMatch !== null && xgAgainstPerMatch !== null ? xgForPerMatch - xgAgainstPerMatch : null;
  const avgOpponentRank = matchedOpponentCount > 0 ? rankSum / matchedOpponentCount : null;

  return {
    played,
    wins,
    draws,
    losses,
    points,
    ppg,
    goalsFor,
    goalsAgainst,
    xgMatchCount: xgBothCount,
    xgForPerMatch,
    xgAgainstPerMatch,
    xgDiffPerMatch,
    homeCount,
    awayCount,
    avgOpponentRank,
    matchedOpponentCount,
    dominantFormation: resolveDominantFormation(matches, fallbackFormation),
  };
}

export interface ComputeDecisionImpactInput {
  matches: readonly MatchLogEntry[];
  pivot: DecisionPivot;
  windowSize?: DecisionWindowSize;
  leagueStandingRows?: readonly LeagueTableRow[] | null;
  allPivots?: readonly DecisionPivot[];
}

/**
 * Slices equal `N`-match league windows before and after `pivot` (clamping `N` to the
 * smaller available side), computes before/after PPG, W-D-L, goals, xG/xGA deltas,
 * schedule fairness indicators, overlapping pivots, and small-sample warning level.
 */
export function computeDecisionImpact({
  matches,
  pivot,
  windowSize = DEFAULT_DECISION_WINDOW_SIZE,
  leagueStandingRows,
  allPivots = [],
}: ComputeDecisionImpactInput): DecisionImpactAnalysis {
  const leagueMatches = filterAndSortLeagueMatches(matches);

  let beforePool: MatchLogEntry[];
  let afterPool: MatchLogEntry[];

  const anchoredIndex = pivot.matchId ? leagueMatches.findIndex((m) => m.id === pivot.matchId) : -1;

  if (anchoredIndex >= 0) {
    beforePool = leagueMatches.slice(0, anchoredIndex);
    afterPool = leagueMatches.slice(anchoredIndex);
  } else {
    beforePool = [];
    afterPool = [];
    for (const match of leagueMatches) {
      const ts = parseTimestamp(match.date);
      if (ts === null) continue;
      if (ts < pivot.timestamp) {
        beforePool.push(match);
      } else {
        afterPool.push(match);
      }
    }
  }

  const effectiveWindow = Math.min(windowSize, beforePool.length, afterPool.length);
  const beforeMatches = effectiveWindow > 0 ? beforePool.slice(-effectiveWindow) : [];
  const afterMatches = effectiveWindow > 0 ? afterPool.slice(0, effectiveWindow) : [];

  const opponentRankMap = buildOpponentRankMap(leagueStandingRows);
  const before = computeWindowMetrics(beforeMatches, opponentRankMap, pivot.beforeContext);
  const after = computeWindowMetrics(afterMatches, opponentRankMap, pivot.afterContext);

  const deltas: DecisionImpactDeltas = {
    ppgDelta: before.ppg !== null && after.ppg !== null ? after.ppg - before.ppg : null,
    winsDelta: after.wins - before.wins,
    drawsDelta: after.draws - before.draws,
    lossesDelta: after.losses - before.losses,
    goalsForDelta: after.goalsFor - before.goalsFor,
    goalsAgainstDelta: after.goalsAgainst - before.goalsAgainst,
    xgForPerMatchDelta:
      before.xgForPerMatch !== null && after.xgForPerMatch !== null
        ? after.xgForPerMatch - before.xgForPerMatch
        : null,
    xgAgainstPerMatchDelta:
      before.xgAgainstPerMatch !== null && after.xgAgainstPerMatch !== null
        ? after.xgAgainstPerMatch - before.xgAgainstPerMatch
        : null,
    xgDiffPerMatchDelta:
      before.xgDiffPerMatch !== null && after.xgDiffPerMatch !== null
        ? after.xgDiffPerMatch - before.xgDiffPerMatch
        : null,
  };

  const opponentRankGap =
    before.avgOpponentRank !== null && after.avgOpponentRank !== null
      ? after.avgOpponentRank - before.avgOpponentRank
      : null;
  const isScheduleSkewed =
    opponentRankGap !== null && Math.abs(opponentRankGap) > OPPONENT_RANK_SKEW_THRESHOLD;

  let scheduleLabel = 'Rank Unavailable';
  let scheduleTone: ScheduleFairnessTone = 'neutral';
  if (opponentRankGap !== null) {
    if (!isScheduleSkewed) {
      scheduleLabel = 'Comparable Schedule';
      scheduleTone = 'positive';
    } else if (opponentRankGap > 0) {
      scheduleLabel = 'Easier Schedule After';
      scheduleTone = 'warning';
    } else {
      scheduleLabel = 'Tougher Schedule After';
      scheduleTone = 'warning';
    }
  }

  const homeDelta = after.homeCount - before.homeCount;
  const isVenueSkewed = Math.abs(homeDelta) >= VENUE_SKEW_HOME_DELTA_THRESHOLD;

  let overlappingPivots: DecisionPivot[] = [];
  if (beforeMatches.length > 0 && afterMatches.length > 0 && allPivots.length > 0) {
    const windowStartTs = parseTimestamp(beforeMatches[0].date);
    const windowEndTs = parseTimestamp(afterMatches[afterMatches.length - 1].date);
    if (windowStartTs !== null && windowEndTs !== null) {
      overlappingPivots = allPivots.filter(
        (other) =>
          other.id !== pivot.id &&
          other.timestamp >= windowStartTs &&
          other.timestamp <= windowEndTs,
      );
    }
  }

  let sampleWarningLevel: SampleWarningLevel;
  if (effectiveWindow === 0) {
    sampleWarningLevel = 'insufficient';
  } else if (effectiveWindow < 3) {
    sampleWarningLevel = 'small_sample';
  } else if (effectiveWindow < 5) {
    sampleWarningLevel = 'caution';
  } else {
    sampleWarningLevel = 'ok';
  }

  return {
    pivot,
    requestedWindow: windowSize,
    effectiveWindow,
    availableBefore: beforePool.length,
    availableAfter: afterPool.length,
    isClamped: effectiveWindow < windowSize,
    sampleWarningLevel,
    before,
    after,
    deltas,
    fairness: {
      avgOpponentRankBefore: before.avgOpponentRank,
      avgOpponentRankAfter: after.avgOpponentRank,
      opponentRankGap,
      isScheduleSkewed,
      scheduleLabel,
      scheduleTone,
      beforeHome: before.homeCount,
      beforeAway: before.awayCount,
      afterHome: after.homeCount,
      afterAway: after.awayCount,
      homeDelta,
      isVenueSkewed,
      overlappingPivots,
    },
    beforeMatches,
    afterMatches,
  };
}

/**
 * Formats a concise human-readable summary for overlapping pivots detected inside
 * the active before/after comparison window.
 */
export function formatOverlappingPivotsSummary(
  overlapping: readonly DecisionPivot[],
): string | null {
  if (overlapping.length === 0) return null;
  if (overlapping.length === 1) {
    const only = overlapping[0];
    if (only.kind === 'squad_change') {
      const arrivals = only.arrivalsCount ?? 0;
      const departures = only.departuresCount ?? 0;
      if (arrivals > 0 && departures === 0) {
        return `${arrivals} squad arrival${arrivals === 1 ? '' : 's'} within window`;
      }
      if (departures > 0 && arrivals === 0) {
        return `${departures} squad departure${departures === 1 ? '' : 's'} within window`;
      }
      return `Squad turnover (${arrivals} in / ${departures} out) within window`;
    }
    return `1 overlapping decision within window (${formatDisplayDate(only.date)}: ${only.shortLabel})`;
  }
  return `${overlapping.length} overlapping decisions within window`;
}
