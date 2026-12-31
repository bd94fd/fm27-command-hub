import test from 'node:test';
import assert from 'node:assert/strict';
import { measureWithGuardrail } from '../testUtils/timingGuardrail';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { buildSquadTransferAudit } from './transferAudit';
import {
  evaluateInGameShortlist,
  evaluateInGameShortlistAsync,
  evaluateTargetCharacter,
} from './shortlistAdviceEngine';
import { applyAgentQuotesToTargets, type ShortlistAgentQuoteMap } from './shortlistAgentQuotes';
import { buildShortlistSearchHaystack, readShortlistWagePw } from './shortlistFilterEngine';
import { resolveTargetExpectedWagePw } from './targetWagePrecedence';
import { buildWindowTransferPlan } from './windowTransferPlanner';

function makeSquadPlayer(
  overrides: Omit<Partial<PlayerRecord>, 'attributes'> & {
    id: string;
    name: string;
    position: string;
    attributes?: Partial<PlayerRecord['attributes']>;
  },
): PlayerRecord {
  const baseAttrs = {
    pace: 11,
    acceleration: 11,
    stamina: 11,
    jumpingReach: 11,
    determination: 11,
    passing: 11,
    finishing: 11,
    tackling: 11,
    firstTouch: 11,
    decisions: 11,
    workRate: 11,
    offTheBall: 11,
    marking: 11,
    positioning: 11,
    anticipation: 11,
    composure: 11,
    concentration: 11,
    crossing: 10,
    dribbling: 10,
    technique: 11,
    vision: 10,
    strength: 11,
    agility: 11,
    balance: 11,
    naturalFitness: 12,
    heading: 11,
    teamwork: 11,
    leadership: 10,
    reflexes: 10,
    handling: 10,
    aerialReach: 10,
    commandOfArea: 10,
    oneOnOnes: 10,
  };
  return {
    number: 10,
    apps: '10',
    minutes: 850,
    rating: 6.85,
    goals: 2,
    xG: 1.8,
    xGPer90: 0.19,
    assists: 1,
    xA: 1.2,
    xAPer90: 0.13,
    drbPer90: 1.0,
    prPassesPer90: 4.0,
    hdrPct: 50,
    intPer90: 1.5,
    tckPct: 70,
    personality: 'Balanced',
    age: 26,
    ability: 3.0,
    potential: 3.0,
    expires: '30/06/2029',
    contractExpiryMonths: 21,
    nation: 'Belgium',
    wagePw: 450,
    status: 'Starter',
    teamSlot: 0,
    ipRole: 'Full-Back',
    oopRole: 'Full-Back',
    notes: '',
    ...overrides,
    attributes: {
      ...baseAttrs,
      ...(overrides.attributes || {}),
    },
  };
}

function makeShortlistTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string; primaryPosition: string },
): RecruitmentTarget {
  return {
    age: 22,
    nationality: 'Belgium',
    currentClub: 'Free Agent',
    shortlistOrigin: 'in_game_shortlist',
    personality: 'Resolute',
    preferredFoot: 'Right',
    currentWagePw: 0,
    transferValue: 0,
    transferValueState: 'zero',
    isFreeAgent: true,
    isLoanCandidate: false,
    contractExpiryMonths: 0,
    expires: 'Free',
    demandedWageEur: 260,
    scoutBadges: ['Consistent Performer'],
    traits: ['Plays One-Twos'],
    ...overrides,
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 14,
      jumpingReach: 12,
      determination: 16,
      passing: 14,
      finishing: 14,
      tackling: 14,
      firstTouch: 14,
      decisions: 14,
      workRate: 15,
      offTheBall: 14,
      marking: 13,
      positioning: 14,
      anticipation: 14,
      composure: 14,
      concentration: 14,
      crossing: 14,
      dribbling: 13,
      technique: 14,
      vision: 13,
      strength: 13,
      agility: 13,
      balance: 13,
      naturalFitness: 14,
      heading: 12,
      teamwork: 14,
      leadership: 12,
      ...(overrides.attributes || {}),
    },
  };
}

test('Shortlist Engine: flags budget-compliant Direct XI Upgrade on a First-Team starter and maps inline by squad player ID', () => {
  const starterRb = makeSquadPlayer({
    id: 'rb-1',
    name: 'Current RB Starter',
    position: 'DR',
    age: 28,
    wagePw: 500,
    ability: 3.5,
    potential: 3.5,
    attributes: {
      pace: 11,
      stamina: 10,
      tackling: 11,
      positioning: 11,
      passing: 10,
      crossing: 9,
      determination: 10,
    },
  });
  const backupRb = makeSquadPlayer({
    id: 'rb-2',
    name: 'Backup RB',
    position: 'DR',
    age: 25,
    wagePw: 250,
    ability: 2.5,
    potential: 2.5,
    status: 'Rotation',
  });
  const squad = [starterRb, backupRb];
  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: -400000,
    wagePayrollWeekly: 3500,
    wageBudgetWeekly: 3600,
  });

  const upgradeRb = makeShortlistTarget({
    uid: 101,
    name: 'Arne De Schepper',
    primaryPosition: 'DR',
    age: 23,
    isFreeAgent: true,
    demandedWageEur: 260,
    personality: 'Model Professional',
    scoutBadges: ['Consistent Performer'],
    traits: ['Gets Forward Whenever Possible'],
  });

  const result = evaluateInGameShortlist({
    shortlistTargets: [upgradeRb],
    squadPlayers: squad,
    audit,
  });

  assert.equal(result.directUpgrades.length, 1);
  assert.equal(result.actionableCount, 1);
  const advice = result.directUpgrades[0];
  assert.equal(advice.tier, 'direct_xi_upgrade');
  assert.equal(advice.targetIncumbent?.id, 'rb-1');
  assert.equal(advice.budget.passesBudgetGate, true);
  assert.ok(
    (advice.budget.netWeeklyWageDelta ?? 0) < 0,
    'Expected cheaper weekly wage than incumbent',
  );
  assert.ok(advice.howFitsNow.includes('Current RB Starter'));
  assert.equal(result.bySquadPlayerId['rb-1']?.[0]?.target.uid, 101);
});

test('Shortlist Engine: Strict Club Budget Gate blocks cash-fee upgrade while club is in debt and explains when viable', () => {
  const starterSt = makeSquadPlayer({
    id: 'st-1',
    name: 'Aging Striker',
    position: 'STC',
    age: 30,
    wagePw: 420,
    ability: 3.5,
    potential: 3.5,
    attributes: { finishing: 11, offTheBall: 11, pace: 10, composure: 10 },
  });
  const squad = [starterSt];
  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: -802198,
    wagePayrollWeekly: 4200,
    wageBudgetWeekly: 4000,
  });

  const expensiveFeeTarget = makeShortlistTarget({
    uid: 202,
    name: 'Expensive Pro League ST',
    primaryPosition: 'STC',
    age: 25,
    currentClub: 'OH Leuven',
    isFreeAgent: false,
    isLoanCandidate: false,
    contractExpiryMonths: 22,
    expires: '30/06/2029',
    currentWagePw: 700,
    demandedWageEur: 700,
    transferValue: 250000,
    transferValueState: 'ok',
    personality: 'Professional',
  });

  const result = evaluateInGameShortlist({
    shortlistTargets: [expensiveFeeTarget],
    squadPlayers: squad,
    audit,
  });

  assert.equal(result.directUpgrades.length, 0);
  assert.equal(result.budgetBlocked.length, 1);
  assert.equal(result.budgetBlocked[0].tier, 'monitor_budget_blocked');
  assert.equal(result.budgetBlocked[0].budget.passesBudgetGate, false);
  assert.match(result.budgetBlocked[0].budget.budgetSummary, /debt/i);
  assert.ok(result.budgetBlocked[0].budget.whenViableNote, 'Expected timing advice when blocked');
});

test('Shortlist Engine: Injury-Prone / Unambitious red flags block false Direct XI Upgrade calls', () => {
  const starterMc = makeSquadPlayer({
    id: 'mc-1',
    name: 'Reliable CM',
    position: 'MC',
    age: 25,
    wagePw: 320,
    ability: 3.5,
    potential: 3.5,
    personality: 'Professional',
  });
  const backupMc1 = makeSquadPlayer({
    id: 'mc-2',
    name: 'CM 2',
    position: 'MC',
    age: 24,
    wagePw: 220,
    ability: 3.0,
    potential: 3.0,
  });
  const backupMc2 = makeSquadPlayer({
    id: 'mc-3',
    name: 'CM 3',
    position: 'MC',
    age: 22,
    wagePw: 180,
    ability: 2.8,
    potential: 3.2,
  });
  const backupMc3 = makeSquadPlayer({
    id: 'mc-4',
    name: 'CM 4',
    position: 'MC',
    age: 21,
    wagePw: 150,
    ability: 2.5,
    potential: 3.0,
  });
  const squad = [starterMc, backupMc1, backupMc2, backupMc3];
  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: 50000,
    wagePayrollWeekly: 2000,
    wageBudgetWeekly: 3000,
  });

  const redFlagMid = makeShortlistTarget({
    uid: 303,
    name: 'Fragile Casual Midfielder',
    primaryPosition: 'MC',
    age: 24,
    isFreeAgent: true,
    demandedWageEur: 280,
    personality: 'Unambitious',
    scoutBadges: ['Injury-Prone'],
    traits: ['Dwells On Ball'],
  });

  const result = evaluateInGameShortlist({
    shortlistTargets: [redFlagMid],
    squadPlayers: squad,
    audit,
  });

  assert.equal(result.directUpgrades.length, 0);
  assert.equal(result.items[0].character.hasSeriousRedFlag, true);
  assert.equal(result.items[0].tier, 'below_squad_level');
});

test('Shortlist Engine: classifies Future U23 Successor for 28+ Succession Gap and handles empty shortlist cleanly', () => {
  const vetDc1 = makeSquadPlayer({
    id: 'dc-1',
    name: 'Vet CB 1',
    position: 'DC',
    age: 31,
    wagePw: 400,
    ability: 3.5,
    potential: 3.5,
    attributes: {
      tackling: 14,
      marking: 14,
      positioning: 14,
      jumpingReach: 14,
      pace: 12,
      concentration: 14,
    },
  });
  const vetDc2 = makeSquadPlayer({
    id: 'dc-2',
    name: 'Vet CB 2',
    position: 'DC',
    age: 30,
    wagePw: 380,
    ability: 3.4,
    potential: 3.4,
    attributes: {
      tackling: 14,
      marking: 14,
      positioning: 14,
      jumpingReach: 14,
      pace: 12,
      concentration: 14,
    },
  });
  const vetDc3 = makeSquadPlayer({
    id: 'dc-3',
    name: 'Vet CB 3',
    position: 'DC',
    age: 29,
    wagePw: 200,
    ability: 3.1,
    potential: 3.1,
    attributes: {
      tackling: 13,
      marking: 13,
      positioning: 13,
      jumpingReach: 13,
      pace: 11,
      concentration: 13,
    },
  });
  const vetDc4 = makeSquadPlayer({
    id: 'dc-4',
    name: 'Vet CB 4',
    position: 'DC',
    age: 29,
    wagePw: 200,
    ability: 2.9,
    potential: 2.9,
    status: 'Rotation',
    attributes: {
      tackling: 13,
      marking: 13,
      positioning: 13,
      jumpingReach: 13,
      pace: 11,
      concentration: 13,
    },
  });
  const squad = [vetDc1, vetDc2, vetDc3, vetDc4];
  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: 25000,
    wagePayrollWeekly: 2000,
    wageBudgetWeekly: 3000,
  });

  const u23Cb = makeShortlistTarget({
    uid: 404,
    name: 'Lucas Curto',
    primaryPosition: 'DC',
    age: 20,
    isFreeAgent: true,
    demandedWageEur: 200,
    personality: 'Driven',
    scoutBadges: [],
    traits: [],
    attributes: {
      tackling: 11,
      marking: 11,
      positioning: 11,
      jumpingReach: 12,
      pace: 12,
      acceleration: 12,
      concentration: 11,
      anticipation: 11,
      decisions: 11,
      composure: 10,
      strength: 11,
      passing: 10,
      firstTouch: 10,
      stamina: 12,
      workRate: 12,
      determination: 16,
    },
  });

  const result = evaluateInGameShortlist({
    shortlistTargets: [u23Cb],
    squadPlayers: squad,
    audit,
  });

  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].tier, 'future_succession');
  assert.match(result.items[0].howFitsFuture, /Succession Gap/i);

  // Empty shortlist -> zero fake/mock players
  const empty = evaluateInGameShortlist({
    shortlistTargets: [],
    squadPlayers: squad,
    audit,
  });
  assert.equal(empty.items.length, 0);
  assert.equal(empty.actionableCount, 0);
});

