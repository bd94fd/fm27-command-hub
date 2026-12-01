/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Regression tests for BUG-011: players on trial must be classified as on trial
 * across hydration, squad tiering, transfer audit, contract expiry centre,
 * 3-tier depth, contract standing, market value benchmarks, and the AI Analyst.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import type { PlayerRecord } from '../types/fm27';
import { hydrateAppFromDecodedFmSave, type DecodedFmSavePayload } from './fmSaveHydrator';
import { buildSquadTransferAudit, classifySquadTier } from './transferAudit';
import { buildContractExpiryCentre } from './contractExpiryCentre';
import { buildThreeTierSquadDepth } from './tacticalPlayAndDepth';
import { evaluateContractStanding } from './playerCardAnalysis';
import { computeClubBenchmark } from './metaScoreEngine';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: overrides.id ?? 'p-1',
    uid: overrides.uid ?? 1001,
    number: overrides.number ?? 3,
    name: overrides.name ?? 'Senior Starter',
    position: overrides.position ?? 'DC',
    age: overrides.age ?? 25,
    ability: overrides.ability ?? 3.5,
    potential: overrides.potential ?? 3.5,
    apps: overrides.apps ?? '5',
    minutes: overrides.minutes ?? 450,
    goals: overrides.goals ?? 0,
    xG: overrides.xG ?? 0.2,
    xGPer90: overrides.xGPer90 ?? 0.04,
    assists: overrides.assists ?? 0,
    xA: overrides.xA ?? 0.1,
    xAPer90: overrides.xAPer90 ?? 0.02,
    drbPer90: overrides.drbPer90 ?? 0.4,
    prPassesPer90: overrides.prPassesPer90 ?? 3.2,
    hdrPct: overrides.hdrPct ?? 72,
    intPer90: overrides.intPer90 ?? 2.1,
    tckPct: overrides.tckPct ?? 80,
    rating: overrides.rating ?? 7.1,
    personality: overrides.personality ?? 'Balanced',
    expires: overrides.expires ?? '30/06/2029',
    contractExpiryMonths: overrides.contractExpiryMonths ?? 21,
    nation: overrides.nation ?? 'Belgium',
    wagePw: overrides.wagePw ?? 400,
    marketValue: overrides.marketValue ?? 20_000,
    status: overrides.status ?? 'Starter',
    teamSlot: overrides.teamSlot ?? 0,
    squadUnit: overrides.squadUnit ?? 'First Team',
    onLoan: overrides.onLoan ?? false,
    onTrial: overrides.onTrial ?? false,
    ipRole: overrides.ipRole ?? 'Full-Back',
    oopRole: overrides.oopRole ?? 'Holding Full-Back',
    notes: overrides.notes ?? '',
    attributes: overrides.attributes ?? {
      pace: 12,
      acceleration: 12,
      stamina: 13,
      jumpingReach: 14,
      determination: 13,
      passing: 11,
      finishing: 7,
      tackling: 13,
      firstTouch: 11,
      decisions: 12,
      workRate: 13,
      offTheBall: 10,
    },
    ...overrides,
  };
}

