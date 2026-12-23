/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ShortlistTargetAdvice } from './shortlistAdviceEngine';
import {
  EMPTY_SHORTLIST_ADVANCED_FILTERS,
  findShortlistNearMisses,
  matchesCustomPlayerFilters,
  readShortlistEstimatedFee,
} from './shortlistFilterEngine';
import {
  readValidMarketValue,
  readValidTransferValue,
  readValidValuation,
} from './valuationGuards';

test('R615: valuationGuards normalizes unset, capped, non-finite, and negative valuations to null', () => {
  assert.equal(readValidValuation(5_000_000), 5_000_000);
  assert.equal(readValidValuation(0), 0);
  assert.equal(readValidValuation(0, { requirePositive: true }), null);
  assert.equal(readValidValuation(-1), null);
  assert.equal(readValidValuation(Number.POSITIVE_INFINITY), null);
  assert.equal(readValidValuation(Number.NEGATIVE_INFINITY), null);
  assert.equal(readValidValuation(Number.NaN), null);
  assert.equal(readValidValuation(null), null);
  assert.equal(readValidValuation(undefined), null);
  assert.equal(readValidValuation(5_000_000, { state: 'unset' }), null);
  assert.equal(readValidValuation(5_000_000, { state: ' UNSET ' }), null);
  assert.equal(readValidValuation(5_000_000, { state: 'capped' }), null);
  assert.equal(readValidValuation(5_000_000, { state: 'zero' }), null);
  assert.equal(readValidValuation(0, { state: ' ZERO ' }), null);
  assert.equal(readValidValuation(5_000_000, { capped: true }), null);
  assert.equal(readValidValuation(5_000_000, { state: 'known' }), 5_000_000);

  assert.equal(readValidMarketValue({ marketValue: 0, marketValueState: 'unset' }), null);
  assert.equal(readValidMarketValue({ marketValue: 500_000, marketValueState: 'zero' }), null);
  assert.equal(readValidMarketValue({ marketValue: 2_500_000, marketValueCapped: true }), null);
  assert.equal(
    readValidMarketValue({ marketValue: 2_500_000, marketValueState: 'known' }),
    2_500_000,
  );

  assert.equal(
    readValidTransferValue({ transferValue: Number.POSITIVE_INFINITY }, { requirePositive: true }),
    null,
  );
  assert.equal(
    readValidTransferValue({ transferValue: 4_000_000, transferValueState: 'unset' }),
    null,
  );
  assert.equal(
    readValidTransferValue({ transferValue: 4_000_000, transferValueState: 'zero' }),
    null,
  );
  assert.equal(
    readValidTransferValue({ transferValue: 4_000_000, transferValueState: 'known' }),
    4_000_000,
  );
});

test('R615: matchesCustomPlayerFilters rejects marketValueState: unset on max fee filters even when marketValue is 0', () => {
  const makeCustomPlayer = (overrides: Partial<PlayerRecord> = {}): PlayerRecord => ({
    id: 'p-1',
    number: 9,
    name: 'Test Player',
    age: 23,
    position: 'ST (C)',
    nation: 'England',
    personality: 'Balanced',
    ipRole: 'Centre Forward',
    oopRole: 'Centre Forward',
    ability: 3.5,
    potential: 4.0,
    wagePw: 12_000,
    expires: '30/06/2029',
    status: 'Starter',
    apps: '10',
    minutes: 900,
    rating: 7.1,
    goals: 5,
    xG: 4.2,
    xGPer90: 0.42,
    assists: 2,
    xA: 1.5,
    xAPer90: 0.15,
    drbPer90: 1.1,
    prPassesPer90: 2.0,
    hdrPct: 50,
    tckPct: 70,
    intPer90: 0.3,
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 14,
      jumpingReach: 13,
      determination: 14,
      passing: 12,
      finishing: 14,
      tackling: 8,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 14,
    },
    notes: '',
    ...overrides,
  });

  const maxFeeFilters = {
    ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
    ranges: {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS.ranges,
      fee: { min: null, max: 5_000_000 },
    },
  };

  // Unset valuation with 0 numeric placeholder must be rejected by max fee filter
  assert.equal(
    matchesCustomPlayerFilters(makeCustomPlayer({ marketValue: 0, marketValueState: 'unset' }), {
      posFilter: 'ALL',
      search: '',
      advancedFilters: maxFeeFilters,
    }),
    false,
  );

  // Non-finite valuation must be rejected
  assert.equal(
    matchesCustomPlayerFilters(makeCustomPlayer({ marketValue: Number.POSITIVE_INFINITY }), {
      posFilter: 'ALL',
      search: '',
      advancedFilters: maxFeeFilters,
    }),
    false,
  );

  // Known valuation within cap passes
  assert.equal(
    matchesCustomPlayerFilters(
      makeCustomPlayer({ marketValue: 3_000_000, marketValueState: 'ok' }),
      { posFilter: 'ALL', search: '', advancedFilters: maxFeeFilters },
    ),
    true,
  );
});