test('Shortlist Engine parity: caches squad base metrics across varied posRef values and indexes audit buckets cleanly', () => {
  const squad = [
    makeSquadPlayer({ id: 'gk-1', name: 'Starter GK', position: 'GK', wagePw: 400 }),
    makeSquadPlayer({ id: 'dr-1', name: 'Starter RB', position: 'DR', wagePw: 420 }),
    makeSquadPlayer({
      id: 'dr-surplus',
      name: 'Surplus RB',
      position: 'DR',
      wagePw: 300,
      status: 'Surplus',
    }),
    makeSquadPlayer({ id: 'dc-1', name: 'Starter CB 1', position: 'DC', wagePw: 450 }),
    makeSquadPlayer({ id: 'dc-2', name: 'Starter CB 2', position: 'DC', wagePw: 430 }),
    makeSquadPlayer({ id: 'mc-1', name: 'Starter CM 1', position: 'MC', wagePw: 460 }),
    makeSquadPlayer({ id: 'mc-2', name: 'Starter CM 2', position: 'MC', wagePw: 410 }),
    makeSquadPlayer({
      id: 'st-1',
      name: 'Expiring ST',
      position: 'STC',
      age: 32,
      wagePw: 550,
      contractExpiryMonths: 4,
      expires: '30/06/2028',
    }),
    makeSquadPlayer({ id: 'w-1', name: 'Starter Winger', position: 'AMR', wagePw: 440 }),
  ];

  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: 120000,
    wagePayrollWeekly: 3860,
    wageBudgetWeekly: 4500,
  });

  // Targets with varied primaryPosition formats hitting the same squad buckets & player IDs
  const targets = [
    makeShortlistTarget({
      uid: 501,
      name: 'Target ST A',
      primaryPosition: 'ST',
      demandedWageEur: 280,
    }),
    makeShortlistTarget({
      uid: 502,
      name: 'Target ST B',
      primaryPosition: 'STC',
      demandedWageEur: 290,
    }),
    makeShortlistTarget({
      uid: 503,
      name: 'Target ST C',
      primaryPosition: 'ST (C)',
      demandedWageEur: 300,
    }),
    makeShortlistTarget({
      uid: 504,
      name: 'Target W A',
      primaryPosition: 'AMR',
      demandedWageEur: 260,
    }),
    makeShortlistTarget({
      uid: 505,
      name: 'Target W B',
      primaryPosition: 'AML',
      demandedWageEur: 270,
    }),
    makeShortlistTarget({
      uid: 506,
      name: 'Target RB A',
      primaryPosition: 'DR',
      demandedWageEur: 250,
    }),
    makeShortlistTarget({
      uid: 507,
      name: 'Target RB B',
      primaryPosition: 'DR, WBR',
      demandedWageEur: 260,
    }),
    makeShortlistTarget({
      uid: 508,
      name: 'Target CM A',
      primaryPosition: 'MC',
      demandedWageEur: 280,
    }),
    makeShortlistTarget({
      uid: 509,
      name: 'Target CM B',
      primaryPosition: 'M (C)',
      demandedWageEur: 285,
    }),
  ];

  const firstRun = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit,
  });
  const secondRun = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit,
  });

  assert.deepEqual(
    firstRun,
    secondRun,
    'Shortlist evaluation must be deterministic and bit-identical',
  );
  assert.equal(firstRun.items.length, targets.length);
  assert.equal(firstRun.byBucketCode.ST.length, 3);
  assert.equal(firstRun.byBucketCode.W.length, 2);
  assert.equal(firstRun.byBucketCode.RB.length, 2);
  assert.equal(firstRun.byBucketCode.CM.length, 2);

  // Surplus RB must not be treated as the active starter incumbent
  for (const rbItem of firstRun.byBucketCode.RB) {
    assert.notEqual(rbItem.targetIncumbent?.id, 'dr-surplus');
  }

  // Also test an audit where a bucket is absent from positionalNeeds (both with and without playerAdvice)
  const trimmedAudit = {
    ...audit,
    positionalNeeds: audit.positionalNeeds.filter((n) => n.code !== 'LB' && n.code !== 'ST'),
  };
  const missingBucketResult = evaluateInGameShortlist({
    shortlistTargets: [
      makeShortlistTarget({
        uid: 510,
        name: 'Missing Need LB',
        primaryPosition: 'DL',
        demandedWageEur: 220,
      }),
      makeShortlistTarget({
        uid: 511,
        name: 'Exit-Only ST',
        primaryPosition: 'ST',
        demandedWageEur: 220,
      }),
    ],
    squadPlayers: squad,
    audit: trimmedAudit,
  });
  assert.equal(missingBucketResult.items.length, 2);
  assert.equal(missingBucketResult.byBucketCode.LB[0].matchedNeed, null);
  assert.equal(missingBucketResult.byBucketCode.ST[0].matchedNeed, null);
});

test('Shortlist Engine benchmark: evaluates 25-player squad against 120 shortlist targets rapidly', () => {
  const positions = ['GK', 'DR', 'DC', 'DL', 'DM', 'MC', 'AMC', 'AMR', 'AML', 'STC'];
  const squad: PlayerRecord[] = Array.from({ length: 25 }, (_, i) =>
    makeSquadPlayer({
      id: `sq-${i}`,
      name: `Squad Player ${i}`,
      position: positions[i % positions.length],
      age: 20 + (i % 13),
      wagePw: 250 + (i % 6) * 60,
      status: i % 11 === 0 ? 'Surplus' : i < 14 ? 'Starter' : 'Rotation',
    }),
  );
  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: 150000,
    wagePayrollWeekly: 9000,
    wageBudgetWeekly: 10500,
  });

  const targetPosFormats = [
    'GK',
    'DR',
    'DR, WBR',
    'DC',
    'DL',
    'DM',
    'MC',
    'MC, AMC',
    'AMC',
    'AMR',
    'AML',
    'ST',
    'STC',
    'ST (C)',
  ];
  const shortlistTargets: RecruitmentTarget[] = Array.from({ length: 120 }, (_, i) =>
    makeShortlistTarget({
      uid: 1000 + i,
      name: `Target ${i}`,
      primaryPosition: targetPosFormats[i % targetPosFormats.length],
      age: 18 + (i % 14),
      demandedWageEur: 200 + (i % 8) * 40,
    }),
  );

  // Warm up
  evaluateInGameShortlist({ shortlistTargets, squadPlayers: squad, audit });

  const { result } = measureWithGuardrail({
    label: '120-target shortlist evaluation',
    run: () => evaluateInGameShortlist({ shortlistTargets, squadPlayers: squad, audit }),
  });

  assert.equal(result.items.length, 120);
});

test('evaluateInGameShortlist preserves exact parity across multiple posRefs in the same bucket and runs fast on large shortlists', () => {
  const squad = [
    makeSquadPlayer({ id: 'gk1', name: 'GK Starter', position: 'GK' }),
    makeSquadPlayer({ id: 'cb1', name: 'CB One', position: 'DC' }),
    makeSquadPlayer({ id: 'cb2', name: 'CB Two', position: 'DC' }),
    makeSquadPlayer({ id: 'w1', name: 'Left Winger', position: 'AML', wagePw: 550 }),
    makeSquadPlayer({ id: 'w2', name: 'Right Winger', position: 'AMR', wagePw: 550 }),
    makeSquadPlayer({ id: 'cm1', name: 'Mid One', position: 'MC', wagePw: 600 }),
    makeSquadPlayer({ id: 'cm2', name: 'Mid Two', position: 'MC', wagePw: 600 }),
    makeSquadPlayer({ id: 'st1', name: 'Striker One', position: 'STC', wagePw: 700 }),
  ];

  const audit = buildSquadTransferAudit(squad, '01/07/2027', {
    balanceNum: 500_000,
    wagePayrollWeekly: 5_000,
    wageBudgetWeekly: 8_000,
    transferBudgetRemaining: 250_000,
  });

  // Multiple posRef variants (AML, AMR, ML, MR) all map to bucket 'W' and compare against w1/w2
  const positions = ['AML', 'AMR', 'ML', 'MR', 'MC', 'DC', 'STC'];
  const targets: RecruitmentTarget[] = Array.from({ length: 42 }, (_, i) =>
    makeShortlistTarget({
      uid: 5000 + i,
      name: `Shortlist Target ${i}`,
      primaryPosition: positions[i % positions.length],
      age: 20 + (i % 9),
      isFreeAgent: i % 2 === 0,
      demandedWageEur: 350 + (i % 5) * 100,
      attributes: {
        pace: 12 + (i % 5),
        acceleration: 12 + (i % 4),
        passing: 11 + (i % 5),
        finishing: 11 + (i % 5),
        dribbling: 12 + (i % 5),
        offTheBall: 12 + (i % 4),
        tackling: 10 + (i % 5),
        marking: 10 + (i % 5),
        positioning: 11 + (i % 4),
        determination: 13 + (i % 4),
      },
    }),
  );

  const { result: batchResult } = measureWithGuardrail({
    label: '42-target shortlist evaluation',
    run: () =>
      evaluateInGameShortlist({
        shortlistTargets: targets,
        squadPlayers: squad,
        audit,
        transferBudgetRemaining: 250_000,
      }),
  });

  assert.equal(batchResult.items.length, targets.length);

  // Verify exact parity between batched multi-posRef evaluation and isolated single-target evaluation
  for (const sampleIdx of [0, 1, 2, 3, 4]) {
    const single = evaluateInGameShortlist({
      shortlistTargets: [targets[sampleIdx]],
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 250_000,
    });
    const batchItem = batchResult.items.find((item) => item.target.uid === targets[sampleIdx].uid);
    assert.ok(batchItem);
    assert.deepEqual(batchItem, single.items[0]);
  }
});

test('R229: evaluateInGameShortlist preserves sparse-attribute archetype parity, fallback role fit, and runs fast on 300 targets', () => {
  const squad: PlayerRecord[] = [
    makeSquadPlayer({
      id: 'dc-starter',
      name: 'Base Centre-Back',
      position: 'DC',
      wagePw: 500,
      attributes: {
        positioning: 13,
        anticipation: 13,
        concentration: 13,
        jumpingReach: 13,
        leadership: 12,
        tackling: 13,
        marking: 13,
      },
    }),
    makeSquadPlayer({
      id: 'mc-starter',
      name: 'Base Midfielder',
      position: 'MC',
      wagePw: 500,
    }),
  ];
  const audit = buildSquadTransferAudit(squad, '01/07/2027', {
    balanceNum: 500_000,
    wagePayrollWeekly: 5_000,
    wageBudgetWeekly: 8_000,
    transferBudgetRemaining: 250_000,
  });

  // Sparse DC missing positioning/anticipation/concentration/jumpingReach/leadership but with high decisions:
  // target.attributes fallback would score decisions=18 while synthetic.attributes fills missing attrs with 10.
  const sparseDc = makeShortlistTarget({
    uid: 9101,
    name: 'Sparse Defender',
    primaryPosition: 'DC',
    isFreeAgent: true,
    demandedWageEur: 400,
    attributes: {
      decisions: 18,
      tackling: 15,
    },
  });

  // Unusual / empty position profile exercises fallback role resolution without crashing
  const emptyPosTarget = makeShortlistTarget({
    uid: 9102,
    name: 'Unknown Position Target',
    primaryPosition: '',
    isFreeAgent: true,
    demandedWageEur: 350,
    attributes: {
      passing: 14,
      stamina: 14,
      workRate: 14,
      decisions: 14,
      positioning: 13,
      firstTouch: 14,
    },
  });

  const edgeResult = evaluateInGameShortlist({
    shortlistTargets: [sparseDc, emptyPosTarget],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 250_000,
  });
  assert.equal(edgeResult.items.length, 2);

  const sparseItem = edgeResult.items.find((i) => i.target.uid === 9101);
  assert.ok(sparseItem);
  assert.ok(sparseItem.comparison !== null);
  assert.equal(sparseItem.comparison.archetype.name, 'Defensive Organiser');

  const emptyPosItem = edgeResult.items.find((i) => i.target.uid === 9102);
  assert.ok(emptyPosItem);
  assert.ok(emptyPosItem.bestIpRole.length > 0);
  assert.ok(emptyPosItem.ipRoleFitPct > 0);

  // 300-target full-attribute shortlist sanity benchmark
  const positions = ['GK', 'DC', 'DL', 'DR', 'DM', 'MC', 'AMC', 'AML', 'AMR', 'STC'];
  const fullTargets: RecruitmentTarget[] = Array.from({ length: 300 }, (_, i) =>
    makeShortlistTarget({
      uid: 20_000 + i,
      name: `Full Target ${i}`,
      primaryPosition: positions[i % positions.length],
      age: 19 + (i % 12),
      isFreeAgent: i % 3 === 0,
      demandedWageEur: 350 + (i % 6) * 100,
      attributes: {
        pace: 12 + (i % 5),
        acceleration: 12 + (i % 4),
        stamina: 13 + (i % 4),
        strength: 12 + (i % 4),
        agility: 12 + (i % 4),
        jumpingReach: 11 + (i % 5),
        passing: 12 + (i % 5),
        finishing: 11 + (i % 5),
        tackling: 11 + (i % 5),
        firstTouch: 12 + (i % 4),
        dribbling: 12 + (i % 4),
        crossing: 11 + (i % 4),
        decisions: 12 + (i % 4),
        workRate: 13 + (i % 4),
        offTheBall: 12 + (i % 4),
        positioning: 12 + (i % 4),
        anticipation: 12 + (i % 4),
        composure: 12 + (i % 4),
        concentration: 12 + (i % 4),
        leadership: 11 + (i % 5),
        reflexes: 12 + (i % 4),
      },
    }),
  );

  const { result: largeResult } = measureWithGuardrail({
    label: '300-target shortlist evaluation',
    run: () =>
      evaluateInGameShortlist({
        shortlistTargets: fullTargets,
        squadPlayers: squad,
        audit,
        transferBudgetRemaining: 250_000,
      }),
  });
  assert.equal(largeResult.items.length, 300);
});

