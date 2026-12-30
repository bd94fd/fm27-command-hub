/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure selector and counterfactual standings engine for the Season Recap
 * Turning Points simulator.
 *
 * Strictly read-only and computed exclusively from visible `leagueStanding.rows`
 * and `leagueStanding.fixtures` (zero raw CA/PA, zero hidden attributes, zero
 * storage side effects).
 */

import type { CompetitionRegistrationRules, LeagueTableRow } from '../types/fmSave';
import { normalizeClubUid } from './clubKey';
import { MISSING_VALUE } from './displayValue';
import { resolveStandingsZone, type StandingsZone } from './divisionComparison';
import { formatDisplayDate } from './formatting';
import { isValidPlayedFixture } from './playedFixtureGuard';
import type { SeasonRecapLeagueSnapshot } from './seasonRecapAwards';

export type TurningPointOutcome = 'W' | 'D' | 'L';
export type TurningPointVenue = 'H' | 'A';
export type TurningPointOverrides = Readonly<Record<string, TurningPointOutcome>>;
export type TurningPointsUnavailableReason =
  'fast_sync' | 'no_standings' | 'no_fixtures' | 'club_not_found' | 'no_played_matches';

export interface TurningPointMatch {
  readonly id: string;
  readonly rank: number;
  readonly dateIso: string | null;
  readonly dateLabel: string;
  readonly venue: TurningPointVenue;
  readonly opponentClubUid: number;
  readonly opponentName: string;
  readonly opponentActualPosition: number;
  readonly opponentActualPoints: number;
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  readonly scoreline: string;
  readonly actualOutcome: TurningPointOutcome;
  readonly bestFlipOutcome: TurningPointOutcome;
  readonly maxRankSwing: number;
  readonly maxPointsSwing: number;
  readonly goalMargin: number;
  readonly isSixPointer: boolean;
  readonly impactNote: string;
  readonly impactScore: number;
}

export interface CounterfactualStandingRow {
  readonly clubUid: number | null;
  readonly clubName: string;
  readonly played: number;
  readonly won: number;
  readonly drawn: number;
  readonly lost: number;
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  readonly goalDifference: number;
  readonly points: number;
  readonly actualPosition: number;
  readonly simulatedPosition: number;
  /** Positive means moved up the table (e.g. +1 = 2nd -> 1st). */
  readonly positionDelta: number;
  readonly pointsDelta: number;
  readonly goalDiffDelta: number;
  readonly actualZone: StandingsZone;
  readonly simulatedZone: StandingsZone;
  readonly zoneChanged: boolean;
  readonly isManagedClub: boolean;
  readonly isAffectedOpponent: boolean;
}

export interface CounterfactualSummary {
  readonly actualPosition: number;
  readonly simulatedPosition: number;
  /** Positive means moved up the table (e.g. +1 = 2nd -> 1st). */
  readonly positionDelta: number;
  readonly actualPoints: number;
  readonly simulatedPoints: number;
  readonly pointsDelta: number;
  readonly actualGoalDiff: number;
  readonly simulatedGoalDiff: number;
  readonly goalDiffDelta: number;
  readonly actualZone: StandingsZone;
  readonly simulatedZone: StandingsZone;
  readonly zoneChanged: boolean;
  readonly activeFlipCount: number;
}

export interface CounterfactualStandingsResult {
  readonly rows: readonly CounterfactualStandingRow[];
  readonly neighborRows: readonly CounterfactualStandingRow[];
  readonly neighborWindowLabel: string;
  readonly summary: CounterfactualSummary;
}

export interface SeasonTurningPointsInput {
  readonly clubName: string;
  readonly leagueStanding?: SeasonRecapLeagueSnapshot | null;
  readonly competitionRules?: CompetitionRegistrationRules | null;
  readonly isFastSync?: boolean;
}

export interface SeasonTurningPointsReport {
  readonly available: boolean;
  readonly unavailableReason: TurningPointsUnavailableReason | null;
  readonly competitionName: string;
  readonly totalTeams: number;
  readonly managedClubUid: number | null;
  readonly managedClubName: string;
  readonly playedLeagueMatchesCount: number;
  readonly turningPoints: readonly TurningPointMatch[];
  readonly baselineStandings: CounterfactualStandingsResult | null;
}

