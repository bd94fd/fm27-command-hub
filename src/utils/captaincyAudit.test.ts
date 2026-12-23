/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  buildCaptaincyAudit,
  buildCaptaincyAuditPrompt,
  formatCaptaincyAuditForAnalyst,
} from './captaincyAudit';
import type { PlayerRecord } from '../types/fm27';

function makePlayer(
  uid: number,
  name: string,
  overrides: Partial<PlayerRecord> = {},
): PlayerRecord {
  return {
    id: `p-${uid}`,
    uid,
    number: uid % 99,
    name,
    age: 26,
    position: 'M (C)',
    ability: 3.5,
    potential: 4.0,
    wagePw: 10_000,
    expires: '30/06/2029',
    contractExpiryMonths: 24,
    marketValue: 4_000_000,
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    condition: 95,
    morale: 'Good',
    apps: '25',
    minutes: 2100,
    goals: 3,
    xG: 2.1,
    xGPer90: 0.09,
    assists: 4,
    xA: 3.2,
    xAPer90: 0.14,
    drbPer90: 1.1,
    prPassesPer90: 5.0,
    hdrPct: 55,
    intPer90: 1.4,
    tckPct: 72,
    rating: 7.2,
    notes: '',
    attributes: {
      leadership: 14,
      determination: 15,
      teamwork: 14,
    },
    ...overrides,
  };
}