test('R399: shortlistAdviceEngine classifies 1m imminent and legacy 0m targets with valid expires as pre_contract with £0 fee while keeping unknown expiry as cash_fee', () => {
  const squad = [
    makeSquadPlayer({ id: 'gk-1', name: 'Starter GK', position: 'GK', wagePw: 400 }),
    makeSquadPlayer({ id: 'mc-1', name: 'Starter CM', position: 'MC', wagePw: 450 }),
  ];
  const audit = buildSquadTransferAudit(squad, '20/06/2027', {
    balanceNum: 200_000,
    wagePayrollWeekly: 850,
    wageBudgetWeekly: 2000,
  });

  const result = evaluateInGameShortlist({
    shortlistTargets: [
      makeShortlistTarget({
        uid: 9301,
        name: 'Imminent 1m CM',
        primaryPosition: 'MC',
        isFreeAgent: false,
        contractExpiryMonths: 1,
        expires: '30/06/2027',
        transferValue: 50_000,
        transferValueState: 'ok',
        currentWagePw: 350,
      }),
      makeShortlistTarget({
        uid: 9302,
        name: 'Legacy 0m Valid Date CM',
        primaryPosition: 'MC',
        isFreeAgent: false,
        contractExpiryMonths: 0,
        expires: '30/06/2027',
        transferValue: 50_000,
        transferValueState: 'ok',
        currentWagePw: 350,
      }),
      makeShortlistTarget({
        uid: 9303,
        name: 'Unknown Expiry CM',
        primaryPosition: 'MC',
        isFreeAgent: false,
        contractExpiryMonths: 0,
        expires: null,
        transferValue: 50_000,
        transferValueState: 'ok',
        currentWagePw: 350,
      }),
    ],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 100_000,
  });

  const byUid = Object.fromEntries(result.items.map((item) => [item.target.uid, item]));
  assert.equal(byUid[9301]?.budget.dealRoute, 'pre_contract');
  assert.equal(byUid[9301]?.budget.estimatedFee, 0);

  assert.equal(byUid[9302]?.budget.dealRoute, 'pre_contract');
  assert.equal(byUid[9302]?.budget.estimatedFee, 0);

  assert.equal(byUid[9303]?.budget.dealRoute, 'cash_fee');
  assert.equal(byUid[9303]?.budget.estimatedFee, 50_000);
});

test('R407: evaluateInGameShortlist produces zero £ characters for EUR and USD clubs', () => {
  const squad = [
    makeSquadPlayer({
      id: 'st-inc',
      name: 'Incumbent Striker',
      position: 'STC',
      age: 27,
      wagePw: 1_200,
      attributes: {
        pace: 10,
        acceleration: 10,
        finishing: 10,
        offTheBall: 10,
        dribbling: 10,
        passing: 10,
        determination: 10,
      },
    }),
    makeSquadPlayer({
      id: 'cm-inc',
      name: 'Incumbent Mid',
      position: 'MC',
      age: 26,
      wagePw: 900,
    }),
  ];

  const targets: RecruitmentTarget[] = [
    makeShortlistTarget({
      uid: 9401,
      name: 'Free Upgrade ST',
      primaryPosition: 'STC',
      age: 22,
      isFreeAgent: true,
      demandedWageEur: 800,
      attributes: {
        pace: 15,
        acceleration: 15,
        finishing: 15,
        offTheBall: 15,
        dribbling: 14,
        passing: 13,
        determination: 15,
      },
    }),
    makeShortlistTarget({
      uid: 9402,
      name: 'Pre-Contract CM',
      primaryPosition: 'MC',
      age: 24,
      isFreeAgent: false,
      contractExpiryMonths: 4,
      expires: '30/06/2028',
      currentWagePw: 850,
    }),
    makeShortlistTarget({
      uid: 9403,
      name: 'Over-Cap Blocked ST',
      primaryPosition: 'STC',
      age: 25,
      isFreeAgent: true,
      demandedWageEur: 5_000,
      attributes: {
        pace: 15,
        acceleration: 15,
        finishing: 15,
        offTheBall: 15,
        dribbling: 14,
        passing: 13,
        determination: 15,
      },
    }),
  ];

  for (const symbol of ['€', '$'] as const) {
    const underCapAudit = buildSquadTransferAudit(squad, '01/07/2027', {
      balanceNum: 500_000,
      wagePayrollWeekly: 4_000,
      wageBudgetWeekly: 6_000,
      transferBudgetRemaining: 200_000,
      currencySymbol: symbol,
    });
    const overCapAudit = buildSquadTransferAudit(squad, '01/07/2027', {
      balanceNum: -100_000,
      wagePayrollWeekly: 8_000,
      wageBudgetWeekly: 6_000,
      transferBudgetRemaining: 0,
      currencySymbol: symbol,
    });

    const underRes = evaluateInGameShortlist({
      shortlistTargets: targets,
      squadPlayers: squad,
      audit: underCapAudit,
      transferBudgetRemaining: 200_000,
    });
    const overRes = evaluateInGameShortlist({
      shortlistTargets: targets,
      squadPlayers: squad,
      audit: overCapAudit,
      transferBudgetRemaining: 0,
    });

    const allStrings = [...underRes.items, ...overRes.items]
      .flatMap((item) => [
        item.headline,
        item.howFitsNow,
        item.howFitsFuture,
        item.whyUpgradeOrHold,
        item.dealStructureAdvice,
        item.budget.feeLabel,
        item.budget.budgetSummary,
        item.budget.whenViableNote ?? '',
      ])
      .join('\n');

    assert.equal(
      allStrings.includes('£'),
      false,
      `Expected zero £ characters for ${symbol} shortlist advice, got:\n${allStrings
        .split('\n')
        .filter((line) => line.includes('£'))
        .join('\n')}`,
    );
    assert.ok(allStrings.includes(`${symbol}0 Free Transfer`));
    assert.ok(allStrings.includes(`${symbol}0 Pre-Contract`));
  }
});

test('R470: applyAgentQuotesToTargets preserves unchanged target references and evaluateInGameShortlist caches per target with full context invalidation', () => {
  const squad = [
    makeSquadPlayer({ id: 'gk1', name: 'Keeper One', position: 'GK', wagePw: 1200 }),
    makeSquadPlayer({ id: 'cb1', name: 'Centre Back', position: 'D (C)', wagePw: 1400 }),
    makeSquadPlayer({ id: 'st1', name: 'Striker One', position: 'ST', wagePw: 1800 }),
  ];
  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: 2_000_000,
    wagePayrollWeekly: 10_000,
    wageBudgetWeekly: 30_000,
  });

  const targetA = makeShortlistTarget({
    uid: 7001,
    name: 'Target Alpha',
    age: 22,
    primaryPosition: 'ST',
    positionRatings: { ST: 19 },
    transferValue: 400_000,
    transferValueState: 'ok',
    demandedWageEur: 1500,
    isFreeAgent: false,
    isLoanCandidate: false,
  });
  const targetB = makeShortlistTarget({
    uid: 7002,
    name: 'Target Beta',
    age: 22,
    primaryPosition: 'DC',
    positionRatings: { DC: 19 },
    transferValue: 400_000,
    transferValueState: 'ok',
    demandedWageEur: 1500,
    isFreeAgent: false,
    isLoanCandidate: false,
  });
  const baseTargets = [targetA, targetB];

  // Dismiss-only quote does not change budget fields -> preserves exact target references
  const dismissOnlyQuotes: ShortlistAgentQuoteMap = {
    '7001': {
      targetUid: 7001,
      interest: 'not_interested',
      dismissReason: 'unwilling',
      quotedFee: null,
      quotedWagePw: null,
      dealType: 'permanent',
      notes: 'Dismissed',
      updatedAt: '2026-12-18T00:00:00Z',
    },
  };
  const afterDismiss = applyAgentQuotesToTargets(baseTargets, dismissOnlyQuotes);
  assert.equal(afterDismiss[0], targetA, 'Dismiss-only quote must preserve targetA reference');
  assert.equal(afterDismiss[1], targetB, 'Unquoted target must preserve targetB reference');

  // Fee/wage quote changes only targetA -> clones targetA, preserves targetB
  const feeQuotes: ShortlistAgentQuoteMap = {
    '7001': {
      targetUid: 7001,
      interest: 'interested',
      quotedFee: 250_000,
      quotedWagePw: 2200,
      dealType: 'permanent',
      notes: 'Agent quote',
      updatedAt: '2026-12-18T00:00:00Z',
    },
  };
  const afterFeeQuote = applyAgentQuotesToTargets(baseTargets, feeQuotes);
  assert.notEqual(afterFeeQuote[0], targetA);
  assert.equal(afterFeeQuote[0].transferValue, 250_000);
  assert.equal(afterFeeQuote[0].demandedWageEur, 2200);
  assert.equal(afterFeeQuote[1], targetB, 'Unchanged targetB must preserve exact reference');

  // WeakMap per-target cache reuses unchanged targetB advice while recomputing changed targetA
  const dnaA = {
    physicalIntensity: 35,
    technicalSecurity: 25,
    tacticalDiscipline: 25,
    aerialDominance: 15,
  };
  const firstRun = evaluateInGameShortlist({
    shortlistTargets: baseTargets,
    squadPlayers: squad,
    audit,
    clubDnaWeights: dnaA,
    transferBudgetRemaining: 1_500_000,
  });
  const secondRun = evaluateInGameShortlist({
    shortlistTargets: afterFeeQuote,
    squadPlayers: squad,
    audit,
    clubDnaWeights: { ...dnaA },
    transferBudgetRemaining: 1_500_000,
  });

  const firstB = firstRun.items.find((i) => i.target.uid === 7002);
  const secondB = secondRun.items.find((i) => i.target.uid === 7002);
  const firstA = firstRun.items.find((i) => i.target.uid === 7001);
  const secondA = secondRun.items.find((i) => i.target.uid === 7001);
  assert.ok(firstB && secondB && firstA && secondA);
  assert.equal(secondB, firstB, 'Unchanged targetB must reuse cached ShortlistTargetAdvice');
  assert.notEqual(secondA, firstA, 'Edited targetA must recompute ShortlistTargetAdvice');

  // Context invalidation: changing clubDnaWeights, transferBudgetRemaining, or audit recomputes
  const dnaChangedRun = evaluateInGameShortlist({
    shortlistTargets: afterFeeQuote,
    squadPlayers: squad,
    audit,
    clubDnaWeights: { ...dnaA, physicalIntensity: 60, technicalSecurity: 15 },
    transferBudgetRemaining: 1_500_000,
  });
  assert.notEqual(
    dnaChangedRun.items.find((i) => i.target.uid === 7002),
    secondB,
    'Changing clubDnaWeights must invalidate cached advice',
  );

  const budgetChangedRun = evaluateInGameShortlist({
    shortlistTargets: afterFeeQuote,
    squadPlayers: squad,
    audit,
    clubDnaWeights: dnaA,
    transferBudgetRemaining: 50_000,
  });
  assert.notEqual(
    budgetChangedRun.items.find((i) => i.target.uid === 7002),
    secondB,
    'Changing transferBudgetRemaining must invalidate cached advice',
  );

  const audit2 = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: 3_000_000,
    wagePayrollWeekly: 10_000,
    wageBudgetWeekly: 30_000,
  });
  const auditChangedRun = evaluateInGameShortlist({
    shortlistTargets: afterFeeQuote,
    squadPlayers: squad,
    audit: audit2,
    clubDnaWeights: dnaA,
    transferBudgetRemaining: 1_500_000,
  });
  assert.notEqual(
    auditChangedRun.items.find((i) => i.target.uid === 7002),
    secondB,
    'Changing audit reference must invalidate cached advice',
  );
});

