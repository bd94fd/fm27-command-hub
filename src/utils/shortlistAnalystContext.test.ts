import test from 'node:test';
import assert from 'node:assert/strict';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { buildSquadTransferAudit } from './transferAudit';
import { evaluateInGameShortlist } from './shortlistAdviceEngine';
import {
  buildShortlistAnalystBlock,
  detectShortlistQueryContext,
  formatShortlistTargetAttributes,
  readShortlistTargetAttribute,
} from './shortlistAnalystContext';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext';

function makeSquadPlayer(index: number, overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: `sq-${index}`,
    uid: 1000 + index,
    number: index + 1,
    name: `Squad Player ${index + 1}`,
    position: index === 0 ? 'GK' : index < 5 ? 'DC' : index < 9 ? 'MC' : 'ST',
    apps: '10 (2)',
    minutes: 900,
    rating: 6.95,
    goals: 2,
    xG: 1.8,
    xGPer90: 0.18,
    assists: 2,
    xA: 1.5,
    xAPer90: 0.15,
    drbPer90: 1.1,
    prPassesPer90: 4.0,
    hdrPct: 60,
    intPer90: 1.4,
    tckPct: 72,
    personality: 'Balanced',
    age: 24,
    ability: 3.0,
    potential: 3.5,
    condition: 95,
    sharpness: 92,
    expires: '30/06/2028',
    contractExpiryMonths: 18,
    nation: 'BEL',
    wagePw: 650,
    status: index < 11 ? 'Starter' : 'Rotation',
    teamSlot: 0,
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 12,
      jumpingReach: 11,
      determination: 12,
      passing: 12,
      finishing: 11,
      tackling: 11,
      firstTouch: 12,
      decisions: 12,
      workRate: 12,
      offTheBall: 11,
      composure: 11,
      naturalFitness: 12,
    },
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    ...overrides,
  };
}

function makeShortlistTarget(
  uid: number,
  name: string,
  overrides: Partial<RecruitmentTarget> = {},
): RecruitmentTarget {
  return {
    uid,
    name,
    age: 23,
    nationality: 'BEL',
    primaryPosition: 'MC',
    currentClub: 'KSC Lokeren',
    shortlistOrigin: 'in_game_shortlist',
    personality: 'Resolute',
    currentWagePw: 500,
    transferValue: 0,
    isFreeAgent: true,
    contractExpiryMonths: 0,
    expires: null,
    demandedWageEur: 450,
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 15,
      jumpingReach: 11,
      determination: 14,
      passing: 13,
      finishing: 10,
      tackling: 12,
      firstTouch: 13,
      decisions: 13,
      workRate: 15,
      offTheBall: 12,
      composure: 13,
      naturalFitness: 14,
    },
    ...overrides,
  };
}

test('detectShortlistQueryContext detects shortlist focus and requested attributes across follow-up turns (BUG-010)', () => {
  const turn1 = detectShortlistQueryContext('Any on my shortlist with good stamina?');
  assert.equal(turn1.isShortlistFocused, true);
  assert.equal(turn1.requestedAttributes[0]?.key, 'stamina');

  const followUp = detectShortlistQueryContext('names', [
    { role: 'user', text: 'Any on my shortlist with good stamina?' },
    { role: 'assistant', text: 'Here are the stamina profiles from your shortlist.' },
  ]);
  assert.equal(followUp.isShortlistFocused, true);
  assert.equal(followUp.requestedAttributes[0]?.key, 'stamina');

  const nonShortlist = detectShortlistQueryContext(
    'Who should start at right back against Tienen?',
  );
  assert.equal(nonShortlist.isShortlistFocused, false);
  assert.deepEqual(nonShortlist.requestedAttributes, []);
});

