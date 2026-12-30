/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import React from 'react';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import {
  LeaguePlayerLeadersView,
  PlayerLeadersSummaryCard,
} from '../components/LeaguePlayerLeadersView';
import { createComponentTestHarness, render, screen } from '../test/domTestHarness';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget, RecruitmentTargetSeasonStats } from '../types/fmSave';
import { MISSING_VALUE } from './formatting';
import {
  buildPlayerLeaderboard,
  formatPlayerLeaderboardMetricValue,
  getPlayerLeaderboardMetricValue,
  normalizePlayerLeaderboardRows,
  PLAYER_LEADERBOARD_METRICS,
  PLAYER_LEADERBOARD_MIN_MINUTES_OPTIONS,
  PLAYER_LEADERBOARD_SCOPES,
  rankPlayerLeaderboardRows,
} from './playerLeaderboard';

function makePlayer(
  overrides: Partial<PlayerRecord> & { id: string; name: string; position: string },
): PlayerRecord {
  return {
    number: 9,
    apps: '18',
    minutes: 1500,
    rating: 7.4,
    goals: 10,
    xG: 7.5,
    xGPer90: 0.45,
    assists: 4,
    xA: 3.1,
    xAPer90: 0.19,
    drbPer90: 1.5,
    prPassesPer90: 4.2,
    hdrPct: 50,
    intPer90: 1.1,
    tckPct: 70,
    personality: 'Balanced',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '2028',
    nation: 'ENG',
    wagePw: 25_000,
    status: 'Starter',
    squadUnit: 'First Team',
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    attributes: { finishing: 15, pace: 15 },
    ...overrides,
  };
}

function makeTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string; primaryPosition: string },
  seasonStats?: Partial<RecruitmentTargetSeasonStats> | null,
): RecruitmentTarget {
  const defaultStats: RecruitmentTargetSeasonStats = {
    minutes: 1800,
    starts: 20,
    subApps: 0,
    averageRating: 7.5,
    goals: 12,
    expectedGoals: 8.0,
    assists: 6,
    expectedAssists: 4.5,
    keyPasses: 40,
    tacklesCompleted: 30,
    interceptions: 20,
    goalsPer90: 0.6,
    assistsPer90: 0.3,
    xGPer90: 0.4,
    xAPer90: 0.23,
    keyPassesPer90: 2.0,
    tacklesIntPer90: 2.5,
    goalsMinusXg: 4.0,
    assistsMinusXa: 1.5,
    leaguePeerMedianRating: 7.0,
    ratingVsLeaguePeer: 0.5,
  };
  return {
    age: 25,
    nationality: 'ENG',
    currentClub: 'Rival FC',
    clubCountry: 'England',
    isFreeAgent: false,
    contractExpiryMonths: 24,
    demandedWageEur: 30_000,
    attributes: { finishing: 15 },
    seasonStats: seasonStats === null ? null : { ...defaultStats, ...seasonStats },
    ...overrides,
  };
}