describe('captaincyAudit (R716)', () => {
  test('filters permanent first-team candidates (age >= 23, >= 12m contract) and ranks via double-weighted leadership', () => {
    const players: PlayerRecord[] = [
      makePlayer(1, 'Natural Leader', {
        age: 28,
        personality: 'Model Professional',
        status: 'Starter',
        attributes: { leadership: 18, determination: 17, teamwork: 16 },
      }),
      makePlayer(2, 'Solid Deputy', {
        age: 25,
        personality: 'Resolute',
        status: 'Starter',
        attributes: { leadership: 15, determination: 16, teamwork: 15 },
      }),
      makePlayer(3, 'Quiet Midfielder', {
        age: 24,
        personality: 'Balanced',
        attributes: { leadership: 11, determination: 14, teamwork: 14 },
      }),
      makePlayer(4, 'Young Prodigy', {
        age: 20,
        personality: 'Model Citizen',
        attributes: { leadership: 19, determination: 19, teamwork: 19 },
      }),
      makePlayer(5, 'Loaned Leader', {
        age: 27,
        onLoan: true,
        attributes: { leadership: 19, determination: 18, teamwork: 17 },
      }),
      makePlayer(6, 'Trialist Veteran', {
        age: 30,
        onTrial: true,
        attributes: { leadership: 18, determination: 17, teamwork: 16 },
      }),
      makePlayer(7, 'Expiring Veteran', {
        age: 29,
        expires: '30/06/2027',
        contractExpiryMonths: 5,
        attributes: { leadership: 18, determination: 17, teamwork: 16 },
      }),
      makePlayer(8, 'Reserve Leader', {
        age: 26,
        teamSlot: 2,
        teamName: 'B-Team',
        attributes: { leadership: 17, determination: 16, teamwork: 16 },
      }),
    ];

    const audit = buildCaptaincyAudit(players, '15/01/2027');
    assert.equal(audit.eligibleCount, 3);
    assert.equal(audit.topCandidates.length, 3);
    assert.equal(audit.topCandidates[0].name, 'Natural Leader');
    assert.equal(audit.topCandidates[1].name, 'Solid Deputy');
    assert.equal(audit.topCandidates[2].name, 'Quiet Midfielder');
    assert.ok(audit.topCandidates[0].score > audit.topCandidates[1].score);
    assert.ok(audit.topCandidates[0].strengthReasons.length > 0);

    // Exclusions are explained clearly (youth/reserve unit is filtered out before scoring)
    assert.equal(audit.excludedCandidates.length, 4);
    assert.ok(
      audit.excludedCandidates.some(
        (e) => e.name === 'Young Prodigy' && e.reasons.some((r) => /Under 23/i.test(r)),
      ),
    );
    assert.ok(
      audit.excludedCandidates.some(
        (e) => e.name === 'Loaned Leader' && e.reasons.some((r) => /On loan/i.test(r)),
      ),
    );
    assert.ok(
      audit.excludedCandidates.some(
        (e) => e.name === 'Trialist Veteran' && e.reasons.some((r) => /trial/i.test(r)),
      ),
    );
    assert.ok(
      audit.excludedCandidates.some(
        (e) => e.name === 'Expiring Veteran' && e.reasons.some((r) => /<\s*12m/i.test(r)),
      ),
    );
  });

  test('flags succession and dressing-room concerns on expiring/loanee/age>=33 holders and negative-personality influencers', () => {
    const players: PlayerRecord[] = [
      makePlayer(10, 'Aging Captain', {
        age: 34,
        isCaptain: true,
        expires: '30/06/2027',
        contractExpiryMonths: 4,
        personality: 'Temperamental',
        status: 'Starter',
        attributes: { leadership: 16, determination: 14, teamwork: 13 },
      }),
      makePlayer(11, 'Loanee Vice', {
        age: 26,
        isViceCaptain: true,
        onLoan: true,
        personality: 'Resolute',
        attributes: { leadership: 14, determination: 15, teamwork: 14 },
      }),
      makePlayer(12, 'Toxic Star', {
        age: 29,
        personality: 'Mercenary',
        status: 'Starter',
        ability: 4.5,
        minutes: 2800,
        attributes: { leadership: 16, determination: 12, teamwork: 10 },
      }),
      makePlayer(13, 'Future Captain', {
        age: 25,
        personality: 'Model Professional',
        status: 'Starter',
        attributes: { leadership: 17, determination: 17, teamwork: 16 },
      }),
    ];

    const audit = buildCaptaincyAudit(players, '15/02/2027');
    assert.equal(audit.currentCaptain?.name, 'Aging Captain');
    assert.equal(audit.currentViceCaptain?.name, 'Loanee Vice');
    assert.equal(audit.topRecommendedSuccessor?.name, 'Future Captain');

    assert.ok(
      audit.concerns.some((c) => c.id.includes('expiring_captain')),
      'must flag expiring captain',
    );
    assert.ok(
      audit.concerns.some((c) => c.id.includes('risk_personality_captain')),
      'must flag risk personality captain',
    );
    assert.ok(
      audit.concerns.some((c) => c.id.includes('ageing_captain')),
      'must flag age >= 33 captain without top-ranked VC',
    );
    assert.ok(
      audit.concerns.some((c) => c.id.includes('loanee_vice_captain')),
      'must flag loanee vice-captain',
    );
    assert.ok(
      audit.concerns.some(
        (c) => c.id.includes('high_influence_risk') && c.playerName === 'Toxic Star',
      ),
      'must flag high-influence negative-personality player',
    );

    const analystBlock = formatCaptaincyAuditForAnalyst(audit);
    assert.match(analystBlock, /Captaincy Top 3 Permanent Candidates/);
    assert.match(analystBlock, /Future Captain/);
    assert.ok(!/\bCA\s*[:=]|\bPA\s*[:=]/i.test(analystBlock), 'zero raw CA/PA in analyst block');

    const prompt = buildCaptaincyAuditPrompt(audit);
    assert.match(prompt, /Audit our FM27 club captaincy and succession plan/);
    assert.match(prompt, /Future Captain/);
  });

  test('R737: excludes B-team veterans and loaned-out youth from candidates, exclusions, and dressing-room concerns', () => {
    const players: PlayerRecord[] = [
      makePlayer(20, 'Senior First Team', {
        age: 27,
        teamSlot: 0,
        teamType: 0,
        personality: 'Resolute',
        attributes: { leadership: 14, determination: 15, teamwork: 14 },
      }),
      makePlayer(21, 'B-Team Veteran', {
        age: 30,
        teamSlot: 0,
        teamType: 3,
        personality: 'Model Professional',
        attributes: { leadership: 19, determination: 18, teamwork: 18 },
      }),
      makePlayer(22, 'Loaned Out U19 Risk', {
        age: 19,
        teamSlot: 0,
        teamType: 0,
        ownerTeamType: 11,
        onLoan: true,
        personality: 'Temperamental',
        ability: 4.5,
        minutes: 2800,
        attributes: { leadership: 16, determination: 12, teamwork: 10 },
      }),
      makePlayer(23, 'Legacy Youth MaxAge', {
        age: 25,
        teamSlot: 0,
        teamMaxAge: 21,
        attributes: { leadership: 18, determination: 17, teamwork: 16 },
      }),
      makePlayer(24, 'Legacy Reserve Name', {
        age: 26,
        teamSlot: 0,
        teamName: 'Club Reserves',
        attributes: { leadership: 18, determination: 17, teamwork: 16 },
      }),
    ];

    const audit = buildCaptaincyAudit(players, '15/01/2027');
    assert.deepEqual(
      audit.topCandidates.map((c) => c.name),
      ['Senior First Team'],
    );
    assert.equal(
      audit.topCandidates.some((c) => c.name === 'B-Team Veteran'),
      false,
    );
    assert.equal(
      audit.excludedCandidates.some(
        (e) => e.name === 'B-Team Veteran' || e.name === 'Loaned Out U19 Risk',
      ),
      false,
    );
    assert.equal(
      audit.concerns.some((c) => c.playerName === 'Loaned Out U19 Risk'),
      false,
    );

    // Even when a partial import contains only loaned-out players, they remain excluded
    const loanedOutOnlyAudit = buildCaptaincyAudit([players[2]!], '15/01/2027');
    assert.equal(loanedOutOnlyAudit.topCandidates.length, 0);
    assert.equal(loanedOutOnlyAudit.excludedCandidates.length, 0);
    assert.equal(loanedOutOnlyAudit.concerns.length, 0);
  });
});
