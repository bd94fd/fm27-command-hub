import test from 'node:test';
import assert from 'node:assert/strict';
import { PlayerRecord } from '../types/fm27';
import { RecruitmentTarget } from '../types/fmSave';
import {
  buildScoutTargetPlayerRecord,
  buildTargetVsStarterComparison,
  classifyExactPositionSlot,
  classifyPositionSlot,
  computeTargetBestRoleFit,
  evaluatePlaybookArchetype,
  evaluateTargetSquadDepth,
  findTopSeniorStarterForPosition,
  formatContractClauseSummary,
  formatTargetContractSummary,
  getPlaybookContractNotes,
  getPositionRelevantAttributes,
  partitionContractClausesAndBonuses,
} from './recruitmentHelpers';
import { resolvePositionRatingsWithPrimaryFallback } from './fmPositionParser';
import { resolveComparisonWagePw } from './comparisonPlayerNormalizer';
import { resolveTargetExpectedWagePw } from './targetWagePrecedence';

function makePlayer(overrides: Partial<PlayerRecord>): PlayerRecord {
  return {
    id: overrides.id || 'p-1',
    number: 9,
    name: overrides.name || 'Test Player',
    position: overrides.position || 'MC',
    apps: '10',
    minutes: 900,
    rating: 7.0,
    goals: 2,
    xG: 1.5,
    xGPer90: 0.15,
    assists: 2,
    xA: 1.5,
    xAPer90: 0.15,
    drbPer90: 1.0,
    prPassesPer90: 3.0,
    hdrPct: 50,
    intPer90: 1.0,
    tckPct: 70,
    personality: 'Balanced',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '2027-06-30',
    nation: 'Belgium',
    wagePw: 400,
    status: 'Starter',
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 12,
      jumpingReach: 12,
      determination: 12,
      passing: 12,
      finishing: 12,
      tackling: 12,
      firstTouch: 12,
      decisions: 12,
      workRate: 12,
      offTheBall: 12,
    },
    ipRole: 'Central Midfielder',
    oopRole: 'Pressing Central Midfielder',
    notes: '',
    ...overrides,
  };
}

test('STC and ST striker targets always show Fin, Off, Pac, Com stat pills', () => {
  const makeTarget = (pos: string): RecruitmentTarget => ({
    uid: 101,
    name: 'Clinical Striker',
    age: 23,
    nationality: 'Belgium',
    primaryPosition: pos,
    currentClub: 'Free Agent',
    isFreeAgent: true,
    contractExpiryMonths: 0,
    demandedWageEur: 350,
    attributes: {
      finishing: 15,
      offTheBall: 14,
      pace: 16,
      composure: 13,
      passing: 8,
      decisions: 9,
      workRate: 10,
      stamina: 11,
    },
  });

  for (const pos of ['STC', 'ST', 'ST (C)', 'CF']) {
    assert.equal(classifyExactPositionSlot(pos), 'STC');
    const chips = getPositionRelevantAttributes(makeTarget(pos));
    assert.deepEqual(
      chips.map((c) => c.label),
      ['Fin', 'Off', 'Pac', 'Com'],
      `Expected striker stat pills for ${pos}`,
    );
    assert.deepEqual(
      chips.map((c) => c.value),
      [15, 14, 16, 13],
    );
  }
});

test('evaluateTargetSquadDepth counts ONLY senior players with >= 15 familiarity at the exact slot', () => {
  const squad: PlayerRecord[] = [
    // 1 senior natural STC
    makePlayer({
      id: 'st-1',
      position: 'STC',
      status: 'Starter',
      positionRatings: { STC: 20, AML: 12 },
    }),
    // 1 senior accomplished STC (15/20)
    makePlayer({
      id: 'st-2',
      position: 'AMR',
      status: 'Rotation',
      positionRatings: { AMR: 19, ST: 15 },
    }),
    // Youth STC (20/20) — MUST NOT count toward senior depth
    makePlayer({
      id: 'st-youth',
      position: 'STC',
      status: 'Youth',
      positionRatings: { STC: 20 },
    }),
    // Senior player with only 12/20 at STC — MUST NOT count (< 15)
    makePlayer({
      id: 'st-unnatural',
      position: 'AMC',
      status: 'Starter',
      positionRatings: { AMC: 20, STC: 12 },
    }),
    // 3 senior natural MCs — should NOT be flagged as Priority GAP for MC, and MUST NOT count for AMC
    makePlayer({
      id: 'mc-1',
      position: 'MC',
      status: 'Starter',
      positionRatings: { MC: 20, AMC: 10 },
    }),
    makePlayer({
      id: 'mc-2',
      position: 'MC',
      status: 'Rotation',
      positionRatings: { MC: 18, AMC: 8 },
    }),
    makePlayer({
      id: 'mc-3',
      position: 'MC',
      status: 'Rotation',
      positionRatings: { MC: 16, AMC: 5 },
    }),
  ];

  const stDepth = evaluateTargetSquadDepth('STC', squad);
  assert.equal(stDepth.slot, 'STC');
  assert.equal(stDepth.count, 2);
  assert.equal(stDepth.isGenuineGap, true);
  assert.match(stDepth.label, /Priority GAP/);

  const mcDepth = evaluateTargetSquadDepth('MC', squad);
  assert.equal(mcDepth.slot, 'MC');
  assert.equal(mcDepth.count, 3);
  assert.equal(mcDepth.isGenuineGap, false);
  assert.match(mcDepth.label, /^Depth: 3/);

  const amcDepth = evaluateTargetSquadDepth('AMC', squad);
  assert.equal(amcDepth.slot, 'AMC');
  assert.equal(amcDepth.count, 1);
  assert.equal(amcDepth.isGenuineGap, true);
});