interface PlayedClubFixture {
  readonly id: string;
  readonly dateIso: string | null;
  readonly venue: TurningPointVenue;
  readonly opponentClubUid: number;
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  readonly actualOutcome: TurningPointOutcome;
}

interface ClubAdjustment {
  wonDelta: number;
  drawnDelta: number;
  lostDelta: number;
  gfDelta: number;
  gaDelta: number;
  ptsDelta: number;
}

const MAX_TURNING_POINTS = 3;
const NEIGHBOR_WINDOW_SIZE = 6;
const OUTCOME_PRIORITY: Readonly<Record<TurningPointOutcome, number>> = {
  W: 3,
  D: 2,
  L: 1,
};

function outcomePoints(outcome: TurningPointOutcome): number {
  if (outcome === 'W') return 3;
  if (outcome === 'D') return 1;
  return 0;
}

function resolveOutcomeFromGoals(goalsFor: number, goalsAgainst: number): TurningPointOutcome {
  if (goalsFor > goalsAgainst) return 'W';
  if (goalsFor < goalsAgainst) return 'L';
  return 'D';
}

function invertOutcome(outcome: TurningPointOutcome): TurningPointOutcome {
  if (outcome === 'W') return 'L';
  if (outcome === 'L') return 'W';
  return 'D';
}

/**
 * Computes counterfactual `(simGoalsFor, simGoalsAgainst)` for a single fixture
 * from the managed club's perspective.
 *
 * - Flipping L -> W or W -> L swaps the scoreline (e.g. 1-2 -> 2-1, +/-2 GD).
 * - Flipping L -> D or W -> D equalizes at the opponent's/lower score so GD shifts
 *   cleanly by the actual goal margin.
 * - Flipping D -> W or D -> L shifts the deciding side by +1 goal.
 */
function resolveSimulatedScore(
  goalsFor: number,
  goalsAgainst: number,
  actualOutcome: TurningPointOutcome,
  targetOutcome: TurningPointOutcome,
): { simGoalsFor: number; simGoalsAgainst: number } {
  if (targetOutcome === actualOutcome) {
    return { simGoalsFor: goalsFor, simGoalsAgainst: goalsAgainst };
  }
  if (actualOutcome === 'L' && targetOutcome === 'W') {
    return { simGoalsFor: goalsAgainst, simGoalsAgainst: goalsFor };
  }
  if (actualOutcome === 'W' && targetOutcome === 'L') {
    return { simGoalsFor: goalsAgainst, simGoalsAgainst: goalsFor };
  }
  if (actualOutcome === 'L' && targetOutcome === 'D') {
    return { simGoalsFor: goalsAgainst, simGoalsAgainst: goalsAgainst };
  }
  if (actualOutcome === 'W' && targetOutcome === 'D') {
    return { simGoalsFor: goalsAgainst, simGoalsAgainst: goalsAgainst };
  }
  if (actualOutcome === 'D' && targetOutcome === 'W') {
    return { simGoalsFor: goalsFor + 1, simGoalsAgainst: goalsAgainst };
  }
  // actualOutcome === 'D' && targetOutcome === 'L'
  return { simGoalsFor: goalsFor, simGoalsAgainst: goalsAgainst + 1 };
}

function findManagedClubRow(
  rows: readonly LeagueTableRow[],
  clubName: string,
  leagueStanding: SeasonRecapLeagueSnapshot,
): LeagueTableRow | null {
  const normalizedTarget = clubName.trim().toLowerCase();
  if (normalizedTarget) {
    const exactMatch = rows.find((row) => row.clubName.trim().toLowerCase() === normalizedTarget);
    if (exactMatch) return exactMatch;
  }

  const byPosAndPts = rows.filter(
    (row) => row.position === leagueStanding.position && row.points === leagueStanding.points,
  );
  if (byPosAndPts.length === 1) {
    return byPosAndPts[0];
  }

  return null;
}

