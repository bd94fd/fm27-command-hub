import assert from 'node:assert/strict';
import test from 'node:test';
import { PlayerRecord } from '../types/fm27';
import {
  buildSquadTransferAudit,
  classifySquadTier,
  computeDynamicSquadTierBenchmarks,
  resolvePrimaryPositionBucket,
} from './transferAudit';
import { computeDynamicScatterScale } from '../components/charts/chartScaleHelpers';
import { DivisionBenchmarks } from '../types/fmSave';

function makePlayer(overrides: Partial<PlayerRecord>): PlayerRecord {
  return {
    id: 'p1',
    number: 10,
    name: 'Test Player',
    position: 'M (C)',
    apps: '4',
    minutes: 360,
    rating: 7.2,
    goals: 1,
    xG: 0.8,
    xGPer90: 0.2,
    assists: 1,
    xA: 0.7,
    xAPer90: 0.18,
    drbPer90: 1.0,
    prPassesPer90: 4.0,
    hdrPct: 50,
    intPer90: 1.5,
    tckPct: 75,
    personality: 'Professional',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '30/06/2028',
    nation: 'BEL',
    wagePw: 250,
    status: 'Starter',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 13,
      jumpingReach: 12,
      determination: 14,
      passing: 13,
      finishing: 11,
      tackling: 12,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 12,
    },
    ipRole: 'Central Midfielder (CM)',
    oopRole: 'Central Midfielder (CM)',
    notes: '',
    ...overrides,
  };
}

test('buildSquadTransferAudit recommends Sell + Youth Successor, Let Expire, Renew, Protect Youth, and Replace Before Selling', () => {
  const squad: PlayerRecord[] = [
    // Core CM #1 (expiring -> Renew Now)
    makePlayer({
      id: 'cm-star',
      name: 'Core Midfielder',
      position: 'M (C)',
      age: 24,
      ability: 4.0,
      potential: 4.0,
      minutes: 450,
      expires: '30/06/2028',
      wagePw: 280,
    }),
    // Core CM #2 (under contract -> Hold)
    makePlayer({
      id: 'cm-starter2',
      name: 'Second Starter CM',
      position: 'M (C)',
      age: 23,
      ability: 3.5,
      potential: 4.0,
      minutes: 400,
      expires: '30/06/2029',
      wagePw: 240,
    }),
    // Expensive #3 CM with U21 successor ready -> Sell / Transfer List naming youth successor
    makePlayer({
      id: 'cm-expensive-backup',
      name: 'Pricey Backup CM',
      position: 'M (C)',
      age: 28,
      ability: 3.0,
      potential: 3.0,
      minutes: 250,
      expires: '30/06/2029',
      wagePw: 500,
    }),
    // U21 Youth Successor at CM (expiring -> Protect Youth Asset)
    makePlayer({
      id: 'cm-youth',
      name: 'Teen CM Prospect',
      position: 'M (C)',
      age: 19,
      ability: 2.5,
      potential: 4.5,
      minutes: 50,
      rating: null,
      expires: '30/06/2028',
      wagePw: 70,
      status: 'Youth',
    }),
    // Aging #5 CM expiring -> Let Expire (keep until out)
    makePlayer({
      id: 'cm-aging-expiring',
      name: 'Aging Fringe CM',
      position: 'M (C)',
      age: 31,
      ability: 2.5,
      potential: 2.5,
      minutes: 100,
      expires: '30/06/2028',
      wagePw: 260,
    }),
    // Thin GK backup earning high wage with no youth successor -> Replace Before Selling
    makePlayer({
      id: 'gk-starter',
      name: 'First GK',
      position: 'GK',
      age: 25,
      ability: 3.5,
      potential: 3.5,
      minutes: 450,
      expires: '30/06/2029',
      wagePw: 220,
    }),
    makePlayer({
      id: 'gk-pricey-backup',
      name: 'Pricey Backup GK',
      position: 'GK',
      age: 29,
      ability: 2.5,
      potential: 2.5,
      minutes: 0,
      rating: null,
      expires: '30/06/2029',
      wagePw: 480,
      status: 'Rotation',
    }),
  ];

  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceLabel: '(£749K)',
    wagePayrollWeekly: 10257,
    wageBudgetWeekly: 10203,
  });

  assert.equal(audit.clubProfile.isInDebt, true);
  assert.equal(audit.clubProfile.balanceNum, -749_000);

  const byId = Object.fromEntries(audit.playerAdvice.map((a) => [a.player.id, a]));
  assert.equal(byId['cm-star'].verdict, 'Renew Now');
  assert.equal(byId['cm-youth'].verdict, 'Protect Youth Asset');
  assert.equal(byId['cm-expensive-backup'].verdict, 'Sell / Transfer List');
  assert.match(byId['cm-expensive-backup'].headline, /Teen CM Prospect/);
  assert.equal(byId['cm-aging-expiring'].verdict, 'Let Expire');
  assert.equal(byId['gk-pricey-backup'].verdict, 'Replace Before Selling');
});

test('Pass 1: computeDynamicSquadTierBenchmarks scales to lower-league £350/wk squads and detects division deficits', () => {
  const lowerLeagueSquad: PlayerRecord[] = [
    makePlayer({
      id: 'll-def',
      name: 'Slow CB',
      position: 'D (C)',
      wagePw: 320,
      ability: 3.0,
      attributes: {
        pace: 9,
        acceleration: 9,
        stamina: 11,
        jumpingReach: 13,
        determination: 12,
        passing: 9,
        finishing: 5,
        tackling: 10,
        firstTouch: 9,
        decisions: 10,
        workRate: 11,
        offTheBall: 7,
      },
      contractDetails: {
        promisedPlayingTime: 'Regular Starter',
        optionalExtensionYears: 1,
        releaseClauses: [{ type: 'Minimum Fee Release Clause', amount: 250000 }],
        bonuses: {},
        loanWageContributionPct: null,
      },
      activeSuspensions: [
        {
          playerUid: 101,
          playerName: 'Slow CB',
          matchesRemaining: 2,
          competitionName: '1e Nationale VV',
          reason: 'Red Card',
          scope: 'league',
        },
      ],
    }),
    makePlayer({
      id: 'll-mid',
      name: 'Workhorse CM',
      position: 'M (C)',
      wagePw: 380,
      ability: 3.5,
    }),
    makePlayer({
      id: 'll-fwd',
      name: 'Target ST',
      position: 'ST (C)',
      wagePw: 420,
      ability: 4.0,
    }),
  ];

  const divBenchmarks: DivisionBenchmarks = {
    competitionName: '1e Nationale VV',
    scope: 'club_and_division',
    clubCount: 16,
    byPositionGroup: {
      GK: { sampleSize: 32, medianWeeklyWage: 300, medianAttributes: { reflexes: 12 } },
      DEF: {
        sampleSize: 96,
        medianWeeklyWage: 340,
        medianAttributes: { pace: 12, tackling: 13, passing: 11 },
      },
      MID: { sampleSize: 96, medianWeeklyWage: 360, medianAttributes: { passing: 12 } },
      FWD: { sampleSize: 48, medianWeeklyWage: 400, medianAttributes: { finishing: 13 } },
    },
  };

  const bench = computeDynamicSquadTierBenchmarks(lowerLeagueSquad, divBenchmarks);
  assert.equal(bench.divisionCompared, true);
  assert.ok(bench.medianPaidWeeklyWage >= 320 && bench.medianPaidWeeklyWage <= 420);
  assert.ok(bench.divisionDeficits.some((d) => /DEF/i.test(d) && /pace|tackling/i.test(d)));

  const audit = buildSquadTransferAudit(
    lowerLeagueSquad,
    '12/10/2027',
    { balanceLabel: '-£400K', wagePayrollWeekly: 9200, wageBudgetWeekly: 10200 },
    divBenchmarks,
  );
  const defAdvice = audit.playerAdvice.find((a) => a.player.id === 'll-def');
  assert.ok(defAdvice);
  assert.ok(defAdvice.tags.some((t) => /Club Option \+1y/i.test(t)));
  assert.ok(defAdvice.tags.some((t) => /Release Clause/i.test(t)));
  assert.ok(defAdvice.tags.some((t) => /BANNED \(2m\)/i.test(t)));
});

test('Pass 1: computeDynamicScatterScale adapts dynamically to lower-league wages vs top-flight valuations with zero hardcoded €40M/€100M floors', () => {
  const lowerLeague = [
    makePlayer({ id: 'a', wagePw: 250, marketValue: 0 }),
    makePlayer({ id: 'b', wagePw: 420, marketValue: 0 }),
    makePlayer({ id: 'c', wagePw: 600, marketValue: 0 }),
  ];
  const llScale = computeDynamicScatterScale(lowerLeague);
  assert.equal(llScale.metric, 'wagePw');
  assert.ok(
    llScale.maxY >= 600 && llScale.maxY <= 1000,
    `Expected dynamic lower-league wage ceiling <= 1000, got ${llScale.maxY}`,
  );
  assert.match(llScale.formatTick(llScale.maxY), /\/wk$/);

  const topFlight = [
    makePlayer({ id: 'x', wagePw: 85000, marketValue: 18_500_000 }),
    makePlayer({ id: 'y', wagePw: 120000, marketValue: 42_000_000 }),
  ];
  const tfScale = computeDynamicScatterScale(topFlight);
  assert.equal(tfScale.metric, 'marketValue');
  assert.ok(tfScale.maxY >= 42_000_000 && tfScale.maxY <= 60_000_000);
  assert.match(tfScale.formatTick(tfScale.maxY), /M$/);
});