test('R557: evaluateTargetCharacter treats unencoded 0 determination as neutral while keeping real low determination penalized', () => {
  const baseTarget = makeShortlistTarget({
    uid: 8801,
    name: 'Fast Sync Target',
    primaryPosition: 'MC',
    personality: 'Balanced',
    scoutBadges: [],
    traits: [],
  });

  const unencodedSynthetic = makeSquadPlayer({
    id: 'syn-zero',
    name: 'Fast Sync Target',
    position: 'M (C)',
    personality: 'Balanced',
    attributes: { determination: 0 },
  });
  const unencodedEval = evaluateTargetCharacter(baseTarget, unencodedSynthetic);
  assert.equal(unencodedEval.modifier, 0);
  assert.deepEqual(unencodedEval.riskSignals, []);
  assert.deepEqual(unencodedEval.positiveSignals, []);

  const lowDetSynthetic = makeSquadPlayer({
    id: 'syn-low',
    name: 'Real Low Det Target',
    position: 'M (C)',
    personality: 'Balanced',
    attributes: { determination: 7 },
  });
  const lowDetEval = evaluateTargetCharacter(baseTarget, lowDetSynthetic);
  assert.equal(lowDetEval.modifier, -2.5);
  assert.deepEqual(lowDetEval.riskSignals, ['Low Det (7/20)']);

  const highDetSynthetic = makeSquadPlayer({
    id: 'syn-high',
    name: 'Real High Det Target',
    position: 'M (C)',
    personality: 'Balanced',
    attributes: { determination: 16 },
  });
  const highDetEval = evaluateTargetCharacter(baseTarget, highDetSynthetic);
  assert.equal(highDetEval.modifier, 1.5);
  assert.deepEqual(highDetEval.positiveSignals, ['Det 16/20']);
});

test('R664: shortlistAdviceEngine guards missing/zero current club wages and never prints £0/wk in budgetSummary', () => {
  const squad = [
    makeSquadPlayer({ id: 'gk-1', name: 'Starter GK', position: 'GK', wagePw: 500 }),
    makeSquadPlayer({ id: 'mc-1', name: 'Starter CM', position: 'MC', wagePw: 500 }),
  ];
  const audit = buildSquadTransferAudit(squad, '20/06/2027', {
    balanceNum: 500_000,
    wagePayrollWeekly: 1000,
    wageBudgetWeekly: 5000,
  });

  const result = evaluateInGameShortlist({
    shortlistTargets: [
      makeShortlistTarget({
        uid: 9601,
        name: 'PreContract Unlisted Wage',
        primaryPosition: 'MC',
        isFreeAgent: false,
        contractExpiryMonths: 3,
        expires: '30/09/2027',
        transferValue: 100_000,
        transferValueState: 'ok',
        currentWagePw: 0,
        demandedWageEur: 0,
      }),
      makeShortlistTarget({
        uid: 9602,
        name: 'CashFee Unlisted Wage',
        primaryPosition: 'MC',
        isFreeAgent: false,
        contractExpiryMonths: 24,
        expires: '30/06/2029',
        transferValue: 50_000,
        transferValueState: 'ok',
        currentWagePw: undefined,
        demandedWageEur: undefined,
      }),
    ],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 200_000,
  });

  for (const item of result.items) {
    assert.equal(
      item.budget.budgetSummary.includes('£0/wk'),
      false,
      `Must not fabricate £0/wk for ${item.target.name}: ${item.budget.budgetSummary}`,
    );
    assert.match(item.budget.budgetSummary, /wage unlisted/i);
  }
});

test('R671: repeated buildSquadTransferAudit + evaluateInGameShortlist calls reuse cached audit and per-target advice references', () => {
  const squad = [
    makeSquadPlayer({ id: 'gk-1', name: 'Starter GK', position: 'GK', wagePw: 500 }),
    makeSquadPlayer({ id: 'st-1', name: 'Starter ST', position: 'STC', wagePw: 700 }),
  ];
  const targets = [
    makeShortlistTarget({ uid: 9701, name: 'Cached Target One', primaryPosition: 'STC' }),
    makeShortlistTarget({ uid: 9702, name: 'Cached Target Two', primaryPosition: 'MC' }),
  ];
  const finances = {
    balanceNum: 800_000,
    wagePayrollWeekly: 1_200,
    wageBudgetWeekly: 5_000,
    transferBudgetRemaining: 400_000,
  };

  const auditA = buildSquadTransferAudit(squad, '01/08/2027', finances);
  const evalA = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit: auditA,
    transferBudgetRemaining: 400_000,
  });

  const auditB = buildSquadTransferAudit(squad, '01/08/2027', { ...finances });
  const evalB = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit: auditB,
    transferBudgetRemaining: 400_000,
  });

  assert.equal(auditB, auditA, 'buildSquadTransferAudit must preserve summary identity');
  assert.equal(evalB.items.length, evalA.items.length);
  for (let i = 0; i < evalA.items.length; i += 1) {
    assert.equal(
      evalB.items[i],
      evalA.items[i],
      'SHORTLIST_EVAL_CACHE must hit on preserved audit identity and reuse ShortlistTargetAdvice',
    );
  }
});

test('R683: shortlistAdviceEngine guards age 0/NaN sentinels, unset valuations, and non-finite release clauses', () => {
  // 1. Veteran CB squad creates a 28+ succession gap; targets with age 0 or NaN must NOT enter future_succession or print "At Age 0"
  const veteranSquad = [
    makeSquadPlayer({
      id: 'cb-1',
      name: 'Veteran CB One',
      position: 'D (C)',
      age: 31,
      ability: 3.5,
      potential: 3.5,
      wagePw: 1_500,
      expires: '30/06/2029',
      positionRatings: { DC: 20 },
      marketValue: 5_000_000,
      marketValueState: 'unset',
    }),
    makeSquadPlayer({
      id: 'cb-2',
      name: 'Veteran CB Two',
      position: 'D (C)',
      age: 30,
      ability: 3.5,
      potential: 3.5,
      wagePw: 1_500,
      expires: '30/06/2029',
      positionRatings: { DC: 20 },
      marketValue: 5_000_000,
      marketValueState: 'unset',
    }),
    makeSquadPlayer({
      id: 'cb-3',
      name: 'Veteran CB Three',
      position: 'D (C)',
      age: 29,
      ability: 3.0,
      potential: 3.0,
      wagePw: 1_200,
      expires: '30/06/2029',
      positionRatings: { DC: 20 },
    }),
  ];
  const audit = buildSquadTransferAudit(veteranSquad, '15/09/2027', {
    balanceNum: 500_000,
    wagePayrollWeekly: 4_200,
    wageBudgetWeekly: 10_000,
    transferBudgetRemaining: 0,
  });

  const zeroAgeTarget = makeShortlistTarget({
    uid: 9801,
    name: 'Zero Age CB',
    age: 0,
    primaryPosition: 'DC',
    positionRatings: { DC: 20 },
    isFreeAgent: true,
    contractExpiryMonths: 0,
    demandedWageEur: 900,
    currentWagePw: 900,
  });
  const nanAgeTarget = makeShortlistTarget({
    uid: 9802,
    name: 'NaN Age CB',
    age: Number.NaN,
    primaryPosition: 'DC',
    positionRatings: { DC: 20 },
    isFreeAgent: true,
    contractExpiryMonths: 0,
    demandedWageEur: 900,
    currentWagePw: 900,
  });
  const unsetTransferValTarget = makeShortlistTarget({
    uid: 9803,
    name: 'Unset Valuation CB',
    age: 25,
    primaryPosition: 'DC',
    positionRatings: { DC: 20 },
    isFreeAgent: false,
    contractExpiryMonths: 24,
    expires: '30/06/2029',
    transferValue: 5_000_000,
    transferValueState: 'unset',
    demandedWageEur: 1_000,
    currentWagePw: 1_000,
  });
  const infiniteClauseTarget = makeShortlistTarget({
    uid: 9804,
    name: 'Infinite Clause CB',
    age: 25,
    primaryPosition: 'DC',
    positionRatings: { DC: 20 },
    isFreeAgent: false,
    contractExpiryMonths: 24,
    expires: '30/06/2029',
    transferValue: 0,
    transferValueState: 'unset',
    demandedWageEur: 1_000,
    currentWagePw: 1_000,
    contractDetails: {
      promisedPlayingTime: 'Regular Starter',
      optionalExtensionYears: 0,
      bonuses: {},
      loanWageContributionPct: null,
      releaseClauses: [
        { type: 'Minimum Fee Release Clause', amount: Number.POSITIVE_INFINITY },
        { type: 'Relegation Release Clause', amount: Number.NaN },
      ],
    },
  });
  // Priced target with age 0 vs unset-market-value incumbent on £0 transfer budget must stay fee-blocked
  const pricedZeroAgeTarget = makeShortlistTarget({
    uid: 9805,
    name: 'Priced Zero Age CB',
    age: 0,
    primaryPosition: 'DC',
    positionRatings: { DC: 20 },
    isFreeAgent: false,
    contractExpiryMonths: 24,
    expires: '30/06/2029',
    transferValue: 1_000_000,
    transferValueState: 'ok',
    demandedWageEur: 1_000,
    currentWagePw: 1_000,
  });

  const result = evaluateInGameShortlist({
    shortlistTargets: [
      zeroAgeTarget,
      nanAgeTarget,
      unsetTransferValTarget,
      infiniteClauseTarget,
      pricedZeroAgeTarget,
    ],
    squadPlayers: veteranSquad,
    audit,
    transferBudgetRemaining: 0,
  });

  const zeroAdvice = result.items.find((i) => i.target.uid === 9801);
  const nanAdvice = result.items.find((i) => i.target.uid === 9802);
  const unsetAdvice = result.items.find((i) => i.target.uid === 9803);
  const infAdvice = result.items.find((i) => i.target.uid === 9804);
  const pricedZeroAdvice = result.items.find((i) => i.target.uid === 9805);
  assert.ok(zeroAdvice && nanAdvice && unsetAdvice && infAdvice && pricedZeroAdvice);

  // Unknown ages never enter future_succession, never print "At Age 0", and have ageDelta: null
  assert.notEqual(zeroAdvice.tier, 'future_succession');
  assert.notEqual(nanAdvice.tier, 'future_succession');
  assert.ok(!zeroAdvice.howFitsFuture.includes('At Age 0'));
  assert.ok(!nanAdvice.howFitsFuture.includes('At Age NaN'));
  assert.equal(zeroAdvice.comparison?.ageDelta, null);
  assert.equal(nanAdvice.comparison?.ageDelta, null);

  // Unset transfer value placeholder (5M) is ignored (estimatedFee: null) and blocked as unvalued on £0 budget (R816)
  assert.equal(unsetAdvice.budget.estimatedFee, null);
  assert.equal(unsetAdvice.budget.passesBudgetGate, false);
  assert.match(unsetAdvice.budget.budgetSummary, /unvalued/i);
  assert.doesNotMatch(unsetAdvice.budget.budgetSummary, /5M/);

  // Infinity / NaN release clauses are ignored and never yield estimatedFee: Infinity
  assert.equal(infAdvice.budget.estimatedFee, null);
  assert.equal(Number.isFinite(infAdvice.budget.estimatedFee ?? 0), true);

  // Incumbent with marketValueState: 'unset' contributes £0 resale funding on £0 budget,
  // and age: 0 target does not get U23 loan-stopgap whenViableNote
  assert.equal(pricedZeroAdvice.budget.passesBudgetGate, false);
  assert.ok(
    !pricedZeroAdvice.budget.whenViableNote?.includes('loan-listed'),
    `Expected non-U23 whenViableNote for age 0, got: ${pricedZeroAdvice.budget.whenViableNote}`,
  );
});