function getOrCreateAdjustment(map: Map<number, ClubAdjustment>, clubUid: number): ClubAdjustment {
  const existing = map.get(clubUid);
  if (existing) return existing;
  const created: ClubAdjustment = {
    wonDelta: 0,
    drawnDelta: 0,
    lostDelta: 0,
    gfDelta: 0,
    gaDelta: 0,
    ptsDelta: 0,
  };
  map.set(clubUid, created);
  return created;
}

function applyOutcomeDelta(
  adj: ClubAdjustment,
  actualOutcome: TurningPointOutcome,
  targetOutcome: TurningPointOutcome,
  gfDelta: number,
  gaDelta: number,
): void {
  if (actualOutcome === 'W') adj.wonDelta -= 1;
  else if (actualOutcome === 'D') adj.drawnDelta -= 1;
  else adj.lostDelta -= 1;

  if (targetOutcome === 'W') adj.wonDelta += 1;
  else if (targetOutcome === 'D') adj.drawnDelta += 1;
  else adj.lostDelta += 1;

  adj.gfDelta += gfDelta;
  adj.gaDelta += gaDelta;
  adj.ptsDelta += outcomePoints(targetOutcome) - outcomePoints(actualOutcome);
}

function formatFixtureDate(dateIso: string | null): string {
  const trimmed = typeof dateIso === 'string' ? dateIso.trim() : '';
  if (!trimmed) return MISSING_VALUE;
  return formatDisplayDate(trimmed) || MISSING_VALUE;
}

function buildImpactNote(params: {
  opponentActualPosition: number;
  managedActualPosition: number;
  maxPointsSwing: number;
  isSixPointer: boolean;
  goalMargin: number;
}): string {
  const {
    opponentActualPosition,
    managedActualPosition,
    maxPointsSwing,
    isSixPointer,
    goalMargin,
  } = params;
  const swingText = `${maxPointsSwing}-pt swing`;
  if (isSixPointer) {
    if (managedActualPosition <= 2 && opponentActualPosition <= 3) {
      return `Direct title rival (#${opponentActualPosition}) · ${swingText}`;
    }
    return `Direct neighbor (#${opponentActualPosition}) · ${swingText}`;
  }
  if (goalMargin === 0) {
    return `Tight draw vs #${opponentActualPosition} · ${swingText}`;
  }
  if (goalMargin === 1) {
    return `1-goal margin vs #${opponentActualPosition} · ${swingText}`;
  }
  return `vs #${opponentActualPosition} · ${swingText}`;
}

function sliceNeighborRows(
  sortedRows: readonly CounterfactualStandingRow[],
  managedIndex: number,
): { neighborRows: CounterfactualStandingRow[]; neighborWindowLabel: string } {
  const total = sortedRows.length;
  if (total <= NEIGHBOR_WINDOW_SIZE) {
    return {
      neighborRows: [...sortedRows],
      neighborWindowLabel: total > 0 ? `Top ${total}` : 'Table',
    };
  }

  const safeIdx = managedIndex >= 0 ? managedIndex : 0;
  let start = safeIdx - 2;
  if (start < 0) start = 0;
  if (start + NEIGHBOR_WINDOW_SIZE > total) {
    start = total - NEIGHBOR_WINDOW_SIZE;
  }
  const end = start + NEIGHBOR_WINDOW_SIZE;
  const neighborRows = sortedRows.slice(start, end);

  let neighborWindowLabel: string;
  if (start === 0) {
    neighborWindowLabel = `Top ${NEIGHBOR_WINDOW_SIZE}`;
  } else if (end === total) {
    neighborWindowLabel = `Bottom ${NEIGHBOR_WINDOW_SIZE}`;
  } else {
    neighborWindowLabel = `Pos ${start + 1}\u2013${end}`;
  }

  return { neighborRows, neighborWindowLabel };
}

/**
 * Recalculates counterfactual standings by applying any combination of
 * user-selected `W | D | L` overrides across the provided turning-point matches.
 * Preserves negative points deductions, keeps parsed baseline table order when
 * no flips are active, and preserves `actualPosition` order within untouched
 * tied-points tiers while resolving affected tied-points tiers by goal
 * difference, goals scored, `actualPosition`, and club name.
 */
