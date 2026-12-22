/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { RecruitmentTarget, RivalPlayerSummary } from '../types/fmSave';
import { resolveRivalPlayerToRecruitmentTarget } from './rivalTargetResolver';

function makeRivalPlayer(overrides: Partial<RivalPlayerSummary> = {}): RivalPlayerSummary {
  return {
    uid: 900123,
    name: 'Lukas De Vries',
    age: 22,
    position: 'AM (RL)',
    positionGroup: 'MID',
    wagePw: 2450.4,
    marketValue: 450000.2,
    contractEnd: '30/06/2028',
    keyAttributes: [
      { key: 'pace', label: 'Pac', value: 16 },
      { key: 'dribbling', label: 'Dri', value: 25 },
      { key: 'finishing', label: 'Fin', value: 0 },
      { key: 'currentAbility', label: 'CA', value: 145 },
      { key: 'potentialAbility', label: 'PA', value: 165 },
      { key: 'invalidAttr', label: 'Inv', value: 12 },
    ],
    ...overrides,
  };
}

describe('resolveRivalPlayerToRecruitmentTarget', () => {
  test('returns existing shortlistOverlayTargets entry when uid matches', () => {
    const existing: RecruitmentTarget = {
      uid: 900123,
      name: 'Lukas De Vries',
      age: 22,
      nationality: 'BEL',
      primaryPosition: 'AM (RL)',
      currentClub: 'KV Oostende',
      shortlistOrigin: 'in_game_shortlist',
      currentWagePw: 2400,
      transferValue: 500000,
      isFreeAgent: false,
      contractExpiryMonths: 14,
      demandedWageEur: 2800,
      attributes: { pace: 16, passing: 14 },
    };

    const resolved = resolveRivalPlayerToRecruitmentTarget(makeRivalPlayer(), {
      clubName: 'Other Club',
      shortlistOverlayTargets: [existing],
    });

    assert.equal(resolved, existing);
  });

  test('synthesizes a manual_tracked fallback from visible fields with clamped attributes and zero raw CA/PA', () => {
    const resolved = resolveRivalPlayerToRecruitmentTarget(makeRivalPlayer(), {
      clubName: '  KV Oostende  ',
      clubReputation: 5200,
      shortlistOverlayTargets: [],
    });

    assert.equal(resolved.uid, 900123);
    assert.equal(resolved.name, 'Lukas De Vries');
    assert.equal(resolved.age, 22);
    assert.equal(resolved.primaryPosition, 'AM (RL)');
    assert.equal(resolved.currentClub, 'KV Oostende');
    assert.equal(resolved.shortlistOrigin, 'manual_tracked');
    assert.equal(resolved.currentWagePw, 2450);
    assert.equal(resolved.transferValue, 450000);
    assert.equal(resolved.transferValueState, 'ok');
    assert.equal(resolved.expires, '30/06/2028');
    assert.equal(resolved.demandedWageEur, 2450);
    assert.equal(resolved.clubReputation, 5200);

    // Visible attributes only, clamped to 1-20
    assert.deepEqual(resolved.attributes, {
      pace: 16,
      dribbling: 20,
      finishing: 1,
    });

    // Zero raw CA/PA keys leaked anywhere on the object
    const serialized = JSON.stringify(resolved);
    assert.doesNotMatch(serialized, /currentAbility|potentialAbility/i);
  });

  test('handles null/zero marketValue, missing wage, and past or invalid contractEnd safely', () => {
    const zeroVal = resolveRivalPlayerToRecruitmentTarget(
      makeRivalPlayer({
        uid: 0,
        marketValue: 0,
        wagePw: null,
        contractEnd: '30/06/2020',
        keyAttributes: undefined,
      }),
      { clubReputation: Number.NaN },
    );
    assert.equal(zeroVal.transferValue, 0);
    assert.equal(zeroVal.transferValueState, 'zero');
    assert.equal(zeroVal.currentWagePw, null);
    assert.equal(zeroVal.demandedWageEur, 0);
    assert.equal(zeroVal.contractExpiryMonths, 6);
    assert.equal(zeroVal.clubReputation, null);

    const unsetVal = resolveRivalPlayerToRecruitmentTarget(
      makeRivalPlayer({
        marketValue: null,
        contractEnd: 'unknown',
      }),
    );
    assert.equal(unsetVal.transferValue, null);
    assert.equal(unsetVal.transferValueState, 'unset');
    assert.equal(unsetVal.contractExpiryMonths, 12);
    assert.equal(unsetVal.currentClub, undefined);
  });
});