test('R706: evaluateInGameShortlist enforces England 1-month domestic pre-contract window, preserves 6-month cross-border/fallback window, and invalidates cache on managedClubCountry', () => {
  const squad = [
    makeSquadPlayer({ id: 'p-st-1', name: 'Starter ST', position: 'STC', wagePw: 5_000 }),
    makeSquadPlayer({ id: 'p-gk-1', name: 'Starter GK', position: 'GK', wagePw: 3_000 }),
  ];
  const audit = buildSquadTransferAudit(squad, '2026-08-15', {
    balanceNum: 10_000_000,
    wageBudgetWeekly: 50_000,
    wagePayrollWeekly: 20_000,
    transferBudgetRemaining: 2_000_000,
  });

  const engTarget5m = makeShortlistTarget({
    uid: 9951,
    name: 'Jack Turner',
    age: 25,
    primaryPosition: 'STC',
    positionRatings: { STC: 20 },
    isFreeAgent: false,
    contractExpiryMonths: 5,
    expires: '30/06/2027',
    clubCountry: 'England',
    transferValue: 1_500_000,
    transferValueState: 'ok',
    currentWagePw: 3_000,
    demandedWageEur: 3_500,
  });
  const engTarget1m = makeShortlistTarget({
    ...engTarget5m,
    uid: 9952,
    name: 'Sam Cole',
    contractExpiryMonths: 1,
  });
  const franceTarget5m = makeShortlistTarget({
    ...engTarget5m,
    uid: 9953,
    name: 'Lucas Moreau',
    clubCountry: 'France',
  });
  const missingClubCountry5m = makeShortlistTarget({
    ...engTarget5m,
    uid: 9954,
    name: 'Unknown Club Target',
    clubCountry: null,
  });

  const targets = [engTarget5m, engTarget1m, franceTarget5m, missingClubCountry5m];

  // English buyer: 5m English domestic target requires a transfer fee; 1m English domestic, 5m French, and missing-clubCountry fallback remain pre-contract
  const engResult = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 2_000_000,
    managedClubCountry: 'England',
    gameDateIso: '2026-08-15',
  });
  const eng5mAdvice = engResult.items.find((i) => i.target.uid === 9951);
  const eng1mAdvice = engResult.items.find((i) => i.target.uid === 9952);
  const fra5mAdvice = engResult.items.find((i) => i.target.uid === 9953);
  const missing5mAdvice = engResult.items.find((i) => i.target.uid === 9954);
  assert.ok(eng5mAdvice && eng1mAdvice && fra5mAdvice && missing5mAdvice);

  assert.equal(eng5mAdvice.budget.dealRoute, 'cash_fee');
  assert.equal(eng5mAdvice.budget.estimatedFee, 1_500_000);
  assert.equal(eng1mAdvice.budget.dealRoute, 'pre_contract');
  assert.equal(eng1mAdvice.budget.estimatedFee, 0);
  assert.equal(fra5mAdvice.budget.dealRoute, 'pre_contract');
  assert.equal(fra5mAdvice.budget.estimatedFee, 0);
  assert.equal(missing5mAdvice.budget.dealRoute, 'pre_contract');
  assert.equal(missing5mAdvice.budget.estimatedFee, 0);

  // Spanish buyer (same audit & target objects): cache must invalidate on managedClubCountry and grant 6-month cross-border pre-contract
  const spainResult = evaluateInGameShortlist({
    shortlistTargets: [engTarget5m],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 2_000_000,
    managedClubCountry: 'Spain',
    gameDateIso: '2026-08-15',
  });
  const spain5mAdvice = spainResult.items.find((i) => i.target.uid === 9951);
  assert.ok(spain5mAdvice);
  assert.equal(spain5mAdvice.budget.dealRoute, 'pre_contract');
  assert.equal(spain5mAdvice.budget.estimatedFee, 0);

  // Backward compatibility when managedClubCountry is omitted
  const omittedResult = evaluateInGameShortlist({
    shortlistTargets: [engTarget5m],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 2_000_000,
  });
  assert.equal(omittedResult.items[0]?.budget.dealRoute, 'pre_contract');
  assert.equal(omittedResult.items[0]?.budget.estimatedFee, 0);
});

test('R781: evaluateBudgetGate, readShortlistWagePw, and window planner honor demandedWageEur over currentWagePw for cash_fee while preserving loan_option, pre_contract, and free_agent rules', () => {
  assert.equal(
    resolveTargetExpectedWagePw({ demandedWageEur: 25_000, currentWagePw: 1_000 }),
    25_000,
  );
  assert.equal(resolveTargetExpectedWagePw({ demandedWageEur: 0, currentWagePw: 1_000 }), 1_000);
  assert.equal(resolveTargetExpectedWagePw({ demandedWageEur: null, currentWagePw: 1_000 }), 1_000);
  assert.equal(
    resolveTargetExpectedWagePw({ demandedWageEur: Number.NaN, currentWagePw: 0 }),
    null,
  );
  assert.equal(resolveTargetExpectedWagePw(null), null);

  const squad: PlayerRecord[] = [
    makeSquadPlayer({ id: 'gk-1', name: 'Starter GK', position: 'GK', wagePw: 1_500 }),
    makeSquadPlayer({ id: 'cb-1', name: 'Starter CB 1', position: 'DC', wagePw: 1_500 }),
    makeSquadPlayer({ id: 'cb-2', name: 'Starter CB 2', position: 'DC', wagePw: 1_500 }),
    makeSquadPlayer({ id: 'cm-1', name: 'Starter CM', position: 'MC', wagePw: 1_500 }),
  ];
  // £2,000/wk club headroom, £500K transfer budget
  const audit = buildSquadTransferAudit(squad, '15/08/2027', {
    balanceNum: 2_000_000,
    wagePayrollWeekly: 6_000,
    wageBudgetWeekly: 8_000,
    transferBudgetRemaining: 500_000,
  });

  const basePermanent = makeShortlistTarget({
    uid: 78101,
    name: 'Quoted Permanent Striker',
    primaryPosition: 'ST',
    currentWagePw: 1_000,
    demandedWageEur: 0,
    transferValue: 200_000,
    transferValueState: 'ok',
    isFreeAgent: false,
    contractExpiryMonths: 36,
  });
  const missingDemandPermanent = makeShortlistTarget({
    uid: 78102,
    name: 'Unquoted Permanent Striker',
    primaryPosition: 'ST',
    currentWagePw: 1_000,
    demandedWageEur: 0,
    transferValue: 200_000,
    transferValueState: 'ok',
    isFreeAgent: false,
    contractExpiryMonths: 36,
  });
  const preContractTarget = makeShortlistTarget({
    uid: 78103,
    name: 'Pre-Contract Winger',
    primaryPosition: 'AML',
    currentWagePw: 900,
    demandedWageEur: 1_800,
    transferValue: 400_000,
    transferValueState: 'ok',
    isFreeAgent: false,
    contractExpiryMonths: 4,
  });
  const freeAgentNoDemand = makeShortlistTarget({
    uid: 78104,
    name: 'Free Agent Fallback',
    primaryPosition: 'DR',
    currentWagePw: 0,
    demandedWageEur: 0,
    transferValue: 0,
    transferValueState: 'zero',
    isFreeAgent: true,
    contractExpiryMonths: 0,
  });
  const loanTarget = makeShortlistTarget({
    uid: 78105,
    name: 'Loan Midfielder',
    primaryPosition: 'DM',
    currentWagePw: 4_000,
    demandedWageEur: 20_000, // permanent demand must NOT distort loan share based on currentClubWage
    transferValue: 3_000_000, // exceeds £500K budget -> loan_option
    transferValueState: 'ok',
    isFreeAgent: false,
    isLoanCandidate: true,
    contractExpiryMonths: 30,
  });

  // Apply £25,000/wk agent quote to basePermanent without mutating currentWagePw
  const quotes: ShortlistAgentQuoteMap = {
    '78101': {
      targetUid: 78101,
      interest: 'interested',
      quotedFee: 200_000,
      quotedWagePw: 25_000,
      dealType: 'permanent',
      notes: 'Agent demanded £25k/wk',
      updatedAt: '2027-08-15T00:00:00Z',
    },
  };
  const targetsWithQuote = applyAgentQuotesToTargets(
    [basePermanent, missingDemandPermanent, preContractTarget, freeAgentNoDemand, loanTarget],
    quotes,
  );
  const quotedPermanent = targetsWithQuote[0];
  assert.equal(quotedPermanent.demandedWageEur, 25_000);
  assert.equal(
    quotedPermanent.currentWagePw,
    1_000,
    'applyAgentQuotesToTargets must not mutate currentWagePw',
  );

  const result = evaluateInGameShortlist({
    shortlistTargets: targetsWithQuote,
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 500_000,
  });

  const quotedAdvice = result.items.find((i) => i.target.uid === 78101);
  const unquotedAdvice = result.items.find((i) => i.target.uid === 78102);
  const preContractAdvice = result.items.find((i) => i.target.uid === 78103);
  const freeAgentAdvice = result.items.find((i) => i.target.uid === 78104);
  const loanAdvice = result.items.find((i) => i.target.uid === 78105);
  assert.ok(quotedAdvice && unquotedAdvice && preContractAdvice && freeAgentAdvice && loanAdvice);

  // 1) Permanent cash_fee with £25k/wk quote vs £2k/wk headroom -> blocked with expectedWagePw 25000
  assert.equal(quotedAdvice.budget.dealRoute, 'cash_fee');
  assert.equal(quotedAdvice.budget.expectedWagePw, 25_000);
  assert.equal(quotedAdvice.budget.passesBudgetGate, false);
  assert.equal(readShortlistWagePw(quotedAdvice), 25_000);

  // Window planner reports the exact same 25000 weekly wage and blocks auto-pick
  const plan = buildWindowTransferPlan({
    audit,
    shortlistByBucketCode: { ST: [quotedAdvice] },
  });
  const stSlot = plan.slots.find((s) => s.bucketCode === 'ST');
  assert.ok(stSlot);
  assert.equal(stSlot.picked, null);
  assert.equal(stSlot.alternatives[0]?.expectedWagePw, 25_000);
  assert.equal(stSlot.alternatives[0]?.affordableWithSlotRoom, false);

  // 2) Permanent cash_fee with demandedWageEur: 0 falls back cleanly to currentWagePw (1000)
  assert.equal(unquotedAdvice.budget.dealRoute, 'cash_fee');
  assert.equal(unquotedAdvice.budget.expectedWagePw, 1_000);
  assert.equal(unquotedAdvice.budget.passesBudgetGate, true);
  assert.equal(readShortlistWagePw(unquotedAdvice), 1_000);

  // 3) Pre-contract prefers demandedWageEur (1800) over currentWagePw (900)
  assert.equal(preContractAdvice.budget.dealRoute, 'pre_contract');
  assert.equal(preContractAdvice.budget.expectedWagePw, 1_800);
  assert.equal(readShortlistWagePw(preContractAdvice), 1_800);

  // 4) Free agent with both missing/0 preserves tier benchmark fallback (> 0)
  assert.equal(freeAgentAdvice.budget.dealRoute, 'free_agent');
  assert.ok(freeAgentAdvice.budget.expectedWagePw > 0);

  // 5) Loan option computes wage share from currentClubWage (35% of 4000 = 1400), not demandedWageEur (20000)
  assert.equal(loanAdvice.budget.dealRoute, 'loan_option');
  assert.ok(loanAdvice.budget.expectedWagePw <= Math.round(4_000 * 0.35));
});