export function recalculateTurningPointsStandings(params: {
  readonly rows: readonly LeagueTableRow[];
  readonly managedClubUid: number;
  readonly matches: readonly Pick<
    TurningPointMatch,
    'id' | 'opponentClubUid' | 'goalsFor' | 'goalsAgainst' | 'actualOutcome'
  >[];
  readonly overrides: TurningPointOverrides;
  readonly competitionRules?: CompetitionRegistrationRules | null;
  readonly totalTeams?: number;
}): CounterfactualStandingsResult {
  const { rows, managedClubUid, matches, overrides, competitionRules = null } = params;
  const effectiveTotalTeams =
    typeof params.totalTeams === 'number' && params.totalTeams > 0
      ? Math.max(params.totalTeams, rows.length)
      : rows.length;

  const adjustments = new Map<number, ClubAdjustment>();
  const affectedOpponents = new Set<number>();
  let activeFlipCount = 0;

  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    const override = overrides[match.id];
    if (!override || override === match.actualOutcome) {
      continue;
    }

    activeFlipCount += 1;
    affectedOpponents.add(match.opponentClubUid);

    const { simGoalsFor, simGoalsAgainst } = resolveSimulatedScore(
      match.goalsFor,
      match.goalsAgainst,
      match.actualOutcome,
      override,
    );
    const managedGfDelta = simGoalsFor - match.goalsFor;
    const managedGaDelta = simGoalsAgainst - match.goalsAgainst;

    const managedAdj = getOrCreateAdjustment(adjustments, managedClubUid);
    applyOutcomeDelta(managedAdj, match.actualOutcome, override, managedGfDelta, managedGaDelta);

    const oppAdj = getOrCreateAdjustment(adjustments, match.opponentClubUid);
    applyOutcomeDelta(
      oppAdj,
      invertOutcome(match.actualOutcome),
      invertOutcome(override),
      managedGaDelta,
      managedGfDelta,
    );
  }

  const normalizedActualRows = [...rows].sort((a, b) => {
    if (a.position !== b.position) return a.position - b.position;
    if (b.points !== a.points) return b.points - a.points;
    if (b.goalDifference !== a.goalDifference) return b.goalDifference - a.goalDifference;
    if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor;
    return a.clubName.localeCompare(b.clubName);
  });

  const unsortedSimulated = normalizedActualRows.map((row, idx) => {
    const uid = normalizeClubUid(row.clubUid);
    const actualPosition = row.position > 0 ? row.position : idx + 1;
    const adj = uid !== null ? adjustments.get(uid) : undefined;

    const won = Math.max(0, row.won + (adj?.wonDelta ?? 0));
    const drawn = Math.max(0, row.drawn + (adj?.drawnDelta ?? 0));
    const lost = Math.max(0, row.lost + (adj?.lostDelta ?? 0));
    const goalsFor = Math.max(0, row.goalsFor + (adj?.gfDelta ?? 0));
    const goalsAgainst = Math.max(0, row.goalsAgainst + (adj?.gaDelta ?? 0));
    const goalDifference = row.goalDifference + ((adj?.gfDelta ?? 0) - (adj?.gaDelta ?? 0));
    const points = row.points + (adj?.ptsDelta ?? 0);

    return {
      clubUid: uid,
      clubName: row.clubName,
      played: row.played,
      won,
      drawn,
      lost,
      goalsFor,
      goalsAgainst,
      goalDifference,
      points,
      actualPosition,
      actualPoints: row.points,
      actualGoalDifference: row.goalDifference,
      pointsDelta: points - row.points,
      goalDiffDelta: goalDifference - row.goalDifference,
      isManagedClub: uid === managedClubUid,
      isAffectedOpponent: uid !== null && affectedOpponents.has(uid),
    };
  });

  if (activeFlipCount > 0) {
    const affectedPointTiers = new Set<number>();
    for (let i = 0; i < unsortedSimulated.length; i += 1) {
      const item = unsortedSimulated[i];
      if (item.pointsDelta !== 0 || item.goalDiffDelta !== 0) {
        affectedPointTiers.add(item.points);
      }
    }

    unsortedSimulated.sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (affectedPointTiers.has(a.points)) {
        if (b.goalDifference !== a.goalDifference) return b.goalDifference - a.goalDifference;
        if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor;
      }
      if (a.actualPosition !== b.actualPosition) return a.actualPosition - b.actualPosition;
      return a.clubName.localeCompare(b.clubName);
    });
  }

  const sortedRows: CounterfactualStandingRow[] = unsortedSimulated.map((item, idx) => {
    const simulatedPosition = idx + 1;
    const actualZone = resolveStandingsZone(
      item.actualPosition,
      effectiveTotalTeams,
      competitionRules,
    );
    const simulatedZone = resolveStandingsZone(
      simulatedPosition,
      effectiveTotalTeams,
      competitionRules,
    );
    return {
      clubUid: item.clubUid,
      clubName: item.clubName,
      played: item.played,
      won: item.won,
      drawn: item.drawn,
      lost: item.lost,
      goalsFor: item.goalsFor,
      goalsAgainst: item.goalsAgainst,
      goalDifference: item.goalDifference,
      points: item.points,
      actualPosition: item.actualPosition,
      simulatedPosition,
      positionDelta: item.actualPosition - simulatedPosition,
      pointsDelta: item.pointsDelta,
      goalDiffDelta: item.goalDiffDelta,
      actualZone,
      simulatedZone,
      zoneChanged: actualZone !== simulatedZone,
      isManagedClub: item.isManagedClub,
      isAffectedOpponent: item.isAffectedOpponent,
    };
  });

  const managedIndex = sortedRows.findIndex((row) => row.isManagedClub);
  const managedRow = managedIndex >= 0 ? sortedRows[managedIndex] : null;
  const { neighborRows, neighborWindowLabel } = sliceNeighborRows(sortedRows, managedIndex);

  const summary: CounterfactualSummary = managedRow
    ? {
        actualPosition: managedRow.actualPosition,
        simulatedPosition: managedRow.simulatedPosition,
        positionDelta: managedRow.positionDelta,
        actualPoints: managedRow.points - managedRow.pointsDelta,
        simulatedPoints: managedRow.points,
        pointsDelta: managedRow.pointsDelta,
        actualGoalDiff: managedRow.goalDifference - managedRow.goalDiffDelta,
        simulatedGoalDiff: managedRow.goalDifference,
        goalDiffDelta: managedRow.goalDiffDelta,
        actualZone: managedRow.actualZone,
        simulatedZone: managedRow.simulatedZone,
        zoneChanged: managedRow.zoneChanged,
        activeFlipCount,
      }
    : {
        actualPosition: 0,
        simulatedPosition: 0,
        positionDelta: 0,
        actualPoints: 0,
        simulatedPoints: 0,
        pointsDelta: 0,
        actualGoalDiff: 0,
        simulatedGoalDiff: 0,
        goalDiffDelta: 0,
        actualZone: 'none',
        simulatedZone: 'none',
        zoneChanged: false,
        activeFlipCount,
      };

  return {
    rows: sortedRows,
    neighborRows,
    neighborWindowLabel,
    summary,
  };
}