test('Squad Advice positional ranking gates on >= 15/20 familiarity so an AML (unaccomplished WBL) is ranked at W, not #1 LB', () => {
  const amlPlayer = makePlayer({
    id: 'aml-winger',
    name: 'Natural AML',
    position: 'AM (L)',
    ability: 3.5,
    potential: 4.0,
    positionRatings: { AML: 20, WBL: 10, DL: 8 },
  });
  const audit = buildSquadTransferAudit([amlPlayer], '12/10/2027', {
    balanceLabel: '£100K',
    wagePayrollWeekly: 2000,
    wageBudgetWeekly: 5000,
  });
  const advice = audit.playerAdvice.find((a) => a.player.id === 'aml-winger');
  assert.ok(advice);
  assert.ok(
    advice.tags.includes('#1 W'),
    `Expected AML player to be ranked #1 W, got tags: ${advice.tags.join(', ')}`,
  );
  assert.equal(
    advice.tags.some((t) => /LB$/i.test(t)),
    false,
    `AML with WBL 10/20 must never be ranked at LB, got tags: ${advice.tags.join(', ')}`,
  );
});

test('Pack 5 Succession Gap Flag: flags position groups where every first-team option is 28+ with no U23 cover', () => {
  const squad: PlayerRecord[] = [
    // RB group: two veterans (29 and 31) with zero U23 cover -> Succession Gap
    makePlayer({
      id: 'rb-vet-1',
      name: 'Veteran RB Starter',
      position: 'D (R)',
      age: 29,
      teamSlot: 0,
      positionRatings: { DR: 20 },
    }),
    makePlayer({
      id: 'rb-vet-2',
      name: 'Veteran RB Backup',
      position: 'D (R)',
      age: 31,
      teamSlot: 0,
      positionRatings: { DR: 19 },
    }),
    // LB group: one 30yo starter + one 21yo U23 backup -> NO Succession Gap
    makePlayer({
      id: 'lb-vet',
      name: 'Veteran LB Starter',
      position: 'D (L)',
      age: 30,
      teamSlot: 0,
      positionRatings: { DL: 20 },
    }),
    makePlayer({
      id: 'lb-u23',
      name: 'Young LB Cover',
      position: 'D (L)',
      age: 21,
      teamSlot: 0,
      positionRatings: { DL: 18 },
    }),
  ];

  const audit = buildSquadTransferAudit(squad, '12/10/2027', {
    balanceLabel: '£100K',
    wagePayrollWeekly: 2000,
    wageBudgetWeekly: 5000,
  });

  assert.deepEqual(audit.successionGapCodes, ['RB']);
  const rbNeed = audit.positionalNeeds.find((b) => b.code === 'RB');
  const lbNeed = audit.positionalNeeds.find((b) => b.code === 'LB');
  assert.equal(rbNeed?.hasSuccessionGap, true);
  assert.equal(lbNeed?.hasSuccessionGap, false);

  const rbAdvice = audit.playerAdvice.find((a) => a.player.id === 'rb-vet-1');
  const lbAdvice = audit.playerAdvice.find((a) => a.player.id === 'lb-vet');
  assert.ok(rbAdvice?.tags.includes('Succession Gap'));
  assert.equal(lbAdvice?.tags.includes('Succession Gap'), false);
});

test('Squad Advice separates AM (AMC) from CM (MC) so an AMC:20 / MC:2 player is never ranked ahead of natural MC:20 central midfielders', () => {
  const squad: PlayerRecord[] = [
    makePlayer({
      id: 'amc-1',
      name: 'Visar Shala',
      position: 'AM (RC), ST (C)',
      ability: 3.5,
      positionRatings: { AMC: 20, AMR: 18, ST: 15, MC: 2 },
    }),
    makePlayer({
      id: 'cm-1',
      name: 'Sander Dieltjens',
      position: 'M (C)',
      ability: 3.0,
      positionRatings: { MC: 20, DM: 15 },
    }),
  ];

  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceLabel: '£100K',
    wagePayrollWeekly: 2000,
    wageBudgetWeekly: 5000,
  });

  const cmBucket = audit.positionalNeeds.find((b) => b.code === 'CM');
  const amBucket = audit.positionalNeeds.find((b) => b.code === 'AM');
  assert.ok(cmBucket, 'CM bucket should exist');
  assert.ok(amBucket, 'AM bucket should exist');
  assert.equal(
    cmBucket.players.some((p) => p.id === 'amc-1'),
    false,
    'AMC:20/MC:2 player must NOT appear in CM depth chart',
  );
  assert.equal(cmBucket.players[0]?.id, 'cm-1');
  assert.equal(amBucket.players[0]?.id, 'amc-1');
});

test('Squad Advice enforces Surplus To Requirements -> Sell and reconciles promoted youth successors so they are never also marked Loan Out', () => {
  const squad: PlayerRecord[] = [
    makePlayer({
      id: 'w-starter-1',
      name: 'Nathan Kaninda',
      position: 'AM (R)',
      age: 23,
      ability: 4.5,
      potential: 4.5,
      minutes: 600,
      expires: '30/06/2029',
      wagePw: 400,
      status: 'Starter',
      positionRatings: { AMR: 20 },
    }),
    makePlayer({
      id: 'w-starter-2',
      name: 'Matteo Polizzi',
      position: 'AM (L)',
      age: 24,
      ability: 4.0,
      potential: 4.5,
      minutes: 550,
      expires: '30/06/2029',
      wagePw: 360,
      status: 'Starter',
      positionRatings: { AML: 20 },
    }),
    makePlayer({
      id: 'w-boudry',
      name: 'Quinten Boudry',
      position: 'AM (L), WB (L)',
      age: 27,
      ability: 4.0,
      potential: 4.5,
      minutes: 292,
      rating: 6.72,
      expires: '30/06/2029',
      wagePw: 410,
      status: 'Rotation',
      positionRatings: { AML: 20, WBL: 16 },
    }),
    makePlayer({
      id: 'w-hoepel',
      name: 'Jerayson Hoepel',
      position: 'AM (R)',
      age: 19,
      ability: 3.5,
      potential: 5.0,
      minutes: 45,
      expires: '30/06/2029',
      wagePw: 176,
      status: 'Youth',
      positionRatings: { AMR: 20 },
    }),
    makePlayer({
      id: 'st-epolo',
      name: 'Mbey Epolo',
      position: 'ST (C)',
      age: 24,
      ability: 4.0,
      potential: 4.5,
      minutes: 650,
      expires: '30/06/2029',
      wagePw: 420,
      status: 'Starter',
      positionRatings: { ST: 20 },
    }),
    makePlayer({
      id: 'st-ackx',
      name: 'Wolf Ackx',
      position: 'ST (C), AM (L)',
      age: 25,
      ability: 3.5,
      potential: 5.0,
      minutes: 730,
      goals: 0,
      xG: 1.42,
      assists: 1,
      xA: 1.8,
      rating: 6.63,
      expires: '30/06/2029',
      wagePw: 541,
      status: 'Surplus',
      contractDetails: {
        promisedPlayingTime: 'Surplus To Requirements',
        optionalExtensionYears: 0,
        releaseClauses: [],
        bonuses: {},
        loanWageContributionPct: null,
      },
      positionRatings: { ST: 20, AML: 19 },
    }),
    makePlayer({
      id: 'st-ndefe',
      name: 'Mauricio Jr Ndefe',
      position: 'ST (C), AM (L)',
      age: 19,
      ability: 3.5,
      potential: 4.5,
      minutes: 90,
      expires: '30/06/2029',
      wagePw: 0,
      status: 'Youth',
      positionRatings: { ST: 20, AML: 18 },
    }),
  ];

  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceLabel: '-£749K',
    wagePayrollWeekly: 10257,
    wageBudgetWeekly: 10203,
  });

  const byId = Object.fromEntries(audit.playerAdvice.map((a) => [a.player.id, a]));
  assert.equal(byId['st-ackx'].verdict, 'Sell / Transfer List');
  assert.ok(byId['st-ackx'].tags.includes('Surplus To Requirements'));

  assert.equal(byId['w-boudry'].verdict, 'Sell / Transfer List');
  assert.match(byId['w-boudry'].headline, /Jerayson Hoepel/);
  // Hoepel must NOT simultaneously be marked Loan Out when promoted for Boudry
  assert.notEqual(byId['w-hoepel'].verdict, 'Loan Out');
  assert.ok(byId['w-hoepel'].tags.some((t) => t.startsWith('Promote to Backup')));
  assert.match(byId['w-hoepel'].headline, /do NOT loan out/i);

  // Ndefe must NOT simultaneously be marked Loan Out when promoted for Ackx
  assert.notEqual(byId['st-ndefe'].verdict, 'Loan Out');
  assert.ok(byId['st-ndefe'].tags.some((t) => t.startsWith('Promote to Backup')));
});