test('partitionContractClausesAndBonuses separates Match Bonuses from Release Clauses and flags Playbook v2.0 notes', () => {
  const player = makePlayer({
    wagePw: 400,
    marketValue: 500000,
    ability: 3.5,
    contractDetails: {
      promisedPlayingTime: 'Regular Starter',
      optionalExtensionYears: 1,
      releaseClauses: [
        { type: 'Minimum Fee Release', amount: 150000 },
        { type: 'Unused Sub Fee', amount: 90 },
      ],
      bonuses: {
        appearanceFee: 120,
        goalBonus: 80,
        cleanSheetBonus: null,
        unusedSubFee: null,
      },
      loanWageContributionPct: null,
    },
  });

  const partitioned = partitionContractClausesAndBonuses(player.contractDetails);
  assert.equal(partitioned.releaseClauses.length, 1);
  assert.equal(partitioned.releaseClauses[0].type, 'Minimum Fee Release');
  assert.equal(partitioned.bonuses.appearanceFee, 120);
  assert.equal(partitioned.bonuses.goalBonus, 80);
  assert.equal(partitioned.bonuses.unusedSubFee, 90);

  const notes = getPlaybookContractNotes(player);
  assert.equal(notes.length, 2);
  assert.ok(notes.some((n) => /Unused Sub Fee/i.test(n)));
  assert.ok(notes.some((n) => /Low Release Clause/i.test(n)));
});

test('R106: partitionContractClausesAndBonuses and getPlaybookContractNotes handle fmsave 0.14.10 clauses and assistBonus', () => {
  const player = makePlayer({
    wagePw: 800,
    contractDetails: {
      promisedPlayingTime: 'Important Player',
      optionalExtensionYears: 0,
      releaseClauses: [{ type: 'Assist Bonus', amount: 150 }],
      otherClauses: [
        { category: 'wage_rise', label: 'Yearly Wage Rise', percentage: 15 },
        {
          category: 'extension',
          label: '1-Yr Extension After League Apps',
          triggerCount: 20,
        },
        { category: 'sell_on', label: 'Sell-On Fee %', percentage: 20 },
      ],
      bonuses: {
        appearanceFee: 200,
        goalBonus: null,
        assistBonus: null,
        cleanSheetBonus: null,
        unusedSubFee: null,
      },
      loanWageContributionPct: null,
    },
  });

  const partitioned = partitionContractClausesAndBonuses(player.contractDetails);
  assert.equal(partitioned.bonuses.assistBonus, 150);
  assert.equal(partitioned.releaseClauses.length, 0);
  assert.equal(partitioned.otherClauses.length, 3);

  const notes = getPlaybookContractNotes(player);
  assert.ok(notes.some((n) => /Yearly Wage Rise \(15%\)/i.test(n)));
  assert.ok(notes.some((n) => /1-Yr Extension After League Apps \(at 20 apps\)/i.test(n)));
});