test('readShortlistTargetAttribute & formatShortlistTargetAttributes never invent defaults for missing attributes', () => {
  const emptyAttrsTarget = makeShortlistTarget(9001, 'Unknown Engine', {
    attributes: {},
  });
  assert.equal(readShortlistTargetAttribute(emptyAttrsTarget, 'stamina'), null);
  assert.equal(formatShortlistTargetAttributes(emptyAttrsTarget), 'Attrs:--');

  const legacyKeyTarget = makeShortlistTarget(9002, 'Legacy Keys', {
    attributes: { keyPace: 14, keyStamina: 16, keyDecision: 13 },
  });
  assert.equal(readShortlistTargetAttribute(legacyKeyTarget, 'stamina'), 16);
  assert.equal(formatShortlistTargetAttributes(legacyKeyTarget), 'P14S16D13');

  // R548: zero direct value falls back to valid legacy key, fractional values round, and out-of-range values return null
  const edgeTarget = makeShortlistTarget(9003, 'Edge Attrs', {
    attributes: {
      pace: 0,
      keyPace: 15.6,
      stamina: 25,
      keyStamina: 14.4,
      vision: 21,
      keyVision: 24,
      passing: 16.5,
      finishing: 0.5,
    },
  });
  assert.equal(readShortlistTargetAttribute(edgeTarget, 'pace'), 16);
  assert.equal(readShortlistTargetAttribute(edgeTarget, 'stamina'), 14);
  assert.equal(readShortlistTargetAttribute(edgeTarget, 'vision'), null);
  assert.equal(readShortlistTargetAttribute(edgeTarget, 'passing'), 17);
  assert.equal(readShortlistTargetAttribute(edgeTarget, 'finishing'), null);
});

test('buildShortlistAnalystBlock promotes to P0, ranks by stamina, and includes all tiers on shortlist and follow-up turns (BUG-010)', () => {
  const squad = Array.from({ length: 14 }, (_, i) => makeSquadPlayer(i));
  const audit = buildSquadTransferAudit(squad, '4-3-3 DM Wide');
  const targets: RecruitmentTarget[] = [
    makeShortlistTarget(501, 'Lucas Marathon', {
      primaryPosition: 'MC',
      demandedWageEur: 400,
      attributes: {
        pace: 13,
        stamina: 18,
        jumpingReach: 11,
        passing: 13,
        finishing: 9,
        tackling: 13,
        decisions: 13,
        workRate: 17,
        composure: 14,
        naturalFitness: 16,
      },
    }),
    makeShortlistTarget(502, 'Daan Engine', {
      primaryPosition: 'DR',
      isFreeAgent: false,
      transferValue: 500000, // budget-blocked
      demandedWageEur: 2500,
      attributes: {
        pace: 15,
        stamina: 17,
        jumpingReach: 10,
        passing: 11,
        finishing: 8,
        tackling: 14,
        decisions: 12,
        workRate: 16,
        composure: 15,
        naturalFitness: 15,
      },
    }),
    makeShortlistTarget(503, 'Milan Depth', {
      primaryPosition: 'ST',
      demandedWageEur: 300,
      attributes: {
        pace: 10,
        stamina: 11,
        jumpingReach: 10,
        passing: 9,
        finishing: 10,
        tackling: 6,
        decisions: 9,
        workRate: 10,
        composure: 9,
        naturalFitness: 11,
      },
    }),
  ];

  const shortlistAudit = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 0,
  });

  // Turn 1: explicit shortlist stamina query
  const block1 = buildShortlistAnalystBlock({
    shortlistAudit,
    recruitmentCases: [],
    userQuery: 'Any players on my shortlist with good stamina?',
  });
  assert.equal(block1.tier, 'P0');
  assert.match(block1.fullText, /Attr key:.*S=Stamina/);
  assert.match(
    block1.fullText,
    /Top Shortlist by Stamina \(3 with decoded Stamina\): Lucas Marathon\(MC,S18.*Daan Engine\(DR,S17/,
  );
  assert.match(block1.fullText, /Lucas Marathon\|MC\|.*S18/);
  assert.match(block1.fullText, /Daan Engine\|DR\|.*S17/);
  assert.match(block1.fullText, /Milan Depth\|ST\|.*S11/);

  // Turn 2: terse follow-up "names" with history
  const block2 = buildShortlistAnalystBlock({
    shortlistAudit,
    recruitmentCases: [],
    userQuery: 'names',
    recentHistory: [
      { role: 'user', text: 'Any players on my shortlist with good stamina?' },
      { role: 'assistant', text: 'You have two standout high-stamina options.' },
    ],
  });
  assert.equal(block2.tier, 'P0');
  assert.match(block2.fullText, /Top Shortlist by Stamina/);
  assert.match(block2.fullText, /Lucas Marathon/);
  assert.match(block2.fullText, /Daan Engine/);

  // Extra non-core attribute query (composure + natural fitness)
  const block3 = buildShortlistAnalystBlock({
    shortlistAudit,
    recruitmentCases: [],
    userQuery: 'Who on the shortlist has the best composure and natural fitness?',
  });
  assert.equal(block3.tier, 'P0');
  assert.match(block3.fullText, /Cmp=Composure/);
  assert.match(block3.fullText, /Nat=Natural Fitness/);
  assert.match(block3.fullText, /Top Shortlist by Composure.*Daan Engine\(DR,Cmp15/);
  assert.match(block3.fullText, /Cmp15Nat15/);
});

test('buildLiveTacticalAnalystContext preserves shortlist names and stamina attributes under full-squad budget pressure (BUG-010)', () => {
  const fullSquad = Array.from({ length: 28 }, (_, i) => makeSquadPlayer(i));
  const shortlistTargets: RecruitmentTarget[] = [
    makeShortlistTarget(701, 'Sander Ironlung', {
      primaryPosition: 'DM',
      attributes: {
        pace: 13,
        stamina: 17,
        jumpingReach: 12,
        passing: 13,
        finishing: 8,
        tackling: 14,
        decisions: 13,
        workRate: 16,
      },
    }),
    makeShortlistTarget(702, 'Bram Runner', {
      primaryPosition: 'AMR',
      attributes: {
        pace: 16,
        stamina: 16,
        jumpingReach: 9,
        passing: 12,
        finishing: 12,
        tackling: 8,
        decisions: 12,
        workRate: 15,
      },
    }),
  ];

  // Follow-up turn ("names") after asking about shortlist stamina
  const liveCtx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/10/2027',
    nextFixture: 'KVK Tienen (H)',
    leagueStandingSub: '4th · 18 pts',
    wageSpend: '£9,500/wk',
    balance: '£120K',
    players: fullSquad,
    matches: [],
    hydratedFmSave: null,
    trackedTargets: shortlistTargets,
    userQuery: 'names',
    recentHistory: [
      { role: 'user', text: 'Any on my shortlist with good stamina?' },
      { role: 'assistant', text: 'Let me check your shortlist stamina ratings.' },
    ],
  });

  assert.match(liveCtx, /MANAGER'S IN-GAME FM27 SHORTLIST/);
  assert.match(liveCtx, /Top Shortlist by Stamina/);
  assert.match(liveCtx, /Sander Ironlung/);
  assert.match(liveCtx, /S17/);
  assert.match(liveCtx, /Bram Runner/);
  assert.match(liveCtx, /S16/);
});