test('Regression: Never tag a player Promote to Backup while also advising Sell / Transfer List, and report full cleared wage on existing-payroll promotions', () => {
  const squad: PlayerRecord[] = [
    makePlayer({
      id: 'st-starter',
      name: 'Mbey Epolo',
      position: 'ST (C)',
      age: 24,
      ability: 4.0,
      potential: 4.5,
      minutes: 340,
      expires: '30/06/2029',
      wagePw: 420,
      status: 'Starter',
      positionRatings: { ST: 20 },
    }),
    // Exact screenshot profile: #2 ST backup, Age 22, £383/wk, 129 mins in early season
    makePlayer({
      id: 'st-dubrovnyi',
      name: 'Mykhailo Dubrovnyi',
      position: 'ST (C)',
      age: 22,
      ability: 3.5,
      potential: 4.0,
      minutes: 129,
      expires: '30/06/2030',
      wagePw: 383,
      status: 'Rotation',
      positionRatings: { ST: 20 },
    }),
    // Exact screenshot profile: Surplus To Requirements #4 ST, £541/wk
    makePlayer({
      id: 'st-ackx',
      name: 'Wolf Ackx',
      position: 'ST (C), AM (L)',
      age: 25,
      ability: 3.5,
      potential: 5.0,
      minutes: 54,
      expires: '30/06/2029',
      wagePw: 541,
      status: 'Surplus',
      contractDetails: {
        promisedPlayingTime: 'Surplus To Requirements',
        optionalExtensionYears: 0,
        releaseClauses: [],
        bonuses: {},
        loanWageContributionPct: null,
      },
      positionRatings: { ST: 20, AML: 18 },
    }),
    makePlayer({
      id: 'gk-low',
      name: 'Cheap Keeper',
      position: 'GK',
      age: 23,
      ability: 3.5,
      potential: 4.0,
      minutes: 360,
      expires: '30/06/2029',
      wagePw: 180,
      status: 'Starter',
      positionRatings: { GK: 20 },
    }),
  ];

  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceLabel: '-£749K',
    wagePayrollWeekly: 8090,
    wageBudgetWeekly: 8000,
  });

  const byId = Object.fromEntries(audit.playerAdvice.map((a) => [a.player.id, a]));

  // Ackx is Surplus -> Sell / Transfer List, and reports full £541/wk cleared (not £158/wk!)
  assert.equal(byId['st-ackx'].verdict, 'Sell / Transfer List');
  assert.match(byId['st-ackx'].recommendedMove, /clear £541\/wk/i);
  assert.doesNotMatch(byId['st-ackx'].recommendedMove, /£158\/wk/);
  assert.equal(audit.projectedWeeklySavings, 541);

  // Dubrovnyi (#2 ST, Age 22, 129 mins) must NEVER be told Sell / Transfer List!
  assert.equal(byId['st-dubrovnyi'].verdict, 'Hold');
  assert.ok(byId['st-dubrovnyi'].tags.includes('Promote to Backup (Wolf Ackx)'));

  // Global invariant: NO player with Promote to Backup tag may EVER have an exit verdict
  for (const item of audit.playerAdvice) {
    if (item.tags.some((t) => t.startsWith('Promote to Backup'))) {
      assert.notEqual(item.verdict, 'Sell / Transfer List');
      assert.notEqual(item.verdict, 'Replace Before Selling');
      assert.notEqual(item.verdict, 'Let Expire');
      assert.notEqual(item.verdict, 'Loan Out');
    }
  }
});

test('Squad-relative Current Ability: 18yo best player is treated as Core Starter, 22yo 3.5★ U21 is separated from 16yo 1.0★ Academy, and ready U21 LBs trigger Promote Internal', () => {
  const squad: PlayerRecord[] = [
    // 18-year-old wonderkid who is ALREADY our best player (4.5★) sitting in U21 slot!
    makePlayer({
      id: 'cm-18-best',
      name: 'Phenom Teen CM',
      position: 'M (C)',
      age: 18,
      ability: 4.5,
      potential: 5.0,
      teamSlot: 1,
      status: 'Youth',
      wagePw: 120,
      expires: '30/06/2030',
      positionRatings: { MC: 20 },
    }),
    makePlayer({
      id: 'cm-senior-avg',
      name: 'Average Senior CM',
      position: 'M (C)',
      age: 26,
      ability: 3.5,
      potential: 3.5,
      teamSlot: 0,
      status: 'Starter',
      wagePw: 320,
      expires: '30/06/2029',
      positionRatings: { MC: 20 },
    }),
    // Left-Backs: 0 Senior, 2 First-Team Ready U21s + 1 raw academy teen -> Promote Internal (NOT Need Signing!)
    makePlayer({
      id: 'lb-ready-1',
      name: 'Lazarus Nkemdirim',
      position: 'D (L)',
      age: 22,
      ability: 3.5,
      potential: 4.5,
      teamSlot: 1,
      status: 'Youth',
      wagePw: 0,
      expires: '30/06/2029',
      positionRatings: { DL: 20 },
    }),
    makePlayer({
      id: 'lb-ready-2',
      name: 'Bjerre Verlinden',
      position: 'D (L)',
      age: 19,
      ability: 3.0,
      potential: 3.5,
      teamSlot: 1,
      status: 'Youth',
      wagePw: 0,
      expires: '30/06/2029',
      positionRatings: { DL: 20 },
    }),
    makePlayer({
      id: 'lb-acad-1',
      name: 'Ronald Brasseur',
      position: 'D (L)',
      age: 15,
      ability: 1.0,
      potential: 2.5,
      teamSlot: 2,
      status: 'Youth',
      wagePw: 0,
      expires: '30/06/2029',
      positionRatings: { DL: 20 },
    }),
    // Wingers: First-Team Ready 22yo 3.5★ vs raw Academy 16yo 1.0★/5.0★
    makePlayer({
      id: 'w-sen-1',
      name: 'Nathan Kaninda',
      position: 'AM (R)',
      age: 23,
      ability: 4.5,
      potential: 5.0,
      teamSlot: 0,
      status: 'Starter',
      wagePw: 625,
      expires: '30/06/2029',
      positionRatings: { AMR: 20 },
    }),
    makePlayer({
      id: 'w-ready-u21',
      name: 'Mauricio Jr Ndefe',
      position: 'AM (L)',
      age: 22,
      ability: 3.5,
      potential: 4.5,
      teamSlot: 1,
      status: 'Youth',
      wagePw: 0,
      expires: '30/06/2029',
      positionRatings: { AML: 20 },
    }),
    makePlayer({
      id: 'w-acad-16',
      name: 'Viktor Aerts',
      position: 'AM (L)',
      age: 16,
      ability: 1.0,
      potential: 5.0,
      teamSlot: 2,
      status: 'Youth',
      wagePw: 0,
      expires: '30/06/2029',
      positionRatings: { AML: 20 },
    }),
  ];

  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceLabel: '-£749K',
    wagePayrollWeekly: 7987,
    wageBudgetWeekly: 10203,
  });

  const byId = Object.fromEntries(audit.playerAdvice.map((a) => [a.player.id, a]));

  assert.equal(byId['cm-18-best'].abilityReadinessTier, 'squad_star');
  assert.equal(byId['cm-18-best'].clubWidePositionRank, 1);
  assert.equal(byId['cm-18-best'].verdict, 'Hold');
  assert.equal(byId['cm-18-best'].priority, 'High');
  assert.match(byId['cm-18-best'].headline, /Promote to Starting XI immediately/i);

  const lbBucket = audit.positionalNeeds.find((b) => b.code === 'LB');
  assert.ok(lbBucket);
  assert.equal(lbBucket.status, 'Promote Internal');
  assert.equal(lbBucket.firstTeamReadyYouthPlayers.length, 2);
  assert.equal(lbBucket.academyProspectPlayers.length, 1);
  assert.equal(lbBucket.academyProspectPlayers[0].id, 'lb-acad-1');

  const wBucket = audit.positionalNeeds.find((b) => b.code === 'W');
  assert.ok(wBucket);
  assert.ok(wBucket.firstTeamReadyYouthPlayers.some((p) => p.id === 'w-ready-u21'));
  assert.equal(
    wBucket.firstTeamReadyYouthPlayers.some((p) => p.id === 'w-acad-16'),
    false,
  );
  assert.ok(wBucket.academyProspectPlayers.some((p) => p.id === 'w-acad-16'));
  assert.equal(byId['w-acad-16'].abilityReadinessTier, 'academy_raw');
  assert.equal(byId['w-ready-u21'].abilityReadinessTier, 'starter_level');
});