test('Playbook v2.0 Section 7: evaluatePlaybookArchetype tags & scores all 6 archetypes and Free Trial badges', () => {
  const st = evaluatePlaybookArchetype('STC', {
    finishing: 16,
    composure: 14,
    offTheBall: 15,
    pace: 15,
    jumpingReach: 10,
  });
  assert.equal(st.name, 'Goal Threat');
  assert.equal(st.score, 75);

  const w = evaluatePlaybookArchetype('AMR', {
    pace: 16,
    acceleration: 16,
    offTheBall: 14,
    workRate: 14,
    stamina: 14,
    crossing: 12,
    dribbling: 12,
  });
  assert.equal(w.name, 'Wide Runner');
  assert.equal(w.score, 70);

  const mid = evaluatePlaybookArchetype('DM', {
    stamina: 16,
    workRate: 16,
    decisions: 14,
    positioning: 14,
    firstTouch: 14,
    passing: 16,
  });
  assert.equal(mid.name, 'Midfield Runner/Organiser');
  assert.equal(mid.score, 75);

  const dc = evaluatePlaybookArchetype('DC', {
    positioning: 15,
    anticipation: 15,
    concentration: 14,
    jumpingReach: 16,
    leadership: 15,
  });
  assert.equal(dc.name, 'Defensive Organiser');
  assert.equal(dc.score, 75);

  const fb = evaluatePlaybookArchetype('DL', {
    tackling: 14,
    positioning: 14,
    stamina: 16,
    pace: 16,
    acceleration: 14,
    passing: 12,
  });
  assert.equal(fb.name, 'Flexible Full-Back');
  assert.equal(fb.score, 72);

  const gk = evaluatePlaybookArchetype('GK', {
    agility: 16,
    reflexes: 18,
  });
  assert.equal(gk.name, 'Goalkeeper Standard');
  assert.equal(gk.score, 85);

  const freeAgentContract = formatTargetContractSummary({
    uid: 101,
    name: 'Free Trial ST',
    age: 22,
    nationality: 'Belgium',
    primaryPosition: 'STC',
    isFreeAgent: true,
    contractExpiryMonths: 0,
    demandedWageEur: 0,
    attributes: {},
  });
  assert.equal(freeAgentContract.trialBadge, '2-Week Free Trial');
  assert.equal(freeAgentContract.wageLabel, null);

  const expiringContract = formatTargetContractSummary({
    uid: 102,
    name: 'Expiring DC',
    age: 24,
    nationality: 'Belgium',
    primaryPosition: 'DC',
    isFreeAgent: false,
    contractExpiryMonths: 4,
    demandedWageEur: 550,
    attributes: {},
  });
  assert.equal(expiringContract.trialBadge, null);
  assert.equal(expiringContract.primaryLabel, 'Expiring <= 4m');
  assert.equal(expiringContract.wageLabel, '£550/wk');
});

test('R645: formatTargetContractSummary and getPlaybookContractNotes emit € and $ without stray £', () => {
  const loanWithParent = formatTargetContractSummary(
    {
      uid: 201,
      name: 'Loan Winger',
      age: 20,
      nationality: 'Spain',
      primaryPosition: 'AMR',
      currentClub: 'Sevilla',
      isFreeAgent: false,
      isLoanCandidate: true,
      contractExpiryMonths: 18,
      demandedWageEur: 1200,
      parentClubWagePw: 3000,
      attributes: {},
    },
    '€',
  );
  assert.equal(loanWithParent.wageLabel, '~€1.20K/wk share (of €3.00K/wk)');
  assert.equal(loanWithParent.trialBadge, '€0 Loan Fee Target');

  const loanNoWage = formatTargetContractSummary(
    {
      uid: 202,
      name: 'Loan CB',
      age: 19,
      nationality: 'USA',
      primaryPosition: 'DC',
      currentClub: 'NYCFC',
      isFreeAgent: false,
      isLoanCandidate: true,
      contractExpiryMonths: 12,
      demandedWageEur: 0,
      attributes: {},
    },
    '$',
  );
  assert.equal(loanNoWage.wageLabel, '$0–30% Wage Share');
  assert.equal(loanNoWage.trialBadge, '$0 Loan Fee Target');

  const expiringUsd = formatTargetContractSummary(
    {
      uid: 203,
      name: 'Expiring CM',
      age: 25,
      nationality: 'USA',
      primaryPosition: 'MC',
      isFreeAgent: false,
      contractExpiryMonths: 5,
      demandedWageEur: 2500,
      attributes: {},
    },
    '$',
  );
  assert.equal(expiringUsd.wageLabel, '$2.50K/wk');

  const player = makePlayer({
    wagePw: 1000,
    marketValue: 1_000_000,
    ability: 3.5,
    potential: 4.0,
    contractDetails: {
      promisedPlayingTime: 'Regular Starter',
      optionalExtensionYears: 0,
      loanWageContributionPct: null,
      bonuses: {
        appearanceFee: null,
        goalBonus: null,
        assistBonus: null,
        cleanSheetBonus: null,
        unusedSubFee: 150,
      },
      releaseClauses: [{ type: 'Minimum Fee Release', amount: 200_000 }],
    },
  });
  const eurNotes = getPlaybookContractNotes(player, '€');
  assert.ok(eurNotes.some((n) => n.includes('€150/match')));
  assert.ok(eurNotes.some((n) => n.includes('€200,000')));
  assert.ok(eurNotes.every((n) => !n.includes('£')));

  const usdNotes = getPlaybookContractNotes(player, '$');
  assert.ok(usdNotes.some((n) => n.includes('$150/match')));
  assert.ok(usdNotes.some((n) => n.includes('$200,000')));
  assert.ok(usdNotes.every((n) => !n.includes('£')));
});

