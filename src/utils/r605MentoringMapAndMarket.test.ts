/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { measureWithGuardrail } from '../testUtils/timingGuardrail';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  buildMentoringOptimizationPlan,
  buildSquadInfluenceMapData,
  classifyInfluenceTier,
  computeDressingRoomInfluence,
  DEFAULT_MENTOR_MARKET_MAX_AGE,
  findMentorMarketSignings,
  MAX_MARKET_SIMULATION_CANDIDATES,
  MAX_MENTOR_MARKET_RESULTS,
  prepareMentoringSolverContext,
  simulateMentorMarketCandidate,
  type SquadInfluenceMapGroupInput,
} from './mentoringOptimizer';
import {
  countUncachedMentorMarketCandidates,
  prepareMentorMarketIndex,
  queryMentorMarketIndex,
  queryMentorMarketIndexAsync,
} from './mentoringMapAndMarket';

function makePlayer(
  overrides: Partial<PlayerRecord> & { id: string; uid: number; name: string },
): PlayerRecord {
  return {
    number: 10,
    position: 'MC',
    age: 24,
    ability: 3.0,
    potential: 4.0,
    wagePw: 12_000,
    expires: '2028-06-30',
    nation: 'England',
    personality: 'Balanced',
    status: 'Starter',
    squadUnit: 'First Team',
    rating: 7.0,
    apps: '15',
    minutes: 1200,
    goals: 2,
    assists: 2,
    xG: 1.5,
    xGPer90: 0.12,
    xA: 1.6,
    xAPer90: 0.13,
    drbPer90: 1.0,
    prPassesPer90: 4.5,
    hdrPct: 50,
    intPer90: 1.2,
    tckPct: 72,
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 13,
      jumpingReach: 12,
      determination: 12,
      passing: 13,
      finishing: 11,
      tackling: 12,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 12,
      leadership: 12,
    },
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    ...overrides,
  };
}

function makeTarget(overrides: Partial<RecruitmentTarget> & { name: string }): RecruitmentTarget {
  return {
    uid: 9001,
    primaryPosition: 'MC',
    age: 29,
    currentClub: 'External FC',
    isFreeAgent: false,
    nationality: 'England',
    personality: 'Model Citizen',
    transferValue: 1_200_000,
    demandedWageEur: 18_000,
    currentWagePw: 18_000,
    expires: '2027-06-30',
    contractExpiryMonths: 12,
    playerReputation: 6800,
    attributes: {
      determination: 18,
      leadership: 17,
      workRate: 16,
      decisions: 15,
    },
    ...overrides,
  };
}

describe('R605: computeDressingRoomInfluence & classifyInfluenceTier', () => {
  test('ranks Captain and Key Starters above Rotation/Fringe/Youth players and stays bounded 0-100', () => {
    const captain = makePlayer({
      id: 'cap',
      uid: 1,
      name: 'Club Captain',
      age: 32,
      ability: 4.5,
      status: 'Starter',
      isCaptain: true,
      attributes: { determination: 18, leadership: 19 },
    });
    const viceCaptain = makePlayer({
      id: 'vc',
      uid: 2,
      name: 'Vice Captain',
      age: 28,
      ability: 4.0,
      status: 'Starter',
      isViceCaptain: true,
      attributes: { determination: 16, leadership: 16 },
    });
    const rotation = makePlayer({
      id: 'rot',
      uid: 5,
      name: 'Rotation Mid',
      age: 26,
      ability: 3.0,
      status: 'Rotation',
      attributes: { determination: 13, leadership: 12 },
    });
    const injured = makePlayer({
      id: 'inj',
      uid: 7,
      name: 'Injured Vet',
      age: 25,
      ability: 2.8,
      status: 'Injured',
      attributes: { determination: 12, leadership: 10 },
    });
    const surplus = makePlayer({
      id: 'sur',
      uid: 4,
      name: 'Surplus Backup',
      age: 23,
      ability: 2.5,
      status: 'Surplus',
      attributes: { determination: 11, leadership: 8 },
    });
    const youth = makePlayer({
      id: 'yth',
      uid: 3,
      name: 'Academy Prospect',
      age: 18,
      ability: 2.0,
      status: 'Youth',
      attributes: { determination: 10, leadership: 5 },
    });
    const outOfBounds = makePlayer({
      id: 'oob',
      uid: 6,
      name: 'Extreme Case',
      age: 40,
      ability: 10,
      status: 'Starter',
      isCaptain: true,
      attributes: { determination: 20, leadership: 20 },
    });

    const capScore = computeDressingRoomInfluence(captain);
    const vcScore = computeDressingRoomInfluence(viceCaptain);
    const rotScore = computeDressingRoomInfluence(rotation);
    const injScore = computeDressingRoomInfluence(injured);
    const surScore = computeDressingRoomInfluence(surplus);
    const ythScore = computeDressingRoomInfluence(youth);
    const maxScore = computeDressingRoomInfluence(outOfBounds);

    assert.ok(capScore >= 75, `expected captain >= 75, got ${capScore}`);
    assert.ok(capScore > vcScore);
    assert.ok(vcScore > rotScore);
    assert.ok(rotScore > injScore);
    assert.ok(injScore > surScore);
    assert.ok(surScore > ythScore);
    assert.ok(ythScore >= 0 && ythScore <= 35);
    assert.equal(maxScore, 100);

    assert.equal(classifyInfluenceTier(capScore), 'Team Leader');
    assert.equal(classifyInfluenceTier(60), 'Highly Influential');
    assert.equal(classifyInfluenceTier(42), 'Influential');
    assert.equal(classifyInfluenceTier(20), 'Other');
  });

  test('handles missing attributes and fallback status labels gracefully', () => {
    const bare = makePlayer({
      id: 'bare',
      uid: 10,
      name: 'Bare Record',
      age: 21,
      ability: 0,
      status: 'Youth',
      attributes: undefined as unknown as PlayerRecord['attributes'],
    });
    const score = computeDressingRoomInfluence(bare);
    assert.ok(Number.isFinite(score) && score >= 0 && score <= 100);
  });
});