describe('R881 playerLeaderboard selector', () => {
  test('exposes expected scopes, 8 metrics, and minimum-minutes presets', () => {
    assert.deepEqual(
      PLAYER_LEADERBOARD_SCOPES.map((s) => s.id),
      ['everyone', 'my_club', 'external'],
    );
    assert.equal(PLAYER_LEADERBOARD_METRICS.length, 8);
    assert.deepEqual([...PLAYER_LEADERBOARD_MIN_MINUTES_OPTIONS], [0, 270, 450, 900, 1350]);
  });

  test('merges own-club and external players and deduplicates colliding UIDs in favor of own-club', () => {
    const own1 = makePlayer({ id: 'p1', uid: 1001, name: 'Bukayo Saka', position: 'AMR' });
    const ownNoUid = makePlayer({ id: 'p2', name: 'Kai Havertz', position: 'ST' });
    const collidingExternal = makeTarget({
      uid: 1001,
      name: 'Bukayo Saka (Shortlist Dup)',
      primaryPosition: 'AMR',
      currentClub: 'Arsenal',
    });
    const ext1 = makeTarget({
      uid: 2001,
      name: 'Bryan Mbeumo',
      primaryPosition: 'ST',
      currentClub: 'Brentford',
    });
    const extDup = makeTarget({
      uid: 2001,
      name: 'Bryan Mbeumo Duplicate',
      primaryPosition: 'ST',
      currentClub: 'Brentford',
    });

    const rows = normalizePlayerLeaderboardRows({
      players: [own1, ownNoUid],
      externalTargets: [collidingExternal, ext1, extDup],
      clubName: 'Arsenal',
      competitionName: 'Premier League',
    });

    assert.equal(rows.length, 3);
    const saka = rows.find((r) => r.uid === 1001);
    assert.ok(saka);
    assert.equal(saka.source, 'my_club');
    assert.equal(saka.name, 'Bukayo Saka');
    assert.equal(saka.clubName, 'Arsenal');
    assert.equal(saka.playerRecord?.id, 'p1');
    assert.equal(saka.recruitmentTarget, null);

    const mbeumo = rows.find((r) => r.uid === 2001);
    assert.ok(mbeumo);
    assert.equal(mbeumo.source, 'external');
    assert.equal(mbeumo.clubName, 'Brentford');
    assert.equal(mbeumo.recruitmentTarget?.uid, 2001);
    assert.equal(mbeumo.playerRecord, null);
  });

  test('computes own-club per-90 rates, goalsMinusXg, and position-group median peer rating delta', () => {
    const ownFwd = makePlayer({
      id: 'f1',
      uid: 101,
      name: 'Own Striker',
      position: 'ST',
      minutes: 900,
      goals: 10,
      xG: 6.5,
      assists: 5,
      rating: 7.6,
      intPer90: 0.7,
    });
    const zeroMinFwd = makePlayer({
      id: 'f2',
      uid: 102,
      name: 'Bench Striker',
      position: 'ST',
      minutes: 0,
      goals: 0,
      xG: 0,
      assists: 0,
      rating: null,
      intPer90: 0,
    });
    const extFwd1 = makeTarget(
      { uid: 201, name: 'Rival Striker A', primaryPosition: 'ST' },
      { minutes: 900, averageRating: 7.2, ratingVsLeaguePeer: 0.1 },
    );
    const extFwd2 = makeTarget(
      { uid: 202, name: 'Rival Striker B', primaryPosition: 'ST' },
      { minutes: 900, averageRating: 7.0, ratingVsLeaguePeer: -0.1 },
    );

    const rows = normalizePlayerLeaderboardRows({
      players: [ownFwd, zeroMinFwd],
      externalTargets: [extFwd1, extFwd2],
      clubName: 'Arsenal',
    });

    const striker = rows.find((r) => r.uid === 101)!;
    assert.equal(striker.goalsPer90, 1.0);
    assert.equal(striker.assistsPer90, 0.5);
    assert.equal(striker.goalsMinusXg, 3.5);
    assert.equal(striker.tacklesIntPer90, 0.7);
    assert.equal(striker.keyPassesPer90, null);
    // FWD ratings are [7.6, 7.2, 7.0] -> median is 7.2 -> delta is +0.40
    assert.equal(striker.ratingVsLeaguePeer, 0.4);

    const bench = rows.find((r) => r.uid === 102)!;
    assert.equal(bench.minutes, 0);
    assert.equal(bench.goalsPer90, null);
    assert.equal(bench.assistsPer90, null);
    assert.equal(bench.goalsMinusXg, null);
    assert.equal(bench.ratingVsLeaguePeer, null);
    assert.equal(bench.tacklesIntPer90, null);
  });

  test('computes fallback per-90 and peer deltas on external targets when precomputed rates are null', () => {
    const ext = makeTarget(
      {
        uid: 301,
        name: 'Fallback External',
        primaryPosition: 'MC',
        currentClub: '',
        isFreeAgent: true,
        clubCountry: null,
      },
      {
        minutes: 900,
        goals: 5,
        expectedGoals: 3.5,
        assists: 4,
        keyPasses: 20,
        tacklesCompleted: 15,
        interceptions: 15,
        averageRating: 7.35,
        goalsPer90: null,
        assistsPer90: null,
        goalsMinusXg: null,
        keyPassesPer90: null,
        tacklesIntPer90: null,
        ratingVsLeaguePeer: null,
        leaguePeerMedianRating: 7.0,
      },
    );
    const noStatsExt = makeTarget(
      { uid: 302, name: 'No Stats External', primaryPosition: 'DC', currentClub: '' },
      null,
    );

    const rows = normalizePlayerLeaderboardRows({
      players: [],
      externalTargets: [ext, noStatsExt],
      clubName: '',
    });

    const row = rows.find((r) => r.uid === 301)!;
    assert.equal(row.clubName, 'Free Agent');
    assert.equal(row.goalsPer90, 0.5);
    assert.equal(row.assistsPer90, 0.4);
    assert.equal(row.goalsMinusXg, 1.5);
    assert.equal(row.keyPassesPer90, 2.0);
    assert.equal(row.tacklesIntPer90, 3.0);
    assert.ok(Math.abs((row.ratingVsLeaguePeer ?? 0) - 0.35) < 1e-6);

    const emptyRow = rows.find((r) => r.uid === 302)!;
    assert.equal(emptyRow.clubName, 'External');
    assert.equal(emptyRow.minutes, 0);
    assert.equal(emptyRow.goalsPer90, null);
  });

  test('filters by scope, position group, and minMinutes, and sorts null metrics last across all 8 presets', () => {
    const ownFwd = makePlayer({
      id: 'p1',
      uid: 11,
      name: 'Own Forward',
      position: 'ST',
      minutes: 1200,
      goals: 12,
      xG: 8.0,
      assists: 6,
      rating: 7.6,
      intPer90: 0.6,
    });
    const ownMid = makePlayer({
      id: 'p2',
      uid: 12,
      name: 'Own Midfielder',
      position: 'MC',
      minutes: 300,
      goals: 1,
      xG: 1.5,
      assists: 2,
      rating: 7.1,
      intPer90: 2.2,
    });
    const extFwd = makeTarget(
      { uid: 21, name: 'Rival Forward', primaryPosition: 'ST', currentClub: 'Brentford' },
      {
        minutes: 1500,
        goals: 15,
        expectedGoals: 10.0,
        goalsPer90: 0.9,
        assistsPer90: 0.25,
        goalsMinusXg: 5.0,
        averageRating: 7.5,
        ratingVsLeaguePeer: 0.45,
        keyPassesPer90: 1.8,
        tacklesIntPer90: 1.2,
      },
    );
    const extDef = makeTarget(
      { uid: 22, name: 'Rival Defender', primaryPosition: 'DC', currentClub: 'Chelsea' },
      {
        minutes: 1400,
        goals: 2,
        expectedGoals: 1.5,
        goalsPer90: 0.13,
        assistsPer90: 0.06,
        goalsMinusXg: 0.5,
        averageRating: 7.3,
        ratingVsLeaguePeer: 0.25,
        keyPassesPer90: 0.4,
        tacklesIntPer90: 4.5,
      },
    );

    const everyoneResult = buildPlayerLeaderboard({
      players: [ownFwd, ownMid],
      externalTargets: [extFwd, extDef],
      clubName: 'Arsenal',
      competitionName: 'Premier League',
      scope: 'everyone',
      positionGroup: 'ALL',
      minMinutes: 450,
      metric: 'finishing_vs_xg',
    });

    assert.equal(everyoneResult.totalCandidates, 4);
    assert.equal(everyoneResult.ownClubTotal, 2);
    assert.equal(everyoneResult.externalTotal, 2);
    // ownMid filtered out (< 450 mins)
    assert.equal(everyoneResult.rows.length, 3);
    assert.deepEqual(
      everyoneResult.rows.map((r) => [r.rank, r.name]),
      [
        [1, 'Rival Forward'],
        [2, 'Own Forward'],
        [3, 'Rival Defender'],
      ],
    );
    assert.equal(everyoneResult.summary.topWindowSize, 3);
    assert.equal(everyoneResult.summary.ownClubInTopCount, 1);
    assert.equal(everyoneResult.summary.ownClubTopSharePct, 33);

    // Scope: my_club
    const myClubOnly = buildPlayerLeaderboard({
      players: [ownFwd, ownMid],
      externalTargets: [extFwd, extDef],
      clubName: 'Arsenal',
      scope: 'my_club',
      positionGroup: 'ALL',
      minMinutes: 0,
      metric: 'top_scorers',
    });
    assert.deepEqual(
      myClubOnly.rows.map((r) => r.name),
      ['Own Forward', 'Own Midfielder'],
    );

    // Scope: external + DEF filter
    const extDefOnly = buildPlayerLeaderboard({
      players: [ownFwd, ownMid],
      externalTargets: [extFwd, extDef],
      clubName: 'Arsenal',
      scope: 'external',
      positionGroup: 'DEF',
      minMinutes: 450,
      metric: 'defensive_output',
    });
    assert.deepEqual(
      extDefOnly.rows.map((r) => r.name),
      ['Rival Defender'],
    );

    // Key Passes/90: own-club has null keyPassesPer90 -> must sort to the bottom
    const keyPasses = buildPlayerLeaderboard({
      players: [ownFwd],
      externalTargets: [extFwd, extDef],
      clubName: 'Arsenal',
      scope: 'everyone',
      positionGroup: 'ALL',
      minMinutes: 450,
      metric: 'key_passes_per_90',
    });
    assert.deepEqual(
      keyPasses.rows.map((r) => r.name),
      ['Rival Forward', 'Rival Defender', 'Own Forward'],
    );
    assert.equal(keyPasses.rows[2].primaryValue, null);

    // Verify all 8 metrics return values cleanly via getPlayerLeaderboardMetricValue
    for (const preset of PLAYER_LEADERBOARD_METRICS) {
      const res = buildPlayerLeaderboard({
        players: [ownFwd],
        externalTargets: [extFwd],
        clubName: 'Arsenal',
        scope: 'everyone',
        positionGroup: 'ALL',
        minMinutes: 450,
        metric: preset.id,
      });
      assert.equal(res.rows.length, 2);
      assert.equal(
        res.rows[0].primaryValue,
        getPlayerLeaderboardMetricValue(res.rows[0], preset.id),
      );
    }
  });

  test('formats all metrics accurately and returns MISSING_VALUE for null/NaN', () => {
    assert.equal(formatPlayerLeaderboardMetricValue('top_scorers', 14), '14');
    assert.equal(formatPlayerLeaderboardMetricValue('top_scorers', null), MISSING_VALUE);
    assert.equal(formatPlayerLeaderboardMetricValue('goals_per_90', 0.642), '0.64');
    assert.equal(formatPlayerLeaderboardMetricValue('assists_per_90', 0.31), '0.31');
    assert.equal(formatPlayerLeaderboardMetricValue('finishing_vs_xg', 4.24), '+4.24');
    assert.equal(formatPlayerLeaderboardMetricValue('finishing_vs_xg', -0.64), '-0.64');
    assert.equal(formatPlayerLeaderboardMetricValue('finishing_vs_xg', 0), '0.00');
    assert.equal(formatPlayerLeaderboardMetricValue('peer_adjusted_rating', 0.48), '+0.48');
    assert.equal(formatPlayerLeaderboardMetricValue('peer_adjusted_rating', -0.08), '-0.08');
    assert.equal(formatPlayerLeaderboardMetricValue('peer_adjusted_rating', 0), '0.00');
    assert.equal(formatPlayerLeaderboardMetricValue('average_rating', 7.58), '7.58');
    assert.equal(
      formatPlayerLeaderboardMetricValue('key_passes_per_90', Number.NaN),
      MISSING_VALUE,
    );
    assert.equal(formatPlayerLeaderboardMetricValue('defensive_output', 3.15), '3.15');
  });

  test('enforces Zero Raw CA/PA strictly in playerLeaderboard.ts and LeaguePlayerLeadersView.tsx', () => {
    const selectorSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/utils/playerLeaderboard.ts'),
      'utf8',
    );
    const viewSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/LeaguePlayerLeadersView.tsx'),
      'utf8',
    );
    const forbidden =
      /\b(?:current_ability|potential_ability|currentAbility|potentialAbility|rawCa|rawPa)\b/i;
    assert.doesNotMatch(selectorSrc, forbidden);
    assert.doesNotMatch(viewSrc, forbidden);
  });

  test('R904: guards negative stat sentinels, zero/negative peer medians, and filters onTrial/onLoan players from my_club', () => {
    const sentinelOwn = makePlayer({
      id: 'p-sentinel',
      uid: 501,
      name: 'Sentinel Own Striker',
      position: 'ST',
      minutes: 900,
      goals: -1,
      xG: -1,
      assists: -1,
      intPer90: -1,
      rating: 7.4,
    });
    const validNegDeltaOwn = makePlayer({
      id: 'p-valid-neg',
      uid: 502,
      name: 'Underperforming Own Striker',
      position: 'ST',
      minutes: 900,
      goals: 2,
      xG: 5.5,
      assists: 1,
      intPer90: 0.5,
      rating: 6.8,
    });
    const trialistOwn = makePlayer({
      id: 'p-trial',
      uid: 503,
      name: 'Trialist Striker',
      position: 'ST',
      minutes: 900,
      goals: 25,
      rating: 9.0,
      onTrial: true,
    });
    const loanedInOwn = makePlayer({
      id: 'p-loan',
      uid: 504,
      name: 'Loaned Striker',
      position: 'ST',
      minutes: 900,
      goals: 20,
      rating: 8.8,
      onLoan: true,
    });
    const zeroPeerExt = makeTarget(
      { uid: 601, name: 'Zero Peer External', primaryPosition: 'ST', currentClub: 'Other FC' },
      {
        minutes: 900,
        averageRating: 7.25,
        ratingVsLeaguePeer: null,
        leaguePeerMedianRating: 0,
        goals: -1,
        expectedGoals: -1,
        assists: -1,
        goalsPer90: -1,
        assistsPer90: -1,
        goalsMinusXg: null,
        keyPassesPer90: -1,
        keyPasses: -1,
        tacklesIntPer90: -1,
        tacklesCompleted: -1,
        interceptions: -1,
      },
    );
    const negDeltaExt = makeTarget(
      { uid: 602, name: 'Valid Negative Delta External', primaryPosition: 'ST' },
      {
        minutes: 900,
        averageRating: 6.7,
        ratingVsLeaguePeer: null,
        leaguePeerMedianRating: 7.0,
        goals: 1,
        expectedGoals: 3.5,
        assists: 0,
        goalsPer90: null,
        assistsPer90: null,
        goalsMinusXg: null,
        keyPassesPer90: null,
        keyPasses: 10,
        tacklesIntPer90: null,
        tacklesCompleted: 5,
        interceptions: 5,
      },
    );

    const rows = normalizePlayerLeaderboardRows({
      players: [sentinelOwn, validNegDeltaOwn, trialistOwn, loanedInOwn],
      externalTargets: [zeroPeerExt, negDeltaExt],
      clubName: 'Arsenal',
    });

    // Trialist and loaned players must not appear in my_club rows
    assert.equal(
      rows.some((r) => r.uid === 503 || r.uid === 504),
      false,
    );
    assert.equal(rows.filter((r) => r.source === 'my_club').length, 2);

    // Own-club negative sentinels normalize to null (no negative rates or fake G-xG)
    const ownSentRow = rows.find((r) => r.uid === 501)!;
    assert.equal(ownSentRow.goals, null);
    assert.equal(ownSentRow.expectedGoals, null);
    assert.equal(ownSentRow.assists, null);
    assert.equal(ownSentRow.goalsPer90, null);
    assert.equal(ownSentRow.assistsPer90, null);
    assert.equal(ownSentRow.goalsMinusXg, null);
    assert.equal(ownSentRow.tacklesIntPer90, null);
    // FWD ratings without trialist (9.0) or loanee (8.8): [7.4, 6.8, 7.25, 6.7] -> median 7.025
    assert.equal(ownSentRow.ratingVsLeaguePeer, 0.38);

    // Legitimate negative signed deltas are preserved
    const ownNegRow = rows.find((r) => r.uid === 502)!;
    assert.equal(ownNegRow.goalsMinusXg, -3.5);
    assert.equal(ownNegRow.ratingVsLeaguePeer, -0.23);

    // External target with leaguePeerMedianRating: 0 and -1 stats normalizes stats to null
    // and falls back to the shared position-group median rating (7.25 - 7.025 = +0.22)
    const extZeroRow = rows.find((r) => r.uid === 601)!;
    assert.equal(extZeroRow.goals, null);
    assert.equal(extZeroRow.expectedGoals, null);
    assert.equal(extZeroRow.assists, null);
    assert.equal(extZeroRow.goalsPer90, null);
    assert.equal(extZeroRow.assistsPer90, null);
    assert.equal(extZeroRow.goalsMinusXg, null);
    assert.equal(extZeroRow.keyPassesPer90, null);
    assert.equal(extZeroRow.tacklesIntPer90, null);
    assert.equal(extZeroRow.ratingVsLeaguePeer, 0.22);

    // External target with valid inputs preserves legitimate negative signed deltas
    const extNegRow = rows.find((r) => r.uid === 602)!;
    assert.equal(extNegRow.goalsMinusXg, -2.5);
    assert.ok(Math.abs((extNegRow.ratingVsLeaguePeer ?? 0) - -0.3) < 1e-6);
    assert.equal(extNegRow.keyPassesPer90, 1.0);
    assert.equal(extNegRow.tacklesIntPer90, 1.0);
  });

  test('rankPlayerLeaderboardRows reuses pre-normalized rows with identical output to buildPlayerLeaderboard', () => {
    const players = [
      makePlayer({
        id: 'p-own-1',
        uid: 801,
        name: 'Own Striker',
        position: 'ST',
        minutes: 1200,
        goals: 11,
        xG: 7.5,
        rating: 7.55,
      }),
      makePlayer({
        id: 'p-own-2',
        uid: 802,
        name: 'Own Midfielder',
        position: 'MC',
        minutes: 950,
        goals: 3,
        xG: 2.4,
        assists: 7,
        rating: 7.3,
      }),
    ];
    const externalTargets = [
      makeTarget(
        { uid: 901, name: 'External Striker', primaryPosition: 'ST', currentClub: 'Club A' },
        { minutes: 1400, goals: 14, expectedGoals: 9.0, goalsMinusXg: 5.0, averageRating: 7.6 },
      ),
      makeTarget(
        { uid: 902, name: 'External Defender', primaryPosition: 'DC', currentClub: 'Club B' },
        { minutes: 1100, goals: 1, expectedGoals: 0.8, tacklesIntPer90: 4.5, averageRating: 7.4 },
      ),
    ];

    const normalized = normalizePlayerLeaderboardRows({
      players,
      externalTargets,
      clubName: 'Arsenal',
      competitionName: 'Premier League',
    });
    const snapshotKeys = normalized.map((row) => row.key);

    const combinations = [
      {
        scope: 'everyone' as const,
        positionGroup: 'ALL' as const,
        minMinutes: 450,
        metric: 'finishing_vs_xg' as const,
      },
      {
        scope: 'my_club' as const,
        positionGroup: 'ALL' as const,
        minMinutes: 0,
        metric: 'top_scorers' as const,
      },
      {
        scope: 'external' as const,
        positionGroup: 'DEF' as const,
        minMinutes: 900,
        metric: 'defensive_output' as const,
      },
      {
        scope: 'everyone' as const,
        positionGroup: 'FWD' as const,
        minMinutes: 450,
        metric: 'peer_adjusted_rating' as const,
      },
    ];

    for (const opts of combinations) {
      const fromCached = rankPlayerLeaderboardRows(normalized, opts);
      const fromScratch = buildPlayerLeaderboard({
        players,
        externalTargets,
        clubName: 'Arsenal',
        competitionName: 'Premier League',
        ...opts,
      });
      assert.deepEqual(fromCached, fromScratch);
    }

    // Reusing normalized rows across rankings must not mutate the cached array order
    assert.deepEqual(
      normalized.map((row) => row.key),
      snapshotKeys,
    );
  });

  test('keeps summary counts scope-independent across everyone, my_club, and external scopes and exposes readiness flags', () => {
    const own1 = makePlayer({
      id: 'p1',
      uid: 1001,
      name: 'Own Striker',
      position: 'ST',
      minutes: 1200,
      goals: 12,
      xG: 8.0,
    });
    const own2 = makePlayer({
      id: 'p2',
      uid: 1002,
      name: 'Own Winger',
      position: 'AMR',
      minutes: 1100,
      goals: 6,
      xG: 5.0,
    });
    const ext1 = makeTarget(
      { uid: 2001, name: 'External Striker', primaryPosition: 'ST' },
      { minutes: 1400, goals: 15, expectedGoals: 9.0, goalsMinusXg: 6.0 },
    );
    const ext2 = makeTarget(
      { uid: 2002, name: 'External Winger', primaryPosition: 'AML' },
      { minutes: 1300, goals: 8, expectedGoals: 6.0, goalsMinusXg: 2.0 },
    );

    const baseOpts = {
      players: [own1, own2],
      externalTargets: [ext1, ext2],
      clubName: 'Arsenal',
      competitionName: 'Premier League',
      positionGroup: 'ALL' as const,
      minMinutes: 450,
      metric: 'finishing_vs_xg' as const,
    };

    const everyone = buildPlayerLeaderboard({ ...baseOpts, scope: 'everyone' });
    const myClub = buildPlayerLeaderboard({ ...baseOpts, scope: 'my_club' });
    const external = buildPlayerLeaderboard({ ...baseOpts, scope: 'external' });

    assert.equal(everyone.hasSeasonStats, true);
    assert.equal(everyone.hasExternalComparison, true);
    assert.equal(everyone.summary.topWindowSize, 4);
    assert.equal(everyone.summary.ownClubInTopCount, 2);
    assert.equal(everyone.summary.ownClubTopSharePct, 50);

    assert.deepEqual(myClub.summary, everyone.summary);
    assert.deepEqual(external.summary, everyone.summary);
    assert.deepEqual(
      myClub.rows.map((r) => [r.rank, r.name]),
      [
        [1, 'Own Striker'],
        [2, 'Own Winger'],
      ],
    );
    assert.deepEqual(
      external.rows.map((r) => [r.rank, r.name]),
      [
        [1, 'External Striker'],
        [2, 'External Winger'],
      ],
    );

    // Empty dataset
    const empty = buildPlayerLeaderboard({
      players: [],
      externalTargets: [],
      clubName: 'Arsenal',
      scope: 'everyone',
      positionGroup: 'ALL',
      minMinutes: 450,
      metric: 'finishing_vs_xg',
    });
    assert.equal(empty.hasSeasonStats, false);
    assert.equal(empty.hasExternalComparison, false);

    // Fast Sync (candidates present, all 0 minutes)
    const fastSync = buildPlayerLeaderboard({
      players: [makePlayer({ id: 'z1', uid: 3001, name: 'Zero Own', position: 'ST', minutes: 0 })],
      externalTargets: [
        makeTarget({ uid: 3002, name: 'Zero Ext', primaryPosition: 'ST' }, { minutes: 0 }),
      ],
      clubName: 'Arsenal',
      scope: 'everyone',
      positionGroup: 'ALL',
      minMinutes: 450,
      metric: 'finishing_vs_xg',
    });
    assert.equal(fastSync.totalCandidates, 2);
    assert.equal(fastSync.hasSeasonStats, false);
    assert.equal(fastSync.hasExternalComparison, false);

    // Partial save (own-club minutes > 0, no external targets with minutes > 0)
    const ownOnly = buildPlayerLeaderboard({
      players: [own1],
      externalTargets: [
        makeTarget({ uid: 3003, name: 'Zero Ext', primaryPosition: 'ST' }, { minutes: 0 }),
      ],
      clubName: 'Arsenal',
      scope: 'everyone',
      positionGroup: 'ALL',
      minMinutes: 450,
      metric: 'finishing_vs_xg',
    });
    assert.equal(ownOnly.hasSeasonStats, true);
    assert.equal(ownOnly.hasExternalComparison, false);
  });

  test('renders opaque sticky player cells with divider and narrow width cap, DataTable sticky fallback background, and wrapping summary card rows', () => {
    const harness = createComponentTestHarness({ width: 390, height: 844 });
    try {
      const ownPlayer = makePlayer({
        id: 'own-sticky-1',
        uid: 4001,
        name: 'Bukayo Saka',
        position: 'AMR',
        minutes: 1500,
        goals: 12,
        xG: 8.5,
        rating: 7.65,
      });
      const extTarget = makeTarget(
        {
          uid: 4002,
          name: 'Mohamed Salah',
          primaryPosition: 'AMR',
          currentClub: 'Liverpool',
        },
        {
          minutes: 1600,
          goals: 15,
          expectedGoals: 11.0,
          goalsMinusXg: 4.0,
          averageRating: 7.8,
          ratingVsLeaguePeer: 0.72,
        },
      );

      const { unmount } = render(
        React.createElement(LeaguePlayerLeadersView, {
          players: [ownPlayer],
          externalTargets: [extTarget],
          clubName: 'Arsenal',
          competitionName: 'Premier League',
          scope: 'everyone',
          positionGroup: 'ALL',
          minMinutes: 450,
          metric: 'peer_adjusted_rating',
          onScopeChange: () => {},
          onPositionGroupChange: () => {},
          onMinMinutesChange: () => {},
          onMetricChange: () => {},
          onResetFilters: () => {},
          onSelectPlayer: () => {},
        }),
      );

      const tableWrap = screen.getByTestId('player-leaders-table');
      const playerHeader = Array.from<HTMLTableCellElement>(tableWrap.querySelectorAll('th')).find(
        (th) => th.textContent?.trim() === 'Player',
      );
      assert.ok(playerHeader, 'Expected Player column header');
      assert.ok(playerHeader.classList.contains('bg-slate-900'));
      assert.ok(playerHeader.classList.contains('border-r'));
      assert.ok(playerHeader.classList.contains('border-slate-800'));
      assert.ok(playerHeader.classList.contains('max-w-[168px]'));
      assert.ok(playerHeader.classList.contains('md:max-w-none'));

      const bodyRows = Array.from<HTMLTableRowElement>(tableWrap.querySelectorAll('tbody tr'));
      assert.equal(bodyRows.length, 2);
      for (const tr of bodyRows) {
        assert.ok(tr.classList.contains('group'), 'Table row must include group for sticky hover');
      }

      const ownRow = bodyRows.find((tr) => tr.textContent?.includes('Bukayo Saka'));
      const extRow = bodyRows.find((tr) => tr.textContent?.includes('Mohamed Salah'));
      assert.ok(ownRow && extRow, 'Expected both my_club and external rows');

      const ownStickyCell = ownRow.querySelector('th[scope="row"]');
      assert.ok(ownStickyCell, 'Expected sticky player cell on my_club row');
      assert.ok(ownStickyCell.classList.contains('bg-emerald-950'));
      assert.ok(ownStickyCell.classList.contains('group-hover:bg-emerald-900'));
      assert.ok(ownStickyCell.classList.contains('border-r'));
      assert.ok(ownStickyCell.classList.contains('max-w-[168px]'));
      assert.ok(ownStickyCell.classList.contains('md:max-w-none'));

      const extStickyCell = extRow.querySelector('th[scope="row"]');
      assert.ok(extStickyCell, 'Expected sticky player cell on external row');
      assert.ok(extStickyCell.classList.contains('bg-slate-900'));
      assert.ok(extStickyCell.classList.contains('group-hover:bg-slate-800'));
      assert.ok(extStickyCell.classList.contains('border-r'));
      assert.ok(extStickyCell.classList.contains('max-w-[168px]'));
      assert.ok(extStickyCell.classList.contains('md:max-w-none'));

      unmount();

      // Summary card badge and rows wrap cleanly at 200% text scale while keeping 44px touch targets
      const summaryView = render(
        React.createElement(PlayerLeadersSummaryCard, {
          players: [ownPlayer],
          externalTargets: [extTarget],
          clubName: 'Arsenal',
          competitionName: 'Premier League',
          scope: 'everyone',
          positionGroup: 'ALL',
          minMinutes: 450,
          metric: 'peer_adjusted_rating',
          onSelectPlayer: () => {},
        }),
      );

      const summaryCard = screen.getByTestId('player-leaders-summary-card');
      const metricBadge = Array.from<HTMLSpanElement>(summaryCard.querySelectorAll('span')).find(
        (el) => el.textContent?.trim() === 'Peer-Adjusted Rating',
      );
      assert.ok(metricBadge, 'Expected active metric StatusBadge');
      assert.ok(metricBadge.classList.contains('whitespace-normal'));
      assert.ok(!metricBadge.classList.contains('whitespace-nowrap'));

      const summaryPlayerBtn = screen.getByRole('button', { name: /Bukayo Saka/i });
      assert.ok(summaryPlayerBtn.classList.contains('min-h-[44px]'));
      assert.ok(summaryPlayerBtn.classList.contains('break-words'));
      assert.ok(!summaryPlayerBtn.classList.contains('truncate'));
      const summaryPlayerSpan = summaryPlayerBtn.querySelector('span');
      assert.equal(summaryPlayerSpan?.getAttribute('title'), '#2 Bukayo Saka');

      assert.deepEqual(
        PLAYER_LEADERBOARD_METRICS.map((item) => item.pillLabel),
        ['G-xG', 'Goals', 'G/90', 'A/90', 'vs Peers', 'Rating', 'KP/90', 'Def/90'],
      );

      const summaryRow = summaryPlayerBtn.parentElement;
      assert.ok(summaryRow?.classList.contains('flex-wrap'));
      const metricSpan = summaryRow?.querySelector('span.ml-auto');
      assert.ok(metricSpan, 'Expected right-aligned metric span');
      assert.ok(metricSpan.classList.contains('text-right'));

      summaryView.unmount();

      // DataTable applies opaque bg-slate-900 fallback when stickyLeft omits bg-*
      type SimpleRow = { id: string; name: string };
      const fallbackCols: DataTableColumn<SimpleRow>[] = [
        {
          id: 'defaultBg',
          header: 'Default',
          stickyLeft: true,
          render: (r) => r.name,
        },
        {
          id: 'customBg',
          header: 'Custom',
          stickyLeft: true,
          cellClassName: 'bg-emerald-950',
          render: (r) => r.id,
        },
      ];
      const dtView = render(
        React.createElement(DataTable<SimpleRow>, {
          label: 'Sticky fallback test table',
          columns: fallbackCols,
          rows: [{ id: 'r1', name: 'Row One' }],
          getRowKey: (r) => r.id,
        }),
      );

      const dtCells = dtView.container.querySelectorAll('tbody td');
      assert.equal(dtCells.length, 2);
      assert.ok(dtCells[0]!.classList.contains('bg-slate-900'));
      assert.ok(dtCells[1]!.classList.contains('bg-emerald-950'));
      assert.ok(!dtCells[1]!.classList.contains('bg-slate-900'));
      dtView.unmount();
    } finally {
      harness.cleanup();
    }
  });

  test('R921: excludes null primaryValue rows from Top 10 summary window on sparse and all-null metrics', () => {
    const ownPlayers = Array.from({ length: 8 }, (_, idx) =>
      makePlayer({
        id: `own-${idx + 1}`,
        uid: 1001 + idx,
        name: `Own Mid ${idx + 1}`,
        position: 'MC',
        minutes: 1000,
        rating: 7.2,
      }),
    );
    const externalTargets = [
      makeTarget(
        { uid: 2001, name: 'Ext Creator 1', primaryPosition: 'MC', currentClub: 'Rival A' },
        { minutes: 1000, keyPassesPer90: 3.1, averageRating: 7.4 },
      ),
      makeTarget(
        { uid: 2002, name: 'Ext Creator 2', primaryPosition: 'MC', currentClub: 'Rival B' },
        { minutes: 1000, keyPassesPer90: 2.7, averageRating: 7.3 },
      ),
      makeTarget(
        { uid: 2003, name: 'Ext Creator 3', primaryPosition: 'MC', currentClub: 'Rival C' },
        { minutes: 1000, keyPassesPer90: 2.4, averageRating: 7.2 },
      ),
    ];

    const sparseRes = buildPlayerLeaderboard({
      players: ownPlayers,
      externalTargets,
      clubName: 'Arsenal',
      scope: 'everyone',
      positionGroup: 'ALL',
      minMinutes: 450,
      metric: 'key_passes_per_90',
    });

    assert.equal(sparseRes.rows.length, 11);
    assert.equal(sparseRes.summary.topWindowSize, 3);
    assert.equal(sparseRes.summary.ownClubInTopCount, 0);
    assert.equal(sparseRes.summary.ownClubTopSharePct, 0);
    assert.deepEqual(sparseRes.summary.ownClubTopRows, []);

    const allNullRes = buildPlayerLeaderboard({
      players: ownPlayers,
      externalTargets: [],
      clubName: 'Arsenal',
      scope: 'everyone',
      positionGroup: 'ALL',
      minMinutes: 450,
      metric: 'key_passes_per_90',
    });

    assert.equal(allNullRes.rows.length, 8);
    assert.equal(allNullRes.summary.topWindowSize, 0);
    assert.equal(allNullRes.summary.ownClubInTopCount, 0);
    assert.equal(allNullRes.summary.ownClubTopSharePct, 0);
    assert.deepEqual(allNullRes.summary.ownClubTopRows, []);
  });

  test('R921: applies shared position-group median fallback to external targets without overwriting valid precomputed peer deltas', () => {
    const ownMids = [
      makePlayer({
        id: 'm1',
        uid: 3001,
        name: 'Own Mid A',
        position: 'MC',
        minutes: 1000,
        rating: 7.1,
      }),
      makePlayer({
        id: 'm2',
        uid: 3002,
        name: 'Own Mid B',
        position: 'MC',
        minutes: 1000,
        rating: 7.15,
      }),
      makePlayer({
        id: 'm3',
        uid: 3003,
        name: 'Own Mid C',
        position: 'MC',
        minutes: 1000,
        rating: 7.2,
      }),
    ];
    const extStarNoPeer = makeTarget(
      { uid: 4001, name: 'External Star Mid', primaryPosition: 'MC', currentClub: 'Rival FC' },
      {
        minutes: 1000,
        averageRating: 7.8,
        ratingVsLeaguePeer: null,
        leaguePeerMedianRating: null,
      },
    );
    const extPrecomputed = makeTarget(
      { uid: 4002, name: 'External Precomputed', primaryPosition: 'MC', currentClub: 'Rival B' },
      {
        minutes: 1000,
        averageRating: 7.5,
        ratingVsLeaguePeer: 0.12,
      },
    );

    const result = buildPlayerLeaderboard({
      players: ownMids,
      externalTargets: [extStarNoPeer, extPrecomputed],
      clubName: 'Arsenal',
      scope: 'everyone',
      positionGroup: 'MID',
      minMinutes: 450,
      metric: 'peer_adjusted_rating',
    });

    assert.equal(result.rows[0].uid, 4001);
    assert.ok((result.rows[0].ratingVsLeaguePeer ?? 0) > 0);
    const precomputedRow = result.rows.find((r) => r.uid === 4002)!;
    assert.equal(precomputedRow.ratingVsLeaguePeer, 0.12);
  });
});