test('Compare vs Starter: findTopSeniorStarterForPosition pairs target with top-rated senior player at exact position and computes deltas', () => {
  const squad: PlayerRecord[] = [
    makePlayer({
      id: 'youth-st',
      name: 'Youth Wonderkid',
      position: 'STC',
      status: 'Youth',
      ability: 4.5,
      age: 17,
      wagePw: 120,
      positionRatings: { ST: 20 },
    }),
    makePlayer({
      id: 'backup-st',
      name: 'Backup Striker',
      position: 'STC',
      status: 'Rotation',
      ability: 2.5,
      age: 25,
      wagePw: 400,
      positionRatings: { ST: 20 },
    }),
    makePlayer({
      id: 'starter-st',
      name: 'Mbey Epolo',
      position: 'STC',
      status: 'Starter',
      ability: 3.5,
      age: 26,
      wagePw: 650,
      positionRatings: { ST: 20 },
      attributes: {
        pace: 13,
        acceleration: 12,
        stamina: 13,
        jumpingReach: 13,
        determination: 16,
        passing: 8,
        finishing: 14,
        tackling: 1,
        firstTouch: 12,
        decisions: 10,
        workRate: 8,
        offTheBall: 11,
        composure: 12,
      },
    }),
  ];

  const starter = findTopSeniorStarterForPosition('STC', squad);
  assert.ok(starter);
  assert.equal(starter.name, 'Mbey Epolo');

  const target: RecruitmentTarget = {
    uid: 777,
    name: 'Clinical Target',
    age: 22,
    nationality: 'Belgium',
    primaryPosition: 'STC',
    isFreeAgent: true,
    contractExpiryMonths: 0,
    demandedWageEur: 450,
    attributes: {
      finishing: 16,
      composure: 15,
      offTheBall: 14,
      pace: 15,
      jumpingReach: 11,
      firstTouch: 13,
    },
  };

  const cmp = buildTargetVsStarterComparison(target, starter);
  assert.equal(cmp.ageDelta, -4);
  assert.equal(cmp.wageDelta, -200);
  assert.equal(cmp.radarAxes.length, 6);
  const finAxis = cmp.radarAxes.find((a) => a.label === 'Fin');
  assert.ok(finAxis);
  assert.equal(finAxis.delta, 2);
});

test('Unknown target age stays an explicit gap instead of becoming a fake age', () => {
  const starter = makePlayer({ age: 24 });
  const target: RecruitmentTarget = {
    uid: 778,
    name: 'Unknown Age Target',
    age: null,
    nationality: '',
    primaryPosition: 'MC',
    isFreeAgent: true,
    contractExpiryMonths: 0,
    demandedWageEur: 0,
    attributes: { passing: 13, tackling: 12 },
  };

  const cmp = buildTargetVsStarterComparison(target, starter);
  assert.equal(cmp.ageDelta, null);
});

test('R229: buildTargetVsStarterComparison produces identical output when precomputed syntheticTarget and targetArchetype are supplied', () => {
  const starter = makePlayer({
    id: 'starter-dc',
    name: 'Starter CB',
    position: 'DC',
    age: 27,
    wagePw: 900,
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 13,
      jumpingReach: 15,
      determination: 13,
      passing: 12,
      finishing: 8,
      tackling: 14,
      firstTouch: 11,
      decisions: 13,
      workRate: 13,
      offTheBall: 10,
      positioning: 14,
      anticipation: 13,
      concentration: 14,
      leadership: 12,
    },
  });
  const target: RecruitmentTarget = {
    uid: 889,
    name: 'Precomputed Target',
    age: 22,
    nationality: 'BEL',
    primaryPosition: 'DC',
    isFreeAgent: false,
    contractExpiryMonths: 10,
    demandedWageEur: 650,
    attributes: {
      positioning: 15,
      anticipation: 14,
      concentration: 13,
      jumpingReach: 16,
      tackling: 15,
      leadership: 14,
    },
  };

  const syntheticTarget = buildScoutTargetPlayerRecord(target);
  const targetArchetype = evaluatePlaybookArchetype(target.primaryPosition, target.attributes);

  const baseline = buildTargetVsStarterComparison(target, starter);
  const reused = buildTargetVsStarterComparison(target, starter, {
    syntheticTarget,
    targetArchetype,
  });

  assert.deepEqual(reused, baseline);
});

test('R491: formatContractClauseSummary respects EUR/USD currencySymbol, defaults to GBP £, and leaves non-monetary clauses unchanged', () => {
  const wageRiseClause = {
    category: 'wage_rise' as const,
    label: 'Yearly Wage Rise',
    amount: 1250,
    percentage: null,
    triggerCount: null,
  };
  const landmarkBonusClause = {
    category: 'landmark_bonus' as const,
    label: 'Goal Bonus',
    amount: 5000,
    percentage: null,
    triggerCount: 15,
  };
  const sellOnClause = {
    category: 'sell_on' as const,
    label: 'Sell-On Fee',
    amount: null,
    percentage: 20,
    triggerCount: null,
  };

  assert.equal(formatContractClauseSummary(wageRiseClause), 'Yearly Wage Rise (£1,250/wk)');
  assert.equal(formatContractClauseSummary(wageRiseClause, '€'), 'Yearly Wage Rise (€1,250/wk)');
  assert.equal(formatContractClauseSummary(wageRiseClause, '$'), 'Yearly Wage Rise ($1,250/wk)');

  assert.equal(
    formatContractClauseSummary(landmarkBonusClause, '€'),
    'Goal Bonus (€5,000 · at 15 goals)',
  );
  assert.equal(
    formatContractClauseSummary(landmarkBonusClause, '$'),
    'Goal Bonus ($5,000 · at 15 goals)',
  );

  assert.equal(formatContractClauseSummary(sellOnClause, '€'), 'Sell-On Fee (20%)');
  assert.equal(formatContractClauseSummary(sellOnClause, '$'), 'Sell-On Fee (20%)');
});