describe('R605: buildSquadInfluenceMapData', () => {
  test('classifies all four quadrants and links mentees to mentors inside mentoring groups', () => {
    const squad: PlayerRecord[] = [
      makePlayer({
        id: 'm-good',
        uid: 101,
        name: 'Model Veteran',
        position: 'DC',
        age: 31,
        ability: 4.0,
        potential: 4.0,
        status: 'Starter',
        isCaptain: true,
        personality: 'Model Citizen',
        attributes: { determination: 18, leadership: 18 },
      }),
      makePlayer({
        id: 'm-risk',
        uid: 102,
        name: 'Slack Star',
        position: 'ST',
        age: 29,
        ability: 4.0,
        potential: 4.0,
        status: 'Starter',
        isViceCaptain: true,
        personality: 'Slack',
        attributes: { determination: 6, leadership: 16 },
      }),
      makePlayer({
        id: 'y-1',
        uid: 103,
        name: 'Bright Prospect',
        position: 'DC',
        age: 18,
        ability: 2.0,
        potential: 4.5,
        status: 'Youth',
        personality: 'Balanced',
        attributes: { determination: 9, leadership: 6 },
      }),
      makePlayer({
        id: 'y-2',
        uid: 104,
        name: 'Low-Influence Positive',
        position: 'MC',
        age: 20,
        ability: 2.5,
        potential: 4.5,
        status: 'Surplus',
        personality: 'Model Professional',
        attributes: { determination: 17, leadership: 7 },
      }),
      makePlayer({
        id: 'y-3',
        uid: 105,
        name: 'Low-Influence Risk',
        position: 'W',
        age: 19,
        ability: 2.0,
        potential: 3.5,
        status: 'Youth',
        personality: 'Casual',
        attributes: { determination: 5, leadership: 5 },
      }),
    ];

    const plan = buildMentoringOptimizationPlan(squad);
    const groupInputs: SquadInfluenceMapGroupInput[] = plan.recommendedGroups.map((g, idx) => ({
      id: `grp-${idx}`,
      label: g.unitLabel,
      mentorIds: g.mentors.map((m) => m.playerId),
      menteeIds: g.mentees.map((y) => y.playerId),
    }));
    const mapData = buildSquadInfluenceMapData(squad, groupInputs);

    assert.equal(mapData.points.length, 5);
    assert.ok(mapData.goodMentorCount >= 1);
    assert.ok(mapData.highInfluenceRiskCount >= 1);

    const goodPoint = mapData.points.find((p) => p.playerId === 'm-good');
    const riskPoint = mapData.points.find((p) => p.playerId === 'm-risk');
    const devGoodPoint = mapData.points.find((p) => p.playerId === 'y-2');
    const devRiskPoint = mapData.points.find((p) => p.playerId === 'y-3');

    assert.equal(goodPoint?.quadrant, 'good_mentor');
    assert.equal(riskPoint?.quadrant, 'high_influence_risk');
    assert.equal(devGoodPoint?.quadrant, 'developing_positive');
    assert.equal(devRiskPoint?.quadrant, 'low_influence_risk');

    assert.ok(plan.recommendedGroups.length >= 1);
    assert.ok(mapData.links.length >= 1);
    for (const link of mapData.links) {
      assert.ok(mapData.points.some((p) => p.playerId === link.mentorId));
      assert.ok(mapData.points.some((p) => p.playerId === link.menteeId));
    }
  });

  test('falls back cleanly when squad is empty or has no First Team unit tag', () => {
    const emptyMap = buildSquadInfluenceMapData([], []);
    assert.deepEqual(emptyMap.points, []);
    assert.deepEqual(emptyMap.links, []);
    assert.equal(emptyMap.goodMentorCount, 0);
    assert.equal(emptyMap.highInfluenceRiskCount, 0);

    const reserveOnly = [
      makePlayer({
        id: 'u21-1',
        uid: 201,
        name: 'U21 Mid',
        squadUnit: 'U21',
        age: 19,
      }),
    ];
    const reserveMap = buildSquadInfluenceMapData(reserveOnly, []);
    assert.equal(reserveMap.points.length, 1);
  });
});