test('buildShortlistAnalystBlock includes compact attributes and P1 tier on non-shortlist turns (BUG-010)', () => {
  const squad = Array.from({ length: 14 }, (_, i) => makeSquadPlayer(i));
  const audit = buildSquadTransferAudit(squad, '4-3-3 DM Wide');
  const targets: RecruitmentTarget[] = [
    makeShortlistTarget(801, 'Kobe Upgrade', {
      primaryPosition: 'MC',
      demandedWageEur: 400,
      attributes: {
        pace: 15,
        stamina: 16,
        jumpingReach: 13,
        passing: 15,
        finishing: 12,
        tackling: 14,
        decisions: 15,
        workRate: 16,
      },
    }),
    makeShortlistTarget(802, 'Joris Blocked', {
      primaryPosition: 'ST',
      isFreeAgent: false,
      transferValue: 900000,
      demandedWageEur: 3500,
      attributes: {
        pace: 16,
        stamina: 14,
        jumpingReach: 14,
        passing: 11,
        finishing: 16,
        tackling: 7,
        decisions: 13,
        workRate: 14,
      },
    }),
  ];
  const shortlistAudit = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 0,
  });

  const block = buildShortlistAnalystBlock({
    shortlistAudit,
    recruitmentCases: [
      {
        id: 'rc-1',
        playerName: 'Kobe Upgrade',
        position: 'MC',
        age: 23,
        currentClub: 'KSC Lokeren',
        targetIpRole: 'Central Midfielder',
        targetOopRole: 'Central Midfielder',
        interest: 'Very Interested',
        stage: 'Shortlisted',
        estimatedFee: 'Free',
        estimatedWagePw: 400,
        expiresOn: '30/06/2027',
        notes: '',
        updatedAt: '2026-11-29',
      },
    ],
    userQuery: 'How should we set up defensively against Tienen?',
  });

  assert.equal(block.tier, 'P1');
  assert.match(block.fullText, /Attr key:.*S=Stamina/);
  assert.match(block.fullText, /Kobe Upgrade.*S16/);
  assert.match(block.fullText, /Joris Blocked.*S14/);
  assert.match(block.fullText, /Active Recruitment Briefs: MC\[Shortlisted\]: Kobe Upgrade/);
});