test('R816: evaluateBudgetGate blocks unvalued cash_fee targets for indebted and zero-budget clubs and cautions solvent clubs', () => {
  const starterSt = makeSquadPlayer({
    id: 'st-1',
    name: 'Starter Striker',
    position: 'STC',
    age: 27,
    wagePw: 500,
    ability: 3.0,
    potential: 3.0,
    attributes: { finishing: 11, offTheBall: 11, pace: 11, composure: 10 },
  });
  const squad = [starterSt];

  const unvaluedCashTarget = makeShortlistTarget({
    uid: 81601,
    name: 'Unvalued Star',
    primaryPosition: 'STC',
    age: 23,
    currentClub: 'Rival FC',
    isFreeAgent: false,
    isLoanCandidate: false,
    contractExpiryMonths: 24,
    expires: '30/06/2029',
    currentWagePw: 350,
    demandedWageEur: 350,
    transferValue: 0,
    transferValueState: 'unset',
  });
  const freeAgentTarget = makeShortlistTarget({
    uid: 81602,
    name: 'Verified Free ST',
    primaryPosition: 'STC',
    age: 23,
    currentClub: 'Free Agent',
    isFreeAgent: true,
    transferValue: 0,
    transferValueState: 'zero',
    demandedWageEur: 280,
  });
  const valuedCashTarget = makeShortlistTarget({
    uid: 81603,
    name: 'Valued Affordable ST',
    primaryPosition: 'STC',
    age: 23,
    currentClub: 'Midtable FC',
    isFreeAgent: false,
    isLoanCandidate: false,
    contractExpiryMonths: 24,
    expires: '30/06/2029',
    currentWagePw: 350,
    demandedWageEur: 350,
    transferValue: 100_000,
    transferValueState: 'ok',
  });

  // 1) Indebted club (-£500k balance, £0 transfer budget) -> unvalued cash_fee is blocked; free agent still passes
  const indebtedAudit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: -500_000,
    wagePayrollWeekly: 3_000,
    wageBudgetWeekly: 4_000,
    transferBudgetRemaining: 0,
  });
  const indebtedRes = evaluateInGameShortlist({
    shortlistTargets: [unvaluedCashTarget, freeAgentTarget],
    squadPlayers: squad,
    audit: indebtedAudit,
    transferBudgetRemaining: 0,
  });
  const indebtedUnvalued = indebtedRes.items.find((i) => i.target.uid === 81601);
  const indebtedFree = indebtedRes.items.find((i) => i.target.uid === 81602);
  assert.ok(indebtedUnvalued && indebtedFree);
  assert.equal(indebtedUnvalued.budget.dealRoute, 'cash_fee');
  assert.equal(indebtedUnvalued.budget.estimatedFee, null);
  assert.equal(indebtedUnvalued.budget.feeLabel, 'Transfer Fee Required');
  assert.equal(indebtedUnvalued.budget.passesBudgetGate, false);
  assert.equal(indebtedUnvalued.isActionable, false);
  assert.match(indebtedUnvalued.budget.budgetSummary, /unvalued/i);
  assert.match(indebtedUnvalued.budget.budgetSummary, /debt/i);
  assert.equal(indebtedFree.budget.dealRoute, 'free_agent');
  assert.equal(indebtedFree.budget.passesBudgetGate, true);
  assert.equal(indebtedFree.isActionable, true);

  // 2) Solvent club with £0 transfer budget -> unvalued cash_fee is blocked with zero-budget explanation
  const zeroCashAudit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: 250_000,
    wagePayrollWeekly: 3_000,
    wageBudgetWeekly: 4_000,
    transferBudgetRemaining: 0,
  });
  const zeroCashRes = evaluateInGameShortlist({
    shortlistTargets: [unvaluedCashTarget],
    squadPlayers: squad,
    audit: zeroCashAudit,
    transferBudgetRemaining: 0,
  });
  const zeroCashUnvalued = zeroCashRes.items.find((i) => i.target.uid === 81601);
  assert.ok(zeroCashUnvalued);
  assert.equal(zeroCashUnvalued.budget.dealRoute, 'cash_fee');
  assert.equal(zeroCashUnvalued.budget.estimatedFee, null);
  assert.equal(zeroCashUnvalued.budget.passesBudgetGate, false);
  assert.equal(zeroCashUnvalued.isActionable, false);
  assert.match(zeroCashUnvalued.budget.budgetSummary, /unvalued/i);
  assert.match(zeroCashUnvalued.budget.budgetSummary, /no available transfer budget/i);

  // 3) Solvent club with positive transfer budget -> keeps Transfer Fee Required + unverified-fee caution; valued cash_fee behaves identically
  const solventAudit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: 1_000_000,
    wagePayrollWeekly: 3_000,
    wageBudgetWeekly: 4_000,
    transferBudgetRemaining: 250_000,
  });
  const solventRes = evaluateInGameShortlist({
    shortlistTargets: [unvaluedCashTarget, valuedCashTarget],
    squadPlayers: squad,
    audit: solventAudit,
    transferBudgetRemaining: 250_000,
  });
  const solventUnvalued = solventRes.items.find((i) => i.target.uid === 81601);
  const solventValued = solventRes.items.find((i) => i.target.uid === 81603);
  assert.ok(solventUnvalued && solventValued);
  assert.equal(solventUnvalued.budget.dealRoute, 'cash_fee');
  assert.equal(solventUnvalued.budget.estimatedFee, null);
  assert.equal(solventUnvalued.budget.feeLabel, 'Transfer Fee Required');
  assert.equal(solventUnvalued.budget.passesBudgetGate, true);
  assert.match(solventUnvalued.budget.budgetSummary, /Transfer Fee Required/);
  assert.match(solventUnvalued.budget.budgetSummary, /unverified/i);
  assert.equal(solventValued.budget.passesBudgetGate, true);
  assert.equal(solventValued.budget.estimatedFee, 100_000);
});

test('R825: evaluateInGameShortlistAsync matches sync output (including lazy narratives), handles varied position labels, and cancels on AbortSignal', async () => {
  const squad = [
    makeSquadPlayer({ id: 'gk1', name: 'Keeper One', position: 'GK', wagePw: 1200 }),
    makeSquadPlayer({ id: 'cb1', name: 'Centre Back', position: 'D (C)', wagePw: 1400 }),
    makeSquadPlayer({ id: 'cm1', name: 'Mid One', position: 'M (C)', wagePw: 1600 }),
    makeSquadPlayer({ id: 'st1', name: 'Striker One', position: 'ST', wagePw: 1800 }),
  ];
  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: 2_000_000,
    wagePayrollWeekly: 10_000,
    wageBudgetWeekly: 30_000,
    transferBudgetRemaining: 1_500_000,
  });

  const posVariants = ['D (C)', 'D (RC)', 'D (LC)', 'M (C)', 'DM', 'ST (C)', 'AM (RC)'];
  const targets = Array.from({ length: 550 }, (_, i) =>
    makeShortlistTarget({
      uid: 82500 + i,
      name: `R825 Target ${i}`,
      age: 20 + (i % 8),
      primaryPosition: posVariants[i % posVariants.length],
      transferValue: 150_000 + i * 25_000,
      transferValueState: 'ok',
      demandedWageEur: 1200 + i * 100,
      isFreeAgent: i % 5 === 0,
      isLoanCandidate: i % 4 === 0,
    }),
  );

  const syncResult = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 1_500_000,
  });

  // Use fresh target clones to exercise cold async path (>500 threshold)
  const freshTargets = targets.map((t) => ({ ...t }));
  let progressCalls = 0;
  const asyncResult = await evaluateInGameShortlistAsync(
    {
      shortlistTargets: freshTargets,
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 1_500_000,
    },
    {
      sliceBudgetMs: 4,
      onProgress: () => {
        progressCalls += 1;
      },
    },
  );

  assert.ok(asyncResult, 'Expected non-null async evaluation result');
  if (!asyncResult) return;
  assert.ok(progressCalls >= 1, 'Expected at least one chunk progress callback');
  assert.equal(asyncResult.actionableCount, syncResult.actionableCount);
  assert.equal(asyncResult.directUpgrades.length, syncResult.directUpgrades.length);
  assert.equal(asyncResult.gapFillersNow.length, syncResult.gapFillersNow.length);
  assert.equal(asyncResult.cheaperBackups.length, syncResult.cheaperBackups.length);
  assert.equal(asyncResult.futureSuccessors.length, syncResult.futureSuccessors.length);
  assert.equal(asyncResult.budgetBlocked.length, syncResult.budgetBlocked.length);
  assert.equal(asyncResult.belowLevel.length, syncResult.belowLevel.length);
  assert.equal(asyncResult.items.length, syncResult.items.length);

  for (let i = 0; i < 20; i += 1) {
    const syncItem = syncResult.items[i];
    const asyncItem: (typeof syncResult.items)[number] = asyncResult.items[i];
    assert.equal(asyncItem.target.uid, syncItem.target.uid);
    assert.equal(asyncItem.tier, syncItem.tier);
    assert.equal(asyncItem.priorityScore, syncItem.priorityScore);
    assert.equal(asyncItem.headline, syncItem.headline);
    assert.equal(asyncItem.howFitsNow, syncItem.howFitsNow);
    assert.equal(asyncItem.howFitsFuture, syncItem.howFitsFuture);
    assert.equal(asyncItem.whyUpgradeOrHold, syncItem.whyUpgradeOrHold);
    assert.equal(asyncItem.dealStructureAdvice, syncItem.dealStructureAdvice);
    // Lazy narrative properties live as enumerable getters on the shared prototype
    const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(asyncItem), 'headline');
    assert.equal(desc?.enumerable, true);
  }

  // Mid-run cancellation returns null cleanly
  const controller = new AbortController();
  const cancelledTargets = targets.map((t) => ({ ...t, uid: t.uid + 10000 }));
  const cancelled = await evaluateInGameShortlistAsync(
    {
      shortlistTargets: cancelledTargets,
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 1_500_000,
    },
    {
      sliceBudgetMs: 4,
      signal: controller.signal,
      onProgress: () => {
        controller.abort();
      },
    },
  );
  assert.equal(cancelled, null, 'Aborted async shortlist evaluation must return null');
});

test('R860: cheaper backup upgrade enforces backupBudget gate, supports starter-blocked/backup-passing deals, and allows U23 future_succession fallthrough', () => {
  const starterRb = makeSquadPlayer({
    id: 'rb-starter',
    name: 'Starter RB',
    position: 'D (R)',
    status: 'Starter',
    age: 26,
    wagePw: 2000,
    marketValue: 2_000_000,
    marketValueState: 'ok',
    attributes: {
      pace: 17,
      acceleration: 17,
      tackling: 17,
      marking: 17,
      positioning: 17,
      crossing: 16,
      stamina: 17,
      workRate: 17,
      decisions: 17,
      passing: 16,
      anticipation: 17,
      composure: 16,
      concentration: 17,
      firstTouch: 16,
      technique: 16,
      teamwork: 16,
      determination: 16,
    },
  });
  const backupRb = makeSquadPlayer({
    id: 'rb-backup',
    name: 'Cheap Backup RB',
    position: 'D (R)',
    status: 'Rotation',
    age: 28,
    wagePw: 1800,
    marketValue: 100_000,
    marketValueState: 'ok',
    attributes: {
      pace: 10,
      acceleration: 10,
      tackling: 10,
      marking: 10,
      positioning: 10,
      crossing: 10,
      stamina: 10,
      workRate: 10,
      decisions: 10,
      passing: 10,
    },
  });

  // Scenario 1: £1.50M target with £500K budget, £2.0M starter (£2,000/wk), and £100K backup (£1,800/wk)
  // Starter budget passes (£500K + £2.0M >= £1.50M) but backup budget fails (£500K + £100K < £1.50M).
  const audit1 = buildSquadTransferAudit([starterRb, backupRb], '15/09/2027', {
    balanceNum: 1_000_000,
    wagePayrollWeekly: 3_800,
    wageBudgetWeekly: 8_800,
    transferBudgetRemaining: 500_000,
  });
  const unaffordableBackupTarget = makeShortlistTarget({
    uid: 86001,
    name: 'Unaffordable Backup Target',
    primaryPosition: 'D (R)',
    currentClub: 'Rival FC',
    isFreeAgent: false,
    expires: '30/06/2029',
    age: 25,
    transferValue: 1_500_000,
    transferValueState: 'ok',
    currentWagePw: 1200,
    demandedWageEur: 1200,
    contractExpiryMonths: 24,
    attributes: {
      pace: 12,
      acceleration: 12,
      tackling: 12,
      marking: 12,
      positioning: 12,
      crossing: 12,
      stamina: 12,
      workRate: 12,
      decisions: 12,
      passing: 12,
    },
  });
  const res1 = evaluateInGameShortlist({
    shortlistTargets: [unaffordableBackupTarget],
    squadPlayers: [starterRb, backupRb],
    audit: audit1,
    transferBudgetRemaining: 500_000,
  });
  const item1 = res1.items[0]!;
  assert.equal(item1.tier, 'monitor_budget_blocked');
  assert.equal(item1.isActionable, false);
  assert.equal(item1.budget.passesBudgetGate, false);
  assert.equal(item1.targetIncumbent?.id, 'rb-backup');

  // Scenario 2: Starter fails budget gate (£100K starter + £500K < £1.50M),
  // but offloading a high-value backup (£2.0M backup + £500K >= £1.50M) passes backupBudget.
  const lowValStarter = makeSquadPlayer({
    ...starterRb,
    id: 'rb-starter-low',
    name: 'Low-Value Starter RB',
    marketValue: 100_000,
  });
  const highValBackup = makeSquadPlayer({
    ...backupRb,
    id: 'rb-backup-high',
    name: 'High-Value Backup RB',
    marketValue: 2_000_000,
  });
  const audit2 = buildSquadTransferAudit([lowValStarter, highValBackup], '15/09/2027', {
    balanceNum: 1_000_000,
    wagePayrollWeekly: 3_800,
    wageBudgetWeekly: 8_800,
    transferBudgetRemaining: 500_000,
  });
  const res2 = evaluateInGameShortlist({
    shortlistTargets: [unaffordableBackupTarget],
    squadPlayers: [lowValStarter, highValBackup],
    audit: audit2,
    transferBudgetRemaining: 500_000,
  });
  const item2 = res2.items[0]!;
  assert.equal(item2.tier, 'cheaper_squad_upgrade');
  assert.equal(item2.isActionable, true);
  assert.equal(item2.budget.passesBudgetGate, true);
  assert.equal(item2.targetIncumbent?.id, 'rb-backup-high');

  // Scenario 3: U23 target fails backupBudget for cheaper_squad_upgrade,
  // but qualifies for future_succession against the passing aging starter incumbent.
  const agingStarter = makeSquadPlayer({
    ...starterRb,
    id: 'rb-starter-aging',
    name: 'Aging Starter RB',
    age: 31,
    marketValue: 2_000_000,
  });
  const agingBackup = makeSquadPlayer({
    ...backupRb,
    id: 'rb-backup-aging',
    name: 'Aging Backup RB',
    age: 30,
    marketValue: 100_000,
  });
  const audit3 = buildSquadTransferAudit([agingStarter, agingBackup], '15/09/2027', {
    balanceNum: 1_000_000,
    wagePayrollWeekly: 3_800,
    wageBudgetWeekly: 8_800,
    transferBudgetRemaining: 500_000,
  });
  const u23Target = makeShortlistTarget({
    ...unaffordableBackupTarget,
    uid: 86003,
    name: 'U23 Succession Target',
    age: 20,
  });
  const res3 = evaluateInGameShortlist({
    shortlistTargets: [u23Target],
    squadPlayers: [agingStarter, agingBackup],
    audit: audit3,
    transferBudgetRemaining: 500_000,
  });
  const item3 = res3.items[0]!;
  assert.equal(item3.tier, 'future_succession');
  assert.equal(item3.isActionable, true);
  assert.equal(item3.budget.passesBudgetGate, true);
});