test('Bidirectional Loan Strategy & League Level Calibration scale dynamically from Semi-Pro 3rd Tier to Top-Flight', async () => {
  const { formatTargetContractSummary } = await import('./recruitmentHelpers');

  const semiProSquad: PlayerRecord[] = [
    // 2 senior GKs (idealMin = 2 -> GK senior pathway is full!)
    makePlayer({
      id: 'gk-1',
      name: 'Starter GK',
      position: 'GK',
      age: 26,
      ability: 4.0,
      potential: 4.0,
      wagePw: 280,
      positionRatings: { GK: 20 },
    }),
    makePlayer({
      id: 'gk-2',
      name: 'Backup GK',
      position: 'GK',
      age: 24,
      ability: 3.0,
      potential: 3.5,
      wagePw: 180,
      positionRatings: { GK: 20 },
    }),
    // Blocked 20yo developing GK (2.0★ -> 4.5★, 0 mins, non-expiring) -> Loan Out!
    makePlayer({
      id: 'gk-dev-loan',
      name: 'Blocked U21 GK',
      position: 'GK',
      age: 20,
      ability: 2.0,
      potential: 4.5,
      minutes: 0,
      teamSlot: 1,
      status: 'Youth',
      wagePw: 60,
      expires: '30/06/2030',
      positionRatings: { GK: 20 },
    }),
    // Surplus high-wage senior CM -> Sell + Wage-Relief Loan Fallback
    makePlayer({
      id: 'cm-surplus',
      name: 'Surplus Earner',
      position: 'M (C)',
      age: 28,
      ability: 2.5,
      potential: 2.5,
      minutes: 40,
      status: 'Surplus',
      wagePw: 490,
      expires: '30/06/2029',
      positionRatings: { MC: 20 },
    }),
  ];

  const eerstenationaleBench: DivisionBenchmarks = {
    competitionName: 'Eerste Nationale VV',
    scope: 'club_and_division',
    clubCount: 16,
    byPositionGroup: {
      GK: {
        sampleSize: 32,
        medianWeeklyWage: 220,
        medianAttributes: { reflexes: 11, handling: 11 },
      },
      DEF: { sampleSize: 96, medianWeeklyWage: 260, medianAttributes: { pace: 11, tackling: 11 } },
      MID: {
        sampleSize: 96,
        medianWeeklyWage: 280,
        medianAttributes: { passing: 11, stamina: 11 },
      },
      FWD: { sampleSize: 48, medianWeeklyWage: 310, medianAttributes: { finishing: 11, pace: 12 } },
    },
  };

  const semiProAudit = buildSquadTransferAudit(
    semiProSquad,
    '15/09/2027',
    {
      balanceNum: -749_000,
      balanceLabel: '-£749K',
      wagePayrollWeekly: 10257,
      wageBudgetWeekly: 10203,
    },
    eerstenationaleBench,
    {
      competitionName: 'Eerste Nationale VV',
      leaguePosition: 6,
      totalClubs: 16,
      points: 6,
      played: 4,
      competitionRules: {
        competitionName: 'Eerste Nationale VV',
        maxSquadSize: 25,
        minHomegrownClub: null,
        minHomegrownNation: 6,
        maxForeignPlayers: null,
        u21Exempt: true,
        matchdaySubsLimit: 7,
      },
      transferWindowOpen: false,
    },
  );

  assert.equal(semiProAudit.leagueLevelCalibration.competitionName, 'Eerste Nationale VV');
  assert.equal(semiProAudit.leagueLevelCalibration.starterAttrBaseline, 11);
  assert.match(
    semiProAudit.leagueLevelCalibration.standingContextLabel,
    /#6 of 16 in Eerste Nationale VV/,
  );
  assert.match(
    semiProAudit.leagueLevelCalibration.recruitmentApproachSummary,
    /0%–30% wage share/i,
  );

  // Blocked 20yo developing GK gets Loan Out verdict + Regular Starter + Recall Clause guidance
  const devLoan = semiProAudit.playerAdvice.find((a) => a.player.id === 'gk-dev-loan')!;
  assert.equal(devLoan.verdict, 'Loan Out');
  assert.match(devLoan.recommendedMove, /Regular Starter/i);
  assert.match(devLoan.recommendedMove, /Recall Clause/i);
  assert.equal(semiProAudit.loanAdvice.developmentLoansOut.length, 1);

  // Thin positions surface Incoming Loan Priorities & surplus senior surfaces Wage-Relief Loan Fallback
  assert.ok(semiProAudit.loanAdvice.incomingLoanPriorities.some((i) => i.bucketCode === 'CB'));
  assert.ok(
    semiProAudit.loanAdvice.wageReliefLoanFallbacks.some((w) => w.player.id === 'cm-surplus'),
  );
  assert.match(semiProAudit.loanAdvice.leagueLoanRulesNote, /U21 players are exempt/i);

  // Compare against an Elite Top-Flight Club -> attribute baselines & scout profiles scale UP automatically!
  const eliteSquad: PlayerRecord[] = [
    makePlayer({
      id: 'elite-st',
      name: 'World Class ST',
      position: 'ST (C)',
      ability: 4.5,
      wagePw: 180_000,
      attributes: {
        pace: 16,
        acceleration: 16,
        stamina: 15,
        jumpingReach: 14,
        determination: 17,
        passing: 15,
        finishing: 17,
        tackling: 8,
        firstTouch: 16,
        decisions: 16,
        workRate: 15,
        offTheBall: 17,
      },
    }),
  ];
  const eliteAudit = buildSquadTransferAudit(
    eliteSquad,
    '15/09/2027',
    { balanceNum: 85_000_000, wagePayrollWeekly: 2_400_000, wageBudgetWeekly: 2_800_000 },
    null,
    { competitionName: 'Premier League', leaguePosition: 2, totalClubs: 20 },
  );
  assert.ok(
    eliteAudit.leagueLevelCalibration.starterAttrBaseline >= 15,
    `Expected top-flight starterAttrBaseline >= 15, got ${eliteAudit.leagueLevelCalibration.starterAttrBaseline}`,
  );
  const semiProStProfile = semiProAudit.positionalNeeds.find((b) => b.code === 'ST')!.scoutProfile;
  const eliteStProfile = eliteAudit.positionalNeeds.find((b) => b.code === 'ST')!.scoutProfile;
  assert.match(semiProStProfile, /Finishing ≥ 11/);
  assert.match(eliteStProfile, /Finishing ≥ 1[56]/);

  // Scouted Loan Candidate wage-share & trial-badge formatting
  const loanContractDisplay = formatTargetContractSummary({
    uid: 901,
    name: 'Jong Brugge Prospect',
    age: 19,
    nationality: 'Belgium',
    primaryPosition: 'DC',
    currentClub: 'Club Brugge NXT',
    isFreeAgent: false,
    isLoanCandidate: true,
    parentClubWagePw: 320,
    contractExpiryMonths: 28,
    expires: 'Loan (30/06/2030)',
    demandedWageEur: 112,
    attributes: {
      tackling: 13,
      marking: 12,
      positioning: 12,
      jumpingReach: 14,
      pace: 13,
      stamina: 12,
      decisions: 12,
    },
  });
  assert.equal(loanContractDisplay.trialBadge, '£0 Loan Fee Target');
  assert.match(loanContractDisplay.wageLabel || '', /~£112\/wk share \(of £320\/wk\)/);
});

test('R407: buildSquadTransferAudit produces zero £ characters for EUR and USD saves', () => {
  const squad: PlayerRecord[] = [
    makePlayer({
      id: 'gk-1',
      name: 'Core Keeper',
      position: 'GK',
      age: 25,
      ability: 4.0,
      potential: 4.0,
      wagePw: 1_200,
      expires: '30/06/2028',
      positionRatings: { GK: 20 },
    }),
    makePlayer({
      id: 'st-trial',
      name: 'Trial Striker',
      position: 'ST (C)',
      age: 20,
      ability: 3.0,
      potential: 4.0,
      wagePw: 0,
      onTrial: true,
      expires: '30/09/2027',
      positionRatings: { ST: 20 },
    }),
    makePlayer({
      id: 'cm-expiring',
      name: 'Expiring Starter',
      position: 'M (C)',
      age: 26,
      ability: 4.0,
      potential: 4.0,
      wagePw: 1_500,
      expires: '30/06/2028',
      positionRatings: { MC: 20 },
    }),
    makePlayer({
      id: 'cm-surplus',
      name: 'Surplus Mid',
      position: 'M (C)',
      age: 30,
      ability: 2.5,
      potential: 2.5,
      wagePw: 1_800,
      status: 'Surplus',
      expires: '30/06/2029',
      positionRatings: { MC: 20 },
    }),
    makePlayer({
      id: 'cb-youth-expiring',
      name: 'Expiring Wonderkid',
      position: 'D (C)',
      age: 19,
      ability: 2.5,
      potential: 4.5,
      wagePw: 300,
      teamSlot: 1,
      expires: '30/06/2028',
      positionRatings: { DC: 20 },
    }),
  ];

  for (const symbol of ['€', '$'] as const) {
    const overCapAudit = buildSquadTransferAudit(squad, '15/09/2027', {
      balanceNum: -200_000,
      wagePayrollWeekly: 12_000,
      wageBudgetWeekly: 10_000,
      monthlyBurnRate: 40_000,
      currencySymbol: symbol,
    });
    const underCapAudit = buildSquadTransferAudit(squad, '15/09/2027', {
      balanceNum: 500_000,
      wagePayrollWeekly: 8_000,
      wageBudgetWeekly: 10_000,
      currencySymbol: symbol,
    });

    const allStrings = [
      ...overCapAudit.clubProfile.strategyBullets,
      ...overCapAudit.loanAdvice.strategyNotes,
      overCapAudit.loanAdvice.leagueLoanRulesNote,
      overCapAudit.leagueLevelCalibration.recruitmentApproachSummary,
      ...overCapAudit.loanAdvice.incomingLoanPriorities.flatMap((i) => [
        i.recommendedWageSplitLabel,
        i.rationale,
      ]),
      ...overCapAudit.playerAdvice.flatMap((a) => [a.headline, a.rationale, a.recommendedMove]),
      ...underCapAudit.clubProfile.strategyBullets,
    ].join('\n');

    assert.equal(
      allStrings.includes('£'),
      false,
      `Expected zero £ characters for ${symbol} transfer audit, got:\n${allStrings
        .split('\n')
        .filter((line) => line.includes('£'))
        .join('\n')}`,
    );
    assert.ok(allStrings.includes(`est. burn ${symbol}40,000/mo`));
    assert.ok(allStrings.includes(`${symbol}0 loan fee`));
    assert.ok(allStrings.includes(`${symbol}2.00K/wk headroom`));
  }
});