test('R600: computeTargetBestRoleFit considers eligible multi-position IP roles for single-position AMC, DM, and MC targets', () => {
  // Single-position AMC playmaker should select Advanced Playmaker over pure AMC roles
  const amcPlaymaker: RecruitmentTarget = {
    uid: 6001,
    name: 'Pure AMC Creator',
    age: 22,
    nationality: 'Spain',
    primaryPosition: 'AMC',
    currentClub: 'Test Club',
    isFreeAgent: false,
    contractExpiryMonths: 12,
    demandedWageEur: 1200,
    attributes: {
      passing: 19,
      vision: 19,
      technique: 18,
      firstTouch: 18,
      decisions: 18,
      flair: 18,
      composure: 17,
      dribbling: 16,
      agility: 16,
      teamwork: 17,
      anticipation: 16,
      finishing: 6,
      longShots: 6,
      offTheBall: 10,
      pace: 9,
      acceleration: 10,
      strength: 6,
      stamina: 9,
      workRate: 10,
    },
  };
  const amcFit = computeTargetBestRoleFit(amcPlaymaker);
  assert.equal(amcFit.roleName, 'Advanced Playmaker');

  // Single-position DM runner should be able to select Box-to-Box Midfielder
  const dmRunner: RecruitmentTarget = {
    uid: 6002,
    name: 'Pure DM Engine',
    age: 24,
    nationality: 'England',
    primaryPosition: 'DM',
    currentClub: 'Test Club',
    isFreeAgent: false,
    contractExpiryMonths: 12,
    demandedWageEur: 1200,
    attributes: {
      stamina: 19,
      workRate: 19,
      offTheBall: 18,
      finishing: 16,
      longShots: 16,
      dribbling: 16,
      acceleration: 17,
      pace: 17,
      passing: 14,
      firstTouch: 15,
      decisions: 15,
      teamwork: 16,
      tackling: 12,
      positioning: 10,
      marking: 8,
      concentration: 10,
      vision: 9,
      composure: 12,
      anticipation: 14,
      strength: 14,
      balance: 15,
    },
  };
  const dmFit = computeTargetBestRoleFit(dmRunner);
  assert.equal(dmFit.roleName, 'Box-to-Box Midfielder');

  // Single-position MC goal-scoring #10 should be able to select Attacking Midfielder
  const mcTen: RecruitmentTarget = {
    uid: 6003,
    name: 'Pure MC Attacking Mid',
    age: 23,
    nationality: 'Germany',
    primaryPosition: 'MC',
    currentClub: 'Test Club',
    isFreeAgent: false,
    contractExpiryMonths: 12,
    demandedWageEur: 1200,
    attributes: {
      longShots: 19,
      finishing: 18,
      offTheBall: 19,
      firstTouch: 18,
      technique: 18,
      passing: 17,
      decisions: 17,
      anticipation: 18,
      composure: 17,
      dribbling: 17,
      flair: 17,
      vision: 15,
      tackling: 4,
      marking: 4,
      positioning: 5,
      workRate: 10,
      stamina: 10,
      teamwork: 10,
      pace: 10,
      acceleration: 11,
      crossing: 5,
    },
  };
  const mcFit = computeTargetBestRoleFit(mcTen);
  assert.equal(mcFit.roleName, 'Attacking Midfielder');
});

