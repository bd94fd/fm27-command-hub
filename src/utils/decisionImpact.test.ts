/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { MatchLogEntry } from '../types/fm27';
import type { LeagueTableRow } from '../types/fmSave';
import type { CompactPlayerSnapshot, SaveHistoryPoint } from '../services/saveCache';
import {
  buildManualPivotOptions,
  computeDecisionImpact,
  detectDecisionPivots,
  filterAndSortLeagueMatches,
  formatOverlappingPivotsSummary,
  type DecisionPivot,
} from './decisionImpact';

function makeMatch(
  overrides: Partial<MatchLogEntry> & { id: string; date: string },
): MatchLogEntry {
  return {
    eventNumber: 1,
    competition: 'Premier League',
    opponent: 'Chelsea',
    venue: 'H',
    result: 'W',
    score: '2-1',
    formation: '4-3-3 DM Wide',
    xGFor: 1.8,
    xGAgainst: 0.9,
    possession: 55,
    shotsFor: '14 (6)',
    shotsAgainst: '8 (3)',
    cccFor: 2,
    cccAgainst: 1,
    passCompletion: 85,
    goalTimeline: '',
    potm: '',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

function makePlayer(uid: number, name: string, onTrial = false): CompactPlayerSnapshot {
  return {
    uid,
    name,
    position: 'M (C)',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    wagePw: 50000,
    expires: '2028-06-30',
    marketValue: 20_000_000,
    goals: 2,
    assists: 2,
    rating: 7.1,
    onTrial,
  };
}

function makeSnapshot(
  overrides: Partial<SaveHistoryPoint> & { cacheKey: string; inGameDate: string },
): SaveHistoryPoint {
  return {
    saveName: 'Test Save',
    clubName: 'Arsenal',
    capturedAt: '2026-11-01T10:00:00Z',
    tacticFormation: '4-3-3 DM Wide',
    tacticMentality: 'Positive',
    tacticName: 'Control Possession',
    players: [makePlayer(1, 'Bukayo Saka'), makePlayer(2, 'Declan Rice')],
    ...overrides,
  };
}

function makeTableRow(position: number, clubName: string): LeagueTableRow {
  return {
    position,
    clubUid: position * 100,
    clubName,
    played: 15,
    won: 8,
    drawn: 4,
    lost: 3,
    goalsFor: 24,
    goalsAgainst: 14,
    goalDifference: 10,
    points: 28,
    form: ['W', 'D', 'W', 'L', 'W'],
  };
}

describe('decisionImpact utility (R951)', () => {
  test('filterAndSortLeagueMatches excludes cups, friendlies, and undated fixtures and orders chronologically', () => {
    const matches: MatchLogEntry[] = [
      makeMatch({ id: 'm3', date: '2026-11-20', competition: 'Premier League' }),
      makeMatch({ id: 'cup', date: '2026-11-12', competition: 'FA Cup' }),
      makeMatch({ id: 'fr', date: '2026-11-05', competition: 'Club Friendly' }),
      makeMatch({ id: 'undated', date: '--', competition: 'Premier League' }),
      makeMatch({ id: 'm1', date: '2026-11-01', competition: 'Premier League' }),
      makeMatch({ id: 'm2', date: '2026-11-10', competition: 'Premier League' }),
    ];

    const sorted = filterAndSortLeagueMatches(matches);
    assert.deepEqual(
      sorted.map((m) => m.id),
      ['m1', 'm2', 'm3'],
    );
  });

  test('detectDecisionPivots detects snapshot formation, mentality, tactic name, and squad shifts while ignoring trialists and cross-club jumps', () => {
    const snapshots: SaveHistoryPoint[] = [
      makeSnapshot({
        cacheKey: 's1',
        inGameDate: '2026-10-01',
        tacticFormation: '4-3-3 DM Wide',
        tacticMentality: 'Positive',
        tacticName: 'High Press',
        players: [makePlayer(1, 'Saka'), makePlayer(2, 'Rice')],
      }),
      makeSnapshot({
        cacheKey: 's2',
        inGameDate: '2026-11-01',
        tacticFormation: '4-2-3-1 DM AM Wide',
        tacticMentality: 'Positive',
        tacticName: 'High Press',
        players: [
          makePlayer(1, 'Saka'),
          makePlayer(2, 'Rice'),
          makePlayer(3, 'Sesko'),
          makePlayer(99, 'Trialist Kid', true),
        ],
      }),
      makeSnapshot({
        cacheKey: 's3',
        inGameDate: '2026-11-20',
        tacticFormation: '4-2-3-1 DM AM Wide',
        tacticMentality: 'Attacking',
        tacticName: 'High Press',
        players: [makePlayer(1, 'Saka'), makePlayer(3, 'Sesko')],
      }),
      makeSnapshot({
        cacheKey: 's4',
        inGameDate: '2026-12-01',
        tacticFormation: '4-2-3-1 DM AM Wide',
        tacticMentality: 'Attacking',
        tacticName: 'Gegenpress v2',
        players: [makePlayer(1, 'Saka'), makePlayer(3, 'Sesko')],
      }),
      makeSnapshot({
        cacheKey: 'other-club',
        clubName: 'Chelsea',
        inGameDate: '2026-12-10',
        tacticFormation: '3-4-2-1',
        players: [makePlayer(50, 'Palmer')],
      }),
    ];

    const pivots = detectDecisionPivots(snapshots, [], 'Arsenal');
    assert.equal(pivots.length, 5);
    assert.equal(pivots[0].id, 'snap-tactic-s4');
    assert.match(pivots[0].label, /Tactic Shift: High Press → Gegenpress v2/);

    const mentalityPivot = pivots.find((p) => p.id === 'snap-tactic-s3');
    assert.ok(mentalityPivot);
    assert.match(mentalityPivot.label, /Mentality Shift: Positive → Attacking/);

    const departurePivot = pivots.find((p) => p.id === 'snap-squad-s3');
    assert.ok(departurePivot);
    assert.equal(departurePivot.departuresCount, 1);
    assert.equal(departurePivot.arrivalsCount, 0);

    const formationPivot = pivots.find((p) => p.id === 'snap-tactic-s2');
    assert.ok(formationPivot);
    assert.equal(formationPivot.kind, 'formation_shift');
    assert.match(formationPivot.label, /4-3-3 DM Wide → 4-2-3-1 DM AM Wide/);

    const arrivalPivot = pivots.find((p) => p.id === 'snap-squad-s2');
    assert.ok(arrivalPivot);
    assert.equal(arrivalPivot.arrivalsCount, 1);
    assert.match(arrivalPivot.label, /1 squad arrival \(Sesko\)/);
  });

  test('detectDecisionPivots detects match-log formation shifts and deduplicates identical snapshot formation shift on same date', () => {
    const snapshots: SaveHistoryPoint[] = [
      makeSnapshot({ cacheKey: 's1', inGameDate: '2026-10-01', tacticFormation: '4-3-3' }),
      makeSnapshot({ cacheKey: 's2', inGameDate: '2026-11-14', tacticFormation: '4-2-3-1' }),
    ];
    const matches: MatchLogEntry[] = [
      makeMatch({ id: 'm1', date: '2026-11-01', formation: '4-3-3' }),
      makeMatch({ id: 'm2', date: '2026-11-14', formation: '4-2-3-1' }),
      makeMatch({ id: 'm3', date: '2026-11-28', formation: '3-5-2' }),
    ];

    const pivots = detectDecisionPivots(snapshots, matches, 'Arsenal');
    const formationPivots = pivots.filter((p) => p.kind === 'formation_shift');
    assert.equal(formationPivots.length, 2);
    assert.equal(formationPivots[0].id, 'match-formation-m3');
    assert.equal(formationPivots[1].id, 'snap-tactic-s2');
  });

  test('computeDecisionImpact clamps equal-N windows, computes PPG/W-D-L/goals/xG deltas, opponent rank fairness, venue split, and overlapping pivots', () => {
    const standings: LeagueTableRow[] = [
      makeTableRow(2, 'Liverpool'),
      makeTableRow(5, 'Chelsea'),
      makeTableRow(8, 'Aston Villa'),
      makeTableRow(10, 'Fulham'),
      makeTableRow(12, 'Brentford'),
      makeTableRow(14, 'Crystal Palace'),
      makeTableRow(16, 'Everton'),
      makeTableRow(18, 'Wolves'),
    ];

    const matches: MatchLogEntry[] = [
      // Before pivot (4 matches before 2026-11-14)
      makeMatch({
        id: 'b1',
        date: '2026-10-18',
        opponent: 'Liverpool',
        venue: 'A',
        result: 'L',
        score: '1-2',
        xGFor: 1.0,
        xGAgainst: 1.8,
        formation: '4-3-3',
      }),
      makeMatch({
        id: 'b2',
        date: '2026-10-25',
        opponent: 'Chelsea',
        venue: 'H',
        result: 'D',
        score: '1-1',
        xGFor: 1.2,
        xGAgainst: 1.2,
        formation: '4-3-3',
      }),
      makeMatch({
        id: 'b3',
        date: '2026-11-01',
        opponent: 'Aston Villa',
        venue: 'A',
        result: 'L',
        score: '0-2',
        xGFor: 0.8,
        xGAgainst: 1.6,
        formation: '4-3-3',
      }),
      makeMatch({
        id: 'b4',
        date: '2026-11-08',
        opponent: 'Fulham',
        venue: 'H',
        result: 'W',
        score: '2-1',
        xGFor: 1.6,
        xGAgainst: 1.0,
        formation: '4-3-3',
      }),
      // After pivot (3 matches from 2026-11-14 onward)
      makeMatch({
        id: 'a1',
        date: '2026-11-14',
        opponent: 'Brentford',
        venue: 'H',
        result: 'W',
        score: '3-0',
        xGFor: 2.4,
        xGAgainst: 0.6,
        formation: '4-2-3-1',
      }),
      makeMatch({
        id: 'a2',
        date: '2026-11-21',
        opponent: 'Crystal Palace',
        venue: 'H',
        result: 'W',
        score: '2-0',
        xGFor: 2.1,
        xGAgainst: 0.7,
        formation: '4-2-3-1',
      }),
      makeMatch({
        id: 'a3',
        date: '2026-11-28',
        opponent: 'Everton',
        venue: 'H',
        result: 'W',
        score: '4-1',
        xGFor: 2.7,
        xGAgainst: 0.8,
        formation: '4-2-3-1',
      }),
    ];

    const pivot: DecisionPivot = {
      id: 'match-formation-a1',
      date: '2026-11-14',
      timestamp: Date.UTC(2026, 10, 14),
      source: 'match_log',
      kind: 'formation_shift',
      label: 'Formation Shift: 4-3-3 → 4-2-3-1',
      shortLabel: '4-3-3 → 4-2-3-1',
      beforeContext: '4-3-3',
      afterContext: '4-2-3-1',
      matchId: 'a1',
    };

    const overlappingSquadPivot: DecisionPivot = {
      id: 'snap-squad-s2',
      date: '2026-11-18',
      timestamp: Date.UTC(2026, 10, 18),
      source: 'snapshot',
      kind: 'squad_change',
      label: 'Squad Change: 1 squad arrival (Sesko)',
      shortLabel: '1 squad arrival (Sesko)',
      beforeContext: '4-3-3',
      afterContext: '4-2-3-1',
      arrivalsCount: 1,
      departuresCount: 0,
    };

    const analysis = computeDecisionImpact({
      matches,
      pivot,
      windowSize: 5,
      leagueStandingRows: standings,
      allPivots: [pivot, overlappingSquadPivot],
    });

    // Clamped to 3 (smaller side is afterPool with 3 matches)
    assert.equal(analysis.requestedWindow, 5);
    assert.equal(analysis.effectiveWindow, 3);
    assert.equal(analysis.isClamped, true);
    assert.equal(analysis.availableBefore, 4);
    assert.equal(analysis.availableAfter, 3);
    assert.equal(analysis.sampleWarningLevel, 'caution');

    // Before uses last 3 matches: b2 (D 1-1), b3 (L 0-2), b4 (W 2-1) => 4 pts => 1.333 PPG
    assert.equal(analysis.before.wins, 1);
    assert.equal(analysis.before.draws, 1);
    assert.equal(analysis.before.losses, 1);
    assert.equal(analysis.before.goalsFor, 3);
    assert.equal(analysis.before.goalsAgainst, 4);
    assert.ok(Math.abs((analysis.before.ppg ?? 0) - 4 / 3) < 0.001);

    // After uses first 3 matches: a1, a2, a3 => 9 pts => 3.00 PPG
    assert.equal(analysis.after.wins, 3);
    assert.equal(analysis.after.draws, 0);
    assert.equal(analysis.after.losses, 0);
    assert.equal(analysis.after.goalsFor, 9);
    assert.equal(analysis.after.goalsAgainst, 1);
    assert.equal(analysis.after.ppg, 3);

    // Deltas
    assert.ok(Math.abs((analysis.deltas.ppgDelta ?? 0) - 5 / 3) < 0.001);
    assert.equal(analysis.deltas.winsDelta, 2);
    assert.equal(analysis.deltas.lossesDelta, -1);
    assert.equal(analysis.deltas.goalsForDelta, 6);
    assert.equal(analysis.deltas.goalsAgainstDelta, -3);
    assert.ok(
      analysis.deltas.xgDiffPerMatchDelta !== null && analysis.deltas.xgDiffPerMatchDelta > 1.5,
    );

    // Schedule fairness: before ranks (Chelsea 5, Aston Villa 8, Fulham 10) avg 7.67 vs after (12, 14, 16) avg 14.0 => gap +6.33 > 2.0
    assert.equal(analysis.fairness.isScheduleSkewed, true);
    assert.equal(analysis.fairness.scheduleLabel, 'Easier Schedule After');
    assert.equal(analysis.fairness.scheduleTone, 'warning');

    // Venue split: before 2H/1A vs after 3H/0A => homeDelta +1 (not >= 2)
    assert.equal(analysis.fairness.beforeHome, 2);
    assert.equal(analysis.fairness.beforeAway, 1);
    assert.equal(analysis.fairness.afterHome, 3);
    assert.equal(analysis.fairness.afterAway, 0);
    assert.equal(analysis.fairness.isVenueSkewed, false);

    // Overlapping pivot inside window
    assert.equal(analysis.fairness.overlappingPivots.length, 1);
    assert.equal(
      formatOverlappingPivotsSummary(analysis.fairness.overlappingPivots),
      '1 squad arrival within window',
    );
  });

  test('computeDecisionImpact emits small_sample warning when effectiveWindow < 3 and handles missing xG and unmatched opponents gracefully', () => {
    const matches: MatchLogEntry[] = [
      makeMatch({
        id: 'm1',
        date: '2026-10-01',
        opponent: 'Unknown FC',
        venue: 'A',
        result: 'L',
        score: '0-1',
        xGFor: null,
        xGAgainst: null,
      }),
      makeMatch({
        id: 'm2',
        date: '2026-10-08',
        opponent: 'Mystery United',
        venue: 'A',
        result: 'D',
        score: '1-1',
        xGFor: null,
        xGAgainst: null,
      }),
      makeMatch({
        id: 'm3',
        date: '2026-10-15',
        opponent: 'Other Town',
        venue: 'H',
        result: 'W',
        score: '2-0',
        xGFor: null,
        xGAgainst: null,
      }),
      makeMatch({
        id: 'm4',
        date: '2026-10-22',
        opponent: 'City Rovers',
        venue: 'H',
        result: 'W',
        score: '3-1',
        xGFor: null,
        xGAgainst: null,
      }),
    ];

    const manualOptions = buildManualPivotOptions(matches);
    assert.equal(manualOptions.length, 4);
    const pivotM3 = manualOptions.find((o) => o.matchId === 'm3');
    assert.ok(pivotM3);

    const analysis = computeDecisionImpact({
      matches,
      pivot: pivotM3,
      windowSize: 5,
      leagueStandingRows: [makeTableRow(1, 'Arsenal')],
    });

    assert.equal(analysis.effectiveWindow, 2);
    assert.equal(analysis.sampleWarningLevel, 'small_sample');
    assert.equal(analysis.before.xgForPerMatch, null);
    assert.equal(analysis.after.xgForPerMatch, null);
    assert.equal(analysis.deltas.xgDiffPerMatchDelta, null);
    assert.equal(analysis.fairness.avgOpponentRankBefore, null);
    assert.equal(analysis.fairness.avgOpponentRankAfter, null);
    assert.equal(analysis.fairness.scheduleLabel, 'Rank Unavailable');
    assert.equal(analysis.fairness.scheduleTone, 'neutral');
    assert.equal(analysis.fairness.isVenueSkewed, true); // 0H/2A before vs 2H/0A after => +2
  });

  test('computeDecisionImpact flags Comparable Schedule when rank gap <= 2.0 and Tougher Schedule After when gap < -2.0', () => {
    const standings: LeagueTableRow[] = [
      makeTableRow(1, 'Team 1'),
      makeTableRow(2, 'Team 2'),
      makeTableRow(9, 'Team 9'),
      makeTableRow(10, 'Team 10'),
      makeTableRow(11, 'Team 11'),
      makeTableRow(12, 'Team 12'),
    ];
    const comparableMatches: MatchLogEntry[] = [
      makeMatch({ id: 'c1', date: '2026-10-01', opponent: 'Team 9' }),
      makeMatch({ id: 'c2', date: '2026-10-08', opponent: 'Team 10' }),
      makeMatch({ id: 'c3', date: '2026-10-15', opponent: 'Team 11' }),
      makeMatch({ id: 'c4', date: '2026-10-22', opponent: 'Team 12' }),
    ];
    const compPivot = buildManualPivotOptions(comparableMatches).find((p) => p.matchId === 'c3')!;
    const compAnalysis = computeDecisionImpact({
      matches: comparableMatches,
      pivot: compPivot,
      windowSize: 3,
      leagueStandingRows: standings,
    });
    assert.equal(compAnalysis.fairness.isScheduleSkewed, false);
    assert.equal(compAnalysis.fairness.scheduleLabel, 'Comparable Schedule');
    assert.equal(compAnalysis.fairness.scheduleTone, 'positive');

    const tougherMatches: MatchLogEntry[] = [
      makeMatch({ id: 't1', date: '2026-10-01', opponent: 'Team 11' }),
      makeMatch({ id: 't2', date: '2026-10-08', opponent: 'Team 12' }),
      makeMatch({ id: 't3', date: '2026-10-15', opponent: 'Team 1' }),
      makeMatch({ id: 't4', date: '2026-10-22', opponent: 'Team 2' }),
    ];
    const toughPivot = buildManualPivotOptions(tougherMatches).find((p) => p.matchId === 't3')!;
    const toughAnalysis = computeDecisionImpact({
      matches: tougherMatches,
      pivot: toughPivot,
      windowSize: 3,
      leagueStandingRows: standings,
    });
    assert.equal(toughAnalysis.fairness.isScheduleSkewed, true);
    assert.equal(toughAnalysis.fairness.scheduleLabel, 'Tougher Schedule After');
    assert.equal(toughAnalysis.fairness.scheduleTone, 'warning');
  });

  test('computeDecisionImpact returns insufficient warning when no matches exist on one side of pivot', () => {
    const matches: MatchLogEntry[] = [
      makeMatch({ id: 'm1', date: '2026-10-01' }),
      makeMatch({ id: 'm2', date: '2026-10-08' }),
    ];
    const firstMatchPivot = buildManualPivotOptions(matches).find((p) => p.matchId === 'm1')!;
    const analysis = computeDecisionImpact({ matches, pivot: firstMatchPivot });
    assert.equal(analysis.effectiveWindow, 0);
    assert.equal(analysis.sampleWarningLevel, 'insufficient');
    assert.equal(analysis.deltas.ppgDelta, null);
  });

  test('R966: detectDecisionPivots enforces strict active-club snapshot scoping without cross-club leakage', () => {
    const arsenal1 = makeSnapshot({
      cacheKey: 'ars-1',
      clubName: 'Arsenal',
      inGameDate: '2026-10-01',
      tacticFormation: '4-3-3 DM Wide',
      tacticMentality: 'Positive',
    });
    const arsenal2 = makeSnapshot({
      cacheKey: 'ars-2',
      clubName: 'Arsenal',
      inGameDate: '2026-10-20',
      tacticFormation: '4-2-3-1 Wide',
      tacticMentality: 'Attacking',
    });
    const chelsea1 = makeSnapshot({
      cacheKey: 'che-1',
      clubName: 'Chelsea',
      inGameDate: '2026-10-05',
      tacticFormation: '3-4-2-1',
      tacticMentality: 'Balanced',
    });
    const chelsea2 = makeSnapshot({
      cacheKey: 'che-2',
      clubName: 'Chelsea',
      inGameDate: '2026-10-25',
      tacticFormation: '4-3-3 DM Wide',
      tacticMentality: 'Positive',
    });

    // 1. Two Arsenal snapshots + one Chelsea snapshot with activeClubName='Chelsea' -> 0 snapshot pivots
    const oneChelseaPivots = detectDecisionPivots([arsenal1, arsenal2, chelsea1], [], 'Chelsea');
    assert.equal(oneChelseaPivots.length, 0);

    // 2. Two Arsenal snapshots + zero Chelsea snapshots with activeClubName='Chelsea' -> 0 snapshot pivots
    const zeroChelseaPivots = detectDecisionPivots([arsenal1, arsenal2], [], 'Chelsea');
    assert.equal(zeroChelseaPivots.length, 0);

    // 3. Match-derived formation pivots still work when active club has < 2 snapshots
    const chelseaMatches: MatchLogEntry[] = [
      makeMatch({ id: 'cm1', date: '2026-10-05', formation: '3-4-2-1' }),
      makeMatch({ id: 'cm2', date: '2026-10-12', formation: '4-2-3-1' }),
    ];
    const matchOnlyPivots = detectDecisionPivots(
      [arsenal1, arsenal2, chelsea1],
      chelseaMatches,
      'Chelsea',
    );
    assert.equal(matchOnlyPivots.length, 1);
    assert.equal(matchOnlyPivots[0].source, 'match_log');
    assert.equal(matchOnlyPivots[0].id, 'match-formation-cm2');

    // 4. Two Chelsea + two Arsenal snapshots with activeClubName='Chelsea' -> only Chelsea snapshot pivots
    const twoChelseaPivots = detectDecisionPivots(
      [arsenal1, arsenal2, chelsea1, chelsea2],
      [],
      'Chelsea',
    );
    assert.equal(twoChelseaPivots.length, 1);
    assert.equal(twoChelseaPivots[0].id, 'snap-tactic-che-2');

    // 5. Omitted or empty activeClubName still diffs consecutive same-club snapshots without crossing clubs
    const unscopedArsenal2 = makeSnapshot({
      cacheKey: 'ars-2-seq',
      clubName: 'Arsenal',
      inGameDate: '2026-10-03',
      tacticFormation: '4-2-3-1 Wide',
      tacticMentality: 'Attacking',
    });
    const unscopedPivots = detectDecisionPivots(
      [arsenal1, unscopedArsenal2, chelsea1, chelsea2],
      [],
      '',
    );
    assert.equal(unscopedPivots.length, 2);
    assert.deepEqual(unscopedPivots.map((p) => p.id).sort(), [
      'snap-tactic-ars-2-seq',
      'snap-tactic-che-2',
    ]);
  });
});