test('R480: buildSquadTransferAudit resolves loan wage shares, excludes trialists and NaN wages from totals, annualWage, and thresholds', () => {
  const permanent = makePlayer({
    id: 'perm-1',
    name: 'Permanent Mid',
    position: 'M (C)',
    age: 25,
    ability: 3.5,
    potential: 3.5,
    wagePw: 5_000,
    positionRatings: { MC: 20 },
  });
  const partialLoanee = makePlayer({
    id: 'loan-partial',
    name: 'Partial Loanee',
    position: 'ST (C)',
    age: 22,
    ability: 3.5,
    potential: 4.0,
    wagePw: 20_000,
    onLoan: true,
    loanDetails: {
      parentClub: 'Premier FC',
      parentClubUid: 1,
      loanStart: '2027-08-01',
      loanEnd: '2028-06-30',
      loanMonthsLeft: 9,
      parentWagePw: 20_000,
      borrowerWagePw: 4_000,
      wageSharePct: 20,
    },
    positionRatings: { ST: 20 },
  });
  const zeroCostLoanee = makePlayer({
    id: 'loan-zero',
    name: 'Zero-Cost Loanee',
    position: 'D (C)',
    age: 20,
    ability: 3.0,
    potential: 4.0,
    wagePw: 15_000,
    onLoan: true,
    loanDetails: {
      parentClub: 'Premier FC',
      parentClubUid: 1,
      loanStart: '2027-08-01',
      loanEnd: '2028-06-30',
      loanMonthsLeft: 9,
      parentWagePw: 15_000,
      borrowerWagePw: 0,
      wageSharePct: 0,
    },
    positionRatings: { DC: 20 },
  });
  const trialist = makePlayer({
    id: 'trial-1',
    name: 'Trialist Fullback',
    position: 'D (R)',
    age: 24,
    ability: 3.0,
    potential: 3.0,
    wagePw: 3_000,
    onTrial: true,
    positionRatings: { DR: 20 },
  });
  const nanWagePlayer = makePlayer({
    id: 'nan-1',
    name: 'Undecoded Wage GK',
    position: 'GK',
    age: 23,
    ability: 3.0,
    potential: 3.5,
    wagePw: Number.NaN,
    positionRatings: { GK: 20 },
  });

  const audit = buildSquadTransferAudit(
    [permanent, partialLoanee, zeroCostLoanee, trialist, nanWagePlayer],
    '15/09/2027',
    { balanceNum: 500_000, wageBudgetWeekly: 12_000 },
  );

  // £5,000 permanent + £4,000 partial loan share + £0 zero-cost loan + £0 trialist + £0 NaN = £9,000/wk
  assert.equal(audit.totalWeeklyWage, 9_000);
  assert.equal(audit.clubProfile.wagePayrollWeekly, 9_000);

  const permAdvice = audit.playerAdvice.find((a) => a.player.id === 'perm-1')!;
  const partialAdvice = audit.playerAdvice.find((a) => a.player.id === 'loan-partial')!;
  const zeroAdvice = audit.playerAdvice.find((a) => a.player.id === 'loan-zero')!;
  const trialAdvice = audit.playerAdvice.find((a) => a.player.id === 'trial-1')!;
  const nanAdvice = audit.playerAdvice.find((a) => a.player.id === 'nan-1')!;

  assert.equal(permAdvice.annualWage, 5_000 * 52);
  assert.equal(partialAdvice.annualWage, 4_000 * 52);
  assert.equal(zeroAdvice.annualWage, 0);
  assert.equal(trialAdvice.annualWage, 0);
  assert.equal(nanAdvice.annualWage, 0);
});

test('R480: paidWages thresholds exclude high-wage trialists and parent-club loan wages, and youth successor compares club wage share', () => {
  const agingBackup = makePlayer({
    id: 'senior-backup',
    name: 'Aging Backup CM',
    position: 'M (C)',
    age: 30,
    ability: 3.0,
    potential: 3.0,
    minutes: 90,
    wagePw: 2_500,
    status: 'Surplus',
    expires: '30/06/2029',
    positionRatings: { MC: 20 },
  });
  const starter1 = makePlayer({
    id: 'cm-starter-1',
    name: 'Starter CM 1',
    position: 'M (C)',
    age: 25,
    ability: 4.0,
    potential: 4.0,
    minutes: 900,
    wagePw: 2_200,
    positionRatings: { MC: 20 },
  });
  const starter2 = makePlayer({
    id: 'cm-starter-2',
    name: 'Starter CM 2',
    position: 'M (C)',
    age: 26,
    ability: 3.8,
    potential: 3.8,
    minutes: 900,
    wagePw: 2_000,
    positionRatings: { MC: 20 },
  });
  const youthProspect = makePlayer({
    id: 'youth-cm',
    name: 'Youth CM',
    position: 'M (C)',
    age: 19,
    ability: 2.5,
    potential: 4.0,
    wagePw: 400,
    teamSlot: 1,
    positionRatings: { MC: 20 },
  });
  // Huge parent-club wage on zero-cost loan and huge trialist wage must NOT inflate medianPaidWage / highWageThreshold
  const hugeZeroCostLoan = makePlayer({
    id: 'loan-huge-zero',
    name: 'Huge Parent Wage Loanee',
    position: 'ST (C)',
    age: 21,
    ability: 3.5,
    potential: 4.0,
    wagePw: 80_000,
    onLoan: true,
    loanDetails: {
      parentClub: 'Giant FC',
      parentClubUid: 99,
      loanStart: '2027-08-01',
      loanEnd: '2028-06-30',
      loanMonthsLeft: 9,
      parentWagePw: 80_000,
      borrowerWagePw: 0,
      wageSharePct: 0,
    },
    positionRatings: { ST: 20 },
  });
  const hugeTrialist = makePlayer({
    id: 'trial-huge',
    name: 'Huge Trialist',
    position: 'D (C)',
    age: 29,
    ability: 3.0,
    potential: 3.0,
    wagePw: 60_000,
    onTrial: true,
    positionRatings: { DC: 20 },
  });

  const audit = buildSquadTransferAudit(
    [agingBackup, starter1, starter2, youthProspect, hugeZeroCostLoan, hugeTrialist],
    '15/09/2027',
    {
      balanceNum: -150_000,
      wagePayrollWeekly: 7_100,
      wageBudgetWeekly: 6_500,
    },
  );

  assert.equal(audit.totalWeeklyWage, 7_100);
  const backupAdvice = audit.playerAdvice.find((a) => a.player.id === 'senior-backup')!;
  assert.equal(backupAdvice.verdict, 'Sell / Transfer List');
  assert.ok(backupAdvice.tags.some((t) => t.includes('Youth Ready: Youth CM')));
});

test('R557: transferAudit ignores unencoded 0 determination and excludes unencoded attributes from division benchmarks', () => {
  const unencodedDef = makePlayer({
    id: 'def-zero',
    name: 'Unencoded Defender',
    position: 'D (C)',
    personality: 'Balanced',
    attributes: {
      pace: 0,
      acceleration: 0,
      stamina: 0,
      jumpingReach: 0,
      determination: 0,
      passing: 0,
      finishing: 0,
      tackling: 0,
      firstTouch: 0,
      decisions: 0,
      workRate: 0,
      offTheBall: 0,
    },
  });
  const realLowDetMid = makePlayer({
    id: 'mid-low-det',
    name: 'Low Det Midfielder',
    position: 'M (C)',
    personality: 'Balanced',
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 12,
      jumpingReach: 11,
      determination: 6,
      passing: 12,
      finishing: 10,
      tackling: 11,
      firstTouch: 12,
      decisions: 11,
      workRate: 11,
      offTheBall: 11,
    },
  });
  const unencodedMid = makePlayer({
    id: 'mid-zero',
    name: 'Unencoded Midfielder',
    position: 'M (C)',
    personality: 'Balanced',
    attributes: {
      pace: 0,
      acceleration: 0,
      stamina: 0,
      jumpingReach: 0,
      determination: 0,
      passing: 0,
      finishing: 0,
      tackling: 0,
      firstTouch: 0,
      decisions: 0,
      workRate: 0,
      offTheBall: 0,
    },
  });

  const divisionBenchmarks: DivisionBenchmarks = {
    competitionName: 'Belgian National 1',
    scope: 'same_division',
    clubCount: 16,
    byPositionGroup: {
      GK: { sampleSize: 32, medianWeeklyWage: 300, medianAttributes: { reflexes: 12 } },
      DEF: { sampleSize: 100, medianWeeklyWage: 300, medianAttributes: { tackling: 12 } },
      MID: { sampleSize: 100, medianWeeklyWage: 300, medianAttributes: { passing: 12 } },
      FWD: { sampleSize: 88, medianWeeklyWage: 300, medianAttributes: { finishing: 12 } },
    },
  };

  // DEF has only unencoded 0 tackling -> no 0.0 division deficit emitted
  // MID has one decoded 12 passing and one unencoded 0 passing -> avg is 12.0 (not 6.0), no deficit
  const benchmarks = computeDynamicSquadTierBenchmarks(
    [unencodedDef, realLowDetMid, unencodedMid],
    divisionBenchmarks,
  );
  assert.deepEqual(benchmarks.divisionDeficits, []);

  const audit = buildSquadTransferAudit(
    [unencodedDef, realLowDetMid, unencodedMid],
    '15/09/2026',
    { balanceNum: 500_000, wagePayrollWeekly: 750, wageBudgetWeekly: 2_000 },
    divisionBenchmarks,
  );

  const zeroAdvice = audit.playerAdvice.find((a) => a.player.id === 'def-zero')!;
  const lowDetAdvice = audit.playerAdvice.find((a) => a.player.id === 'mid-low-det')!;
  assert.equal(
    zeroAdvice.tags.some((t) => t.includes('Low Det')),
    false,
    'Unencoded 0 determination must never receive a Low Det tag',
  );
  assert.equal(
    lowDetAdvice.tags.some((t) => t.includes('Low Det (6)')),
    true,
    'Valid low determination (1-7) must still receive a Low Det tag',
  );
});