test('R683: recruitmentHelpers guards undecoded expiry/age sentinels, trialists, loanee wages, and unset/infinite clauses', () => {
  const undecodedTarget: RecruitmentTarget = {
    uid: 9860,
    name: 'Undecoded Target',
    age: 0,
    nationality: 'Belgium',
    primaryPosition: 'ST',
    currentClub: 'KAA Gent',
    isFreeAgent: false,
    contractExpiryMonths: 0,
    expires: null,
    demandedWageEur: 800,
    attributes: { finishing: 14, pace: 14 },
  };

  // buildScoutTargetPlayerRecord emits expires: '--' and age: NaN
  const synthetic = buildScoutTargetPlayerRecord(undecodedTarget);
  assert.equal(synthetic.expires, '--');
  assert.equal(Number.isNaN(synthetic.age), true);

  // formatTargetContractSummary emits Contract Unknown instead of Expiring <= 6m
  const unknownSummary = formatTargetContractSummary(undecodedTarget);
  assert.equal(unknownSummary.primaryLabel, 'Contract Unknown');
  const imminentSummary = formatTargetContractSummary({
    ...undecodedTarget,
    expires: '30/06/2027',
  });
  assert.equal(imminentSummary.primaryLabel, 'Expiring <= 1m');

  // Trialists are excluded from evaluateTargetSquadDepth and findTopSeniorStarterForPosition
  const permanentStarter = makePlayer({
    id: 'st-perm',
    name: 'Permanent Striker',
    position: 'ST',
    age: 27,
    ability: 3.0,
    wagePw: 600,
    positionRatings: { STC: 20 },
  });
  const trialistStar = makePlayer({
    id: 'st-trial',
    name: 'Trialist Star',
    position: 'ST',
    age: 24,
    ability: 4.5,
    onTrial: true,
    wagePw: 0,
    positionRatings: { STC: 20 },
  });
  const depth = evaluateTargetSquadDepth('ST', [permanentStarter, trialistStar]);
  assert.equal(depth.count, 1);
  assert.equal(depth.isGenuineGap, true);
  assert.equal(
    findTopSeniorStarterForPosition('ST', [permanentStarter, trialistStar])?.id,
    'st-perm',
  );

  // buildTargetVsStarterComparison returns ageDelta: null for 0/NaN ages and uses club wage share for incoming loanees
  const zeroShareLoaneeStarter = makePlayer({
    id: 'st-loan',
    name: 'Loanee Striker',
    position: 'ST',
    age: 24,
    ability: 3.5,
    onLoan: true,
    wagePw: 15_000,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 9002,
      loanStart: '01/07/2026',
      loanEnd: '30/06/2027',
      parentWagePw: 15_000,
      borrowerWagePw: 0,
      wageSharePct: 0,
      loanMonthsLeft: 6,
    },
    positionRatings: { STC: 20 },
  });
  const compZeroAge = buildTargetVsStarterComparison(undecodedTarget, zeroShareLoaneeStarter);
  assert.equal(compZeroAge.ageDelta, null);
  assert.equal(compZeroAge.wageDelta, 800);

  const compNanAge = buildTargetVsStarterComparison(
    { ...undecodedTarget, age: Number.NaN },
    permanentStarter,
  );
  assert.equal(compNanAge.ageDelta, null);

  // getPlaybookContractNotes ignores Infinity/NaN clauses and unset marketValue placeholders
  const unsetMarketPlayer = makePlayer({
    id: 'p-clauses',
    name: 'Clause Player',
    ability: 2.5,
    potential: 2.5,
    marketValue: 5_000_000,
    marketValueState: 'unset',
    contractDetails: {
      promisedPlayingTime: 'Rotation',
      optionalExtensionYears: 0,
      bonuses: {},
      loanWageContributionPct: null,
      releaseClauses: [
        { type: 'Minimum Fee Release Clause', amount: 1_000_000 },
        { type: 'Relegation Release Clause', amount: Number.POSITIVE_INFINITY },
        { type: 'Foreign Club Release Clause', amount: Number.NaN },
      ],
    },
  });
  assert.deepEqual(getPlaybookContractNotes(unsetMarketPlayer), []);
});

test('R818: buildScoutTargetPlayerRecord preserves lowercase/mixed-case positionRatings without overwriting with 20', () => {
  const drTarget: RecruitmentTarget = {
    uid: 81801,
    name: 'Lowercase DR Target',
    age: 22,
    nationality: 'BEL',
    primaryPosition: 'DR',
    positionRatings: { dr: 12 },
    isFreeAgent: false,
    contractExpiryMonths: 12,
    demandedWageEur: 500,
    attributes: { pace: 14, tackling: 13 },
  };
  const drRecord = buildScoutTargetPlayerRecord(drTarget);
  assert.equal(drRecord.positionRatings?.DR, 12);

  const stTarget: RecruitmentTarget = {
    ...drTarget,
    uid: 81802,
    name: 'Lowercase ST Target',
    primaryPosition: 'ST (C)',
    positionRatings: { st: 10 },
  };
  const stRecord = buildScoutTargetPlayerRecord(stTarget);
  assert.equal(stRecord.positionRatings?.ST, 10);
  assert.equal(stRecord.positionRatings?.STC, 10);

  const missingPrimaryTarget: RecruitmentTarget = {
    ...drTarget,
    uid: 81803,
    name: 'Missing Primary Slot Target',
    primaryPosition: 'ST',
    positionRatings: { amr: 17 },
  };
  const missingRecord = buildScoutTargetPlayerRecord(missingPrimaryTarget);
  assert.equal(missingRecord.positionRatings?.AMR, 17);
  assert.equal(missingRecord.positionRatings?.ST, 20);
  assert.equal(missingRecord.positionRatings?.STC, 20);
});