test('R860: whenViableNote uses 1-month England domestic window and 6-month cross-border/default window', () => {
  const starter = makeSquadPlayer({
    id: 'mc-starter',
    name: 'Starter MC',
    position: 'M (C)',
    status: 'Starter',
    wagePw: 1000,
    marketValue: 50_000,
    marketValueState: 'ok',
  });
  const debtAudit = buildSquadTransferAudit([starter], '15/09/2027', {
    balanceNum: -500_000,
    wagePayrollWeekly: 1_000,
    wageBudgetWeekly: 3_000,
    transferBudgetRemaining: 0,
  });

  const makeTarget = (
    uid: number,
    age: number,
    contractExpiryMonths: number,
    clubCountry?: string,
  ) =>
    makeShortlistTarget({
      uid,
      name: `Target ${uid}`,
      primaryPosition: 'M (C)',
      currentClub: 'Rival FC',
      isFreeAgent: false,
      expires: '30/06/2028',
      age,
      transferValue: 500_000,
      transferValueState: 'ok',
      currentWagePw: 800,
      demandedWageEur: 800,
      contractExpiryMonths,
      clubCountry,
    });

  // English club in debt evaluating English targets (10m -> 9m, 4m -> 3m) for both U23 and senior ages
  const engRes = evaluateInGameShortlist({
    shortlistTargets: [
      makeTarget(86011, 21, 10, 'England'),
      makeTarget(86012, 26, 10, 'England'),
      makeTarget(86013, 21, 4, 'England'),
      makeTarget(86014, 26, 4, 'England'),
    ],
    squadPlayers: [starter],
    audit: debtAudit,
    transferBudgetRemaining: 0,
    managedClubCountry: 'England',
  });
  const byUid = new Map(engRes.items.map((i) => [i.target.uid, i]));
  assert.match(byUid.get(86011)?.budget.whenViableNote ?? '', /revisit in 9m/i);
  assert.match(byUid.get(86012)?.budget.whenViableNote ?? '', /revisit in 9m/i);
  assert.match(byUid.get(86013)?.budget.whenViableNote ?? '', /revisit in 3m/i);
  assert.match(byUid.get(86014)?.budget.whenViableNote ?? '', /revisit in 3m/i);

  // Cross-border (England -> France, Spain -> England) and omitted managedClubCountry use 6m window
  const crossBorderRes = evaluateInGameShortlist({
    shortlistTargets: [makeTarget(86021, 26, 10, 'France'), makeTarget(86022, 26, 6, 'France')],
    squadPlayers: [starter],
    audit: debtAudit,
    transferBudgetRemaining: 0,
    managedClubCountry: 'England',
  });
  const cbByUid = new Map(crossBorderRes.items.map((i) => [i.target.uid, i]));
  assert.match(cbByUid.get(86021)?.budget.whenViableNote ?? '', /revisit in 4m/i);
  assert.equal(cbByUid.get(86022)?.budget.whenViableNote ?? null, null);

  const spainToEngRes = evaluateInGameShortlist({
    shortlistTargets: [makeTarget(86023, 26, 10, 'England')],
    squadPlayers: [starter],
    audit: debtAudit,
    transferBudgetRemaining: 0,
    managedClubCountry: 'Spain',
  });
  assert.match(spainToEngRes.items[0]?.budget.whenViableNote ?? '', /revisit in 4m/i);

  const omittedCountryRes = evaluateInGameShortlist({
    shortlistTargets: [makeTarget(86024, 26, 10, 'England'), makeTarget(86025, 26, 4, 'England')],
    squadPlayers: [starter],
    audit: debtAudit,
    transferBudgetRemaining: 0,
  });
  const omByUid = new Map(omittedCountryRes.items.map((i) => [i.target.uid, i]));
  assert.match(omByUid.get(86024)?.budget.whenViableNote ?? '', /revisit in 4m/i);
  assert.equal(omByUid.get(86025)?.budget.whenViableNote ?? null, null);
});

test('R903: evaluateBudgetGate sets netWeeklyWageDelta to null for undecoded 0-wage targets and avoids +18 priorityScore boost', () => {
  const incumbent = makeSquadPlayer({
    id: 'r903-mc',
    uid: 90301,
    name: 'Incumbent Mid',
    position: 'M (C)',
    age: 26,
    ability: 3.0,
    potential: 3.0,
    wagePw: 500,
    status: 'Starter',
    attributes: {
      pace: 11,
      acceleration: 11,
      stamina: 12,
      passing: 12,
      vision: 11,
      decisions: 12,
      firstTouch: 12,
      tackling: 11,
      positioning: 11,
      workRate: 12,
      offTheBall: 11,
      determination: 12,
    },
  });

  const solventAudit = buildSquadTransferAudit([incumbent], '15/01/2027', {
    balanceNum: 500_000,
    wageBudgetWeekly: 10_000,
    wagePayrollWeekly: 2_000,
  });

  const sharedAttrs = {
    pace: 14,
    acceleration: 14,
    stamina: 14,
    passing: 15,
    vision: 15,
    decisions: 14,
    firstTouch: 15,
    tackling: 13,
    positioning: 13,
    workRate: 14,
    offTheBall: 14,
    determination: 15,
  };

  const undecodedZeroWage = makeShortlistTarget({
    uid: 90311,
    name: 'Undecoded Wage Mid',
    primaryPosition: 'M (C)',
    currentClub: 'Rival FC',
    isFreeAgent: false,
    expires: '30/06/2029',
    age: 23,
    transferValue: 50_000,
    transferValueState: 'ok',
    currentWagePw: 0,
    demandedWageEur: undefined,
    contractExpiryMonths: 29,
    attributes: sharedAttrs,
  });

  const matchedWage = makeShortlistTarget({
    uid: 90312,
    name: 'Matched Wage Mid',
    primaryPosition: 'M (C)',
    currentClub: 'Rival FC',
    isFreeAgent: false,
    expires: '30/06/2029',
    age: 23,
    transferValue: 50_000,
    transferValueState: 'ok',
    currentWagePw: 500,
    demandedWageEur: undefined,
    contractExpiryMonths: 29,
    attributes: sharedAttrs,
  });

  const cheaperPaid = makeShortlistTarget({
    uid: 90313,
    name: 'Cheaper Paid Mid',
    primaryPosition: 'M (C)',
    currentClub: 'Rival FC',
    isFreeAgent: false,
    expires: '30/06/2029',
    age: 23,
    transferValue: 50_000,
    transferValueState: 'ok',
    currentWagePw: 350,
    demandedWageEur: undefined,
    contractExpiryMonths: 29,
    attributes: sharedAttrs,
  });

  const freeAgent = makeShortlistTarget({
    uid: 90314,
    name: 'Benchmarked Free Agent Mid',
    primaryPosition: 'M (C)',
    currentClub: '',
    isFreeAgent: true,
    expires: '--',
    age: 23,
    transferValue: 0,
    transferValueState: 'zero',
    currentWagePw: 0,
    demandedWageEur: undefined,
    contractExpiryMonths: 0,
    attributes: sharedAttrs,
  });

  const res = evaluateInGameShortlist({
    shortlistTargets: [undecodedZeroWage, matchedWage, cheaperPaid, freeAgent],
    squadPlayers: [incumbent],
    audit: solventAudit,
    transferBudgetRemaining: 200_000,
  });

  const byUid = new Map(res.items.map((item) => [item.target.uid, item]));
  const zeroItem = byUid.get(90311)!;
  const matchedItem = byUid.get(90312)!;
  const cheaperItem = byUid.get(90313)!;
  const freeItem = byUid.get(90314)!;

  assert.equal(zeroItem.budget.expectedWagePw, 0);
  assert.equal(zeroItem.budget.netWeeklyWageDelta, null);
  assert.equal(matchedItem.budget.netWeeklyWageDelta, 0);
  assert.equal(zeroItem.priorityScore, matchedItem.priorityScore);

  assert.equal(cheaperItem.budget.netWeeklyWageDelta, -150);
  assert.equal(cheaperItem.priorityScore, Math.round((matchedItem.priorityScore + 18) * 10) / 10);

  assert.ok(freeItem.budget.expectedWagePw > 0);
  assert.equal(freeItem.budget.netWeeklyWageDelta, freeItem.budget.expectedWagePw - 500);
  assert.ok((freeItem.budget.netWeeklyWageDelta ?? 0) < 0);
  assert.equal(freeItem.priorityScore, Math.round((matchedItem.priorityScore + 18) * 10) / 10);
});