test('R560: computeDynamicSquadTierBenchmarks produces identical p75AbilityStars and divisionDeficits with or without trialists', () => {
  const activeSquad: PlayerRecord[] = [
    makePlayer({
      id: 'c1',
      name: 'Club Def 1',
      position: 'D (C)',
      ability: 3.0,
      wagePw: 500,
      attributes: {
        pace: 12,
        acceleration: 12,
        stamina: 12,
        jumpingReach: 12,
        determination: 12,
        passing: 12,
        finishing: 8,
        tackling: 12,
        firstTouch: 11,
        decisions: 12,
        workRate: 12,
        offTheBall: 10,
      },
    }),
    makePlayer({
      id: 'c2',
      name: 'Club Mid 1',
      position: 'M (C)',
      ability: 3.0,
      wagePw: 600,
      attributes: {
        pace: 12,
        acceleration: 12,
        stamina: 12,
        jumpingReach: 10,
        determination: 12,
        passing: 12,
        finishing: 10,
        tackling: 11,
        firstTouch: 12,
        decisions: 12,
        workRate: 12,
        offTheBall: 11,
      },
    }),
    makePlayer({
      id: 'c3',
      name: 'Loan Fwd 1',
      position: 'ST (C)',
      ability: 3.5,
      wagePw: 700,
      onLoan: true,
      attributes: {
        pace: 13,
        acceleration: 13,
        stamina: 12,
        jumpingReach: 12,
        determination: 13,
        passing: 11,
        finishing: 13,
        tackling: 7,
        firstTouch: 12,
        decisions: 12,
        workRate: 12,
        offTheBall: 13,
      },
    }),
  ];

  const trialists: PlayerRecord[] = [
    makePlayer({
      id: 't1',
      name: 'Weak Trialist Def',
      position: 'D (C)',
      ability: 5.0,
      wagePw: 5000,
      onTrial: true,
      attributes: {
        pace: 6,
        acceleration: 6,
        stamina: 6,
        jumpingReach: 6,
        determination: 6,
        passing: 4,
        finishing: 4,
        tackling: 4,
        firstTouch: 4,
        decisions: 4,
        workRate: 4,
        offTheBall: 4,
      },
    }),
    makePlayer({
      id: 't2',
      name: 'Star Trialist Mid',
      position: 'M (C)',
      ability: 5.0,
      wagePw: 6000,
      onTrial: true,
      attributes: {
        pace: 6,
        acceleration: 6,
        stamina: 6,
        jumpingReach: 6,
        determination: 6,
        passing: 4,
        finishing: 4,
        tackling: 4,
        firstTouch: 4,
        decisions: 4,
        workRate: 4,
        offTheBall: 4,
      },
    }),
  ];

  const divisionBenchmarks: DivisionBenchmarks = {
    competitionName: 'Belgian National 1',
    scope: 'same_division',
    clubCount: 16,
    byPositionGroup: {
      GK: { sampleSize: 32, medianWeeklyWage: 300, medianAttributes: { reflexes: 12 } },
      DEF: { sampleSize: 100, medianWeeklyWage: 300, medianAttributes: { tackling: 12 } },
      MID: { sampleSize: 100, medianWeeklyWage: 300, medianAttributes: { passing: 12 } },
      FWD: { sampleSize: 88, medianWeeklyWage: 300, medianAttributes: { finishing: 12 } },
    },
  };

  const baseline = computeDynamicSquadTierBenchmarks(activeSquad, divisionBenchmarks);
  const withTrialists = computeDynamicSquadTierBenchmarks(
    [...activeSquad, ...trialists],
    divisionBenchmarks,
  );

  assert.equal(withTrialists.p75AbilityStars, baseline.p75AbilityStars);
  assert.deepEqual(withTrialists.divisionDeficits, baseline.divisionDeficits);
  assert.deepEqual(withTrialists, baseline);
});

test('R560: buildSquadTransferAudit and resolvePrimaryPositionBucket map all 9 slash-chained compound position strings to expected primary buckets', () => {
  const cases: Array<{ id: string; position: string; expectedBucket: string }> = [
    { id: 'c1', position: 'D/DM (C)', expectedBucket: 'CB' },
    { id: 'c2', position: 'D/M (C)', expectedBucket: 'CB' },
    { id: 'c3', position: 'D/WB/M (R)', expectedBucket: 'RB' },
    { id: 'c4', position: 'D/WB/M (L)', expectedBucket: 'LB' },
    { id: 'c5', position: 'WB/M/AM (R)', expectedBucket: 'RB' },
    { id: 'c6', position: 'WB/M/AM (L)', expectedBucket: 'LB' },
    { id: 'c7', position: 'M/AM (C)', expectedBucket: 'CM' },
    { id: 'c8', position: 'D/M/AM (R)', expectedBucket: 'RB' },
    { id: 'c9', position: 'D/M/AM (L)', expectedBucket: 'LB' },
  ];

  const players = cases.map((tc, idx) =>
    makePlayer({
      id: tc.id,
      name: `Compound ${idx + 1}`,
      position: tc.position,
      positionRatings: undefined,
    }),
  );

  for (let i = 0; i < cases.length; i++) {
    assert.equal(
      resolvePrimaryPositionBucket(players[i]),
      cases[i].expectedBucket,
      `Expected ${cases[i].position} -> ${cases[i].expectedBucket}`,
    );
  }

  const audit = buildSquadTransferAudit(players, '15/09/2026', {
    balanceNum: 500_000,
    wagePayrollWeekly: 4_500,
    wageBudgetWeekly: 8_000,
  });

  const byCode = new Map(audit.positionalNeeds.map((row) => [row.code, row]));
  assert.equal(byCode.get('CB')?.currentCount, 2, 'D/DM (C) and D/M (C) must count in CB');
  assert.deepEqual(
    byCode.get('CB')?.seniorPrimaryPlayers.map((p) => p.id),
    ['c1', 'c2'],
  );
  assert.equal(
    byCode.get('RB')?.currentCount,
    3,
    'D/WB/M (R), WB/M/AM (R), and D/M/AM (R) must count in RB',
  );
  assert.deepEqual(
    byCode.get('RB')?.seniorPrimaryPlayers.map((p) => p.id),
    ['c3', 'c5', 'c8'],
  );
  assert.equal(
    byCode.get('LB')?.currentCount,
    3,
    'D/WB/M (L), WB/M/AM (L), and D/M/AM (L) must count in LB',
  );
  assert.deepEqual(
    byCode.get('LB')?.seniorPrimaryPlayers.map((p) => p.id),
    ['c4', 'c6', 'c9'],
  );
  assert.equal(byCode.get('CM')?.currentCount, 1, 'M/AM (C) must count in CM');
  assert.deepEqual(
    byCode.get('CM')?.seniorPrimaryPlayers.map((p) => p.id),
    ['c7'],
  );
});

test('R561: buildSquadTransferAudit keeps projectedWeeklySavings, potentialWeeklySavings, and loan fallbacks finite on Infinity and NaN wages', () => {
  const squad: PlayerRecord[] = [
    makePlayer({
      id: 'cm-starter',
      name: 'Core CM',
      position: 'M (C)',
      age: 24,
      ability: 4.0,
      potential: 4.0,
      minutes: 900,
      expires: '30/06/2029',
      wagePw: 400,
      status: 'Starter',
    }),
    makePlayer({
      id: 'cm-surplus-inf',
      name: 'Infinity Surplus',
      position: 'M (C)',
      age: 29,
      ability: 2.5,
      potential: 2.5,
      minutes: 0,
      expires: '30/06/2029',
      wagePw: Number.POSITIVE_INFINITY,
      status: 'Surplus',
    }),
    makePlayer({
      id: 'cm-surplus-nan',
      name: 'NaN Surplus',
      position: 'M (C)',
      age: 30,
      ability: 2.5,
      potential: 2.5,
      minutes: 0,
      expires: '30/06/2029',
      wagePw: Number.NaN,
      status: 'Surplus',
    }),
    makePlayer({
      id: 'cm-surplus-neg-inf',
      name: 'NegInf Surplus',
      position: 'M (C)',
      age: 31,
      ability: 2.5,
      potential: 2.5,
      minutes: 0,
      expires: '30/06/2029',
      wagePw: Number.NEGATIVE_INFINITY,
      status: 'Surplus',
    }),
    makePlayer({
      id: 'cm-surplus-valid',
      name: 'Valid Surplus',
      position: 'M (C)',
      age: 28,
      ability: 2.5,
      potential: 2.5,
      minutes: 0,
      expires: '30/06/2029',
      wagePw: 500,
      status: 'Surplus',
    }),
  ];

  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: -250_000,
    wagePayrollWeekly: 900,
    wageBudgetWeekly: 800,
  });

  assert.equal(Number.isFinite(audit.totalWeeklyWage), true);
  assert.equal(Number.isFinite(audit.projectedWeeklySavings), true);
  assert.equal(Number.isFinite(audit.potentialWeeklySavings), true);
  assert.equal(audit.projectedWeeklySavings, 500);
  assert.equal(audit.potentialWeeklySavings, 500);

  // Non-finite surplus players must not enter wageReliefLoanFallbacks or leak Infinity/NaN into notes.
  assert.deepEqual(
    audit.loanAdvice.wageReliefLoanFallbacks.map((item) => item.player.id),
    ['cm-surplus-valid'],
  );
  for (const note of audit.loanAdvice.strategyNotes) {
    assert.doesNotMatch(note, /Infinity|NaN|∞/);
  }
  for (const priority of audit.loanAdvice.incomingLoanPriorities) {
    assert.equal(Number.isFinite(priority.maxWeeklyWageSharePw), true);
  }
  // Valid surplus player with £500/wk should sort ahead of non-finite (£0 share) surplus players.
  const sellIds = audit.playerAdvice
    .filter((item) => item.verdict === 'Sell / Transfer List')
    .map((item) => item.player.id);
  assert.equal(sellIds[0], 'cm-surplus-valid');
});