test('buildLiveTacticalAnalystContext preserves shortlist header and never emits literal undefined under dense-save (>15500 char) compaction (R442)', () => {
  const positions = [
    'GK',
    'GK',
    'DC',
    'DC',
    'DC',
    'DC',
    'DL',
    'DL',
    'DR',
    'DR',
    'DM',
    'DM',
    'MC',
    'MC',
    'MC',
    'MC',
    'AML',
    'AML',
    'AMR',
    'AMR',
    'ST',
    'ST',
    'ST',
  ];
  const denseSquad = Array.from({ length: 35 }, (_, i) =>
    makeSquadPlayer(i, {
      position: positions[i % positions.length],
      name: `Dense Squad Veteran Player ${i + 1}`,
      notes: `Detailed tactical scouting note and playing-time expectation for player ${i + 1}`,
      wagePw: 1200 + i * 75,
    }),
  );
  const denseMatches = Array.from({ length: 12 }, (_, i) => ({
    id: `dense-m-${i + 1}`,
    eventNumber: i + 1,
    date: `${String(i + 1).padStart(2, '0')}/10/2027`,
    competition: '1e Nationale VV',
    opponent: `Opponent Club ${i + 1}`,
    venue: (i % 2 === 0 ? 'H' : 'A') as 'H' | 'A',
    result: (i % 3 === 0 ? 'W' : i % 3 === 1 ? 'D' : 'L') as 'W' | 'D' | 'L',
    score: i % 3 === 0 ? '2 - 1' : i % 3 === 1 ? '1 - 1' : '0 - 2',
    xGFor: 1.45 + (i % 3) * 0.25,
    xGAgainst: 0.95 + (i % 2) * 0.2,
    possession: 53,
    passCompletion: 84,
    shotsFor: '13 (5)',
    shotsAgainst: '9 (3)',
    cccFor: 2,
    cccAgainst: 1,
    goalTimeline: "24' Dense Squad Veteran Player 21, 68' Dense Squad Veteran Player 22",
    potm: 'Dense Squad Veteran Player 1 (7.8)',
    defensiveWatchpoints: 'Track back-post runners on wide transitions',
    tacticalAudit: 'Pressing traps worked well in central zones',
    source: 'FM_SAVE' as const,
  }));

  // Single target produces a 3-line standard P1 block (header + legend + 1 tier line) with compactText: undefined
  const singleTarget: RecruitmentTarget[] = [
    makeShortlistTarget(9901, 'Wout CompactGuard', {
      primaryPosition: 'MC',
      demandedWageEur: 450,
      attributes: {
        pace: 15,
        stamina: 17,
        jumpingReach: 12,
        passing: 15,
        finishing: 11,
        tackling: 14,
        decisions: 15,
        workRate: 16,
      },
    }),
  ];

  const audit = buildSquadTransferAudit(denseSquad, '4-3-3 DM Wide');
  const shortlistAudit = evaluateInGameShortlist({
    shortlistTargets: singleTarget,
    squadPlayers: denseSquad,
    audit,
    transferBudgetRemaining: 0,
  });

  const focusedBlock = buildShortlistAnalystBlock({
    shortlistAudit,
    recruitmentCases: [],
    userQuery: 'Any on my shortlist with good stamina?',
  });
  assert.equal(focusedBlock.tier, 'P0');
  assert.equal(focusedBlock.compactText, undefined);

  const shortStandardBlock = buildShortlistAnalystBlock({
    shortlistAudit,
    recruitmentCases: [],
    userQuery: 'Review our defensive shape for the next match',
  });
  assert.equal(shortStandardBlock.tier, 'P1');
  assert.equal(shortStandardBlock.compactText, undefined);

  const denseDecoded = {
    meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/10/2027' },
    recruitmentTargets: singleTarget,
    activeTransferOffers: [
      {
        playerName: 'Wout CompactGuard',
        clubName: 'KSC Lokeren',
        fee: 150000,
        status: 'Submitted',
        direction: 'outgoing_bid',
      },
    ],
    promises: Array.from({ length: 10 }, (_, i) => ({
      playerName: `Dense Squad Veteran Player ${i + 1}`,
      promiseType: 'Playing Time',
      status: 'Concerned',
      dueDate: '30/05/2028',
    })),
    injuries: Array.from({ length: 6 }, (_, i) => ({
      playerUid: 1000 + i,
      playerName: `Dense Squad Veteran Player ${i + 1}`,
      injury: 'Hamstring Strain',
      daysRemaining: 14 + i,
    })),
  };
  const hydratedDense = {
    decodedPayload: denseDecoded,
    lastMatchTactic: {
      source: 'active_save_tactic' as const,
      hasDecodedInstructions: true,
      tacticName: 'Dense Press 4-3-3',
      inPossessionFormation: '4-3-3 DM Wide',
      outOfPossessionFormation: '4-4-2',
      mentality: 'Positive',
      styleName: 'Gegenpress',
      tacticalEffectivenessScore: 84,
      starters: denseSquad.slice(0, 11).map((p, idx) => ({
        slotIndex: idx,
        position: p.position,
        outOfPossessionPosition: p.position,
        playerName: p.name,
        inPossessionRole: p.ipRole,
        outOfPossessionRole: p.oopRole,
        ipRoleSource: 'save_decoded' as const,
        oopRoleSource: 'save_decoded' as const,
        inPossessionInstructions: ['Take More Risks', 'Shoot Less Often'],
        outOfPossessionInstructions: ['Tackle Harder', 'Mark Tighter'],
        lastMatchRating: 7.2,
      })),
      substitutes: denseSquad.slice(11, 18).map((p) => ({
        playerName: p.name,
        position: p.position,
        lastMatchRating: 6.8,
      })),
      teamInstructions: {
        inPossession: ['Play Out of Defence', 'Work Ball Into Box', 'Shorter Passing'],
        inTransition: ['Counter-Press', 'Counter'],
        outOfPossession: ['Much Higher Defensive Line', 'Trigger Press Much More Often'],
      },
      tacticalEffectivenessNotes: [
        'High pressing intensity fits midfield stamina profile well',
        'Back four holds compact spacing against vertical transitions',
        'Wide forwards press opposing full-backs early in build-up',
      ],
    },
  } as never;

  // 1. Shortlist-focused P0 turn under dense-save compaction
  const focusedLiveCtx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/10/2027',
    nextFixture: 'KVK Tienen (H)',
    leagueStandingSub: '2nd · 26 pts',
    wageSpend: '£48,000/wk',
    balance: '£650K',
    players: denseSquad,
    matches: denseMatches,
    hydratedFmSave: hydratedDense,
    userQuery: 'Any on my shortlist with good stamina?',
  });

  assert.ok(focusedLiveCtx.length <= 15500);
  assert.match(focusedLiveCtx, /MANAGER'S IN-GAME FM27 SHORTLIST/);
  assert.match(focusedLiveCtx, /Wout CompactGuard/);
  assert.doesNotMatch(focusedLiveCtx, /^\s*undefined\b/m);
  assert.doesNotMatch(focusedLiveCtx, /\bundefined\b/);

  // 2. Non-shortlist 3-line P1 turn under dense-save compaction
  const standardLiveCtx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/10/2027',
    nextFixture: 'KVK Tienen (H)',
    leagueStandingSub: '2nd · 26 pts',
    wageSpend: '£48,000/wk',
    balance: '£650K',
    players: denseSquad,
    matches: denseMatches,
    hydratedFmSave: hydratedDense,
    userQuery: 'Review our defensive shape and rotation plan for the next match',
  });

  assert.ok(standardLiveCtx.length <= 15500);
  assert.match(standardLiveCtx, /MANAGER'S IN-GAME FM27 SHORTLIST/);
  assert.doesNotMatch(standardLiveCtx, /^\s*undefined\b/m);
  assert.doesNotMatch(standardLiveCtx, /\bundefined\b/);
});