describe('R605: findMentorMarketSignings', () => {
  function buildMentorStarvedSquad(): PlayerRecord[] {
    return [
      makePlayer({
        id: 's-1',
        uid: 301,
        name: 'Average Senior',
        position: 'MC',
        age: 26,
        ability: 3.0,
        potential: 3.0,
        status: 'Starter',
        personality: 'Balanced',
        attributes: { determination: 11, leadership: 11 },
      }),
      makePlayer({
        id: 'y-1',
        uid: 302,
        name: 'Wonderkid Mid',
        position: 'MC',
        age: 18,
        ability: 2.0,
        potential: 5.0,
        status: 'Youth',
        personality: 'Balanced',
        attributes: { determination: 9, leadership: 6 },
      }),
      makePlayer({
        id: 'y-2',
        uid: 303,
        name: 'Wonderkid CB',
        position: 'DC',
        age: 19,
        ability: 2.0,
        potential: 4.5,
        status: 'Youth',
        personality: 'Fickle',
        attributes: { determination: 8, leadership: 6 },
      }),
      makePlayer({
        id: 'y-3',
        uid: 304,
        name: 'Wonderkid ST',
        position: 'ST',
        age: 18,
        ability: 2.0,
        potential: 4.5,
        status: 'Youth',
        personality: 'Balanced',
        attributes: { determination: 10, leadership: 5 },
      }),
    ];
  }

  test('filters by fee, free agents, wage, maxAge, reputation, positive personality, and current squad exclusion', () => {
    const squad = buildMentorStarvedSquad();
    const targets: RecruitmentTarget[] = [
      makeTarget({
        uid: 9001,
        name: 'Elite Model Citizen',
        primaryPosition: 'MC',
        age: 30,
        personality: 'Model Citizen',
        transferValue: 2_500_000,
        demandedWageEur: 25_000,
        attributes: { determination: 19, leadership: 18 },
      }),
      makeTarget({
        uid: 9002,
        name: 'Free Agent Professional',
        primaryPosition: 'DC',
        age: 31,
        currentClub: 'Free Agent',
        isFreeAgent: true,
        personality: 'Model Professional',
        transferValue: 0,
        demandedWageEur: 8_000,
        attributes: { determination: 18, leadership: 17 },
      }),
      makeTarget({
        uid: 9003,
        name: 'Too Expensive',
        transferValue: 8_000_000,
        demandedWageEur: 20_000,
      }),
      makeTarget({
        uid: 9004,
        name: 'Overpaid Veteran',
        transferValue: 500_000,
        demandedWageEur: 90_000,
      }),
      makeTarget({
        uid: 9005,
        name: 'Too Old',
        age: 36,
        transferValue: 100_000,
        demandedWageEur: 5_000,
      }),
      makeTarget({
        uid: 9006,
        name: 'Negative Influence',
        age: 29,
        personality: 'Slack',
        transferValue: 200_000,
        demandedWageEur: 6_000,
        attributes: { determination: 7, leadership: 15 },
      }),
      makeTarget({
        uid: 301,
        name: 'Average Senior',
        age: 26,
        personality: 'Model Citizen',
        transferValue: 0,
        demandedWageEur: 12_000,
        attributes: { determination: 18, leadership: 16 },
      }),
      makeTarget({
        uid: 9008,
        name: 'Galactico Superstar',
        age: 30,
        personality: 'Model Citizen',
        transferValue: 1_000_000,
        demandedWageEur: 20_000,
        playerReputation: 9800,
        attributes: { determination: 19, leadership: 19 },
      }),
      makeTarget({
        uid: 9009,
        name: 'Unscouted Target',
        age: 29,
        personality: '',
        transferValue: 500_000,
        demandedWageEur: 10_000,
        attributes: {},
      }),
    ];

    const result = findMentorMarketSignings(squad, targets, [], {
      maxFee: 3_000_000,
      maxWageWeekly: 40_000,
      maxAge: DEFAULT_MENTOR_MARKET_MAX_AGE,
      clubReputation: 6500,
    });

    assert.equal(DEFAULT_MENTOR_MARKET_MAX_AGE, 34);
    assert.equal(result.totalTargetsCount, targets.length);
    assert.equal(result.missingAttributeCount, 1);
    assert.equal(result.candidates.length, 2);

    const names = result.candidates.map((c) => c.target.name);
    assert.ok(names.includes('Elite Model Citizen'));
    assert.ok(names.includes('Free Agent Professional'));
    assert.ok(!names.includes('Too Expensive'));
    assert.ok(!names.includes('Overpaid Veteran'));
    assert.ok(!names.includes('Too Old'));
    assert.ok(!names.includes('Negative Influence'));
    assert.ok(!names.includes('Average Senior'));
    assert.ok(!names.includes('Galactico Superstar'));

    const freeAgent = result.candidates.find((c) => c.target.name === 'Free Agent Professional');
    assert.ok(freeAgent);
    assert.equal(freeAgent.effectiveFee, 0);
    assert.equal(freeAgent.isBestValue, true);
    assert.ok(freeAgent.marginalGain > 0);
    assert.ok(freeAgent.groupImpactLabel.length > 0);

    // Free agents pass maxFee = 0 filter
    const freeOnly = findMentorMarketSignings(squad, targets, [], {
      maxFee: 0,
      maxWageWeekly: 40_000,
      clubReputation: 6500,
    });
    assert.equal(freeOnly.candidates.length, 1);
    assert.equal(freeOnly.candidates[0]?.target.name, 'Free Agent Professional');
  });

  test('caps simulation at 40 candidates, returns top 10, and runs in under 200ms on 60-player squad + 500 targets', () => {
    const positions = ['GK', 'DC', 'DL', 'DR', 'DM', 'MC', 'AMC', 'AML', 'AMR', 'ST'];
    const personalities = [
      'Model Citizen',
      'Model Professional',
      'Professional',
      'Perfectionist',
      'Resolute',
      'Driven',
      'Balanced',
      'Fickle',
    ];

    const squad: PlayerRecord[] = Array.from({ length: 60 }, (_, idx) =>
      makePlayer({
        id: `sq-${idx}`,
        uid: 1000 + idx,
        name: `Squad Player ${idx}`,
        position: positions[idx % positions.length] ?? 'MC',
        age: idx < 22 ? 17 + (idx % 5) : 24 + (idx % 9),
        ability: idx < 22 ? 2.0 : 3.2,
        potential: idx < 22 ? 4.5 : 3.5,
        status: idx < 22 ? 'Youth' : idx < 35 ? 'Starter' : 'Rotation',
        squadUnit: idx < 35 ? 'First Team' : 'U21',
        personality:
          idx < 22 ? 'Balanced' : (personalities[(idx + 4) % personalities.length] ?? 'Balanced'),
        attributes: {
          determination: idx < 22 ? 9 + (idx % 4) : 11 + (idx % 4),
          leadership: idx < 22 ? 6 + (idx % 4) : 10 + (idx % 5),
        },
      }),
    );

    const targets: RecruitmentTarget[] = Array.from({ length: 500 }, (_, idx) =>
      makeTarget({
        uid: 50_000 + idx,
        name: `Market Mentor ${idx}`,
        primaryPosition: positions[idx % positions.length] ?? 'MC',
        age: 26 + (idx % 9),
        isFreeAgent: idx % 10 === 0,
        personality: personalities[idx % 6] ?? 'Professional',
        transferValue: idx % 10 === 0 ? 0 : 250_000 + (idx % 12) * 200_000,
        demandedWageEur: 6_000 + (idx % 15) * 2_000,
        attributes: {
          determination: 14 + (idx % 7),
          leadership: 12 + (idx % 9),
        },
      }),
    );

    const { result } = measureWithGuardrail({
      label: 'findMentorMarketSignings on 60-player squad + 500 targets',
      warmup: () => {
        findMentorMarketSignings(squad.slice(0, 10), targets.slice(0, 20), [], {
          maxFee: 5_000_000,
          maxWageWeekly: 100_000,
        });
      },
      run: () =>
        findMentorMarketSignings(squad, targets, [], {
          maxFee: 5_000_000,
          maxWageWeekly: 100_000,
        }),
    });

    assert.equal(result.totalTargetsCount, 500);
    assert.ok(
      result.evaluatedCount <= MAX_MARKET_SIMULATION_CANDIDATES,
      `expected evaluatedCount <= ${MAX_MARKET_SIMULATION_CANDIDATES}, got ${result.evaluatedCount}`,
    );
    assert.ok(
      result.candidates.length <= MAX_MENTOR_MARKET_RESULTS,
      `expected candidates <= ${MAX_MENTOR_MARKET_RESULTS}, got ${result.candidates.length}`,
    );
    assert.ok(result.candidates.length > 0);
    for (let i = 1; i < result.candidates.length; i += 1) {
      assert.ok(
        result.candidates[i - 1]!.marginalGain >= result.candidates[i]!.marginalGain,
        'candidates must be sorted by descending marginalGain',
      );
    }
    assert.equal(result.candidates.filter((c) => c.isBestValue).length, 1);
  });

  test('returns empty candidates gracefully when targets or squad are empty', () => {
    const emptyTargets = findMentorMarketSignings(buildMentorStarvedSquad(), [], []);
    assert.equal(emptyTargets.candidates.length, 0);
    assert.equal(emptyTargets.totalTargetsCount, 0);

    const emptySquad = findMentorMarketSignings([], [makeTarget({ name: 'Mentor' })], []);
    assert.equal(emptySquad.candidates.length, 0);
  });

  test('R658: enforces valuation guards, GK isolation, personality fidelity, and null-safe attributes', () => {
    const squad = buildMentorStarvedSquad();
    const targets: RecruitmentTarget[] = [
      makeTarget({
        uid: 9501,
        name: 'Unset Fee Mentor',
        primaryPosition: 'MC',
        age: 29,
        isFreeAgent: false,
        personality: 'Model Citizen',
        transferValue: 0,
        transferValueState: 'unset',
        demandedWageEur: 8_000,
        attributes: { determination: 18, leadership: 17 },
      }),
      makeTarget({
        uid: 9502,
        name: 'Capped Fee Mentor',
        primaryPosition: 'MC',
        age: 29,
        isFreeAgent: false,
        personality: 'Model Citizen',
        transferValue: 2_147_483_647,
        transferValueState: 'capped',
        demandedWageEur: 9_000,
        attributes: { determination: 18, leadership: 17 },
      }),
      makeTarget({
        uid: 9503,
        name: 'Known Fee Mentor',
        primaryPosition: 'MC',
        age: 28,
        isFreeAgent: false,
        personality: 'Professional',
        transferValue: 500_000,
        transferValueState: 'ok',
        demandedWageEur: 10_000,
        attributes: { determination: 16, leadership: 15 },
      }),
      makeTarget({
        uid: 9504,
        name: 'Free Agent GK Mentor',
        primaryPosition: 'GK',
        age: 31,
        isFreeAgent: true,
        personality: 'Model Citizen',
        transferValue: 0,
        transferValueState: 'zero',
        demandedWageEur: 6_000,
        attributes: { determination: 19, leadership: 18 },
      }),
      makeTarget({
        uid: 9505,
        name: 'Empty Personality High Det',
        primaryPosition: 'MC',
        age: 28,
        isFreeAgent: true,
        personality: '',
        transferValue: 0,
        transferValueState: 'zero',
        demandedWageEur: 6_000,
        attributes: { determination: 16, leadership: 16 },
      }),
    ];

    // 1. maxFee: 0 excludes unset and capped targets, GK mentor (no GK mentees), and empty-personality neutral target
    const freeOnly = findMentorMarketSignings(squad, targets, [], { maxFee: 0 });
    assert.equal(freeOnly.candidates.length, 0);

    // 2. Without maxFee: unset & capped resolve to effectiveFee: null, GK & empty-personality are excluded,
    // and known-fee candidate wins isBestValue over null-fee candidates
    const uncapped = findMentorMarketSignings(squad, targets, []);
    const byName = new Map(uncapped.candidates.map((c) => [c.name, c]));
    assert.equal(byName.get('Unset Fee Mentor')?.effectiveFee, null);
    assert.equal(byName.get('Capped Fee Mentor')?.effectiveFee, null);
    assert.equal(byName.get('Known Fee Mentor')?.effectiveFee, 500_000);
    assert.equal(byName.get('Known Fee Mentor')?.isBestValue, true);
    assert.equal(byName.get('Unset Fee Mentor')?.isBestValue, false);
    assert.equal(byName.get('Capped Fee Mentor')?.isBestValue, false);
    assert.equal(byName.has('Free Agent GK Mentor'), false);
    assert.equal(byName.has('Empty Personality High Det'), false);

    // 3. buildSquadInfluenceMapData handles undefined player.attributes safely
    const sparsePlayer = {
      ...makePlayer({ id: 'sparse-1', uid: 9999, name: 'Sparse Player' }),
      attributes: undefined as unknown as PlayerRecord['attributes'],
    };
    const mapData = buildSquadInfluenceMapData([sparsePlayer]);
    assert.equal(mapData.points.length, 1);
    assert.equal(mapData.points[0]?.determination, null);
    assert.equal(mapData.points[0]?.leadership, null);
  });

  test('prepareMentorMarketIndex + queryMentorMarketIndex matches findMentorMarketSignings and reuses simulation cache', () => {
    const squad = buildMentorStarvedSquad();
    const targets: RecruitmentTarget[] = [
      makeTarget({
        uid: 9601,
        name: 'Elite Expensive Mentor',
        primaryPosition: 'MC',
        age: 29,
        personality: 'Model Citizen',
        transferValue: 3_000_000,
        demandedWageEur: 25_000,
        playerReputation: 7000,
        attributes: { determination: 19, leadership: 18 },
      }),
      makeTarget({
        uid: 9602,
        name: 'Value Mid Mentor',
        primaryPosition: 'MC',
        age: 31,
        personality: 'Model Professional',
        transferValue: 600_000,
        demandedWageEur: 11_000,
        playerReputation: 5500,
        attributes: { determination: 18, leadership: 17 },
      }),
      makeTarget({
        uid: 9603,
        name: 'Free Veteran Mentor',
        primaryPosition: 'MC',
        age: 34,
        isFreeAgent: true,
        personality: 'Professional',
        transferValue: 0,
        demandedWageEur: 6_000,
        playerReputation: 4800,
        attributes: { determination: 17, leadership: 16 },
      }),
      makeTarget({
        uid: 9604,
        name: 'Unscouted Mentor',
        primaryPosition: 'MC',
        age: 30,
        personality: '',
        attributes: {},
      }),
    ];

    const index = prepareMentorMarketIndex(squad, targets, [], '2027-01-15');
    assert.equal(index.empty, false);
    assert.equal(index.missingAttributeCount, 1);
    assert.equal(index.simulationCache.size, 0);

    const filterCases = [
      {},
      { maxFee: 1_000_000 },
      { maxFee: 1_000_000, maxWageWeekly: 10_000 },
      { maxAge: 31 },
      { clubReputation: 4200 },
      { maxAge: 25 },
    ];

    for (const opts of filterCases) {
      const fromIndex = queryMentorMarketIndex(index, opts);
      const fromDirect = findMentorMarketSignings(squad, targets, [], {
        ...opts,
        saveDate: '2027-01-15',
      });

      assert.equal(fromIndex.baselineScore, fromDirect.baselineScore);
      assert.equal(fromIndex.eligiblePoolCount, fromDirect.eligiblePoolCount);
      assert.equal(fromIndex.evaluatedCount, fromDirect.evaluatedCount);
      assert.equal(fromIndex.missingAttributeCount, fromDirect.missingAttributeCount);
      assert.equal(fromIndex.totalTargetsCount, fromDirect.totalTargetsCount);
      assert.deepEqual(
        fromIndex.candidates.map((c) => ({
          name: c.name,
          marginalGain: c.marginalGain,
          groupImpactLabel: c.groupImpactLabel,
          isBestValue: c.isBestValue,
        })),
        fromDirect.candidates.map((c) => ({
          name: c.name,
          marginalGain: c.marginalGain,
          groupImpactLabel: c.groupImpactLabel,
          isBestValue: c.isBestValue,
        })),
      );
    }

    // All 3 eligible candidates were simulated once and cached on the prepared index
    assert.equal(index.simulationCache.size, 3);

    // Empty prepared index degrades cleanly
    const emptyIndex = prepareMentorMarketIndex([], targets, []);
    assert.equal(emptyIndex.empty, true);
    const emptyResult = queryMentorMarketIndex(emptyIndex, { maxFee: 1_000_000 });
    assert.equal(emptyResult.candidates.length, 0);
    assert.equal(emptyResult.totalTargetsCount, targets.length);
  });

  test('R873: simulateMentorMarketCandidate matches buildMentoringOptimizationPlan across existing groups, GK isolation, tie-breaks, and byNormName fallback', () => {
    const squad: PlayerRecord[] = [
      makePlayer({
        id: 'gk-m1',
        uid: 3001,
        name: 'GK Vet',
        position: 'GK',
        age: 31,
        personality: 'Professional',
        attributes: { determination: 15, leadership: 14 },
      }),
      makePlayer({
        id: 'gk-y1',
        uid: 3002,
        name: 'GK Kid A',
        position: 'GK',
        age: 19,
        ability: 2.0,
        potential: 4.5,
        personality: 'Balanced',
        attributes: { determination: 12, leadership: 8 },
      }),
      makePlayer({
        id: 'gk-y2',
        uid: 3003,
        name: 'GK Kid B',
        position: 'GK',
        age: 18,
        ability: 1.8,
        potential: 4.2,
        personality: 'Balanced',
        attributes: { determination: 11, leadership: 7 },
      }),
      makePlayer({
        id: 'dc-m1',
        uid: 3004,
        name: 'Anchor CB',
        position: 'DC',
        age: 29,
        personality: 'Resolute',
        attributes: { determination: 16, leadership: 15 },
      }),
      makePlayer({
        id: 'dc-y1',
        uid: 3005,
        name: 'Young CB A',
        position: 'DC',
        age: 19,
        ability: 2.2,
        potential: 4.5,
        personality: 'Balanced',
        attributes: { determination: 12, leadership: 8 },
      }),
      makePlayer({
        id: 'dc-y2',
        uid: 3006,
        name: 'Young CB B',
        position: 'DC',
        age: 20,
        ability: 2.3,
        potential: 4.4,
        personality: 'Balanced',
        attributes: { determination: 13, leadership: 9 },
      }),
      makePlayer({
        id: 'mc-y1',
        uid: 3007,
        name: 'Young Mid A',
        position: 'MC',
        age: 19,
        ability: 2.1,
        potential: 4.6,
        personality: 'Balanced',
        attributes: { determination: 11, leadership: 8 },
      }),
      makePlayer({
        id: 'mc-y2',
        uid: 3008,
        name: 'Young Mid B',
        position: 'MC',
        age: 18,
        ability: 2.0,
        potential: 4.5,
        personality: 'Balanced',
        attributes: { determination: 10, leadership: 7 },
      }),
    ];

    // Existing group 1 is clean; existing group 2 references a departed player "Departed Captain"
    const existingGroups = [
      {
        groupNumber: 1,
        label: 'Defenders Core',
        members: ['Anchor CB', 'Young CB A', 'Young CB B'],
      },
      {
        groupNumber: 2,
        label: 'Legacy Midfield',
        members: ['Departed Captain', 'Young Mid A', 'Young Mid B'],
      },
    ];

    const context = prepareMentoringSolverContext(squad, existingGroups);
    const candidates: PlayerRecord[] = [
      // Normal outfield mentor
      makePlayer({
        id: 'sim-mid-1',
        uid: 9101,
        name: 'Midfield Leader',
        position: 'MC',
        age: 29,
        personality: 'Model Citizen',
        attributes: { determination: 18, leadership: 17 },
      }),
      // Identical tie-break candidate with different id
      makePlayer({
        id: 'sim-mid-2',
        uid: 9102,
        name: 'Midfield Twin',
        position: 'MC',
        age: 29,
        personality: 'Model Citizen',
        attributes: { determination: 18, leadership: 17 },
      }),
      // GK mentor testing GK isolation
      makePlayer({
        id: 'sim-gk-1',
        uid: 9103,
        name: 'Elite GK Vet',
        position: 'GK',
        age: 32,
        personality: 'Model Professional',
        attributes: { determination: 19, leadership: 18 },
      }),
      // Shares normalized name with departed member in existingGroups (byNormName fallback)
      makePlayer({
        id: 'sim-departed-match',
        uid: 9104,
        name: '  departed captain ',
        position: 'MC',
        age: 30,
        personality: 'Model Citizen',
        attributes: { determination: 18, leadership: 16 },
      }),
      // Ineligible mentor (low det risk personality) exercises non-mentor fallback path
      makePlayer({
        id: 'sim-ineligible',
        uid: 9105,
        name: 'Slack Senior',
        position: 'ST',
        age: 28,
        personality: 'Slack',
        attributes: { determination: 4, leadership: 5 },
      }),
    ];

    for (const candidate of candidates) {
      const sim = simulateMentorMarketCandidate(context, candidate);
      const refPlan = buildMentoringOptimizationPlan([...squad, candidate], existingGroups);
      const refAssigned = refPlan.recommendedGroups.find((g) =>
        g.mentors.some((m) => m.playerId === candidate.id),
      );
      assert.equal(
        sim.groupCount,
        refPlan.recommendedGroups.length,
        `groupCount for ${candidate.id}`,
      );
      if (refAssigned) {
        assert.ok(sim.assignedGroup, `expected assignedGroup for ${candidate.id}`);
        assert.equal(sim.assignedGroup.groupIndex, refAssigned.groupIndex);
        assert.equal(sim.assignedGroup.unitLabel, refAssigned.unitLabel);
        assert.deepEqual(
          sim.assignedGroup.menteeIds,
          refAssigned.mentees.map((y) => y.playerId),
        );
      } else {
        assert.equal(sim.assignedGroup, null);
      }
    }
  });

  test('R873: prepared solver context keeps 30-to-120 first-team player + 2,000 target market queries responsive', () => {
    const positions = ['GK', 'DC', 'DL', 'DR', 'DM', 'MC', 'AMC', 'AML', 'AMR', 'ST'];
    const personalities = [
      'Model Citizen',
      'Model Professional',
      'Professional',
      'Perfectionist',
      'Resolute',
      'Driven',
      'Balanced',
      'Fickle',
    ];
    const targets: RecruitmentTarget[] = Array.from({ length: 2_000 }, (_, idx) =>
      makeTarget({
        uid: 80_000 + idx,
        name: `Bench Mentor ${idx}`,
        primaryPosition: positions[idx % positions.length] ?? 'MC',
        age: 26 + (idx % 9),
        isFreeAgent: idx % 10 === 0,
        personality: personalities[idx % 6] ?? 'Professional',
        transferValue: idx % 10 === 0 ? 0 : 250_000 + (idx % 12) * 200_000,
        demandedWageEur: 6_000 + (idx % 15) * 2_000,
        attributes: {
          determination: 14 + (idx % 7),
          leadership: 12 + (idx % 9),
        },
      }),
    );

    for (const squadSize of [30, 120]) {
      const squad: PlayerRecord[] = Array.from({ length: squadSize }, (_, idx) =>
        makePlayer({
          id: `r873-${squadSize}-${idx}`,
          uid: 10_000 + squadSize * 200 + idx,
          name: `Squad ${squadSize} Player ${idx}`,
          position: positions[idx % positions.length] ?? 'MC',
          age: idx % 2 === 0 ? 18 + (idx % 4) : 25 + (idx % 9),
          ability: idx % 2 === 0 ? 2.0 : 3.2,
          potential: idx % 2 === 0 ? 4.5 : 3.5,
          status: idx % 2 === 0 ? 'Youth' : 'Starter',
          squadUnit: 'First Team',
          personality:
            idx % 2 === 0
              ? 'Balanced'
              : (personalities[(idx + 3) % personalities.length] ?? 'Balanced'),
          attributes: {
            determination: idx % 2 === 0 ? 9 + (idx % 4) : 12 + (idx % 6),
            leadership: idx % 2 === 0 ? 6 + (idx % 4) : 11 + (idx % 6),
          },
        }),
      );

      const index = prepareMentorMarketIndex(squad, targets, []);
      const { result } = measureWithGuardrail({
        label: `R873 queryMentorMarketIndex (${squadSize} FT players, 2,000 targets)`,
        run: () =>
          queryMentorMarketIndex(index, {
            maxFee: 5_000_000,
            maxWageWeekly: 100_000,
          }),
      });
      assert.equal(result.totalTargetsCount, 2_000);
      assert.ok(result.evaluatedCount <= MAX_MARKET_SIMULATION_CANDIDATES);
    }
  });

  test('R903: market scoring treats undecoded ability === 0 headroom as 0 instead of inflating marginal gain', () => {
    const mkSquad = (menteeAbility: number): PlayerRecord[] => [
      makePlayer({
        id: 'y-1',
        uid: 9301,
        name: 'Prospect One',
        position: 'MC',
        age: 19,
        ability: menteeAbility,
        potential: 4.5,
        personality: 'Balanced',
        attributes: { determination: 11, leadership: 7 },
      }),
      makePlayer({
        id: 'y-2',
        uid: 9302,
        name: 'Prospect Two',
        position: 'MC',
        age: 18,
        ability: menteeAbility,
        potential: 4.5,
        personality: 'Balanced',
        attributes: { determination: 10, leadership: 7 },
      }),
    ];

    const target = makeTarget({
      uid: 9399,
      name: 'Mentor Signing',
      primaryPosition: 'MC',
      age: 29,
      isFreeAgent: true,
      personality: 'Model Citizen',
      transferValue: 0,
      transferValueState: 'zero',
      demandedWageEur: 5_000,
      attributes: { determination: 18, leadership: 17 },
    });

    const undecodedRes = findMentorMarketSignings(mkSquad(0), [target], []);
    const cappedRes = findMentorMarketSignings(mkSquad(4.5), [target], []);
    const realHeadroomRes = findMentorMarketSignings(mkSquad(2.0), [target], []);

    const undecodedGain = undecodedRes.candidates[0]?.marginalGain ?? 0;
    const cappedGain = cappedRes.candidates[0]?.marginalGain ?? 0;
    const realHeadroomGain = realHeadroomRes.candidates[0]?.marginalGain ?? 0;

    assert.equal(undecodedGain, cappedGain);
    assert.ok(
      realHeadroomGain > undecodedGain,
      `Expected real headroom gain (${realHeadroomGain}) > undecoded ability=0 gain (${undecodedGain})`,
    );
  });

  test('unknown mentor wages resolve to null, never steal isBestValue, and lose wage tie-breaks to known wages', () => {
    const squad = buildMentorStarvedSquad();

    // 1. Weaker mentor with unknown wage must NOT steal isBestValue from stronger mentor earning 5,000/wk
    const strongerKnownWage = makeTarget({
      uid: 9701,
      name: 'Stronger Known Wage Mentor',
      primaryPosition: 'MC',
      age: 30,
      isFreeAgent: true,
      personality: 'Model Citizen',
      transferValue: 0,
      transferValueState: 'zero',
      demandedWageEur: 5_000,
      attributes: { determination: 19, leadership: 18 },
    });
    const weakerUnknownWage = makeTarget({
      uid: 9702,
      name: 'Weaker Unknown Wage Mentor',
      primaryPosition: 'MC',
      age: 30,
      isFreeAgent: true,
      personality: 'Professional',
      transferValue: 0,
      transferValueState: 'zero',
      demandedWageEur: 0,
      currentWagePw: 0,
      attributes: { determination: 16, leadership: 15 },
    });

    const bestValueRes = findMentorMarketSignings(
      squad,
      [weakerUnknownWage, strongerKnownWage],
      [],
    );
    const byName = new Map(bestValueRes.candidates.map((c) => [c.name, c]));
    const strongCand = byName.get('Stronger Known Wage Mentor');
    const weakCand = byName.get('Weaker Unknown Wage Mentor');
    assert.ok(strongCand && weakCand);
    assert.equal(strongCand.effectiveWageWeekly, 5_000);
    assert.equal(weakCand.effectiveWageWeekly, null);
    assert.ok(strongCand.marginalGain > weakCand.marginalGain);
    assert.equal(strongCand.isBestValue, true);
    assert.equal(weakCand.isBestValue, false);

    // 2. Identical mentors with same fee: known-wage target beats unknown-wage target on wage tie-break
    const tieUnknown = makeTarget({
      uid: 9703,
      name: 'Alpha Unknown Wage Mentor',
      primaryPosition: 'MC',
      age: 29,
      isFreeAgent: true,
      personality: 'Model Citizen',
      transferValue: 0,
      transferValueState: 'zero',
      demandedWageEur: 0,
      currentWagePw: undefined,
      attributes: { determination: 18, leadership: 17 },
    });
    const tieKnown = makeTarget({
      uid: 9704,
      name: 'Zeta Known Wage Mentor',
      primaryPosition: 'MC',
      age: 29,
      isFreeAgent: true,
      personality: 'Model Citizen',
      transferValue: 0,
      transferValueState: 'zero',
      demandedWageEur: 5_000,
      attributes: { determination: 18, leadership: 17 },
    });

    const tieRes = findMentorMarketSignings(squad, [tieUnknown, tieKnown], []);
    assert.equal(tieRes.candidates.length, 2);
    assert.equal(tieRes.candidates[0]?.name, 'Zeta Known Wage Mentor');
    assert.equal(tieRes.candidates[0]?.effectiveWageWeekly, 5_000);
    assert.equal(tieRes.candidates[0]?.isBestValue, true);
    assert.equal(tieRes.candidates[1]?.name, 'Alpha Unknown Wage Mentor');
    assert.equal(tieRes.candidates[1]?.effectiveWageWeekly, null);
    assert.equal(tieRes.candidates[1]?.isBestValue, false);
  });

  test('R945: queryMentorMarketIndexAsync matches sync output, yields across slices, updates cache count, and aborts cleanly', async () => {
    const squad = buildMentorStarvedSquad();
    const targets: RecruitmentTarget[] = Array.from({ length: 12 }, (_, idx) =>
      makeTarget({
        uid: 9800 + idx,
        name: `Async Mentor ${idx + 1}`,
        primaryPosition: idx % 2 === 0 ? 'MC' : 'DC',
        age: 27 + (idx % 6),
        isFreeAgent: idx % 3 === 0,
        transferValue: idx % 3 === 0 ? 0 : 250_000 + idx * 100_000,
        demandedWageEur: 4_000 + idx * 1_000,
        personality: idx % 2 === 0 ? 'Model Citizen' : 'Model Professional',
        attributes: { determination: 17 + (idx % 3), leadership: 15 + (idx % 4) },
      }),
    );

    const syncIndex = prepareMentorMarketIndex(squad, targets, []);
    const asyncIndex = prepareMentorMarketIndex(squad, targets, []);
    const filterOpts = { maxAge: 34, maxFee: 5_000_000, maxWageWeekly: 25_000 };

    assert.equal(countUncachedMentorMarketCandidates(asyncIndex, filterOpts), 12);

    const syncResult = queryMentorMarketIndex(syncIndex, filterOpts);
    const progressTicks: Array<{ processed: number; total: number }> = [];
    const asyncResult = await queryMentorMarketIndexAsync(asyncIndex, filterOpts, {
      sliceBudgetMs: 0,
      onProgress: (p) => progressTicks.push(p),
    });

    assert.ok(asyncResult !== null);
    assert.equal(countUncachedMentorMarketCandidates(asyncIndex, filterOpts), 0);
    assert.ok(progressTicks.length >= 2);
    assert.deepEqual(progressTicks[progressTicks.length - 1], { processed: 12, total: 12 });

    // Exact parity on all fields except wall-clock durationMs
    assert.deepEqual(asyncResult.candidates, syncResult.candidates);
    assert.equal(asyncResult.baselineScore, syncResult.baselineScore);
    assert.equal(asyncResult.evaluatedCount, syncResult.evaluatedCount);
    assert.equal(asyncResult.eligiblePoolCount, syncResult.eligiblePoolCount);
    assert.equal(asyncResult.missingAttributeCount, syncResult.missingAttributeCount);
    assert.equal(asyncResult.totalTargetsCount, syncResult.totalTargetsCount);

    // Pre-aborted signal returns null immediately without simulating
    const preAbortedIndex = prepareMentorMarketIndex(squad, targets, []);
    const preController = new AbortController();
    preController.abort();
    const preAbortedResult = await queryMentorMarketIndexAsync(preAbortedIndex, filterOpts, {
      signal: preController.signal,
    });
    assert.equal(preAbortedResult, null);
    assert.equal(countUncachedMentorMarketCandidates(preAbortedIndex, filterOpts), 12);

    // Mid-run abort stops remaining candidates and returns null
    const midIndex = prepareMentorMarketIndex(squad, targets, []);
    const midController = new AbortController();
    const midResult = await queryMentorMarketIndexAsync(midIndex, filterOpts, {
      signal: midController.signal,
      sliceBudgetMs: 0,
      onProgress: () => {
        midController.abort();
      },
    });
    assert.equal(midResult, null);
    assert.ok(
      countUncachedMentorMarketCandidates(midIndex, filterOpts) > 0 &&
        countUncachedMentorMarketCandidates(midIndex, filterOpts) < 12,
      'Expected mid-run abort to stop partway through uncached candidates',
    );
  });

  test('R966: buildSquadInfluenceMapData and prepareMentorMarketIndex exclude loaned-out players while keeping them in squadUids/squadNames', () => {
    const loanedOutCaptain: PlayerRecord & { isLoanedOut?: boolean } = {
      ...makePlayer({
        id: 'lo1',
        uid: 5001,
        name: 'Loaned Captain',
        position: 'MC',
        age: 30,
        ability: 4.5,
        potential: 4.5,
        squadUnit: 'First Team',
        personality: 'Model Citizen',
        onLoan: true,
        attributes: {
          ...makePlayer({ id: 'tmp', uid: 1, name: 'tmp' }).attributes,
          determination: 19,
          leadership: 19,
        },
      }),
      isLoanedOut: true,
    };
    const loanedOutLegacy = makePlayer({
      id: 'lo2',
      uid: 5002,
      name: 'Cached Loaned Out',
      position: 'DC',
      age: 28,
      ability: 3.5,
      potential: 3.5,
      squadUnit: 'First Team',
      personality: 'Casual',
      onLoan: true,
      teamType: 5,
      ownerTeamType: 0,
      loanDetails: null,
      attributes: {
        ...makePlayer({ id: 'tmp2', uid: 2, name: 'tmp2' }).attributes,
        determination: 8,
        leadership: 16,
      },
    });
    const youthReserve = makePlayer({
      id: 'u21-1',
      uid: 5003,
      name: 'Reserve Youth',
      position: 'MC',
      age: 19,
      ability: 2.0,
      potential: 4.5,
      squadUnit: 'U21',
      personality: 'Balanced',
    });

    // Even when First Team pool is empty (only U21 + loaned-out players), fallback must exclude loaned-out players
    const mapData = buildSquadInfluenceMapData(
      [loanedOutCaptain, loanedOutLegacy, youthReserve],
      [],
    );
    assert.deepEqual(
      mapData.points.map((pt) => pt.playerId),
      ['u21-1'],
    );
    assert.equal(mapData.links.length, 0);

    // Mentor market fallback excludes loaned-out players from squadMutable, yet still blocks signing them by UID/name
    const marketIndex = prepareMentorMarketIndex(
      [loanedOutCaptain, loanedOutLegacy, youthReserve],
      [
        makeTarget({ uid: 5001, name: 'Loaned Captain', primaryPosition: 'MC' }),
        makeTarget({ uid: 9999, name: 'Cached Loaned Out', primaryPosition: 'DC' }),
        makeTarget({ uid: 8888, name: 'External Mentor', primaryPosition: 'MC' }),
      ],
      [],
    );
    assert.deepEqual(
      marketIndex.squadMutable.map((p) => p.id),
      ['u21-1'],
    );
    assert.deepEqual(
      marketIndex.preparedCandidates.map((c) => c.target.uid),
      [8888],
    );
  });
});

describe('R605: static zero-raw-CA/PA guardrail', () => {
  test('R605 mentoring map and market modules never reference raw CA/PA or hidden attributes', () => {
    const files = [
      'src/utils/mentoringMapAndMarket.ts',
      'src/components/MentoringInfluenceMap.tsx',
      'src/components/MentoringMarketFinder.tsx',
    ];
    const forbidden = [
      /\bcurrentAbility\b/,
      /\bpotentialAbility\b/,
      /\brawCa\b/i,
      /\brawPa\b/i,
      /\bhiddenAttributes\b/,
      /\bambition\b/,
      /\bprofessionalism\b/,
      /\bloyalty\b/,
      /\btemperament\b/,
    ];
    for (const relPath of files) {
      const source = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      for (const pattern of forbidden) {
        assert.doesNotMatch(
          source,
          pattern,
          `${relPath} must not reference hidden attribute / raw CA/PA pattern ${pattern}`,
        );
      }
    }
  });
});