/**
 * Selects and deterministically ranks the top 3 played domestic league turning
 * points for the managed club from `leagueStanding.rows` and
 * `leagueStanding.fixtures`.
 */
export function buildSeasonTurningPoints(
  input: SeasonTurningPointsInput,
): SeasonTurningPointsReport {
  const { clubName, leagueStanding, competitionRules = null, isFastSync = false } = input;
  const competitionName = leagueStanding?.competitionName?.trim() || 'League';

  if (isFastSync) {
    return {
      available: false,
      unavailableReason: 'fast_sync',
      competitionName,
      totalTeams: leagueStanding?.totalTeams ?? leagueStanding?.rows?.length ?? 0,
      managedClubUid: null,
      managedClubName: clubName,
      playedLeagueMatchesCount: 0,
      turningPoints: [],
      baselineStandings: null,
    };
  }

  const rows = leagueStanding?.rows;
  if (!leagueStanding || !rows || rows.length < 2) {
    return {
      available: false,
      unavailableReason: 'no_standings',
      competitionName,
      totalTeams: leagueStanding?.totalTeams ?? rows?.length ?? 0,
      managedClubUid: null,
      managedClubName: clubName,
      playedLeagueMatchesCount: 0,
      turningPoints: [],
      baselineStandings: null,
    };
  }

  const fixtures = leagueStanding.fixtures;
  if (!fixtures || fixtures.length === 0) {
    return {
      available: false,
      unavailableReason: 'no_fixtures',
      competitionName,
      totalTeams: leagueStanding.totalTeams ?? rows.length,
      managedClubUid: null,
      managedClubName: clubName,
      playedLeagueMatchesCount: 0,
      turningPoints: [],
      baselineStandings: null,
    };
  }

  const managedRow = findManagedClubRow(rows, clubName, leagueStanding);
  const managedClubUid = managedRow ? normalizeClubUid(managedRow.clubUid) : null;
  if (!managedRow || managedClubUid === null) {
    return {
      available: false,
      unavailableReason: 'club_not_found',
      competitionName,
      totalTeams: leagueStanding.totalTeams ?? rows.length,
      managedClubUid: null,
      managedClubName: clubName,
      playedLeagueMatchesCount: 0,
      turningPoints: [],
      baselineStandings: null,
    };
  }

  const rowByUid = new Map<number, LeagueTableRow>();
  for (let i = 0; i < rows.length; i += 1) {
    const uid = normalizeClubUid(rows[i].clubUid);
    if (uid !== null) {
      rowByUid.set(uid, rows[i]);
    }
  }

  const playedFixtures: PlayedClubFixture[] = [];
  for (let i = 0; i < fixtures.length; i += 1) {
    const fx = fixtures[i];
    if (!isValidPlayedFixture(fx)) continue;
    if (fx.homeClubUid !== managedClubUid && fx.awayClubUid !== managedClubUid) continue;

    const isHome = fx.homeClubUid === managedClubUid;
    const opponentClubUid = isHome ? fx.awayClubUid : fx.homeClubUid;
    if (!rowByUid.has(opponentClubUid)) continue;

    const goalsFor = isHome ? fx.homeGoals : fx.awayGoals;
    const goalsAgainst = isHome ? fx.awayGoals : fx.homeGoals;
    const normalizedDate =
      typeof fx.dateIso === 'string' && fx.dateIso.trim() ? fx.dateIso.trim() : null;

    playedFixtures.push({
      id: `${normalizedDate ?? 'undated'}-${fx.homeClubUid}-${fx.awayClubUid}-${fx.homeGoals}-${fx.awayGoals}-${i}`,
      dateIso: normalizedDate,
      venue: isHome ? 'H' : 'A',
      opponentClubUid,
      goalsFor,
      goalsAgainst,
      actualOutcome: resolveOutcomeFromGoals(goalsFor, goalsAgainst),
    });
  }

  const totalTeams = Math.max(leagueStanding.totalTeams ?? rows.length, rows.length);

  if (playedFixtures.length === 0) {
    return {
      available: false,
      unavailableReason: 'no_played_matches',
      competitionName,
      totalTeams,
      managedClubUid,
      managedClubName: managedRow.clubName,
      playedLeagueMatchesCount: 0,
      turningPoints: [],
      baselineStandings: null,
    };
  }

  const candidateMatches: TurningPointMatch[] = playedFixtures.map((fx) => {
    const oppRow = rowByUid.get(fx.opponentClubUid)!;
    const goalMargin = Math.abs(fx.goalsFor - fx.goalsAgainst);
    const rankGap = Math.abs(managedRow.position - oppRow.position);
    const pointsGap = Math.abs(managedRow.points - oppRow.points);
    const isSixPointer = rankGap <= 3 || pointsGap <= 6;

    const alternatives: TurningPointOutcome[] = (['W', 'D', 'L'] as const).filter(
      (outcome) => outcome !== fx.actualOutcome,
    );

    let bestFlipOutcome: TurningPointOutcome = alternatives[0];
    let bestScore = -Infinity;
    let bestRankSwing = 0;
    let bestRankGain = -Infinity;
    let bestPointsSwing = 0;

    for (let j = 0; j < alternatives.length; j += 1) {
      const candidateOutcome = alternatives[j];
      const sim = recalculateTurningPointsStandings({
        rows,
        managedClubUid,
        matches: [fx],
        overrides: { [fx.id]: candidateOutcome },
        competitionRules,
        totalTeams,
      });

      const rankSwing = Math.abs(sim.summary.positionDelta);
      const rankGain = sim.summary.positionDelta;
      const simulatedOppRow = sim.rows.find((row) => row.clubUid === fx.opponentClubUid);
      const oppRankSwing = simulatedOppRow ? Math.abs(simulatedOppRow.positionDelta) : 0;
      const zoneBonus = sim.summary.zoneChanged ? 60 : 0;
      const managedPtsDelta = Math.abs(
        outcomePoints(candidateOutcome) - outcomePoints(fx.actualOutcome),
      );
      const oppPtsDelta = Math.abs(
        outcomePoints(invertOutcome(candidateOutcome)) -
          outcomePoints(invertOutcome(fx.actualOutcome)),
      );
      const pointsSwing = managedPtsDelta + oppPtsDelta;
      const neighborBonus =
        (isSixPointer ? 30 : Math.max(0, 18 - rankGap * 3)) +
        oppRankSwing * 25 +
        Math.max(0, 12 - pointsGap);
      const marginBonus = Math.max(0, 20 - goalMargin * 6);

      const compositeScore =
        rankSwing * 100 + zoneBonus + pointsSwing * 12 + neighborBonus + marginBonus;

      const isBetter =
        compositeScore > bestScore ||
        (compositeScore === bestScore &&
          (rankGain > bestRankGain ||
            (rankGain === bestRankGain &&
              (pointsSwing > bestPointsSwing ||
                (pointsSwing === bestPointsSwing &&
                  OUTCOME_PRIORITY[candidateOutcome] > OUTCOME_PRIORITY[bestFlipOutcome])))));

      if (isBetter) {
        bestScore = compositeScore;
        bestFlipOutcome = candidateOutcome;
        bestRankSwing = rankSwing;
        bestRankGain = rankGain;
        bestPointsSwing = pointsSwing;
      }
    }

    return {
      id: fx.id,
      rank: 0,
      dateIso: fx.dateIso,
      dateLabel: formatFixtureDate(fx.dateIso),
      venue: fx.venue,
      opponentClubUid: fx.opponentClubUid,
      opponentName: oppRow.clubName,
      opponentActualPosition: oppRow.position,
      opponentActualPoints: oppRow.points,
      goalsFor: fx.goalsFor,
      goalsAgainst: fx.goalsAgainst,
      scoreline: `${fx.goalsFor}-${fx.goalsAgainst}`,
      actualOutcome: fx.actualOutcome,
      bestFlipOutcome,
      maxRankSwing: bestRankSwing,
      maxPointsSwing: bestPointsSwing,
      goalMargin,
      isSixPointer,
      impactNote: buildImpactNote({
        opponentActualPosition: oppRow.position,
        managedActualPosition: managedRow.position,
        maxPointsSwing: bestPointsSwing,
        isSixPointer,
        goalMargin,
      }),
      impactScore: bestScore,
    };
  });

  candidateMatches.sort((a, b) => {
    if (b.impactScore !== a.impactScore) return b.impactScore - a.impactScore;
    if (b.maxRankSwing !== a.maxRankSwing) return b.maxRankSwing - a.maxRankSwing;
    if (b.maxPointsSwing !== a.maxPointsSwing) return b.maxPointsSwing - a.maxPointsSwing;
    if (a.goalMargin !== b.goalMargin) return a.goalMargin - b.goalMargin;
    const dateA = a.dateIso ?? '';
    const dateB = b.dateIso ?? '';
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return a.id.localeCompare(b.id);
  });

  const topMatches: TurningPointMatch[] = candidateMatches
    .slice(0, MAX_TURNING_POINTS)
    .map((match, idx) => ({
      ...match,
      rank: idx + 1,
    }));

  const baselineStandings = recalculateTurningPointsStandings({
    rows,
    managedClubUid,
    matches: topMatches,
    overrides: {},
    competitionRules,
    totalTeams,
  });

  return {
    available: true,
    unavailableReason: null,
    competitionName,
    totalTeams,
    managedClubUid,
    managedClubName: managedRow.clubName,
    playedLeagueMatchesCount: playedFixtures.length,
    turningPoints: topMatches,
    baselineStandings,
  };
}