test('R860: classifyExactPositionSlot maps shorthand wide labels with word-boundary safety', () => {
  assert.equal(classifyExactPositionSlot('LB'), 'DL');
  assert.equal(classifyExactPositionSlot('LWB'), 'DL');
  assert.equal(classifyExactPositionSlot('lb'), 'DL');
  assert.equal(classifyExactPositionSlot('RB'), 'DR');
  assert.equal(classifyExactPositionSlot('RWB'), 'DR');
  assert.equal(classifyExactPositionSlot('Rwb'), 'DR');
  assert.equal(classifyExactPositionSlot('LW'), 'AML');
  assert.equal(classifyExactPositionSlot('LWF'), 'AML');
  assert.equal(classifyExactPositionSlot('LM'), 'AML');
  assert.equal(classifyExactPositionSlot('RW'), 'AMR');
  assert.equal(classifyExactPositionSlot('RWF'), 'AMR');
  assert.equal(classifyExactPositionSlot('RM'), 'AMR');
  // Word-boundary safety: substrings inside non-position tokens do not trigger wide matches
  assert.equal(classifyExactPositionSlot('CALM'), 'MC');
  assert.equal(classifyExactPositionSlot('ORB'), 'MC');
});

test('R906: target wage helpers follow canonical resolveTargetExpectedWagePw and return null wageDelta when unknown', () => {
  const starter = makePlayer({
    id: 'st-50k',
    name: 'Senior Starter',
    position: 'MC',
    wagePw: 50_000,
  });
  const baseTarget: RecruitmentTarget = {
    uid: 90601,
    name: 'Wage Fixture Midfielder',
    age: 24,
    nationality: 'ENG',
    primaryPosition: 'MC',
    isFreeAgent: false,
    contractExpiryMonths: 18,
    demandedWageEur: 0,
    currentWagePw: null,
    attributes: { passing: 14, stamina: 14 },
  };

  // Unknown wage fixture
  assert.equal(resolveTargetExpectedWagePw(baseTarget), null);
  assert.equal(resolveComparisonWagePw(baseTarget), null);
  assert.equal(buildScoutTargetPlayerRecord(baseTarget).wagePw, 0);
  assert.equal(buildTargetVsStarterComparison(baseTarget, starter).wageDelta, null);
  assert.equal(formatTargetContractSummary(baseTarget, '£').wageLabel, null);

  // currentWagePw-only fixture
  const currentOnly: RecruitmentTarget = {
    ...baseTarget,
    demandedWageEur: 0,
    currentWagePw: 80_000,
  };
  assert.equal(resolveTargetExpectedWagePw(currentOnly), 80_000);
  assert.equal(resolveComparisonWagePw(currentOnly), 80_000);
  assert.equal(buildScoutTargetPlayerRecord(currentOnly).wagePw, 80_000);
  assert.equal(buildTargetVsStarterComparison(currentOnly, starter).wageDelta, 30_000);
  assert.equal(formatTargetContractSummary(currentOnly, '£').wageLabel, '£80.0K/wk');

  // Dual-wage fixture: demandedWageEur takes precedence over currentWagePw
  const dualWage: RecruitmentTarget = {
    ...baseTarget,
    demandedWageEur: 60_000,
    currentWagePw: 90_000,
  };
  assert.equal(resolveTargetExpectedWagePw(dualWage), 60_000);
  assert.equal(resolveComparisonWagePw(dualWage), 60_000);
  assert.equal(buildScoutTargetPlayerRecord(dualWage).wagePw, 60_000);
  assert.equal(buildTargetVsStarterComparison(dualWage, starter).wageDelta, 10_000);
  assert.equal(formatTargetContractSummary(dualWage, '£').wageLabel, '£60.0K/wk');
  // PlayerRecord keeps input.wagePw in resolveComparisonWagePw
  assert.equal(resolveComparisonWagePw(starter), 50_000);
});

test('R906: buildScoutTargetPlayerRecord emits 0 sentinels without cross-attribute copies and computeTargetBestRoleFit returns null fitPct for blank targets', () => {
  const blankTarget: RecruitmentTarget = {
    uid: 90602,
    name: 'Unscouted Midfielder',
    age: 22,
    nationality: 'BEL',
    primaryPosition: 'MC',
    isFreeAgent: false,
    contractExpiryMonths: 12,
    demandedWageEur: 0,
    attributes: {},
  };

  const blankRecord = buildScoutTargetPlayerRecord(blankTarget);
  for (const [key, value] of Object.entries(blankRecord.attributes)) {
    assert.equal(value, 0, `expected blank target attribute ${key} to be 0, got ${value}`);
  }
  assert.equal(computeTargetBestRoleFit(blankTarget).fitPct, null);

  // Valid key* fallbacks are preserved, while cross-attribute copies are never invented
  const partialTarget: RecruitmentTarget = {
    ...blankTarget,
    uid: 90603,
    name: 'Partial Scout',
    attributes: {
      keyPace: 16,
      keyStamina: 15,
      keyDecision: 14,
      keyVision: 13,
      tackling: 17,
      jumpingReach: 18,
    },
  };
  const partialRecord = buildScoutTargetPlayerRecord(partialTarget);
  assert.equal(partialRecord.attributes.pace, 16);
  assert.equal(partialRecord.attributes.stamina, 15);
  assert.equal(partialRecord.attributes.decisions, 14);
  assert.equal(partialRecord.attributes.vision, 13);
  assert.equal(partialRecord.attributes.tackling, 17);
  assert.equal(partialRecord.attributes.jumpingReach, 18);
  assert.equal(partialRecord.attributes.acceleration, 0);
  assert.equal(partialRecord.attributes.marking, 0);
  assert.equal(partialRecord.attributes.aerialReach, 0);
  assert.equal(partialRecord.attributes.naturalFitness, 0);
  assert.equal(partialRecord.attributes.corners, 0);
  const partialFit = computeTargetBestRoleFit(partialTarget);
  assert.ok(partialFit.fitPct !== null && partialFit.fitPct > 0);
});

