/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ShortlistTargetAdvice } from './shortlistAdviceEngine';
import {
  GK_VISIBLE_ATTRIBUTE_KEYS,
  LOW_CONFIDENCE_SHARED_ATTR_THRESHOLD,
  OUTFIELD_VISIBLE_ATTRIBUTE_KEYS,
  rankSimilarReplacements,
} from './playerSimilarityEngine';

function buildFullOutfieldAttrs(
  overrides: Partial<PlayerRecord['attributes']> = {},
): PlayerRecord['attributes'] {
  const base: Record<string, number> = {};
  OUTFIELD_VISIBLE_ATTRIBUTE_KEYS.forEach((key, idx) => {
    base[key] = 10 + (idx % 7);
  });
  return { ...base, ...overrides } as PlayerRecord['attributes'];
}

function buildFullGkAttrs(
  overrides: Partial<PlayerRecord['attributes']> = {},
): PlayerRecord['attributes'] {
  const base: Record<string, number> = {};
  GK_VISIBLE_ATTRIBUTE_KEYS.forEach((key, idx) => {
    base[key] = 10 + (idx % 7);
  });
  return { ...base, ...overrides } as PlayerRecord['attributes'];
}

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    uid: 1001,
    number: 8,
    name: 'Marcus Lindholm',
    position: 'MC',
    age: 31,
    ability: 3.5,
    potential: 3.5,
    wagePw: 68_000,
    expires: '30/06/2027',
    nation: 'Sweden',
    apps: '28 (2)',
    minutes: 2300,
    rating: 7.21,
    goals: 5,
    xG: 4.1,
    xGPer90: 0.16,
    assists: 7,
    xA: 6.4,
    xAPer90: 0.25,
    drbPer90: 1.2,
    prPassesPer90: 6.4,
    hdrPct: 48,
    intPer90: 1.8,
    tckPct: 72,
    personality: 'Model Professional',
    status: 'Starter',
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: buildFullOutfieldAttrs({
      vision: 16,
      passing: 16,
      workRate: 16,
      stamina: 15,
      decisions: 15,
      pace: 11,
    }),
    ...overrides,
  };
}

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 2001,
    name: 'Lukas Bergstrom',
    age: 24,
    nationality: 'Sweden',
    primaryPosition: 'MC',
    currentClub: 'Malmo FF',
    isFreeAgent: false,
    contractExpiryMonths: 14,
    demandedWageEur: 42_000,
    attributes: buildFullOutfieldAttrs({
      vision: 16,
      passing: 15,
      workRate: 16,
      stamina: 15,
      decisions: 15,
      pace: 12,
    }),
    ...overrides,
  };
}

function makeAdvice(target: RecruitmentTarget, passesBudgetGate: boolean): ShortlistTargetAdvice {
  return {
    target,
    budget: {
      passesBudgetGate,
      dealRoute: passesBudgetGate ? 'cash_fee' : 'not_for_sale',
      estimatedFee: passesBudgetGate ? 2_500_000 : 25_000_000,
      feeLabel: passesBudgetGate ? '£2.5M' : '£25.0M',
      expectedWagePw: target.demandedWageEur,
      netWeeklyWageDelta: -10_000,
      budgetSummary: passesBudgetGate
        ? 'Passes Strict Club Budget Gate'
        : 'Exceeds transfer budget',
      whenViableNote: null,
    },
  } as unknown as ShortlistTargetAdvice;
}

function rankSingleSimilarity(departingPlayer: PlayerRecord, candidate: RecruitmentTarget) {
  const ranked = rankSimilarReplacements({ departingPlayer, candidates: [candidate] });
  assert.equal(ranked.length, 1);
  return ranked[0].similarity;
}