test('R445: buildShortlistAnalystBlock formats expectedWagePw with active EUR/USD currencySymbol and defaults to £', () => {
  const squad = [
    makeSquadPlayer(0, { position: 'GK', ability: 3.0, wagePw: 600 }),
    makeSquadPlayer(1, { position: 'MC', ability: 2.5, wagePw: 700 }),
    makeSquadPlayer(2, { position: 'ST', ability: 3.0, wagePw: 800 }),
  ];
  const targets: RecruitmentTarget[] = [
    makeShortlistTarget(7701, 'Lucas EuroMid', {
      primaryPosition: 'MC',
      demandedWageEur: 550,
      attributes: {
        pace: 14,
        stamina: 17,
        jumpingReach: 12,
        passing: 15,
        finishing: 11,
        tackling: 14,
        decisions: 15,
        workRate: 16,
      },
    }),
    makeShortlistTarget(7702, 'Noah GapWing', {
      primaryPosition: 'AMR',
      demandedWageEur: 480,
      attributes: {
        pace: 16,
        stamina: 15,
        jumpingReach: 10,
        passing: 13,
        finishing: 13,
        tackling: 9,
        decisions: 13,
        workRate: 14,
      },
    }),
  ];

  for (const sym of ['€', '$'] as const) {
    const audit = buildSquadTransferAudit(squad, '15/09/2027', {
      balanceNum: 250_000,
      balanceLabel: `${sym}250K`,
      wagePayrollWeekly: 2100,
      wageBudgetWeekly: 5000,
      wageSpendLabel: `${sym}2.1K/wk`,
      currencySymbol: sym,
    });
    const shortlistAudit = evaluateInGameShortlist({
      shortlistTargets: targets,
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 250_000,
    });

    const focused = buildShortlistAnalystBlock({
      shortlistAudit,
      recruitmentCases: [],
      userQuery: 'Rank my shortlist by stamina',
      currencySymbol: sym,
    });
    assert.equal(focused.fullText.includes('£'), false, `Focused shortlist leaked £ for ${sym}`);
    assert.ok(focused.fullText.includes(`${sym}550/wk`));

    const standard = buildShortlistAnalystBlock({
      shortlistAudit,
      recruitmentCases: [],
      userQuery: 'How is our squad shape?',
      currencySymbol: sym,
    });
    assert.equal(standard.fullText.includes('£'), false, `Standard shortlist leaked £ for ${sym}`);
    assert.ok(standard.fullText.includes(`${sym}550/wk`));
  }

  // Omitted currencySymbol defaults to £
  const gbpAudit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: 250_000,
    balanceLabel: '£250K',
    wagePayrollWeekly: 2100,
    wageBudgetWeekly: 5000,
    wageSpendLabel: '£2.1K/wk',
  });
  const gbpShortlistAudit = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit: gbpAudit,
    transferBudgetRemaining: 250_000,
  });
  const defaultBlock = buildShortlistAnalystBlock({
    shortlistAudit: gbpShortlistAudit,
    recruitmentCases: [],
    userQuery: 'Rank my shortlist by stamina',
  });
  assert.ok(defaultBlock.fullText.includes('£550/wk'));
});