test('R615: buildSquadTransferAudit ignores age: 0 in U23 succession cover and omits zero-amount release clause tags', () => {
  const squadWithZeroAge: PlayerRecord[] = [
    makePlayer({
      id: 'cb-vet-1',
      name: 'Veteran CB',
      position: 'D (C)',
      age: 30,
      ability: 3.5,
      potential: 3.5,
      wagePw: 5_000,
      expires: '30/06/2029',
      positionRatings: { DC: 20 },
      contractDetails: {
        promisedPlayingTime: 'Regular Starter',
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
        releaseClauses: [
          { type: 'Minimum Fee Release Clause', amount: 0 },
          { type: 'Relegation Release Clause', amount: Number.NaN },
        ],
      },
    }),
    makePlayer({
      id: 'cb-zero-age',
      name: 'Unencoded Age CB',
      position: 'D (C)',
      age: 0,
      ability: 2.5,
      potential: 4.0,
      teamSlot: 1,
      status: 'Youth',
      wagePw: 200,
      expires: '30/06/2029',
      positionRatings: { DC: 20 },
    }),
  ];

  const auditZeroAge = buildSquadTransferAudit(squadWithZeroAge, '15/09/2027');
  const cbBucketZero = auditZeroAge.positionalNeeds.find((b) => b.code === 'CB');
  assert.ok(cbBucketZero);
  assert.equal(cbBucketZero.hasSuccessionGap, true);

  const vetAdvice = auditZeroAge.playerAdvice.find((a) => a.player.id === 'cb-vet-1');
  assert.ok(vetAdvice);
  assert.equal(
    vetAdvice.tags.some((t) => t.startsWith('Release Clause')),
    false,
    `Expected zero/NaN release clauses to be omitted, got tags: ${vetAdvice.tags.join(', ')}`,
  );

  // Valid U23 cover (age 19) clears the succession gap and positive clause still renders
  const squadWithValidYouth: PlayerRecord[] = [
    makePlayer({
      id: 'cb-vet-2',
      name: 'Veteran CB 2',
      position: 'D (C)',
      age: 30,
      ability: 3.5,
      potential: 3.5,
      wagePw: 5_000,
      expires: '30/06/2029',
      positionRatings: { DC: 20 },
      contractDetails: {
        promisedPlayingTime: 'Regular Starter',
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
        releaseClauses: [
          { type: 'Zero Clause', amount: 0 },
          { type: 'Minimum Fee Release Clause', amount: 15_000_000 },
        ],
      },
    }),
    makePlayer({
      id: 'cb-valid-u23',
      name: 'Valid U23 CB',
      position: 'D (C)',
      age: 19,
      ability: 2.5,
      potential: 4.0,
      teamSlot: 1,
      status: 'Youth',
      wagePw: 200,
      expires: '30/06/2029',
      positionRatings: { DC: 20 },
    }),
  ];

  const auditValidYouth = buildSquadTransferAudit(squadWithValidYouth, '15/09/2027');
  const cbBucketValid = auditValidYouth.positionalNeeds.find((b) => b.code === 'CB');
  assert.ok(cbBucketValid);
  assert.equal(cbBucketValid.hasSuccessionGap, false);

  const vet2Advice = auditValidYouth.playerAdvice.find((a) => a.player.id === 'cb-vet-2');
  assert.ok(vet2Advice);
  assert.ok(vet2Advice.tags.some((t) => /Release Clause £15\.00M/.test(t)));
});

test('R659: buildSquadTransferAudit and classifySquadTier never misclassify NaN, null, 0, or negative ages as youth', () => {
  for (const invalidAge of [Number.NaN, null as unknown as number, 0, -2]) {
    const unknownAgeSenior = makePlayer({
      id: `unk-${String(invalidAge)}`,
      name: `Unknown Age ${String(invalidAge)}`,
      position: 'M (C)',
      age: invalidAge,
      ability: 4.5,
      potential: 5.0,
      wagePw: 150,
      expires: '30/06/2028',
      status: 'Starter',
      contractDetails: {
        promisedPlayingTime: 'Youth',
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
        releaseClauses: [],
      },
      positionRatings: { MC: 20 },
    });
    assert.equal(classifySquadTier(unknownAgeSenior), 'senior');
  }

  const squad: PlayerRecord[] = [
    makePlayer({
      id: 'mc-unknown-null',
      name: 'Null Age Star',
      position: 'M (C)',
      age: null as unknown as number,
      ability: 4.5,
      potential: 5.0,
      wagePw: 200,
      expires: '30/06/2028',
      status: 'Starter',
      positionRatings: { MC: 20 },
    }),
    makePlayer({
      id: 'mc-unknown-zero',
      name: 'Zero Age Backup',
      position: 'M (C)',
      age: 0,
      ability: 3.5,
      potential: 4.5,
      wagePw: 100,
      expires: '30/06/2029',
      status: 'Rotation',
      positionRatings: { MC: 20 },
    }),
    makePlayer({
      id: 'mc-unknown-nan',
      name: 'NaN Age Expiring',
      position: 'M (C)',
      age: Number.NaN,
      ability: 3.5,
      potential: 4.5,
      wagePw: 350,
      expires: '30/06/2027',
      status: 'Starter',
      positionRatings: { MC: 20 },
    }),
    makePlayer({
      id: 'mc-surplus-vet',
      name: 'Surplus Veteran',
      position: 'M (C)',
      age: 32,
      ability: 3.5,
      potential: 3.5,
      wagePw: 1_500,
      expires: '30/06/2029',
      status: 'Surplus',
      positionRatings: { MC: 20 },
    }),
  ];

  const audit = buildSquadTransferAudit(squad, '15/02/2027', {
    balanceNum: 200_000,
    wagePayrollWeekly: 2_150,
    wageBudgetWeekly: 4_000,
  });

  const guardrailIds = new Set(audit.loanAdvice.doNotLoanGuardrails.map((g) => g.player.id));
  assert.equal(guardrailIds.has('mc-unknown-null'), false);
  assert.equal(guardrailIds.has('mc-unknown-zero'), false);
  assert.equal(guardrailIds.has('mc-unknown-nan'), false);

  for (const id of ['mc-unknown-null', 'mc-unknown-zero', 'mc-unknown-nan']) {
    const advice = audit.playerAdvice.find((a) => a.player.id === id);
    assert.ok(advice);
    assert.equal(advice.squadTier, 'senior');
    assert.notEqual(advice.verdict, 'Protect Youth Asset');
  }

  const expiringUnknown = audit.playerAdvice.find((a) => a.player.id === 'mc-unknown-nan');
  assert.ok(expiringUnknown);
  assert.notEqual(expiringUnknown.verdict, 'Renew Now');

  const surplusVet = audit.playerAdvice.find((a) => a.player.id === 'mc-surplus-vet');
  assert.ok(surplusVet);
  assert.doesNotMatch(surplusVet.headline, /Zero Age Backup|Null Age Star|NaN Age Expiring/);
});

test('R671: buildSquadTransferAudit memoizes by players reference + scalar/ref inputs with bounded 4-entry eviction', () => {
  const squad: PlayerRecord[] = [
    makePlayer({ id: 'gk-1', name: 'Memo GK', position: 'GK', wagePw: 400 }),
    makePlayer({ id: 'cm-1', name: 'Memo CM', position: 'M (C)', wagePw: 500 }),
    makePlayer({ id: 'st-1', name: 'Memo ST', position: 'ST (C)', wagePw: 600 }),
  ];

  const financesA = {
    balanceNum: 500_000,
    wagePayrollWeekly: 1_500,
    wageBudgetWeekly: 4_000,
    transferBudgetRemaining: 250_000,
    currencySymbol: '£' as const,
  };

  // Identical inputs (even with a freshly cloned finances object) return exact same reference
  const audit1 = buildSquadTransferAudit(squad, '15/09/2027', financesA);
  const audit1Repeat = buildSquadTransferAudit(squad, '15/09/2027', { ...financesA });
  assert.equal(audit1Repeat, audit1, 'Identical inputs must hit the WeakMap memo cache');

  // Changing saveDate returns a new reference
  const auditDate2 = buildSquadTransferAudit(squad, '15/10/2027', financesA);
  assert.notEqual(auditDate2, audit1);

  // Changing finances returns a new reference with updated clubProfile
  const auditRich = buildSquadTransferAudit(squad, '15/09/2027', {
    ...financesA,
    balanceNum: 2_500_000,
  });
  assert.notEqual(auditRich, audit1);
  assert.equal(auditRich.clubProfile.balanceNum, 2_500_000);

  // Changing divisionBenchmarks or leagueContext returns a new reference
  const bench: DivisionBenchmarks = {
    competitionName: 'Test League',
    scope: 'club_and_division',
    clubCount: 16,
    byPositionGroup: {
      GK: { sampleSize: 16, medianWeeklyWage: 400, medianAttributes: { reflexes: 12 } },
      DEF: { sampleSize: 48, medianWeeklyWage: 450, medianAttributes: { tackling: 12 } },
      MID: { sampleSize: 48, medianWeeklyWage: 500, medianAttributes: { passing: 12 } },
      FWD: { sampleSize: 32, medianWeeklyWage: 550, medianAttributes: { finishing: 12 } },
    },
  };
  const auditWithBench = buildSquadTransferAudit(squad, '15/09/2027', financesA, bench);
  assert.notEqual(auditWithBench, audit1);
  assert.equal(
    buildSquadTransferAudit(squad, '15/09/2027', financesA, bench),
    auditWithBench,
    'Same divisionBenchmarks reference must hit cache',
  );

  // Bounded 4-entry eviction: inserting a 5th distinct variant evicts the oldest (audit1)
  const auditWithLeague = buildSquadTransferAudit(squad, '15/09/2027', financesA, undefined, {
    competitionName: 'Premier League',
    totalClubs: 20,
    leaguePosition: 4,
    points: 35,
    played: 16,
  });
  assert.notEqual(auditWithLeague, audit1);
  const audit1AfterEviction = buildSquadTransferAudit(squad, '15/09/2027', financesA);
  assert.notEqual(
    audit1AfterEviction,
    audit1,
    'Oldest entry must be evicted once cache exceeds 4 entries per players array',
  );
  assert.deepEqual(audit1AfterEviction.clubProfile, audit1.clubProfile);
});