test('R615: secondary position cover in shortlistFilterEngine matches AM (RL) to W (not AM) and D (RC) to both CB and RB', () => {
  const makeAdvice = (
    uid: number,
    name: string,
    bucketCode: ShortlistTargetAdvice['bucketCode'],
    primaryPosition: string,
    secondaryPositions: string[],
  ): ShortlistTargetAdvice =>
    ({
      target: {
        uid,
        name,
        age: 22,
        nationality: 'England',
        primaryPosition,
        secondaryPositions,
        currentClub: 'Test FC',
        isFreeAgent: false,
        contractExpiryMonths: 24,
        transferValue: 4_000_000,
        transferValueState: 'ok',
        demandedWageEur: 12_000,
        attributes: {},
      } as unknown as RecruitmentTarget,
      bucketCode,
      tier: 'direct_xi_upgrade',
      tierLabel: 'Direct XI Upgrade',
      isActionable: true,
      headline: 'Strong target',
      character: { personalityLabel: 'Professional' },
      budget: { dealRoute: 'cash_fee', estimatedFee: 4_000_000 },
      compositeScore: 80,
      bestIpRole: 'Winger',
      bestOopRole: 'Tracking Winger',
      bestIpRoleFit: 80,
      bestOopRoleFit: 78,
      dnaFitScore: 76,
    }) as unknown as ShortlistTargetAdvice;

  const wingerCover = makeAdvice(1, 'Wide Forward', 'ST', 'ST (C)', ['AM (RL)']);
  const defCover = makeAdvice(2, 'Versatile Defender', 'DM', 'DM', ['D (RC)']);

  // AM (RL) matches W as secondary cover
  const wNearMisses = findShortlistNearMisses({
    allItems: [wingerCover],
    matchedItems: [],
    tierFilter: 'ALL',
    posFilter: 'W',
    search: '',
    trackedTargets: [],
  });
  assert.equal(wNearMisses.length, 1);
  assert.equal(wNearMisses[0].hasSecondaryPositionCover, true);

  // AM (RL) must NOT match central AM as secondary cover
  const amNearMisses = findShortlistNearMisses({
    allItems: [wingerCover],
    matchedItems: [],
    tierFilter: 'ALL',
    posFilter: 'AM',
    search: '',
    trackedTargets: [],
  });
  assert.equal(amNearMisses.length, 1);
  assert.equal(amNearMisses[0].hasSecondaryPositionCover, false);

  // D (RC) matches BOTH CB and RB as secondary cover (and not LB)
  const cbNearMisses = findShortlistNearMisses({
    allItems: [defCover],
    matchedItems: [],
    tierFilter: 'ALL',
    posFilter: 'CB',
    search: '',
    trackedTargets: [],
  });
  assert.equal(cbNearMisses.length, 1);
  assert.equal(cbNearMisses[0].hasSecondaryPositionCover, true);

  const rbNearMisses = findShortlistNearMisses({
    allItems: [defCover],
    matchedItems: [],
    tierFilter: 'ALL',
    posFilter: 'RB',
    search: '',
    trackedTargets: [],
  });
  assert.equal(rbNearMisses.length, 1);
  assert.equal(rbNearMisses[0].hasSecondaryPositionCover, true);

  const lbNearMisses = findShortlistNearMisses({
    allItems: [defCover],
    matchedItems: [],
    tierFilter: 'ALL',
    posFilter: 'LB',
    search: '',
    trackedTargets: [],
  });
  assert.equal(lbNearMisses.length, 1);
  assert.equal(lbNearMisses[0].hasSecondaryPositionCover, false);

  // Verify readShortlistEstimatedFee also respects unset/non-finite transferValue via shared guard
  const unsetAdvice = makeAdvice(3, 'Unset Target', 'CM', 'M (C)', []);
  unsetAdvice.budget.estimatedFee = null;
  unsetAdvice.target.transferValueState = 'unset';
  assert.equal(readShortlistEstimatedFee(unsetAdvice), null);
});