test('R491: buildShortlistAnalystBlock excludes not_interested and dismissed targets from actionable upgrade/gap-filler and focused lists', () => {
  const squad = [
    makeSquadPlayer(0, { position: 'GK', ability: 3.0, wagePw: 600 }),
    makeSquadPlayer(1, { position: 'MC', ability: 2.0, wagePw: 700 }),
    makeSquadPlayer(2, { position: 'ST', ability: 3.0, wagePw: 800 }),
  ];
  const targets: RecruitmentTarget[] = [
    makeShortlistTarget(8801, 'Unwilling UpgradeMid', {
      primaryPosition: 'MC',
      demandedWageEur: 450,
      attributes: {
        pace: 15,
        stamina: 17,
        jumpingReach: 13,
        passing: 16,
        finishing: 12,
        tackling: 15,
        decisions: 16,
        workRate: 16,
      },
    }),
    makeShortlistTarget(8802, 'Dismissed GapWing', {
      primaryPosition: 'AMR',
      demandedWageEur: 400,
      attributes: {
        pace: 16,
        stamina: 15,
        jumpingReach: 11,
        passing: 14,
        finishing: 14,
        tackling: 10,
        decisions: 14,
        workRate: 15,
      },
    }),
    makeShortlistTarget(8803, 'Willing ReadyWing', {
      primaryPosition: 'AML',
      demandedWageEur: 420,
      attributes: {
        pace: 15,
        stamina: 15,
        jumpingReach: 11,
        passing: 14,
        finishing: 13,
        tackling: 10,
        decisions: 14,
        workRate: 15,
      },
    }),
  ];

  const audit = buildSquadTransferAudit(squad, '15/09/2027', {
    balanceNum: 250_000,
    balanceLabel: '£250K',
    wagePayrollWeekly: 2100,
    wageBudgetWeekly: 5000,
    wageSpendLabel: '£2.1K/wk',
  });
  const shortlistAudit = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 250_000,
  });

  const agentQuotes = {
    '8801': {
      targetUid: 8801,
      interest: 'not_interested' as const,
      dealType: 'free' as const,
      quotedWagePw: 450,
      quotedFee: 0,
      updatedAt: '2027-09-15',
    },
    '8802': {
      targetUid: 8802,
      interest: 'interested' as const,
      dealType: 'free' as const,
      quotedWagePw: 400,
      quotedFee: 0,
      dismissReason: 'too_expensive' as const,
      dismissedAt: '2027-09-15',
      updatedAt: '2027-09-15',
    },
  };

  const standard = buildShortlistAnalystBlock({
    shortlistAudit,
    recruitmentCases: [],
    userQuery: 'How is our squad balance?',
    agentQuotes,
  });
  assert.equal(standard.fullText.includes('Unwilling UpgradeMid'), false);
  assert.equal(standard.fullText.includes('Dismissed GapWing'), false);
  assert.ok(standard.fullText.includes('Willing ReadyWing'));
  assert.ok(standard.fullText.includes('1 BUDGET-READY'));

  const focused = buildShortlistAnalystBlock({
    shortlistAudit,
    recruitmentCases: [],
    userQuery: 'Who should I sign from my shortlist?',
    agentQuotes,
  });
  assert.equal(focused.fullText.includes('Unwilling UpgradeMid'), false);
  assert.equal(focused.fullText.includes('Dismissed GapWing'), false);
  assert.ok(focused.fullText.includes('Willing ReadyWing'));
  assert.match(focused.fullText, /2 shortlisted targets excluded as Not Interested\/Dismissed/);
});