test('BUG-011: hydrateFmSavePayload preserves onTrial on both new and matched players', () => {
  const payload = {
    meta: {
      game: 'FM27',
      build: '27.1.0+2505117',
      saveName: 'trial_test.fm',
      clubName: 'Eastbourne Borough',
      managerName: 'Bobby Dean',
      gameDateIso: '2027-09-15',
      fmsaveVersion: '0.14.10',
    },
    players: [
      {
        uid: 29139507,
        name: 'Myles Kenlock',
        position: 'DL',
        primaryPosition: 'DL',
        secondaryPositions: [],
        age: 30,
        nation: 'England',
        abilityStars: 3.5,
        potentialStars: 3.5,
        personalityLabel: 'Balanced',
        condition: 95,
        sharpness: 80,
        wagePw: 0,
        marketValue: 0,
        marketValueState: 'zero',
        expires: '17/10/2027',
        contractExpiryMonths: 1,
        contractDetails: { promisedPlayingTime: 'On Trial' },
        onLoan: false,
        onTrial: true,
        teamSlot: 0,
        apps: '0',
        minutes: 0,
        rating: null,
        goals: 0,
        xG: 0,
        xGPer90: 0,
        assists: 0,
        xA: 0,
        xAPer90: 0,
        drbPer90: 0,
        prPassesPer90: 0,
        hdrPct: 0,
        intPer90: 0,
        tckPct: 0,
        distanceKm: 0,
        yellowCards: 0,
        redCards: 0,
        attributes: {
          pace: 13,
          acceleration: 13,
          stamina: 13,
          jumpingReach: 10,
          determination: 12,
          passing: 11,
          finishing: 7,
          tackling: 12,
          firstTouch: 11,
          decisions: 12,
          workRate: 13,
          offTheBall: 11,
        },
      },
    ],
    staff: [],
    playedMatches: [],
    upcomingFixtures: [],
    activeInjuries: [],
    activeSuspensions: [],
    monthlyFinances: [],
    mentoring: [],
    tactics: [],
    recruitmentTargets: [],
  } as unknown as DecodedFmSavePayload;

  const firstPass = hydrateAppFromDecodedFmSave(payload, [], []);
  const trialist = firstPass.updatedSquad.find((p) => p.name === 'Myles Kenlock');
  assert.ok(trialist);
  assert.equal(trialist.onTrial, true);
  assert.equal(trialist.onLoan, false);
  assert.equal(trialist.contractDetails?.promisedPlayingTime, 'On Trial');

  const secondPass = hydrateAppFromDecodedFmSave(payload, firstPass.updatedSquad, []);
  const matched = secondPass.updatedSquad.find((p) => p.name === 'Myles Kenlock');
  assert.ok(matched);
  assert.equal(matched.onTrial, true);
});

test('BUG-011: trialists are classified as on_trial across Transfers, Expiry Centre, Depth, Standing, Benchmarks, and AI Analyst', () => {
  const permanentLb = makePlayer({
    id: 'lb-perm',
    uid: 2001,
    name: 'Permanent LB',
    position: 'DL',
    ability: 3.0,
    potential: 3.0,
    wagePw: 300,
    marketValue: 18_000,
    expires: '30/06/2029',
    contractExpiryMonths: 21,
  });
  const trialistLb = makePlayer({
    id: 'lb-trial',
    uid: 29139507,
    name: 'Myles Kenlock',
    position: 'DL',
    age: 30,
    ability: 4.0,
    potential: 4.0,
    wagePw: 0,
    marketValue: 0,
    expires: '17/10/2027',
    contractExpiryMonths: 1,
    onTrial: true,
    contractDetails: {
      promisedPlayingTime: 'On Trial',
      releaseClauses: [],
      optionalExtensionYears: 0,
      bonuses: {},
      loanWageContributionPct: null,
    },
  });

  // 1. Squad tier
  assert.equal(classifySquadTier(trialistLb), 'on_trial');
  assert.equal(classifySquadTier(permanentLb), 'senior');

  // 2. Transfer Audit
  const audit = buildSquadTransferAudit([permanentLb, trialistLb], '2027-09-15', {});
  assert.equal(audit.squadTierCounts.senior, 1);
  assert.equal(audit.squadTierCounts.onTrial, 1);
  assert.equal(audit.squadTierCounts.onLoan, 0);
  assert.equal(audit.expiringWithin12mCount, 0);
  const trialAdvice = audit.playerAdvice.find((a) => a.player.id === 'lb-trial');
  assert.ok(trialAdvice);
  assert.equal(trialAdvice.squadTier, 'on_trial');
  assert.equal(trialAdvice.verdict, 'Hold');
  assert.ok(trialAdvice.tags.includes('On Trial'));
  assert.match(trialAdvice.headline, /On Trial/i);

  // 3. Contract Expiry Centre excludes trialists
  const expiryCentre = buildContractExpiryCentre({
    players: audit.playerAdvice,
    staff: [],
    saveDate: '2027-09-15',
  });
  assert.equal(expiryCentre.rows.length, 0);

  // 4. 3-tier permanent squad depth excludes trialists
  const depth = buildThreeTierSquadDepth([permanentLb, trialistLb]);
  const lbRow = depth.rows.find((r) => r.code === 'LB');
  assert.ok(lbRow);
  assert.equal(lbRow.firstChoice?.name, 'Permanent LB');
  assert.equal(lbRow.backup, null);

  // 5. Player Card contract standing
  const standing = evaluateContractStanding(trialistLb);
  assert.equal(standing.promisedPlayingTime, 'On Trial');
  assert.equal(standing.renewalRisk, 'Secure');
  assert.equal(standing.promiseMismatch, null);

  // 6. Owned market value benchmark ignores £0 trialist
  const benchmark = computeClubBenchmark('Eastbourne Borough', [permanentLb, trialistLb]);
  assert.equal(benchmark.medianValue, 18_000);

  // 7. Live AI Analyst context explicitly marks trialist as TRIAL + [ON TRIAL]
  const ctx = buildLiveTacticalAnalystContext({
    players: [permanentLb, trialistLb],
    matches: [],
    staff: [],
    hydratedFmSave: null,
    clubName: 'Eastbourne Borough',
    managerName: 'Bobby Dean',
    saveDate: '2027-09-15',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '£300/wk',
    balance: '£50K',
  });
  assert.match(ctx, /Myles Kenlock\|DL\|30y\|4\.0★\/4\.0★\|TRIAL\|.*\[ON TRIAL\]/);
});