test('shortlistAdviceEngine shares one prototype with enumerable narrative getters and keeps detail narratives unmaterialized when reading headline', () => {
  const starter = makeSquadPlayer({
    id: 'proto-mc-1',
    uid: 91001,
    name: 'Starter Mid',
    position: 'M (C)',
    age: 28,
    ability: 2.5,
    potential: 2.5,
    wagePw: 1200,
    status: 'Starter',
    attributes: {
      pace: 10,
      acceleration: 10,
      stamina: 11,
      passing: 11,
      vision: 10,
      decisions: 11,
      firstTouch: 11,
      tackling: 10,
      positioning: 10,
      workRate: 11,
      offTheBall: 10,
      determination: 11,
    },
  });
  const backup = makeSquadPlayer({
    id: 'proto-mc-2',
    uid: 91002,
    name: 'Expensive Backup Mid',
    position: 'M (C)',
    age: 30,
    ability: 2.0,
    potential: 2.0,
    wagePw: 950,
    status: 'Rotation',
    attributes: {
      pace: 9,
      acceleration: 9,
      stamina: 10,
      passing: 10,
      vision: 9,
      decisions: 10,
      firstTouch: 10,
      tackling: 9,
      positioning: 9,
      workRate: 10,
      offTheBall: 9,
      determination: 10,
    },
  });

  const audit = buildSquadTransferAudit([starter, backup], '15/01/2027', {
    balanceNum: 2_000_000,
    wageBudgetWeekly: 20_000,
    wagePayrollWeekly: 4_000,
  });

  const upgradeTarget = makeShortlistTarget({
    uid: 91011,
    name: 'Elite Upgrade Mid',
    primaryPosition: 'M (C)',
    currentClub: 'Rival FC',
    isFreeAgent: false,
    expires: '30/06/2029',
    age: 22,
    transferValue: 150_000,
    transferValueState: 'ok',
    currentWagePw: 900,
    demandedWageEur: 950,
    contractExpiryMonths: 29,
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 15,
      passing: 16,
      vision: 16,
      decisions: 15,
      firstTouch: 16,
      tackling: 14,
      positioning: 14,
      workRate: 15,
      offTheBall: 15,
      determination: 16,
    },
  });

  const blockedTarget = makeShortlistTarget({
    uid: 91012,
    name: 'Pricey Upgrade Mid',
    primaryPosition: 'M (C)',
    currentClub: 'Rich FC',
    isFreeAgent: false,
    expires: '30/06/2029',
    age: 24,
    transferValue: 5_000_000,
    transferValueState: 'ok',
    currentWagePw: 2500,
    demandedWageEur: 2800,
    contractExpiryMonths: 29,
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 15,
      passing: 16,
      vision: 16,
      decisions: 15,
      firstTouch: 16,
      tackling: 14,
      positioning: 14,
      workRate: 15,
      offTheBall: 15,
      determination: 16,
    },
  });

  const res = evaluateInGameShortlist({
    shortlistTargets: [upgradeTarget, blockedTarget],
    squadPlayers: [starter, backup],
    audit,
    transferBudgetRemaining: 300_000,
  });

  const byUid = new Map(res.items.map((item) => [item.target.uid, item]));
  const upgradeItem = byUid.get(91011)!;
  const blockedItem = byUid.get(91012)!;
  assert.ok(upgradeItem && blockedItem);

  // 1. Shared prototype with enumerable getters and zero per-instance own narrative properties
  const protoA = Object.getPrototypeOf(upgradeItem);
  const protoB = Object.getPrototypeOf(blockedItem);
  assert.equal(protoA, protoB);
  assert.notEqual(protoA, Object.prototype);

  const narrativeKeys = [
    'headline',
    'howFitsNow',
    'howFitsFuture',
    'whyUpgradeOrHold',
    'dealStructureAdvice',
  ] as const;
  for (const key of narrativeKeys) {
    assert.equal(Object.hasOwn(upgradeItem, key), false, `Expected ${key} on shared prototype`);
    const desc = Object.getOwnPropertyDescriptor(protoA, key);
    assert.ok(desc && typeof desc.get === 'function', `Expected getter for ${key} on prototype`);
    assert.equal(desc.enumerable, true, `Expected enumerable getter for ${key}`);
  }

  // 2. Reading headline via buildShortlistSearchHaystack leaves detail narratives unmaterialized
  let budgetSummaryReads = 0;
  const originalBudgetSummary = upgradeItem.budget.budgetSummary;
  Object.defineProperty(upgradeItem.budget, 'budgetSummary', {
    configurable: true,
    enumerable: true,
    get() {
      budgetSummaryReads += 1;
      return originalBudgetSummary;
    },
  });

  const haystack1 = buildShortlistSearchHaystack(upgradeItem);
  const haystack2 = buildShortlistSearchHaystack(upgradeItem);
  assert.equal(haystack1, haystack2);
  assert.ok(upgradeItem.headline.length > 0);
  assert.ok(haystack1.includes(upgradeItem.headline.toLowerCase()));
  assert.equal(
    budgetSummaryReads,
    0,
    'Reading item.headline during search haystack construction must not materialize detail narratives',
  );

  // Accessing any detail narrative materializes details once and caches for the other 3 getters
  const howFitsNow = upgradeItem.howFitsNow;
  assert.ok(howFitsNow.length > 0);
  const readsAfterFirstDetail = budgetSummaryReads;
  assert.ok(
    readsAfterFirstDetail > 0,
    'Expected detail narrative materialization to read budgetSummary',
  );

  const howFitsFuture = upgradeItem.howFitsFuture;
  const whyUpgradeOrHold = upgradeItem.whyUpgradeOrHold;
  const dealStructureAdvice = upgradeItem.dealStructureAdvice;
  assert.ok(howFitsFuture.length > 0);
  assert.ok(whyUpgradeOrHold.includes(originalBudgetSummary));
  assert.ok(dealStructureAdvice.length > 0);
  assert.equal(
    budgetSummaryReads,
    readsAfterFirstDetail,
    'Subsequent detail narrative reads must reuse cached detail object',
  );

  // 3. Blocked target preserves exact tier, headline, and detail narratives, and JSON serialization emits all narrative fields
  assert.equal(blockedItem.tier, 'monitor_budget_blocked');
  assert.match(blockedItem.headline, /Blocked by Club Budget Today/);
  assert.match(blockedItem.whyUpgradeOrHold, /Blocked by Strict Club Budget Gate:/);
  const serialized = JSON.parse(JSON.stringify(blockedItem)) as typeof blockedItem;
  assert.equal(serialized.headline, blockedItem.headline);
  assert.equal(serialized.howFitsNow, blockedItem.howFitsNow);
  assert.equal(serialized.howFitsFuture, blockedItem.howFitsFuture);
  assert.equal(serialized.whyUpgradeOrHold, blockedItem.whyUpgradeOrHold);
  assert.equal(serialized.dealStructureAdvice, blockedItem.dealStructureAdvice);
});

test('R908: shortlistAdviceEngine defers budget formatting and comparison until accessed, preserves enumerable/configurable getters, and matches toJSON parity', () => {
  const squad = [
    makeSquadPlayer({
      id: 'st-starter',
      name: 'Current Striker',
      position: 'STC',
      age: 27,
      wagePw: 1800,
      ability: 3.0,
      potential: 3.0,
      attributes: {
        finishing: 11,
        pace: 12,
        acceleration: 12,
        composure: 11,
        offTheBall: 11,
        firstTouch: 11,
        dribbling: 11,
        passing: 10,
        anticipation: 11,
        decisions: 11,
        stamina: 12,
        workRate: 12,
        determination: 12,
        strength: 11,
      },
    }),
  ];
  const audit = buildSquadTransferAudit(squad, '2026-08-01', {
    balanceNum: 5_000_000,
    transferBudgetRemaining: 2_000_000,
    wageBudgetWeekly: 40_000,
    wagePayrollWeekly: 20_000,
  });

  const cashTarget = makeShortlistTarget({
    uid: 908_001,
    name: 'Pending Cash Striker',
    primaryPosition: 'STC',
    age: 23,
    isFreeAgent: false,
    contractExpiryMonths: 24,
    transferValue: 900_000,
    transferValueState: 'ok',
    currentWagePw: 1200,
    demandedWageEur: 1400,
    attributes: {
      finishing: 16,
      pace: 16,
      acceleration: 16,
      composure: 15,
      offTheBall: 16,
      firstTouch: 15,
      dribbling: 15,
      passing: 14,
      anticipation: 15,
      decisions: 15,
      stamina: 15,
      workRate: 15,
      determination: 16,
      strength: 14,
    },
  });

  const summary = evaluateInGameShortlist({
    shortlistTargets: [cashTarget],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 2_000_000,
    pendingBidsTransferBudgetRemaining: 100_000,
    managedClubCountry: 'England',
  });
  const item = summary.items[0];
  assert.ok(item);

  // comparison is a shared prototype enumerable getter, not an own property
  const proto = Object.getPrototypeOf(item);
  assert.equal(Object.hasOwn(item, 'comparison'), false);
  const compDesc = Object.getOwnPropertyDescriptor(proto, 'comparison');
  assert.ok(compDesc && typeof compDesc.get === 'function');
  assert.equal(compDesc.enumerable, true);
  assert.equal(compDesc.configurable, true);

  // budget string fields are shared configurable, enumerable lazy prototype getters
  const budgetProto = Object.getPrototypeOf(item.budget);
  for (const key of [
    'feeLabel',
    'budgetSummary',
    'whenViableNote',
    'pendingBidsWarning',
  ] as const) {
    assert.equal(
      Object.hasOwn(item.budget, key),
      false,
      `Expected prototype getter for budget.${key}`,
    );
    const desc = Object.getOwnPropertyDescriptor(budgetProto, key);
    assert.ok(
      desc && typeof desc.get === 'function',
      `Expected lazy prototype getter for budget.${key}`,
    );
    assert.equal(desc.enumerable, true, `Expected enumerable budget.${key}`);
    assert.equal(desc.configurable, true, `Expected configurable budget.${key}`);
  }
  assert.equal(item.budget.pendingBidsExhaustBudget, true);

  // Reading headline via search haystack does not trigger budget string getters
  let feeLabelReads = 0;
  const origFeeDesc = Object.getOwnPropertyDescriptor(budgetProto, 'feeLabel')!;
  Object.defineProperty(item.budget, 'feeLabel', {
    configurable: true,
    enumerable: true,
    get() {
      feeLabelReads += 1;
      return origFeeDesc.get!.call(this);
    },
  });
  const haystack = buildShortlistSearchHaystack(item);
  assert.ok(haystack.includes('pending cash striker'));
  assert.equal(feeLabelReads, 0, 'Reading headline must not materialize budget.feeLabel');

  // Materializing comparison caches the exact object and feeds attrEdgeText in detail narratives
  const comp1 = item.comparison;
  const comp2 = item.comparison;
  assert.ok(comp1 !== null);
  assert.equal(comp1, comp2, 'comparison getter must cache its result');
  assert.ok(comp1.radarAxes.length > 0);
  assert.ok(item.howFitsNow.includes(item.targetIncumbent!.name));

  // Budget prototype getters and JSON.stringify preserve every public field
  assert.match(item.budget.feeLabel, /Est\./);
  assert.ok(item.budget.pendingBidsWarning && item.budget.pendingBidsWarning.includes('Open bids'));
  const serializedBudget = JSON.parse(JSON.stringify(item.budget)) as typeof item.budget;
  assert.equal(serializedBudget.feeLabel, item.budget.feeLabel);
  assert.equal(serializedBudget.budgetSummary, item.budget.budgetSummary);
  assert.equal(serializedBudget.whenViableNote, item.budget.whenViableNote);
  assert.equal(serializedBudget.pendingBidsExhaustBudget, true);
  assert.equal(serializedBudget.pendingBidsWarning, item.budget.pendingBidsWarning);

  const parsed = JSON.parse(JSON.stringify(item)) as typeof item;
  assert.deepEqual(parsed.comparison, item.comparison);
  assert.equal(parsed.budget.feeLabel, item.budget.feeLabel);
  assert.equal(parsed.budget.budgetSummary, item.budget.budgetSummary);
  assert.equal(parsed.budget.pendingBidsWarning, item.budget.pendingBidsWarning);
  assert.equal(parsed.headline, item.headline);
  assert.equal(parsed.howFitsNow, item.howFitsNow);
  assert.equal(parsed.dealStructureAdvice, item.dealStructureAdvice);

  // When pendingBidsExhaustBudget is false, pendingBidsWarning returns undefined and JSON.stringify omits both keys
  const nonExhaustedSummary = evaluateInGameShortlist({
    shortlistTargets: [item.target],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 2_000_000,
    pendingBidsTransferBudgetRemaining: 2_000_000,
    managedClubCountry: 'England',
  });
  const nonExhaustedBudget = nonExhaustedSummary.items[0]!.budget;
  assert.equal(Object.getPrototypeOf(nonExhaustedBudget), budgetProto);
  assert.equal(nonExhaustedBudget.pendingBidsExhaustBudget, undefined);
  assert.equal(nonExhaustedBudget.pendingBidsWarning, undefined);
  const nonExhaustedJson = JSON.parse(JSON.stringify(nonExhaustedBudget)) as Record<
    string,
    unknown
  >;
  assert.equal('pendingBidsExhaustBudget' in nonExhaustedJson, false);
  assert.equal('pendingBidsWarning' in nonExhaustedJson, false);
  assert.equal(nonExhaustedJson.feeLabel, nonExhaustedBudget.feeLabel);
  assert.equal(nonExhaustedJson.budgetSummary, nonExhaustedBudget.budgetSummary);
  assert.equal(nonExhaustedJson.whenViableNote, nonExhaustedBudget.whenViableNote);
});