test('R550: standard-mode shortlist filters excluded budget-blocked targets, counts remaining against activeItems, and emits exclusion notice', () => {
  const squad = Array.from({ length: 14 }, (_, i) => makeSquadPlayer(i));
  const audit = buildSquadTransferAudit(squad, '4-3-3 DM Wide');
  const targets: RecruitmentTarget[] = [
    makeShortlistTarget(9901, 'NotInterested BlockedOne', {
      primaryPosition: 'ST',
      isFreeAgent: false,
      transferValue: 500_000,
      demandedWageEur: 4_000,
    }),
    makeShortlistTarget(9902, 'Dismissed BlockedTwo', {
      primaryPosition: 'DC',
      isFreeAgent: false,
      transferValue: 600_000,
      demandedWageEur: 4_500,
    }),
    makeShortlistTarget(9903, 'Eligible BlockedThree', {
      primaryPosition: 'DR',
      isFreeAgent: false,
      transferValue: 450_000,
      demandedWageEur: 3_500,
    }),
    makeShortlistTarget(9904, 'Eligible BlockedFour', {
      primaryPosition: 'DL',
      isFreeAgent: false,
      transferValue: 460_000,
      demandedWageEur: 3_600,
    }),
    makeShortlistTarget(9905, 'Eligible BlockedFive', {
      primaryPosition: 'MC',
      isFreeAgent: false,
      transferValue: 470_000,
      demandedWageEur: 3_700,
    }),
    makeShortlistTarget(9906, 'Eligible BlockedSix', {
      primaryPosition: 'AMR',
      isFreeAgent: false,
      transferValue: 480_000,
      demandedWageEur: 3_800,
    }),
  ];

  const shortlistAudit = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 0,
  });

  const agentQuotes = {
    '9901': {
      targetUid: 9901,
      interest: 'not_interested' as const,
      dealType: 'permanent' as const,
      quotedWagePw: 4_000,
      quotedFee: 500_000,
      updatedAt: '2027-09-15',
    },
    '9902': {
      targetUid: 9902,
      interest: 'interested' as const,
      dealType: 'permanent' as const,
      quotedWagePw: 4_500,
      quotedFee: 600_000,
      dismissReason: 'too_expensive' as const,
      dismissedAt: '2027-09-15',
      updatedAt: '2027-09-15',
    },
  };

  const standard = buildShortlistAnalystBlock({
    shortlistAudit,
    recruitmentCases: [],
    userQuery: 'How is our squad balance ahead of the weekend?',
    agentQuotes,
  });

  assert.equal(standard.tier, 'P1');
  assert.equal(standard.fullText.includes('NotInterested BlockedOne'), false);
  assert.equal(standard.fullText.includes('Dismissed BlockedTwo'), false);
  assert.match(standard.fullText, /Shortlist Watch \(Fee\/Wage Blocked Today\):/);
  // 4 active budget-blocked targets, 3 listed in Shortlist Watch => +1 remaining out of 4 active
  assert.match(
    standard.fullText,
    /\(\+1 additional shortlist players available — ask about the shortlist to inspect all 4\)/,
  );
  assert.match(
    standard.fullText,
    /\(2 shortlisted targets excluded as Not Interested\/Dismissed; see logged agent quotes\)/,
  );
});

