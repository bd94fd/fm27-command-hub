/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R781: Unit tests for `mergeRecruitmentTargets` positive-UID deduplication and
 * zero/negative/NaN UID normalized-name fallback behavior.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import type { RecruitmentTarget } from '../types/fmSave';
import { mergeRecruitmentTargets, normalizeRecruitmentTargetName } from './recruitmentTargetMerge';

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 0,
    name: 'Unnamed Target',
    age: 21,
    nationality: 'ENG',
    primaryPosition: 'MC',
    currentClub: 'Free Agent',
    currentWagePw: 0,
    demandedWageEur: 0,
    transferValue: 0,
    isFreeAgent: true,
    contractExpiryMonths: 0,
    attributes: {},
    ...overrides,
  };
}

test('R781: mergeRecruitmentTargets retains multiple distinct targets with uid 0, negative UIDs, NaN, or Infinity', () => {
  const alpha = makeTarget({ uid: 0, name: 'Trialist Alpha' });
  const beta = makeTarget({ uid: 0, name: 'Trialist Beta' });
  const gamma = makeTarget({ uid: 0, name: 'Trialist Gamma' });
  const negOne = makeTarget({ uid: -1, name: 'Negative One' });
  const negTwo = makeTarget({ uid: -1, name: 'Negative Two' });
  const nanTarget = makeTarget({ uid: Number.NaN, name: 'NaN Target' });
  const infTarget = makeTarget({ uid: Number.POSITIVE_INFINITY, name: 'Inf Target' });

  const merged = mergeRecruitmentTargets(
    [alpha, beta],
    [gamma, negOne, negTwo, nanTarget, infTarget],
  );

  assert.deepEqual(
    merged.map((t) => t.name),
    [
      'Trialist Alpha',
      'Trialist Beta',
      'Trialist Gamma',
      'Negative One',
      'Negative Two',
      'NaN Target',
      'Inf Target',
    ],
  );
});

test('R781: mergeRecruitmentTargets deduplicates zero-UID targets by normalized lowercase name and preserves list precedence', () => {
  const first = makeTarget({ uid: 0, name: 'Trialist Alpha', currentClub: 'Tracked FC' });
  const duplicate = makeTarget({ uid: 0, name: '  trialist alpha  ', currentClub: 'Imported FC' });
  const other = makeTarget({ uid: 0, name: 'Trialist Beta', currentClub: 'Imported FC' });

  const merged = mergeRecruitmentTargets([first], [duplicate, other]);

  assert.equal(merged.length, 2);
  assert.equal(merged[0].name, 'Trialist Alpha');
  assert.equal(merged[0].currentClub, 'Tracked FC');
  assert.equal(merged[1].name, 'Trialist Beta');
  assert.equal(normalizeRecruitmentTargetName('  Trialist Alpha '), 'trialist alpha');
  assert.equal(normalizeRecruitmentTargetName(null), '');
});

test('R781: mergeRecruitmentTargets retains zero-UID targets with empty names without polluting dedup sets', () => {
  const emptyOne = makeTarget({ uid: 0, name: '' });
  const emptyTwo = makeTarget({ uid: 0, name: '   ' });
  const named = makeTarget({ uid: 0, name: 'Named Trialist' });

  const merged = mergeRecruitmentTargets([emptyOne, emptyTwo, named]);

  assert.equal(merged.length, 3);
  assert.equal(merged[2].name, 'Named Trialist');
});

test('R781: mergeRecruitmentTargets still deduplicates positive UIDs across lists', () => {
  const tracked = makeTarget({ uid: 5001, name: 'Jude Bellingham', currentClub: 'Tracked' });
  const hydrated = makeTarget({ uid: 5001, name: 'J. Bellingham', currentClub: 'Hydrated' });
  const distinct = makeTarget({ uid: 5002, name: 'Pedri', currentClub: 'Barcelona' });

  const merged = mergeRecruitmentTargets([tracked], [hydrated, distinct], null, undefined, []);

  assert.deepEqual(
    merged.map((t) => ({ uid: t.uid, name: t.name, club: t.currentClub })),
    [
      { uid: 5001, name: 'Jude Bellingham', club: 'Tracked' },
      { uid: 5002, name: 'Pedri', club: 'Barcelona' },
    ],
  );
});