test('R683: buildSquadTransferAudit filters match bonuses out of Release Clause tags', () => {
  const mixedPlayer = makePlayer({
    id: 'p-mixed-clauses',
    name: 'Mixed Clause Midfielder',
    position: 'M (C)',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    wagePw: 2_500,
    expires: '30/06/2029',
    positionRatings: { MC: 20 },
    contractDetails: {
      promisedPlayingTime: 'Regular Starter',
      optionalExtensionYears: 0,
      bonuses: {},
      loanWageContributionPct: null,
      releaseClauses: [
        { type: 'Goal Bonus', amount: 250 },
        { type: 'Appearance Fee', amount: 500 },
        { type: 'Minimum Fee Release Clause', amount: 2_500_000 },
      ],
    },
  });
  const bonusOnlyPlayer = makePlayer({
    id: 'p-bonus-only',
    name: 'Bonus Only Forward',
    position: 'ST',
    age: 25,
    ability: 3.5,
    potential: 3.5,
    wagePw: 2_000,
    expires: '30/06/2029',
    positionRatings: { STC: 20 },
    contractDetails: {
      promisedPlayingTime: 'Regular Starter',
      optionalExtensionYears: 0,
      bonuses: {},
      loanWageContributionPct: null,
      releaseClauses: [
        { type: 'Appearance Fee', amount: 500 },
        { type: 'Goal Bonus', amount: 250 },
        { type: 'Assist Bonus', amount: 150 },
        { type: 'Clean Sheet Bonus', amount: 300 },
        { type: 'Unused Sub Fee', amount: 100 },
      ],
    },
  });
  const invalidClausePlayer = makePlayer({
    id: 'p-invalid-clause',
    name: 'Invalid Clause Defender',
    position: 'D (C)',
    age: 26,
    ability: 3.0,
    potential: 3.0,
    wagePw: 1_800,
    expires: '30/06/2029',
    positionRatings: { DC: 20 },
    contractDetails: {
      promisedPlayingTime: 'Regular Starter',
      optionalExtensionYears: 0,
      bonuses: {},
      loanWageContributionPct: null,
      releaseClauses: [
        { type: 'Minimum Fee Release Clause', amount: 0 },
        { type: 'Relegation Release Clause', amount: -50_000 },
        { type: 'Foreign Club Release Clause', amount: Number.NaN },
        { type: 'Domestic Release Clause', amount: Number.POSITIVE_INFINITY },
      ],
    },
  });

  const audit = buildSquadTransferAudit(
    [mixedPlayer, bonusOnlyPlayer, invalidClausePlayer],
    '15/09/2027',
  );

  const mixedAdvice = audit.playerAdvice.find((a) => a.player.id === 'p-mixed-clauses');
  const bonusOnlyAdvice = audit.playerAdvice.find((a) => a.player.id === 'p-bonus-only');
  const invalidClauseAdvice = audit.playerAdvice.find((a) => a.player.id === 'p-invalid-clause');
  assert.ok(mixedAdvice && bonusOnlyAdvice && invalidClauseAdvice);

  assert.ok(
    mixedAdvice.tags.includes('Release Clause £2.50M'),
    `Expected genuine £2.50M clause tag, got: ${mixedAdvice.tags.join(', ')}`,
  );
  assert.equal(
    mixedAdvice.tags.some((t) => t.includes('£250') || t.includes('£500')),
    false,
    `Match bonuses must never be tagged as Release Clause, got: ${mixedAdvice.tags.join(', ')}`,
  );
  assert.equal(
    bonusOnlyAdvice.tags.some((t) => t.startsWith('Release Clause')),
    false,
    `Bonus-only contracts must omit Release Clause tag, got: ${bonusOnlyAdvice.tags.join(', ')}`,
  );
  assert.equal(
    invalidClauseAdvice.tags.some((t) => t.startsWith('Release Clause')),
    false,
    `Zero/negative/NaN/Infinity clauses must omit Release Clause tag, got: ${invalidClauseAdvice.tags.join(', ')}`,
  );
});

test('R972: buildSquadTransferAudit classifies explicit and inferred loaned-out players as loaned_out, excludes them from ready U21 depth and benchmarks, and emits Hold + Loaned Out', () => {
  const seniorSt = makePlayer({
    id: 'r972-st-senior',
    name: 'Senior Striker',
    position: 'ST (C)',
    age: 26,
    ability: 3.0,
    potential: 3.0,
    wagePw: 12_000,
    expires: '30/06/2029',
    positionRatings: { STC: 20 },
  });
  const explicitLoanedOutU21: PlayerRecord = {
    ...makePlayer({
      id: 'r972-st-loaned-explicit',
      name: 'Tomas LoanedOut',
      position: 'ST (C)',
      age: 20,
      ability: 3.5,
      potential: 4.5,
      status: 'Youth',
      teamSlot: 1,
      squadUnit: 'U21',
      onLoan: true,
      wagePw: 6_000,
      loanDetails: {
        parentClub: null,
        parentClubUid: null,
        loanStart: null,
        loanEnd: '30/06/2027',
        loanMonthsLeft: 6,
        parentWagePw: 6_000,
        borrowerWagePw: 4_000,
        wageSharePct: 67,
      },
      expires: '30/06/2030',
      positionRatings: { STC: 20 },
    }),
    isLoanedOut: true,
  } as PlayerRecord;
  const inferredLoanedOutU21 = makePlayer({
    id: 'r972-st-loaned-inferred',
    name: 'Inferred LoanedOut',
    position: 'ST (C)',
    age: 19,
    ability: 4.5,
    potential: 5.0,
    status: 'Youth',
    teamSlot: 1,
    squadUnit: 'U21',
    onLoan: true,
    ownerTeamType: 1,
    teamType: 0,
    wagePw: 5_000,
    expires: '30/06/2030',
    positionRatings: { STC: 20 },
  });

  assert.equal(classifySquadTier(explicitLoanedOutU21), 'loaned_out');
  assert.equal(classifySquadTier(inferredLoanedOutU21), 'loaned_out');

  const activeOnlyBench = computeDynamicSquadTierBenchmarks([seniorSt]);
  const withLoanedOutBench = computeDynamicSquadTierBenchmarks([
    seniorSt,
    explicitLoanedOutU21,
    inferredLoanedOutU21,
  ]);
  assert.equal(withLoanedOutBench.p75AbilityStars, activeOnlyBench.p75AbilityStars);
  assert.equal(withLoanedOutBench.firstTeamStarterFloor, activeOnlyBench.firstTeamStarterFloor);

  const roster = [seniorSt, explicitLoanedOutU21, inferredLoanedOutU21];
  const audit = buildSquadTransferAudit(roster, '15/01/2027');
  assert.equal(audit.squadTierCounts.senior, 1);
  assert.equal(audit.squadTierCounts.youthReserve, 0);
  assert.equal(audit.squadTierCounts.onLoan, 0);
  assert.equal(audit.squadTierCounts.loanedOut, 2);

  const stNeed = audit.positionalNeeds.find((n) => n.code === 'ST');
  assert.ok(stNeed);
  assert.equal(stNeed.seniorPrimaryPlayers.length, 1);
  assert.equal(stNeed.youthReservePlayers.length, 0);
  assert.equal(stNeed.firstTeamReadyYouthPlayers.length, 0);
  assert.equal(stNeed.onLoanPlayers.length, 0);
  assert.equal(stNeed.effectiveReadyCount, 1);
  assert.notEqual(stNeed.status, 'Promote Internal');

  for (const loanedId of ['r972-st-loaned-explicit', 'r972-st-loaned-inferred']) {
    const adv = audit.playerAdvice.find((a) => a.player.id === loanedId);
    assert.ok(adv);
    assert.equal(adv.squadTier, 'loaned_out');
    assert.equal(adv.verdict, 'Hold');
    assert.ok(adv.tags.includes('Loaned Out'));
    assert.equal(
      adv.tags.some((t) => t.startsWith('Promote')),
      false,
    );
  }

  // TRANSFER_AUDIT_CACHE WeakMap hit on unmodified players array reference
  const cachedAudit = buildSquadTransferAudit(roster, '15/01/2027');
  assert.equal(cachedAudit, audit);
});