test('R971: classifyExactPositionSlot and classifyPositionSlot memoize consistently across case, whitespace, and >512-key FIFO eviction', () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ['', 'MC', 'DM_MC'],
    ['   ', 'MC', 'DM_MC'],
    ['GK', 'GK', 'GK'],
    ['  gk  ', 'GK', 'GK'],
    ['ST', 'STC', 'ST'],
    ['STC', 'STC', 'ST'],
    [' st (c) ', 'STC', 'ST'],
    ['CF', 'STC', 'ST'],
    ['AM (L)', 'AML', 'AM_W'],
    ['am(rl)', 'AMR', 'AM_W'],
    ['am(lr)', 'AML', 'AM_W'],
    ['M/AM (R)', 'AMR', 'AM_W'],
    ['M (L)', 'AML', 'AM_W'],
    ['M (R)', 'AMR', 'AM_W'],
    ['LM', 'AML', 'DM_MC'],
    ['RM', 'AMR', 'DM_MC'],
    ['LWF', 'AML', 'DM_MC'],
    ['RWF', 'AMR', 'DM_MC'],
    ['AM (C)', 'AMC', 'AM_W'],
    ['D/WB (L)', 'DL', 'FB'],
    ['wb (r)', 'DR', 'FB'],
    ['LWB', 'DL', 'FB'],
    ['RWB', 'DR', 'FB'],
    ['D (C)', 'DC', 'DC'],
    ['CB', 'DC', 'DC'],
    ['DM', 'DM', 'DM_MC'],
    ['M (C)', 'MC', 'DM_MC'],
    ['D', 'DC', 'DC'],
    ['F', 'STC', 'ST'],
    ['A', 'STC', 'ST'],
    ['UNKNOWN_ROLE', 'MC', 'DM_MC'],
  ];

  for (const [input, expectedExact, expectedGroup] of cases) {
    assert.equal(classifyExactPositionSlot(input), expectedExact, `exact slot for "${input}"`);
    assert.equal(classifyPositionSlot(input), expectedGroup, `position slot for "${input}"`);
  }

  // Exceed 512 unique keys to trigger FIFO eviction on both caches
  for (let i = 0; i < 600; i += 1) {
    assert.equal(classifyExactPositionSlot(`DM_${i}`), 'DM');
    assert.equal(classifyPositionSlot(`DM_${i}`), 'DM_MC');
  }

  // Re-verify earlier entries produce identical classifications post-eviction
  for (const [input, expectedExact, expectedGroup] of cases) {
    assert.equal(
      classifyExactPositionSlot(input),
      expectedExact,
      `post-eviction exact slot for "${input}"`,
    );
    assert.equal(
      classifyPositionSlot(input),
      expectedGroup,
      `post-eviction position slot for "${input}"`,
    );
  }
});

test('R971: buildScoutTargetPlayerRecord and evaluatePlaybookArchetype match defaults when precomputed exactSlot and positionRatings map are threaded', () => {
  const target: RecruitmentTarget = {
    uid: 97101,
    name: 'Versatile Forward',
    age: 23,
    nationality: 'Belgium',
    primaryPosition: '  am (rl), st (c) ',
    secondaryPositions: ['AM (C)'],
    positionRatings: { ' aml ': 18, st: 15 },
    currentClub: 'KRC Genk',
    currentWagePw: 1200,
    transferValue: 350_000,
    transferValueState: 'ok',
    isFreeAgent: false,
    contractExpiryMonths: 18,
    demandedWageEur: 1400,
    attributes: {
      keyPace: 16,
      acceleration: 15,
      keyStamina: 14,
      keyDecision: 13,
      keyVision: 12,
      finishing: 15,
      offTheBall: 15,
      composure: 14,
    },
  };

  const exactSlot = classifyExactPositionSlot(target.primaryPosition);
  const ratingsMap = resolvePositionRatingsWithPrimaryFallback(target.positionRatings, exactSlot);
  const beforeEntries = [...ratingsMap.entries()];

  const defaultRecord = buildScoutTargetPlayerRecord(target);
  const threadedRecord = buildScoutTargetPlayerRecord(target, exactSlot, ratingsMap);
  assert.deepEqual(threadedRecord, defaultRecord);
  assert.deepEqual([...ratingsMap.entries()], beforeEntries);

  const defaultArch = evaluatePlaybookArchetype(target.primaryPosition, target.attributes);
  const threadedArch = evaluatePlaybookArchetype(
    target.primaryPosition,
    target.attributes,
    exactSlot,
  );
  assert.deepEqual(threadedArch, defaultArch);
});