test('BUG-014: re-syncing a trialist clears stale parent-club wage, expiry, and contract details', () => {
  const staleTrialist = makePlayer({
    id: 'p-lama',
    uid: 55112233,
    name: 'Josias Lama',
    position: 'AMR',
    wagePw: 851,
    expires: '30/06/2029',
    contractExpiryMonths: 21,
    contractDetails: {
      promisedPlayingTime: 'Squad Player',
      releaseClauses: [],
      optionalExtensionYears: 0,
      bonuses: { appearanceFee: 100 },
      loanWageContributionPct: null,
    },
    onTrial: false,
  });

  const payload = {
    meta: {
      game: 'FM27',
      build: '27.1.1+2511875',
      saveName: 'kvv_zelzate.fm',
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      gameDateIso: '2027-10-03',
      fmsaveVersion: '0.16.0',
    },
    players: [
      {
        uid: 55112233,
        name: 'Josias Lama',
        position: 'AMR',
        primaryPosition: 'AMR',
        secondaryPositions: [],
        age: 21,
        nation: 'DR Congo',
        abilityStars: 3.0,
        potentialStars: 4.0,
        personalityLabel: 'Balanced',
        condition: 90,
        sharpness: 75,
        wagePw: 0,
        marketValue: 0,
        marketValueState: 'zero',
        expires: 'N/A',
        onLoan: false,
        onTrial: true,
        teamSlot: 0,
        apps: '0',
        minutes: 0,
        rating: null,
        goals: 0,
        xG: 0,
        xGPer90: 0,
        assists: 0,
        xA: 0,
        xAPer90: 0,
        drbPer90: 0,
        prPassesPer90: 0,
        hdrPct: 0,
        intPer90: 0,
        tckPct: 0,
        attributes: {
          pace: 14,
          acceleration: 14,
          stamina: 12,
          jumpingReach: 10,
          determination: 13,
          passing: 11,
          finishing: 11,
          tackling: 7,
          firstTouch: 12,
          decisions: 11,
          workRate: 12,
          offTheBall: 12,
        },
        traits: [],
        scoutBadges: [],
      },
    ],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
  } as unknown as DecodedFmSavePayload;

  const resynced = hydrateAppFromDecodedFmSave(payload, [staleTrialist], []);
  const refreshed = resynced.updatedSquad.find((p) => p.uid === 55112233);
  assert.ok(refreshed);
  assert.equal(refreshed.onTrial, true);
  assert.equal(refreshed.wagePw, 0, 'Stale parent-club £851/wk wage must be cleared to £0/wk');
  assert.equal(refreshed.expires, '--', 'Stale parent-club 2029 expiry must be cleared');
  assert.equal(refreshed.contractExpiryMonths, undefined);
  assert.equal(refreshed.contractDetails, undefined);
});