describe('playerSimilarityEngine (R450)', () => {
  test('uses exactly 36 visible outfield attributes and 35 visible GK attributes', () => {
    assert.equal(OUTFIELD_VISIBLE_ATTRIBUTE_KEYS.length, 36);
    assert.equal(GK_VISIBLE_ATTRIBUTE_KEYS.length, 35);
    assert.equal(new Set(OUTFIELD_VISIBLE_ATTRIBUTE_KEYS).size, 36);
    assert.equal(new Set(GK_VISIBLE_ATTRIBUTE_KEYS).size, 35);
  });

  test('identical outfield and goalkeeper profiles score 100% with full confidence', () => {
    const outfieldSource = makePlayer();
    const identicalOutfield = makeTarget({ attributes: { ...outfieldSource.attributes } });
    const outfieldRes = rankSingleSimilarity(outfieldSource, identicalOutfield);

    assert.equal(outfieldRes.isCompatible, true);
    assert.equal(outfieldRes.isGoalkeeper, false);
    assert.equal(outfieldRes.similarityPct, 100);
    assert.equal(outfieldRes.pearsonCorrelation, 1);
    assert.equal(outfieldRes.sharedAttributeCount, 36);
    assert.equal(outfieldRes.confidence, 'high');
    assert.equal(outfieldRes.isLowConfidence, false);
    assert.equal(outfieldRes.keyGaps.length, 0);
    assert.equal(outfieldRes.topMatchingAttributes.length, 3);

    const gkAttrs = buildFullGkAttrs({ reflexes: 17, handling: 16, oneOnOnes: 16 });
    const gkSource = makePlayer({ position: 'GK', attributes: gkAttrs });
    const identicalGk = makeTarget({ primaryPosition: 'GK', attributes: { ...gkAttrs } });
    const gkRes = rankSingleSimilarity(gkSource, identicalGk);

    assert.equal(gkRes.isCompatible, true);
    assert.equal(gkRes.isGoalkeeper, true);
    assert.equal(gkRes.similarityPct, 100);
    assert.equal(gkRes.sharedAttributeCount, 35);
    assert.equal(gkRes.confidence, 'high');
  });

  test('identical flat attribute profiles score 100% without NaN', () => {
    const flatAttrs: Record<string, number> = {};
    for (const key of OUTFIELD_VISIBLE_ATTRIBUTE_KEYS) flatAttrs[key] = 12;
    const res = rankSingleSimilarity(
      makePlayer({ attributes: flatAttrs }),
      makeTarget({ attributes: flatAttrs }),
    );
    assert.equal(res.similarityPct, 100);
    assert.equal(Number.isNaN(res.similarityPct), false);
  });

  test('never mixes goalkeeper and outfield profiles', () => {
    const outfield = makePlayer({ position: 'MC' });
    const gkTarget = makeTarget({ primaryPosition: 'GK', attributes: buildFullGkAttrs() });
    const res1 = rankSimilarReplacements({
      departingPlayer: outfield,
      candidates: [gkTarget],
    });
    assert.deepEqual(res1, []);

    const gkPlayer = makePlayer({ position: 'GK', attributes: buildFullGkAttrs() });
    const outfieldTarget = makeTarget({ primaryPosition: 'MC' });
    const res2 = rankSimilarReplacements({
      departingPlayer: gkPlayer,
      candidates: [outfieldTarget],
    });
    assert.deepEqual(res2, []);

    const ranked = rankSimilarReplacements({
      departingPlayer: outfield,
      candidates: [gkTarget, makeTarget({ uid: 2002, name: 'Outfield Fit' })],
    });
    assert.deepEqual(
      ranked.map((r) => r.target.uid),
      [2002],
    );
  });

  test('handles partial scout reports cleanly and flags low confidence below 12 shared attributes', () => {
    const source = makePlayer();
    const partialTarget = makeTarget({
      uid: 3001,
      attributes: {
        vision: 16,
        passing: 15,
        workRate: 16,
        stamina: 15,
        decisions: 14,
        pace: 0, // invalid <= 0 ignored by readValidAttribute
        finishing: Number.NaN, // invalid ignored
        keyPace: 11, // valid scout fallback
      },
    });

    const res = rankSingleSimilarity(source, partialTarget);
    assert.equal(res.isCompatible, true);
    assert.equal(res.sharedAttributeCount, 6);
    assert.ok(res.sharedAttributeCount < LOW_CONFIDENCE_SHARED_ATTR_THRESHOLD);
    assert.equal(res.confidence, 'low');
    assert.equal(res.isLowConfidence, true);
    assert.match(res.confidenceLabel, /Low confidence/i);
    assert.ok(res.similarityPct > 0 && res.similarityPct <= 100);

    // Zero shared valid attributes returns 0% gracefully without NaN
    const emptyTarget = makeTarget({ uid: 3002, attributes: {} });
    const emptyRes = rankSingleSimilarity(source, emptyTarget);
    assert.equal(emptyRes.similarityPct, 0);
    assert.equal(emptyRes.sharedAttributeCount, 0);
    assert.equal(emptyRes.isLowConfidence, true);
  });

  test('strictly excludes raw CA/PA and hidden attributes from similarity and ranking', () => {
    const source = makePlayer();
    const baseAttrs = buildFullOutfieldAttrs({ vision: 16, passing: 15, workRate: 16 });
    const cleanTarget = makeTarget({
      uid: 4001,
      name: 'Clean Target',
      attributes: { ...baseAttrs },
    });
    const pollutedTarget = {
      ...makeTarget({ uid: 4002, name: 'Polluted Target', attributes: { ...baseAttrs } }),
      ca: 199,
      pa: 200,
      currentAbility: 199,
      potentialAbility: 200,
      consistency: 20,
      importantMatches: 20,
      attributes: {
        ...baseAttrs,
        ca: 199,
        pa: 200,
        consistency: 20,
        dirtiness: 1,
      },
    } as unknown as RecruitmentTarget;

    const cleanRes = rankSingleSimilarity(source, cleanTarget);
    const pollutedRes = rankSingleSimilarity(source, pollutedTarget);

    assert.equal(cleanRes.similarityPct, pollutedRes.similarityPct);
    assert.equal(cleanRes.sharedAttributeCount, pollutedRes.sharedAttributeCount);
    assert.deepEqual(cleanRes.topMatchingAttributes, pollutedRes.topMatchingAttributes);
    assert.deepEqual(cleanRes.keyGaps, pollutedRes.keyGaps);
  });

  test('ranks candidates by similarity, position coverage, age delta, and budget gate status, exposing strengths and gaps', () => {
    const departing = makePlayer({
      uid: 1001,
      position: 'MC',
      age: 31,
      attributes: buildFullOutfieldAttrs({
        vision: 16,
        passing: 16,
        workRate: 16,
        tackling: 15,
        strength: 15,
      }),
    });

    const bestFitBudgetReady = makeTarget({
      uid: 5001,
      name: 'Budget Ready Exact Fit',
      primaryPosition: 'MC',
      age: 24,
      attributes: buildFullOutfieldAttrs({
        vision: 16,
        passing: 16,
        workRate: 16,
        tackling: 12, // -3 gap
        strength: 11, // -4 gap
      }),
    });

    const budgetBlockedOlder = makeTarget({
      uid: 5002,
      name: 'Budget Blocked Older',
      primaryPosition: 'MC',
      age: 33,
      attributes: buildFullOutfieldAttrs({
        vision: 16,
        passing: 16,
        workRate: 16,
        tackling: 12,
        strength: 11,
      }),
    });

    const outOfPositionTarget = makeTarget({
      uid: 5003,
      name: 'Striker Candidate',
      primaryPosition: 'ST',
      age: 23,
      attributes: buildFullOutfieldAttrs({
        vision: 16,
        passing: 16,
        workRate: 16,
        tackling: 12,
        strength: 11,
      }),
    });

    const selfDuplicate = makeTarget({
      uid: 1001,
      name: 'Marcus Lindholm',
      primaryPosition: 'MC',
      attributes: { ...departing.attributes },
    });

    const adviceMap = new Map<number, ShortlistTargetAdvice>([
      [5001, makeAdvice(bestFitBudgetReady, true)],
      [5002, makeAdvice(budgetBlockedOlder, false)],
      [5003, makeAdvice(outOfPositionTarget, true)],
    ]);

    const ranked = rankSimilarReplacements({
      departingPlayer: departing,
      candidates: [outOfPositionTarget, budgetBlockedOlder, selfDuplicate, bestFitBudgetReady],
      shortlistAdviceByUid: adviceMap,
    });

    // Self duplicate excluded
    assert.equal(ranked.length, 3);
    // Budget-ready exact-position younger candidate ranks first
    assert.equal(ranked[0].target.uid, 5001);
    assert.equal(ranked[0].passesBudgetGate, true);
    assert.equal(ranked[0].positionCoverage, 'exact');
    assert.equal(ranked[0].ageDelta, -7);
    assert.ok(ranked[0].similarity.topMatchingAttributes.length > 0);
    assert.ok(ranked[0].similarity.keyGaps.some((g) => g.key === 'strength' && g.delta === -4));

    // Exact position budget-blocked vs out-of-position budget-ready: both ranked behind #1
    assert.equal(ranked[1].target.uid !== 5001 && ranked[2].target.uid !== 5001, true);
  });

  test('R482: awards exact (+18) to multi-sided natural fits, secondary (+12) to secondary overlaps, and deduplicates UID-less same-player overlaps', () => {
    const sharedAttrs = buildFullOutfieldAttrs({
      pace: 15,
      acceleration: 15,
      tackling: 14,
      crossing: 14,
      stamina: 15,
    });
    const departing = makePlayer({
      uid: undefined,
      name: 'Alex Grimaldo',
      position: 'D (L)',
      age: 29,
      attributes: sharedAttrs,
    });

    const exactDl = makeTarget({
      uid: 6001,
      name: 'Pure Left-Back',
      primaryPosition: 'D (L)',
      age: 24,
      attributes: sharedAttrs,
    });
    const exactDrl = makeTarget({
      uid: 6002,
      name: 'Two-Sided Full-Back',
      primaryPosition: 'D (RL)',
      age: 24,
      attributes: sharedAttrs,
    });
    const exactDmL = makeTarget({
      uid: 6003,
      name: 'Left Def-Mid',
      primaryPosition: 'D/M (L)',
      age: 24,
      attributes: sharedAttrs,
    });
    const exactLb = makeTarget({
      uid: 6004,
      name: 'Alias LB',
      primaryPosition: 'LB',
      age: 24,
      attributes: sharedAttrs,
    });
    const secondaryOverlap = makeTarget({
      uid: 6005,
      name: 'Secondary Left-Back',
      primaryPosition: 'D (C)',
      secondaryPositions: ['D/WB (L)'],
      age: 24,
      attributes: sharedAttrs,
    });
    const samePlayerNoUid = makeTarget({
      uid: 0,
      name: 'Alex Grimaldo',
      primaryPosition: 'D (RL)',
      age: 29,
      attributes: sharedAttrs,
    });

    const adviceMap = new Map<number, ShortlistTargetAdvice>([
      [6001, makeAdvice(exactDl, true)],
      [6002, makeAdvice(exactDrl, true)],
      [6003, makeAdvice(exactDmL, true)],
      [6004, makeAdvice(exactLb, true)],
      [6005, makeAdvice(secondaryOverlap, true)],
    ]);

    const ranked = rankSimilarReplacements({
      departingPlayer: departing,
      candidates: [exactDl, exactDrl, exactDmL, exactLb, secondaryOverlap, samePlayerNoUid],
      shortlistAdviceByUid: adviceMap,
    });

    // UID-less duplicate with overlapping multi-position string is excluded
    assert.equal(ranked.length, 5);
    assert.equal(
      ranked.some((r) => r.target.name === 'Alex Grimaldo'),
      false,
    );

    const byUid = new Map(ranked.map((r) => [r.target.uid, r]));
    const baselineScore = byUid.get(6001)!.rankScore;
    for (const uid of [6001, 6002, 6003, 6004]) {
      assert.equal(byUid.get(uid)!.positionCoverage, 'exact');
      assert.equal(byUid.get(uid)!.rankScore, baselineScore);
    }

    assert.equal(byUid.get(6005)!.positionCoverage, 'secondary');
    assert.ok(byUid.get(6005)!.rankScore < baselineScore);
  });

  test('R542: linear top-K selection and deferred detail materialization preserve exact tie-breaks, limit slicing, and edge cases', () => {
    // Construct explicit tie-break scenarios across topMatchingAttributes (min, absDelta, candidateValue, key order)
    // and keyGaps (delta, sourceValue, key order)
    const baseTen: Record<string, number> = {};
    for (const key of OUTFIELD_VISIBLE_ATTRIBUTE_KEYS) baseTen[key] = 10;

    const source = makePlayer({
      uid: 7000,
      position: 'MC',
      age: 28,
      attributes: {
        ...baseTen,
        corners: 16,
        crossing: 16,
        dribbling: 16,
        finishing: 16,
        marking: 17,
        passing: 18,
        tackling: 16,
        technique: 15,
        vision: 14,
      } as PlayerRecord['attributes'],
    });

    const candidate = makeTarget({
      uid: 7001,
      name: 'Tie Break Target',
      primaryPosition: 'MC',
      age: 24,
      attributes: {
        ...baseTen,
        // min=16, absDelta=0, cand=16 (earliest key order -> corners, crossing)
        corners: 16,
        crossing: 16,
        // min=16, absDelta=1, cand=17 (worse absDelta than 0, better than absDelta=2)
        dribbling: 17,
        // min=16, absDelta=2, cand=18
        finishing: 18,
        // key gaps: delta=-4 (marking: 17->13, passing: 18->14 -> higher sourceValue passing wins!)
        marking: 13,
        passing: 14,
        // delta=-3 (tackling: 16->13)
        tackling: 13,
        // delta=-2 (technique: 15->13, vision: 14->12)
        technique: 13,
        vision: 12,
      },
    });

    const sim = rankSingleSimilarity(source, candidate);
    assert.deepEqual(
      sim.topMatchingAttributes.map((a) => a.key),
      ['corners', 'crossing', 'dribbling'],
    );
    assert.deepEqual(
      sim.keyGaps.map((g) => ({ key: g.key, delta: g.delta, sourceValue: g.sourceValue })),
      [
        { key: 'passing', delta: -4, sourceValue: 18 },
        { key: 'marking', delta: -4, sourceValue: 17 },
      ],
    );

    // 1 shared attribute edge case
    const oneSharedRes = rankSingleSimilarity(
      makePlayer({ attributes: { passing: 15 } as PlayerRecord['attributes'] }),
      makeTarget({ attributes: { passing: 13 } }),
    );
    assert.equal(oneSharedRes.sharedAttributeCount, 1);
    assert.equal(oneSharedRes.pearsonCorrelation, null);
    assert.equal(oneSharedRes.similarityPct, Math.round((1 - 2 / 19) * 100));
    assert.equal(oneSharedRes.topMatchingAttributes.length, 1);
    assert.equal(oneSharedRes.keyGaps.length, 1);

    // Limit slicing parity: rankSimilarReplacements with limit matches unbounded.slice(0, limit) bit-for-bit
    const pool: RecruitmentTarget[] = Array.from({ length: 30 }, (_, idx) =>
      makeTarget({
        uid: 8000 + idx,
        name: `Candidate ${String(29 - idx).padStart(2, '0')}`,
        primaryPosition: idx % 5 === 0 ? 'GK' : idx % 3 === 0 ? 'MC' : idx % 3 === 1 ? 'DM' : 'ST',
        secondaryPositions: idx % 4 === 0 ? ['MC'] : [],
        age: 19 + (idx % 12),
        attributes: buildFullOutfieldAttrs({
          vision: 11 + (idx % 7),
          passing: 12 + (idx % 6),
          tackling: 10 + (idx % 8),
        }),
      }),
    );

    const unbounded = rankSimilarReplacements({ departingPlayer: source, candidates: pool });
    const limited = rankSimilarReplacements({
      departingPlayer: source,
      candidates: pool,
      limit: 5,
    });
    assert.equal(limited.length, 5);
    assert.deepEqual(limited, unbounded.slice(0, 5));

    // limit <= 0 behaves identically to unbounded
    const zeroLimit = rankSimilarReplacements({
      departingPlayer: source,
      candidates: pool,
      limit: 0,
    });
    assert.deepEqual(zeroLimit, unbounded);
  });
});