test('R607: buildShortlistAnalystBlock renders Wage:? instead of fabricated 0/wk wages across focused and standard tiers', () => {
  const squad = Array.from({ length: 14 }, (_, i) => makeSquadPlayer(i));
  const audit = buildSquadTransferAudit(squad, '4-3-3 DM Wide');
  const zeroWageTargets: RecruitmentTarget[] = [
    makeShortlistTarget(9951, 'ZeroWage Upgrade', {
      primaryPosition: 'ST',
      isFreeAgent: false,
      transferValue: 50_000,
      currentWagePw: 0,
      demandedWageEur: 0,
      attributes: {
        pace: 17,
        acceleration: 17,
        stamina: 16,
        finishing: 16,
        offTheBall: 16,
        decisions: 15,
        passing: 14,
        dribbling: 15,
      },
    }),
    makeShortlistTarget(9952, 'MissingWage Prospect', {
      primaryPosition: 'MC',
      age: 19,
      isFreeAgent: false,
      transferValue: 50_000,
      currentWagePw: undefined,
      demandedWageEur: undefined,
      attributes: {
        pace: 15,
        stamina: 17,
        passing: 15,
        decisions: 14,
        workRate: 15,
      },
    }),
  ];

  const shortlistAudit = evaluateInGameShortlist({
    shortlistTargets: zeroWageTargets,
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 250_000,
  });

  for (const sym of ['£', '€', '$'] as const) {
    const focused = buildShortlistAnalystBlock({
      shortlistAudit,
      recruitmentCases: [],
      userQuery: 'Show me the shortlist sorted by stamina',
      currencySymbol: sym,
    });
    assert.equal(focused.fullText.includes(`${sym}0/wk`), false);
    assert.ok(focused.fullText.includes('Wage:?'));

    const standard = buildShortlistAnalystBlock({
      shortlistAudit,
      recruitmentCases: [],
      userQuery: 'How is our squad balance?',
      currencySymbol: sym,
    });
    assert.equal(standard.fullText.includes(`${sym}0/wk`), false);
    assert.ok(standard.fullText.includes('Wage:?'));
  }
});

test('R664: buildShortlistAnalystBlock excludes not_for_sale (capped) targets from focused shortlist blocks with or without agentQuotes', () => {
  const squad = [
    makeSquadPlayer(0, { id: 'gk-1', name: 'Starter GK', position: 'GK', wagePw: 500 }),
    makeSquadPlayer(1, { id: 'st-1', name: 'Starter ST', position: 'ST (C)', wagePw: 600 }),
  ];
  const audit = buildSquadTransferAudit(squad, '15/10/2027', {
    balanceNum: 500_000,
    wagePayrollWeekly: 1100,
    wageBudgetWeekly: 5000,
  });
  const targets = [
    makeShortlistTarget(7701, 'Capped NotForSale Striker', {
      primaryPosition: 'ST',
      isFreeAgent: false,
      transferValueState: 'capped',
      transferValue: 999_999_999,
      currentWagePw: 800,
    }),
    makeShortlistTarget(7702, 'Available Striker', {
      primaryPosition: 'ST',
      isFreeAgent: false,
      transferValueState: 'ok',
      transferValue: 50_000,
      currentWagePw: 500,
    }),
  ];
  const shortlistAudit = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 200_000,
  });

  // Excluded even when agentQuotes is omitted
  const focusedWithoutQuotes = buildShortlistAnalystBlock({
    shortlistAudit,
    recruitmentCases: [],
    userQuery: 'Show me strikers on my shortlist',
  });
  assert.equal(focusedWithoutQuotes.fullText.includes('Capped NotForSale Striker'), false);
  assert.equal(focusedWithoutQuotes.fullText.includes('Available Striker'), true);

  // Also excluded when agentQuotes is provided
  const focusedWithQuotes = buildShortlistAnalystBlock({
    shortlistAudit,
    recruitmentCases: [],
    userQuery: 'Show me strikers on my shortlist',
    agentQuotes: {},
  });
  assert.equal(focusedWithQuotes.fullText.includes('Capped NotForSale Striker'), false);
  assert.equal(focusedWithQuotes.fullText.includes('Available Striker'), true);
});
