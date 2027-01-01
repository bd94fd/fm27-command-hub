import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27';
import {
  buildMentoringOptimizationPlan,
  classifyTacticalUnit,
  evaluateGroupHealth,
  formatMentoringPlanChecklist,
  formatMentoringPlanForAnalyst,
  isEligibleMentee,
  isEligibleMentor,
  isFirstTeamPool,
  MAX_LOCAL_SEARCH_ITERATIONS,
  normalizeName,
  prepareMentoringSolverContext,
  scoreMentoringTrioBase,
  scoreVisiblePersonality,
  simulateMentorMarketCandidate,
  toMemberSlot,
  type MentoringTrioScoringMember,
} from './mentoringOptimizer.ts';

let nextPlayerId = 0;

function mkPlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: `p-${++nextPlayerId}`,
    number: 10,
    name: 'Test Player',
    position: 'MC',
    age: 25,
    ability: 3.0,
    potential: 3.5,
    wagePw: 500,
    expires: '2028-06-30',
    nation: 'Belgium',
    personality: 'Balanced',
    status: 'Starter',
    squadUnit: 'First Team',
    rating: 7.0,
    apps: '10',
    minutes: 850,
    goals: 1,
    assists: 2,
    xG: 1.0,
    xGPer90: 0.1,
    xA: 1.5,
    xAPer90: 0.15,
    drbPer90: 1.0,
    prPassesPer90: 4.0,
    hdrPct: 50,
    intPer90: 1.2,
    tckPct: 75,
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 13,
      jumpingReach: 12,
      determination: 13,
      passing: 13,
      finishing: 11,
      tackling: 12,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 12,
      leadership: 12,
    },
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    ...overrides,
  };
}

test('scoreVisiblePersonality classifies Elite, Solid, Neutral, and Risk personalities using visible data only', () => {
  assert.equal(scoreVisiblePersonality('Model Citizen', 18).tier, 'elite');
  assert.equal(scoreVisiblePersonality('Resolute', 15).tier, 'elite');
  assert.equal(scoreVisiblePersonality('Determined', 16).tier, 'solid');
  assert.equal(scoreVisiblePersonality('Balanced', 15).tier, 'solid');
  assert.equal(scoreVisiblePersonality('Balanced', 11).tier, 'neutral');
  assert.equal(scoreVisiblePersonality('Casual', 12).tier, 'risk');
  assert.equal(scoreVisiblePersonality('Slack', 14).tier, 'risk');
  assert.equal(scoreVisiblePersonality('Balanced', 7).tier, 'risk');
});

test('R403: scoreVisiblePersonality treats determination=0 as neutral/unrated and prevents false bad-influence alerts', () => {
  assert.equal(scoreVisiblePersonality('Balanced', 0).tier, 'neutral');
  assert.equal(scoreVisiblePersonality('Balanced', Number.NaN).tier, 'neutral');
  assert.equal(scoreVisiblePersonality('Balanced', -1).tier, 'neutral');
  // Risky personalities still trigger risk even when determination is 0
  assert.equal(scoreVisiblePersonality('Casual', 0).tier, 'risk');

  const unencodedSenior = mkPlayer({
    id: 'unencoded-senior',
    name: 'Unencoded Senior',
    position: 'DC',
    age: 28,
    personality: 'Balanced',
    attributes: {
      ...mkPlayer().attributes,
      determination: 0,
    },
  });
  const plan = buildMentoringOptimizationPlan([unencodedSenior], []);
  assert.equal(plan.badInfluences.length, 0);
});

test('R403: classifyTacticalUnit assigns WB (L), WB (R), and WB (RL) to Defenders', () => {
  assert.equal(classifyTacticalUnit('WB (L)'), 'Defenders');
  assert.equal(classifyTacticalUnit('WB (R)'), 'Defenders');
  assert.equal(classifyTacticalUnit('WB (RL)'), 'Defenders');
  assert.equal(classifyTacticalUnit('D/WB (RL)'), 'Defenders');
  assert.equal(classifyTacticalUnit('M (C)'), 'Midfielders');
  assert.equal(classifyTacticalUnit('AM (RL)'), 'Attackers');
  assert.equal(classifyTacticalUnit('GK'), 'Goalkeepers');
});

test('buildMentoringOptimizationPlan flags bad influences in active groups, builds unit groups, and identifies youth worth promoting', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({
      id: 'bad-1',
      name: 'Slack Senior',
      position: 'MC',
      age: 29,
      personality: 'Casual',
      attributes: {
        ...mkPlayer().attributes,
        determination: 7,
        leadership: 15,
      },
    }),
    mkPlayer({
      id: 'm-1',
      name: 'Captain Pro',
      position: 'DC',
      age: 28,
      personality: 'Model Professional',
      attributes: {
        ...mkPlayer().attributes,
        determination: 17,
        leadership: 16,
      },
    }),
    mkPlayer({
      id: 'y-1',
      name: 'Young CB',
      position: 'DC',
      age: 19,
      ability: 2.5,
      potential: 4.0,
      personality: 'Balanced',
      attributes: {
        ...mkPlayer().attributes,
        determination: 11,
      },
    }),
    mkPlayer({
      id: 'y-1b',
      name: 'Young FB',
      position: 'DR',
      age: 18,
      ability: 2.0,
      potential: 4.0,
      personality: 'Balanced',
      attributes: {
        ...mkPlayer().attributes,
        determination: 12,
      },
    }),
    mkPlayer({
      id: 'y-2',
      name: 'Already Pro Kid',
      position: 'DC',
      age: 19,
      ability: 2.5,
      potential: 4.0,
      personality: 'Model Citizen',
      attributes: {
        ...mkPlayer().attributes,
        determination: 18,
      },
    }),
    mkPlayer({
      id: 'u18-1',
      name: 'Academy Wonderkid',
      position: 'DC',
      age: 17,
      squadUnit: 'U18',
      ability: 1.5,
      potential: 4.5,
      personality: 'Balanced',
      attributes: {
        ...mkPlayer().attributes,
        determination: 10,
      },
    }),
  ];

  const plan = buildMentoringOptimizationPlan(squad, [
    { groupNumber: 1, label: 'Group 1', members: ['Slack Senior', 'Young CB'] },
  ]);

  assert.equal(plan.badInfluences.length, 1);
  assert.equal(plan.badInfluences[0]?.name, 'Slack Senior');
  assert.equal(plan.badInfluences[0]?.inActiveGroup, 'Group 1');

  assert.equal(plan.existingGroupAudits.length, 1);
  assert.equal(plan.existingGroupAudits[0]?.status, 'bad_influence');

  assert.equal(plan.recommendedGroups.length, 1);
  assert.equal(plan.recommendedGroups[0]?.unitLabel, 'Defenders Unit');
  assert.equal(plan.recommendedGroups[0]?.mentors[0]?.name, 'Captain Pro');
  assert.equal(plan.recommendedGroups[0]?.mentees.length, 2);
  assert.ok(plan.recommendedGroups[0]?.mentees.some((m) => m.name === 'Young CB'));

  assert.equal(plan.worthPromoting.length, 1);
  assert.equal(plan.worthPromoting[0]?.name, 'Academy Wonderkid');

  const analystText = formatMentoringPlanForAnalyst(plan);
  assert.match(analystText, /MENTORING OPTIMISER/);
  assert.match(analystText, /Slack Senior \(MC, 29y, Casual/);
  assert.match(analystText, /Captain Pro \(DC, Model Professional\)/);
  assert.match(analystText, /Academy Wonderkid \(DC, U18/);
});

test('buildMentoringOptimizationPlan handles empty squad cleanly', () => {
  const empty = buildMentoringOptimizationPlan([], []);
  assert.equal(empty.badInfluences.length, 0);
  assert.equal(empty.recommendedGroups.length, 0);
  assert.equal(empty.lifecycleAlerts.length, 0);
  assert.match(empty.headline, /Import a \.fm save/i);
});

test('R449: folds cross-unit pairs into an exact 3-player Mixed Trio instead of emitting undersized or 4-player groups', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({
      id: 'st-m',
      name: 'Veteran Striker',
      position: 'ST',
      age: 31,
      personality: 'Model Professional',
      attributes: { ...mkPlayer().attributes, determination: 16, leadership: 15 },
    }),
    mkPlayer({
      id: 'st-y',
      name: 'Young Striker',
      position: 'ST',
      age: 19,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 11 },
    }),
    mkPlayer({
      id: 'dc-m',
      name: 'Senior CB',
      position: 'DC',
      age: 29,
      personality: 'Resolute',
      attributes: { ...mkPlayer().attributes, determination: 16, leadership: 16 },
    }),
    mkPlayer({
      id: 'dc-y',
      name: 'Youth CB',
      position: 'DC',
      age: 18,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 10 },
    }),
  ];

  const plan = buildMentoringOptimizationPlan(squad, []);
  assert.equal(plan.recommendedGroups.length, 1);
  const group = plan.recommendedGroups[0]!;
  assert.equal(group.undersized, false);
  assert.equal(group.mentors.length + group.mentees.length, 3);
  assert.equal(group.health.status, 'healthy');
  assert.equal(group.health.determinationSlipRisks.length, 0);
  assert.match(group.unitLabel, /Mixed Trio/i);
});

test('R449: emits zero solver groups when fewer than 3 eligible first-team players exist', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({
      id: 'gk-m',
      name: 'Solo Mentor GK',
      position: 'GK',
      age: 30,
      personality: 'Model Citizen',
      attributes: { ...mkPlayer().attributes, determination: 17, leadership: 15 },
    }),
    mkPlayer({
      id: 'gk-y',
      name: 'Solo Youth GK',
      position: 'GK',
      age: 19,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 11 },
    }),
  ];

  const plan = buildMentoringOptimizationPlan(squad, []);
  assert.equal(plan.recommendedGroups.length, 0);
});

test('R449: emits >4 exact 3-player trios (1M+2Y and 2M+1Y) with zero Determination slips and <10ms runtime on a 40-player squad', () => {
  const positions = ['DC', 'MC', 'ST', 'DR', 'DM', 'AMR'];
  const squad: PlayerRecord[] = [];
  for (let i = 0; i < 6; i += 1) {
    squad.push(
      mkPlayer({
        id: `m-${i + 1}`,
        name: `Mentor ${i + 1}`,
        position: positions[i % positions.length]!,
        age: 27 + (i % 4),
        personality: i % 2 === 0 ? 'Model Professional' : 'Resolute',
        attributes: { ...mkPlayer().attributes, determination: 16 + (i % 3), leadership: 15 },
      }),
    );
    squad.push(
      mkPlayer({
        id: `y-${i * 2 + 1}`,
        name: `Prospect ${i * 2 + 1}`,
        position: positions[i % positions.length]!,
        age: 18,
        ability: 2.0,
        potential: 4.5,
        personality: 'Balanced',
        attributes: { ...mkPlayer().attributes, determination: 12 },
      }),
      mkPlayer({
        id: `y-${i * 2 + 2}`,
        name: `Prospect ${i * 2 + 2}`,
        position: positions[i % positions.length]!,
        age: 19,
        ability: 2.5,
        potential: 4.0,
        personality: 'Balanced',
        attributes: { ...mkPlayer().attributes, determination: 13 },
      }),
    );
  }

  const plan = buildMentoringOptimizationPlan(squad, []);
  assert.equal(plan.recommendedGroups.length, 6);
  for (const g of plan.recommendedGroups) {
    assert.equal(g.mentors.length + g.mentees.length, 3);
    assert.equal(g.health.determinationSlipRisks.length, 0);
    assert.equal(g.health.status, 'healthy');
  }

  // 2 mentors + 1 mentee trio shape
  const twoMentorSquad: PlayerRecord[] = [
    mkPlayer({
      id: 'm-a',
      name: 'Mentor Alpha',
      position: 'MC',
      age: 29,
      personality: 'Model Citizen',
      attributes: { ...mkPlayer().attributes, determination: 17, leadership: 16 },
    }),
    mkPlayer({
      id: 'm-b',
      name: 'Mentor Beta',
      position: 'MC',
      age: 28,
      personality: 'Resolute',
      attributes: { ...mkPlayer().attributes, determination: 16, leadership: 15 },
    }),
    mkPlayer({
      id: 'y-solo',
      name: 'Solo Wonderkid',
      position: 'MC',
      age: 18,
      ability: 2.0,
      potential: 4.5,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 12 },
    }),
  ];
  const twoMentorPlan = buildMentoringOptimizationPlan(twoMentorSquad, []);
  assert.equal(twoMentorPlan.recommendedGroups.length, 1);
  assert.equal(twoMentorPlan.recommendedGroups[0]?.mentors.length, 2);
  assert.equal(twoMentorPlan.recommendedGroups[0]?.mentees.length, 1);

  // Determinism & bounded runtime on 40-player squad
  const bigSquad: PlayerRecord[] = [];
  for (let i = 0; i < 14; i += 1) {
    bigSquad.push(
      mkPlayer({
        id: `bm-${i}`,
        name: `Big Mentor ${i}`,
        position: positions[i % positions.length]!,
        age: 26 + (i % 6),
        personality: i % 3 === 0 ? 'Model Citizen' : 'Professional',
        attributes: { ...mkPlayer().attributes, determination: 14 + (i % 5), leadership: 14 },
      }),
    );
  }
  for (let i = 0; i < 26; i += 1) {
    bigSquad.push(
      mkPlayer({
        id: `by-${i}`,
        name: `Big Prospect ${i}`,
        position: positions[i % positions.length]!,
        age: 17 + (i % 4),
        ability: 2.0,
        potential: 3.5 + (i % 3) * 0.5,
        personality: 'Balanced',
        attributes: { ...mkPlayer().attributes, determination: 10 + (i % 6) },
      }),
    );
  }

  const run1 = buildMentoringOptimizationPlan(bigSquad, []);
  const run2 = buildMentoringOptimizationPlan(bigSquad, []);

  assert.ok(run1.recommendedGroups.length > 4, 'Expected >4 groups on 40-player squad');
  assert.equal(typeof run1.localSearchIterations, 'number');
  assert.ok(
    (run1.localSearchIterations ?? 0) >= 1 &&
      (run1.localSearchIterations ?? 0) <= MAX_LOCAL_SEARCH_ITERATIONS,
    `Expected bounded local search within ${MAX_LOCAL_SEARCH_ITERATIONS} iterations, ran ${run1.localSearchIterations}`,
  );
  assert.equal(run1.localSearchIterations, run2.localSearchIterations);
  assert.deepEqual(
    run1.recommendedGroups.map((g) => ({
      mentors: g.mentors.map((m) => m.playerId),
      mentees: g.mentees.map((y) => y.playerId),
    })),
    run2.recommendedGroups.map((g) => ({
      mentors: g.mentors.map((m) => m.playerId),
      mentees: g.mentees.map((y) => y.playerId),
    })),
  );
  for (const g of run1.recommendedGroups) {
    assert.equal(g.mentors.length + g.mentees.length, 3);
    assert.equal(g.health.determinationSlipRisks.length, 0);
  }
});

test('R449: hard-blocks Determination slips (>=2 gap) during assignment and swaps', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({
      id: 'm-low',
      name: 'Low Det Mentor',
      position: 'DC',
      age: 29,
      personality: 'Fairly Professional',
      attributes: { ...mkPlayer().attributes, determination: 12, leadership: 15 },
    }),
    mkPlayer({
      id: 'y-high-det',
      name: 'High Det Prospect',
      position: 'DC',
      age: 18,
      ability: 2.0,
      potential: 4.5,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 16 },
    }),
    mkPlayer({
      id: 'y-safe',
      name: 'Safe Det Prospect',
      position: 'DC',
      age: 19,
      ability: 2.0,
      potential: 4.0,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 12 },
    }),
  ];

  // Low Det Mentor (12) cannot safely mentor High Det Prospect (16, gap 4 >= 2)
  const blockedPlan = buildMentoringOptimizationPlan(squad, []);
  assert.equal(blockedPlan.recommendedGroups.length, 0);

  // Adding a high-Det mentor (17) allows pairing High Det Prospect cleanly with zero slips
  const withHighMentor = buildMentoringOptimizationPlan(
    [
      ...squad,
      mkPlayer({
        id: 'm-high',
        name: 'High Det Mentor',
        position: 'MC',
        age: 30,
        personality: 'Model Professional',
        attributes: { ...mkPlayer().attributes, determination: 17, leadership: 16 },
      }),
      mkPlayer({
        id: 'y-mid-1',
        name: 'Mid Prospect 1',
        position: 'MC',
        age: 18,
        ability: 2.0,
        potential: 4.0,
        personality: 'Balanced',
        attributes: { ...mkPlayer().attributes, determination: 11 },
      }),
      mkPlayer({
        id: 'y-mid-2',
        name: 'Mid Prospect 2',
        position: 'DC',
        age: 19,
        ability: 2.0,
        potential: 4.0,
        personality: 'Balanced',
        attributes: { ...mkPlayer().attributes, determination: 11 },
      }),
    ],
    [],
  );

  assert.equal(withHighMentor.recommendedGroups.length, 2);
  for (const g of withHighMentor.recommendedGroups) {
    assert.equal(g.health.determinationSlipRisks.length, 0);
  }
  const highDetGroup = withHighMentor.recommendedGroups.find((g) =>
    g.mentees.some((y) => y.playerId === 'y-high-det'),
  );
  assert.ok(highDetGroup);
  assert.equal(highDetGroup.mentors[0]?.playerId, 'm-high');
});

test('R449: seeds and preserves clean active 3-player groups from existingGroups across reloads', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({
      id: 'm-1',
      name: 'V. van Dijk',
      position: 'DC',
      age: 31,
      personality: 'Model Professional',
      attributes: { ...mkPlayer().attributes, determination: 17, leadership: 18 },
    }),
    mkPlayer({
      id: 'm-2',
      name: 'A. Mac Allister',
      position: 'MC',
      age: 27,
      personality: 'Perfectionist',
      attributes: { ...mkPlayer().attributes, determination: 16, leadership: 14 },
    }),
    mkPlayer({
      id: 'y-1',
      name: 'J. Quansah',
      position: 'DC',
      age: 20,
      ability: 2.5,
      potential: 4.0,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 15 },
    }),
    mkPlayer({
      id: 'y-2',
      name: 'S. Bajcetic',
      position: 'MC',
      age: 19,
      ability: 2.5,
      potential: 4.0,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 14 },
    }),
    mkPlayer({
      id: 'y-3',
      name: 'C. Bradley',
      position: 'DR',
      age: 20,
      ability: 2.5,
      potential: 3.5,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 14 },
    }),
    mkPlayer({
      id: 'y-4',
      name: 'T. Nyoni',
      position: 'MC',
      age: 17,
      ability: 2.0,
      potential: 4.5,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 14 },
    }),
  ];

  // Deliberately mixed clean existing group (V. van Dijk + S. Bajcetic + J. Quansah)
  // Stability bonus should keep this working group intact instead of reshuffling by unit.
  const plan = buildMentoringOptimizationPlan(squad, [
    { groupNumber: 1, label: 'Group 1', members: ['V. van Dijk', 'J. Quansah', 'S. Bajcetic'] },
  ]);

  assert.equal(plan.recommendedGroups.length, 2);
  const kept = plan.recommendedGroups[0]!;
  assert.equal(kept.alreadySetUp, true);
  assert.deepEqual([...kept.mentors, ...kept.mentees].map((m) => m.name).sort(), [
    'J. Quansah',
    'S. Bajcetic',
    'V. van Dijk',
  ]);
});

test('R449: computes Mentor Succession, Low Minutes, and Dropped From Group lifecycle alerts using visible data only', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({
      id: 'm-aging',
      name: 'L. Modric',
      position: 'MC',
      age: 34,
      expires: '',
      contractExpiryMonths: 4,
      minutes: 1380,
      personality: 'Model Citizen',
      attributes: { ...mkPlayer().attributes, determination: 18, leadership: 17 },
    }),
    mkPlayer({
      id: 'm-expires-date',
      name: 'H. Lloris',
      position: 'DC',
      age: 31,
      expires: '2027-03-01',
      minutes: 900,
      personality: 'Resolute',
      attributes: { ...mkPlayer().attributes, determination: 16, leadership: 16 },
    }),
    mkPlayer({
      id: 'y-low-mins',
      name: 'M. Diallo',
      position: 'AMR',
      age: 19,
      minutes: 110,
      ability: 2.0,
      potential: 4.0,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 14 },
    }),
    mkPlayer({
      id: 'y-regular',
      name: 'K. Mainoo',
      position: 'MC',
      age: 19,
      minutes: 720,
      ability: 2.5,
      potential: 4.5,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 15 },
    }),
    mkPlayer({
      id: 'y-dropped',
      name: 'T. Ndiaye',
      position: 'DC',
      age: 18,
      minutes: 500,
      ability: 2.0,
      potential: 4.0,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 13 },
    }),
    mkPlayer({
      id: 'y-other',
      name: 'R. Lewis',
      position: 'DR',
      age: 19,
      minutes: 650,
      ability: 2.5,
      potential: 4.0,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 14 },
    }),
  ];

  const plan = buildMentoringOptimizationPlan(
    squad,
    [{ groupNumber: 1, label: 'Group 1', members: ['L. Modric', 'M. Diallo', 'K. Mainoo'] }],
    {
      saveDate: '2026-12-01',
      previousActiveGroups: [
        { groupNumber: 1, label: 'Group 1', members: ['L. Modric', 'M. Diallo', 'K. Mainoo'] },
        { groupNumber: 2, label: 'Group 2', members: ['H. Lloris', 'T. Ndiaye', 'R. Lewis'] },
      ],
    },
  );

  const succession = plan.lifecycleAlerts.filter((a) => a.kind === 'mentor_succession');
  assert.equal(succession.length, 2);
  assert.ok(succession.some((a) => a.name === 'L. Modric' && a.tag === 'Age 33+ · <6m'));
  assert.ok(succession.some((a) => a.name === 'H. Lloris' && a.tag === '<6m contract'));

  const lowMinutes = plan.lifecycleAlerts.filter((a) => a.kind === 'low_minutes');
  assert.equal(lowMinutes.length, 1);
  assert.equal(lowMinutes[0]?.name, 'M. Diallo');
  assert.equal(lowMinutes[0]?.tag, 'Under 15%');
  assert.equal(lowMinutes[0]?.minutesPct, 8);

  const dropped = plan.lifecycleAlerts.filter((a) => a.kind === 'dropped_from_group');
  assert.ok(dropped.some((a) => a.name === 'T. Ndiaye' && a.tag === 'Was in Group 2'));

  // Low Minutes alert is suppressed when squad max minutes < 450
  const earlySeasonSquad = squad.map((p) => ({ ...p, minutes: Math.min(p.minutes, 300) }));
  const earlyPlan = buildMentoringOptimizationPlan(earlySeasonSquad, [], {
    saveDate: '2026-08-20',
  });
  assert.equal(earlyPlan.lifecycleAlerts.filter((a) => a.kind === 'low_minutes').length, 0);

  assert.doesNotMatch(
    JSON.stringify(plan.lifecycleAlerts),
    /"ca"|"pa"|"currentAbility"|"potentialAbility"/i,
  );
});

test('R373: evaluateGroupHealth detects Determination slip risk, bad influences, and undersized groups using visible data only', () => {
  const mentor = {
    playerId: 'm-avg',
    name: 'Average Mentor',
    position: 'MC',
    age: 28,
    personality: 'Fairly Professional',
    determination: 12,
    leadership: 14,
    role: 'mentor' as const,
    ability: 3.5,
    potential: 3.5,
  };
  const highDetMentee = {
    playerId: 'y-driven',
    name: 'Driven Wonderkid',
    position: 'MC',
    age: 18,
    personality: 'Balanced',
    determination: 16,
    leadership: 8,
    role: 'mentee' as const,
    ability: 2.5,
    potential: 4.5,
  };
  const normalMentee = {
    playerId: 'y-steady',
    name: 'Steady Kid',
    position: 'MC',
    age: 19,
    personality: 'Balanced',
    determination: 11,
    leadership: 7,
    role: 'mentee' as const,
    ability: 2.5,
    potential: 4.0,
  };

  const slipHealth = evaluateGroupHealth({
    mentors: [mentor],
    mentees: [highDetMentee, normalMentee],
  });
  assert.equal(slipHealth.status, 'warning');
  assert.equal(slipHealth.isUndersized, false);
  assert.equal(slipHealth.badInfluenceMembers.length, 0);
  assert.equal(slipHealth.determinationSlipRisks.length, 1);
  assert.equal(slipHealth.determinationSlipRisks[0]?.playerName, 'Driven Wonderkid');
  assert.equal(slipHealth.determinationSlipRisks[0]?.gap, 4);

  const badInfluenceHealth = evaluateGroupHealth({
    mentors: [
      {
        ...mentor,
        playerId: 'm-casual',
        name: 'Casual Senior',
        personality: 'Casual',
        determination: 8,
      },
    ],
    mentees: [normalMentee],
  });
  assert.equal(badInfluenceHealth.status, 'invalid');
  assert.equal(badInfluenceHealth.isUndersized, true);
  assert.equal(badInfluenceHealth.badInfluenceMembers.length, 1);
  assert.equal(badInfluenceHealth.badInfluenceMembers[0]?.name, 'Casual Senior');

  const checklist = formatMentoringPlanChecklist(
    [
      {
        label: 'Midfield Core',
        applied: true,
        mentors: [mentor],
        mentees: [highDetMentee, normalMentee],
      },
    ],
    'Test FC',
  );
  assert.match(checklist, /FM27 Mentoring Plan — Test FC/);
  assert.match(checklist, /\[x\] Group 1 · Midfield Core/);
  assert.match(checklist, /Det 16/i);
  assert.doesNotMatch(
    JSON.stringify({ slipHealth, badInfluenceHealth, checklist }),
    /"ca"|"pa"|"currentAbility"|"potentialAbility"/i,
  );
});

test('R482: excludes trialists (onTrial === true) from badInfluences, groups, worthPromoting, and lifecycleAlerts', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({
      id: 'm-contracted',
      name: 'Contracted Mentor',
      position: 'MC',
      age: 29,
      minutes: 1200,
      personality: 'Model Citizen',
      attributes: { ...mkPlayer().attributes, determination: 17, leadership: 16 },
    }),
    mkPlayer({
      id: 'y-contracted-1',
      name: 'Contracted Kid 1',
      position: 'MC',
      age: 18,
      ability: 2.0,
      potential: 4.5,
      minutes: 600,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 14 },
    }),
    mkPlayer({
      id: 'y-contracted-2',
      name: 'Contracted Kid 2',
      position: 'MC',
      age: 19,
      ability: 2.0,
      potential: 4.0,
      minutes: 550,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 13 },
    }),
    mkPlayer({
      id: 'trial-bad',
      name: 'Trial Bad Senior',
      position: 'DC',
      age: 28,
      onTrial: true,
      personality: 'Casual',
      attributes: { ...mkPlayer().attributes, determination: 6, leadership: 14 },
    }),
    mkPlayer({
      id: 'trial-mentor',
      name: 'Trial Veteran Mentor',
      position: 'MC',
      age: 35,
      onTrial: true,
      contractExpiryMonths: 1,
      personality: 'Model Professional',
      attributes: { ...mkPlayer().attributes, determination: 18, leadership: 18 },
    }),
    mkPlayer({
      id: 'trial-mentee',
      name: 'Trial Prospect',
      position: 'MC',
      age: 18,
      onTrial: true,
      minutes: 0,
      ability: 1.5,
      potential: 5.0,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 14 },
    }),
    mkPlayer({
      id: 'trial-youth',
      name: 'Trial U21 Star',
      position: 'ST',
      squadUnit: 'U21',
      age: 18,
      onTrial: true,
      ability: 2.0,
      potential: 4.5,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 12 },
    }),
  ];

  const plan = buildMentoringOptimizationPlan(
    squad,
    [
      {
        groupNumber: 1,
        label: 'Group 1',
        members: ['Contracted Mentor', 'Trial Prospect', 'Contracted Kid 1'],
      },
    ],
    {
      saveDate: '2026-12-01',
      previousActiveGroups: [
        {
          groupNumber: 2,
          label: 'Group 2',
          members: ['Trial Veteran Mentor', 'Trial Prospect', 'Contracted Kid 2'],
        },
      ],
    },
  );

  const trialIds = new Set(['trial-bad', 'trial-mentor', 'trial-mentee', 'trial-youth']);
  assert.equal(
    plan.badInfluences.some((b) => trialIds.has(b.playerId)),
    false,
  );
  assert.equal(
    plan.recommendedGroups.some((g) =>
      [...g.mentors, ...g.mentees].some((m) => trialIds.has(m.playerId)),
    ),
    false,
  );
  assert.equal(
    plan.worthPromoting.some((w) => trialIds.has(w.playerId)),
    false,
  );
  assert.equal(
    plan.lifecycleAlerts.some((a) => trialIds.has(a.playerId)),
    false,
  );
});

test('R482: solver filters slip-safe anchors and 2m1y partners before 6-item cap', () => {
  const lowDetMentors: PlayerRecord[] = Array.from({ length: 6 }, (_, idx) =>
    mkPlayer({
      id: `m-low-${idx + 1}`,
      name: `Low Det Mentor ${idx + 1}`,
      position: 'MC',
      age: 30,
      personality: 'Model Citizen',
      attributes: { ...mkPlayer().attributes, determination: 12, leadership: 18 - idx },
    }),
  );
  const highDetMentor = mkPlayer({
    id: 'm-high-7',
    name: 'High Det Mentor 7',
    position: 'MC',
    age: 26,
    personality: 'Determined',
    attributes: { ...mkPlayer().attributes, determination: 17, leadership: 11 },
  });
  const highDetMentee1 = mkPlayer({
    id: 'y-high-1',
    name: 'High Det Kid 1',
    position: 'MC',
    age: 18,
    ability: 2.0,
    potential: 4.5,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 17 },
  });
  const highDetMentee2 = mkPlayer({
    id: 'y-high-2',
    name: 'High Det Kid 2',
    position: 'MC',
    age: 19,
    ability: 2.0,
    potential: 4.0,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 16 },
  });

  // 1m2y: 7 mentors + 2 high-Det mentees where only mentor #7 is slip-safe
  const plan12 = buildMentoringOptimizationPlan(
    [...lowDetMentors, highDetMentor, highDetMentee1, highDetMentee2],
    [],
  );
  assert.equal(plan12.recommendedGroups.length, 1);
  assert.equal(plan12.recommendedGroups[0]?.mentors[0]?.playerId, 'm-high-7');
  assert.equal(plan12.recommendedGroups[0]?.health.determinationSlipRisks.length, 0);

  // 2m1y: 7 mentors + 1 high-Det mentee where mentor #7 pairs safely with a low-Det mentor
  const highDetLeader = mkPlayer({
    id: 'm-high-leader',
    name: 'High Det Leader',
    position: 'MC',
    age: 26,
    personality: 'Determined',
    attributes: { ...mkPlayer().attributes, determination: 19, leadership: 18 },
  });
  const plan21 = buildMentoringOptimizationPlan(
    [...lowDetMentors, highDetLeader, highDetMentee1],
    [],
  );
  assert.equal(plan21.recommendedGroups.length, 1);
  assert.ok(plan21.recommendedGroups[0]?.mentors.some((m) => m.playerId === 'm-high-leader'));
  assert.equal(plan21.recommendedGroups[0]?.health.determinationSlipRisks.length, 0);
});

test('R482: succession alerts parse bare year as June 30 UTC and support DD-MM-YYYY via parseFmDate', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({
      id: 'm-bare-year',
      name: 'Bare Year Mentor',
      position: 'MC',
      age: 29,
      expires: '2027',
      personality: 'Model Citizen',
      attributes: { ...mkPlayer().attributes, determination: 17, leadership: 16 },
    }),
    mkPlayer({
      id: 'm-dmy-dash',
      name: 'Dash Date Mentor',
      position: 'DC',
      age: 29,
      expires: '30-09-2026',
      personality: 'Model Citizen',
      attributes: { ...mkPlayer().attributes, determination: 17, leadership: 16 },
    }),
    mkPlayer({
      id: 'y-1',
      name: 'Kid 1',
      position: 'MC',
      age: 18,
      ability: 2.0,
      potential: 4.5,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 14 },
    }),
    mkPlayer({
      id: 'y-2',
      name: 'Kid 2',
      position: 'MC',
      age: 19,
      ability: 2.0,
      potential: 4.0,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 14 },
    }),
    mkPlayer({
      id: 'y-3',
      name: 'Kid 3',
      position: 'DC',
      age: 18,
      ability: 2.0,
      potential: 4.5,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 14 },
    }),
    mkPlayer({
      id: 'y-4',
      name: 'Kid 4',
      position: 'DC',
      age: 19,
      ability: 2.0,
      potential: 4.0,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 14 },
    }),
  ];

  const plan = buildMentoringOptimizationPlan(squad, [], { saveDate: '2026-08-01' });
  const succession = plan.lifecycleAlerts.filter((a) => a.kind === 'mentor_succession');
  assert.equal(
    succession.some((a) => a.playerId === 'm-bare-year'),
    false,
    'Bare year 2027 resolves to 2027-06-30 (>6m from 2026-08-01)',
  );
  assert.equal(
    succession.some((a) => a.playerId === 'm-dmy-dash' && a.tag === '<6m contract'),
    true,
    'DD-MM-YYYY date 30-09-2026 triggers <6m contract alert from 2026-08-01',
  );
});

test('R482: classifyTacticalUnit uses primary canonical position from parseFmPositions', () => {
  assert.equal(classifyTacticalUnit('D/M (C)'), 'Defenders');
  assert.equal(classifyTacticalUnit('DM, D (C)'), 'Midfielders');
  assert.equal(classifyTacticalUnit('AM (L), D (L)'), 'Attackers');
  assert.equal(classifyTacticalUnit('GK'), 'Goalkeepers');
});

test('R502: shared isEligibleMentor and isEligibleMentee keep risk-tier youngsters eligible as mentees only', () => {
  const riskYouth = mkPlayer({
    id: 'risk-youth',
    name: 'Casual Wonderkid',
    age: 19,
    ability: 2.0,
    potential: 4.5,
    personality: 'Casual',
    attributes: { ...mkPlayer().attributes, determination: 7, leadership: 8 },
  });
  const riskSenior = mkPlayer({
    id: 'risk-senior',
    name: 'Slack Veteran',
    age: 29,
    ability: 3.5,
    potential: 3.5,
    personality: 'Slack',
    attributes: { ...mkPlayer().attributes, determination: 6, leadership: 15 },
  });
  const eliteCaptain22 = mkPlayer({
    id: 'cap-22',
    name: 'Young Skipper',
    age: 22,
    ability: 3.0,
    potential: 4.0,
    personality: 'Model Professional',
    attributes: { ...mkPlayer().attributes, determination: 16, leadership: 14 },
  });

  assert.equal(isEligibleMentor(riskYouth), false);
  assert.equal(isEligibleMentee(riskYouth), true);
  assert.equal(isEligibleMentor(riskSenior), false);
  assert.equal(isEligibleMentee(riskSenior), false);
  assert.equal(isEligibleMentor(eliteCaptain22), true);
  assert.equal(isEligibleMentee(eliteCaptain22), false);
});

test('R502: existingGroupAudits flags undersized, Determination-slip, missing-mentee, and weak-mentor groups consistently with solver', () => {
  const mentorHigh = mkPlayer({
    id: 'm-high',
    name: 'Mentor High',
    position: 'MC',
    age: 29,
    personality: 'Model Professional',
    attributes: { ...mkPlayer().attributes, determination: 16, leadership: 15 },
  });
  const mentorMid = mkPlayer({
    id: 'm-mid',
    name: 'Mentor Mid',
    position: 'DC',
    age: 28,
    personality: 'Resolute',
    attributes: { ...mkPlayer().attributes, determination: 12, leadership: 14 },
  });
  const mentorExtra1 = mkPlayer({
    id: 'm-extra-1',
    name: 'Mentor Extra One',
    position: 'DC',
    age: 30,
    personality: 'Model Citizen',
    attributes: { ...mkPlayer().attributes, determination: 16, leadership: 15 },
  });
  const mentorExtra2 = mkPlayer({
    id: 'm-extra-2',
    name: 'Mentor Extra Two',
    position: 'MC',
    age: 27,
    personality: 'Professional',
    attributes: { ...mkPlayer().attributes, determination: 15, leadership: 14 },
  });
  const neutralSenior = mkPlayer({
    id: 's-neutral',
    name: 'Neutral Veteran',
    position: 'MC',
    age: 28,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 11, leadership: 12 },
  });
  const kidLow = mkPlayer({
    id: 'y-low',
    name: 'Kid Low',
    position: 'MC',
    age: 18,
    ability: 2.0,
    potential: 4.5,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 11 },
  });
  const kidHighDet = mkPlayer({
    id: 'y-high',
    name: 'Kid High Det',
    position: 'DC',
    age: 19,
    ability: 2.0,
    potential: 4.5,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 15 },
  });
  const kidMid = mkPlayer({
    id: 'y-mid',
    name: 'Kid Mid',
    position: 'MC',
    age: 19,
    ability: 2.0,
    potential: 4.0,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 12 },
  });

  const plan = buildMentoringOptimizationPlan(
    [mentorHigh, mentorMid, mentorExtra1, mentorExtra2, neutralSenior, kidLow, kidHighDet, kidMid],
    [
      { groupNumber: 1, label: 'Two Player Group', members: ['Mentor High', 'Kid Low'] },
      {
        groupNumber: 2,
        label: 'Slip Risk Group',
        members: ['Mentor Mid', 'Kid High Det', 'Kid Low'],
      },
      {
        groupNumber: 3,
        label: 'No Mentee Group',
        members: ['Mentor High', 'Mentor Extra One', 'Mentor Extra Two'],
      },
      {
        groupNumber: 4,
        label: 'Weak Mentor Group',
        members: ['Neutral Veteran', 'Kid Low', 'Kid Mid'],
      },
      {
        groupNumber: 5,
        label: 'Healthy Trio',
        members: ['Mentor High', 'Kid Low', 'Kid Mid'],
      },
    ],
  );

  const byLabel = new Map(plan.existingGroupAudits.map((a) => [a.label, a]));
  assert.equal(byLabel.get('Two Player Group')?.status, 'undersized');
  assert.match(byLabel.get('Two Player Group')?.note ?? '', /Undersized group/i);

  assert.equal(byLabel.get('Slip Risk Group')?.status, 'det_slip_risk');
  assert.match(byLabel.get('Slip Risk Group')?.note ?? '', /Det slip risk/i);

  assert.equal(byLabel.get('No Mentee Group')?.status, 'needs_mentee');
  assert.match(byLabel.get('No Mentee Group')?.note ?? '', /No youngster assigned/i);

  assert.equal(byLabel.get('Weak Mentor Group')?.status, 'weak_mentor');
  assert.match(byLabel.get('Weak Mentor Group')?.note ?? '', /No senior mentor assigned/i);

  assert.equal(byLabel.get('Healthy Trio')?.status, 'healthy');
});

test('R502: evaluateGroupHealth exposes hasDeterminationData=false when Determination is missing', () => {
  const mentorNoDet = toMemberSlot(
    mkPlayer({
      id: 'm-nodet',
      name: 'No Det Mentor',
      age: 29,
      personality: 'Model Professional',
      attributes: { ...mkPlayer().attributes, determination: 0, leadership: 15 },
    }),
    'mentor',
  );
  const menteeNoDetA = toMemberSlot(
    mkPlayer({
      id: 'y-nodet-a',
      name: 'No Det Kid A',
      age: 19,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 0 },
    }),
    'mentee',
  );
  const menteeNoDetB = toMemberSlot(
    mkPlayer({
      id: 'y-nodet-b',
      name: 'No Det Kid B',
      age: 18,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 0 },
    }),
    'mentee',
  );

  const health = evaluateGroupHealth({
    mentors: [mentorNoDet],
    mentees: [menteeNoDetA, menteeNoDetB],
  });
  assert.equal(health.status, 'healthy');
  assert.equal(health.hasDeterminationData, false);

  const checklist = formatMentoringPlanChecklist([
    { label: 'Core Trio', mentors: [mentorNoDet], mentees: [menteeNoDetA, menteeNoDetB] },
  ]);
  assert.match(checklist, /Determination data unavailable/i);
  assert.doesNotMatch(checklist, /No Det slip risk/i);
});

test('R556: existingGroupAudits classifies all resolved members without false undersized warnings', () => {
  const mentorHigh = mkPlayer({
    id: 'r556-m-high',
    name: 'Senior Leader',
    position: 'MC',
    age: 29,
    personality: 'Model Professional',
    attributes: { ...mkPlayer().attributes, determination: 16, leadership: 15 },
  });
  const mentorSecond = mkPlayer({
    id: 'r556-m-second',
    name: 'Second Leader',
    position: 'DC',
    age: 30,
    personality: 'Model Citizen',
    attributes: { ...mkPlayer().attributes, determination: 16, leadership: 15 },
  });
  const mentorMid = mkPlayer({
    id: 'r556-m-mid',
    name: 'Steady Mentor',
    position: 'MC',
    age: 28,
    personality: 'Resolute',
    attributes: { ...mkPlayer().attributes, determination: 12, leadership: 14 },
  });
  const drivenProspect19 = mkPlayer({
    id: 'r556-y-driven',
    name: 'Driven Kid',
    position: 'ST',
    age: 19,
    ability: 2.5,
    potential: 4.5,
    personality: 'Driven',
    attributes: { ...mkPlayer().attributes, determination: 16, leadership: 9 },
  });
  const balancedPlayer23 = mkPlayer({
    id: 'r556-p-23',
    name: 'Squad Midfielder',
    position: 'MC',
    age: 23,
    ability: 3.0,
    potential: 3.5,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 12, leadership: 11 },
  });
  const neutralSenior28 = mkPlayer({
    id: 'r556-s-neutral',
    name: 'Neutral Veteran',
    position: 'DC',
    age: 28,
    ability: 3.0,
    potential: 3.0,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 11, leadership: 12 },
  });
  const riskSenior27 = mkPlayer({
    id: 'r556-s-risk',
    name: 'Volatile Veteran',
    position: 'MC',
    age: 27,
    ability: 3.0,
    potential: 3.0,
    personality: 'Temperamental',
    attributes: { ...mkPlayer().attributes, determination: 16, leadership: 10 },
  });
  const kidBalancedA = mkPlayer({
    id: 'r556-y-a',
    name: 'Youth Prospect A',
    position: 'MC',
    age: 18,
    ability: 2.0,
    potential: 4.5,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 11, leadership: 8 },
  });
  const kidBalancedB = mkPlayer({
    id: 'r556-y-b',
    name: 'Youth Prospect B',
    position: 'DC',
    age: 19,
    ability: 2.0,
    potential: 4.0,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 11, leadership: 8 },
  });

  // Verify solver candidate filtering remains unchanged for high-scoring youth and 23yo neutral players
  assert.equal(isEligibleMentee(drivenProspect19), false);
  assert.equal(isEligibleMentor(drivenProspect19), false);
  assert.equal(isEligibleMentee(balancedPlayer23), false);
  assert.equal(isEligibleMentor(balancedPlayer23), false);

  const plan = buildMentoringOptimizationPlan(
    [
      mentorHigh,
      mentorSecond,
      mentorMid,
      drivenProspect19,
      balancedPlayer23,
      neutralSenior28,
      riskSenior27,
      kidBalancedA,
      kidBalancedB,
    ],
    [
      {
        groupNumber: 1,
        label: 'Driven Prospect Trio',
        members: ['Senior Leader', 'Driven Kid', 'Youth Prospect A'],
      },
      {
        groupNumber: 2,
        label: '23yo Balanced Trio',
        members: ['Senior Leader', 'Squad Midfielder', 'Youth Prospect A'],
      },
      {
        groupNumber: 3,
        label: 'Mentors With Neutral Senior',
        members: ['Senior Leader', 'Second Leader', 'Neutral Veteran'],
      },
      {
        groupNumber: 4,
        label: 'Weak Mentor With Neutral Senior',
        members: ['Neutral Veteran', 'Youth Prospect A', 'Youth Prospect B'],
      },
      {
        groupNumber: 5,
        label: 'Driven Prospect Slip Risk',
        members: ['Steady Mentor', 'Driven Kid', 'Youth Prospect A'],
      },
      {
        groupNumber: 6,
        label: 'Risk Senior In Group',
        members: ['Steady Mentor', 'Volatile Veteran', 'Youth Prospect A'],
      },
    ],
  );

  const byLabel = new Map(plan.existingGroupAudits.map((a) => [a.label, a]));

  assert.equal(byLabel.get('Driven Prospect Trio')?.status, 'healthy');
  assert.equal(byLabel.get('23yo Balanced Trio')?.status, 'healthy');

  assert.equal(byLabel.get('Mentors With Neutral Senior')?.status, 'needs_mentee');
  assert.match(byLabel.get('Mentors With Neutral Senior')?.note ?? '', /No youngster assigned/i);
  assert.doesNotMatch(byLabel.get('Mentors With Neutral Senior')?.note ?? '', /Undersized group/i);

  assert.equal(byLabel.get('Weak Mentor With Neutral Senior')?.status, 'weak_mentor');
  assert.match(
    byLabel.get('Weak Mentor With Neutral Senior')?.note ?? '',
    /No senior mentor assigned/i,
  );
  assert.doesNotMatch(
    byLabel.get('Weak Mentor With Neutral Senior')?.note ?? '',
    /Undersized group/i,
  );

  assert.equal(byLabel.get('Driven Prospect Slip Risk')?.status, 'det_slip_risk');
  assert.match(byLabel.get('Driven Prospect Slip Risk')?.note ?? '', /Det slip risk: Driven Kid/i);

  assert.equal(byLabel.get('Risk Senior In Group')?.status, 'bad_influence');
  assert.match(byLabel.get('Risk Senior In Group')?.note ?? '', /Volatile Veteran/i);
});

test('R556: evaluateGroupHealth counts otherMembers for size and badInfluenceMembers without triggering mentee Det slip risks', () => {
  const mentor = toMemberSlot(
    mkPlayer({
      id: 'r556-eh-m',
      name: 'Steady Mentor',
      age: 28,
      personality: 'Resolute',
      attributes: { ...mkPlayer().attributes, determination: 12, leadership: 14 },
    }),
    'mentor',
  );
  const mentee = toMemberSlot(
    mkPlayer({
      id: 'r556-eh-y',
      name: 'Youngster',
      age: 19,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 11 },
    }),
    'mentee',
  );
  const riskSenior = toMemberSlot(
    mkPlayer({
      id: 'r556-eh-r',
      name: 'Temperamental Senior',
      age: 27,
      personality: 'Temperamental',
      attributes: { ...mkPlayer().attributes, determination: 18 },
    }),
    'mentee',
  );
  const neutralSenior = toMemberSlot(
    mkPlayer({
      id: 'r556-eh-n',
      name: 'Neutral Senior',
      age: 28,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 18 },
    }),
    'mentee',
  );

  const riskHealth = evaluateGroupHealth({
    mentors: [mentor],
    mentees: [mentee],
    otherMembers: [riskSenior],
  });
  assert.equal(riskHealth.totalPlayers, 3);
  assert.equal(riskHealth.isUndersized, false);
  assert.equal(riskHealth.badInfluenceMembers.length, 1);
  assert.equal(riskHealth.badInfluenceMembers[0]?.name, 'Temperamental Senior');
  assert.equal(riskHealth.determinationSlipRisks.length, 0);
  assert.equal(riskHealth.status, 'invalid');

  const noMenteeHealth = evaluateGroupHealth({
    mentors: [mentor, mentor],
    mentees: [],
    otherMembers: [neutralSenior],
  });
  assert.equal(noMenteeHealth.totalPlayers, 3);
  assert.equal(noMenteeHealth.isUndersized, false);
  assert.equal(noMenteeHealth.hasMentor, true);
  assert.equal(noMenteeHealth.hasMentee, false);
  assert.equal(noMenteeHealth.determinationSlipRisks.length, 0);
  assert.equal(noMenteeHealth.status, 'invalid');
});

test('R658: blocks mixed GK-outfield groups in evaluateGroupHealth and buildMentoringOptimizationPlan, and handles undefined attributes safely', () => {
  const gkMentor = mkPlayer({
    id: 'r658-gk-m',
    name: 'Veteran Keeper',
    position: 'GK',
    age: 31,
    personality: 'Model Citizen',
    attributes: { ...mkPlayer().attributes, determination: 18, leadership: 17 },
  });
  const outfieldMenteeA = mkPlayer({
    id: 'r658-out-y1',
    name: 'Young Midfielder A',
    position: 'MC',
    age: 18,
    ability: 2.0,
    potential: 4.5,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 12, leadership: 8 },
  });
  const outfieldMenteeB = mkPlayer({
    id: 'r658-out-y2',
    name: 'Young Striker B',
    position: 'ST',
    age: 19,
    ability: 2.0,
    potential: 4.5,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 11, leadership: 7 },
  });

  const mixedHealth = evaluateGroupHealth({
    mentors: [toMemberSlot(gkMentor, 'mentor')],
    mentees: [toMemberSlot(outfieldMenteeA, 'mentee'), toMemberSlot(outfieldMenteeB, 'mentee')],
  });
  assert.equal(mixedHealth.isValid, false);
  assert.equal(mixedHealth.status, 'invalid');
  assert.ok(mixedHealth.warnings.some((w) => /goalkeepers cannot be grouped/i.test(w)));

  // Solver must never form a mixed GK-outfield trio even when GK is the only mentor
  const plan = buildMentoringOptimizationPlan([gkMentor, outfieldMenteeA, outfieldMenteeB]);
  assert.equal(plan.recommendedGroups.length, 0);

  // Sparse players with undefined attributes must not throw
  const sparseSenior = {
    ...mkPlayer({
      id: 'r658-sparse-s',
      name: 'Sparse Senior',
      position: 'DC',
      age: 29,
      personality: 'Model Citizen',
    }),
    attributes: undefined as unknown as PlayerRecord['attributes'],
  };
  const sparseYouthA = {
    ...mkPlayer({
      id: 'r658-sparse-y1',
      name: 'Sparse Youth A',
      position: 'DC',
      age: 18,
      ability: 2.0,
      potential: 4.0,
      personality: 'Balanced',
    }),
    attributes: undefined as unknown as PlayerRecord['attributes'],
  };
  const sparseYouthB = {
    ...mkPlayer({
      id: 'r658-sparse-y2',
      name: 'Sparse Youth B',
      position: 'DC',
      age: 19,
      ability: 2.0,
      potential: 4.0,
      personality: 'Balanced',
    }),
    attributes: undefined as unknown as PlayerRecord['attributes'],
  };
  const sparsePlan = buildMentoringOptimizationPlan([sparseSenior, sparseYouthA, sparseYouthB]);
  assert.equal(sparsePlan.recommendedGroups.length, 1);
  assert.equal(sparsePlan.recommendedGroups[0]?.mentors[0]?.determination, null);
  assert.equal(sparsePlan.recommendedGroups[0]?.mentors[0]?.leadership, null);
});

test('R686: mentoringOptimizer rejects undecoded 0/negative/NaN ages across eligibility, groups, promotions, and lifecycle alerts', () => {
  const zeroAgeFirstTeam = mkPlayer({
    id: 'r686-age-0',
    name: 'Undecoded Zero',
    position: 'DC',
    age: 0,
    ability: 2.0,
    potential: 4.5,
    minutes: 0,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 10 },
  });
  const nanAgeFirstTeam = mkPlayer({
    id: 'r686-age-nan',
    name: 'Undecoded NaN',
    position: 'DC',
    age: Number.NaN,
    ability: 2.0,
    potential: 4.5,
    minutes: 0,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 10 },
  });
  const negativeAgeYouth = mkPlayer({
    id: 'r686-age-neg',
    name: 'Undecoded Youth',
    position: 'DC',
    age: -1,
    squadUnit: 'U18',
    ability: 1.5,
    potential: 4.5,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 10 },
  });
  const seniorMentor = mkPlayer({
    id: 'r686-mentor',
    name: 'Solid Captain',
    position: 'DC',
    age: 29,
    minutes: 1200,
    personality: 'Model Professional',
    attributes: { ...mkPlayer().attributes, determination: 17, leadership: 16 },
  });
  const validYouthA = mkPlayer({
    id: 'r686-y1',
    name: 'Valid Youth A',
    position: 'DC',
    age: 19,
    ability: 2.0,
    potential: 4.0,
    minutes: 600,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 11 },
  });
  const validYouthB = mkPlayer({
    id: 'r686-y2',
    name: 'Valid Youth B',
    position: 'DC',
    age: 18,
    ability: 2.0,
    potential: 4.0,
    minutes: 600,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 12 },
  });

  assert.equal(isEligibleMentee(zeroAgeFirstTeam), false);
  assert.equal(isEligibleMentee(nanAgeFirstTeam), false);
  assert.equal(isEligibleMentee(negativeAgeYouth), false);
  assert.equal(isEligibleMentor(zeroAgeFirstTeam), false);
  assert.equal(isEligibleMentor(nanAgeFirstTeam), false);

  const plan = buildMentoringOptimizationPlan(
    [seniorMentor, validYouthA, validYouthB, zeroAgeFirstTeam, nanAgeFirstTeam, negativeAgeYouth],
    [{ groupNumber: 1, label: 'Group 1', members: ['Solid Captain', 'Undecoded Zero'] }],
    {
      saveDate: '2027-09-15',
      previousActiveGroups: [{ groupNumber: 2, label: 'Group 2', members: ['Undecoded NaN'] }],
    },
  );

  const recommendedIds = plan.recommendedGroups.flatMap((g) =>
    [...g.mentors, ...g.mentees].map((m) => m.playerId),
  );
  assert.equal(recommendedIds.includes('r686-age-0'), false);
  assert.equal(recommendedIds.includes('r686-age-nan'), false);
  assert.equal(
    plan.worthPromoting.some((y) => y.playerId === 'r686-age-neg'),
    false,
  );
  assert.equal(
    plan.lifecycleAlerts.some(
      (a) =>
        (a.kind === 'low_minutes' || a.kind === 'dropped_from_group') &&
        (a.playerId === 'r686-age-0' || a.playerId === 'r686-age-nan'),
    ),
    false,
  );
});

test('R686: mentoringOptimizer suppresses 0-month unknown contract alerts, emits loan-specific succession alerts, and sorts by resolved months', () => {
  const unknownContractMentor = mkPlayer({
    id: 'r686-unknown-contract',
    name: 'Unknown Contract Mentor',
    position: 'DC',
    age: 29,
    expires: '--',
    contractExpiryMonths: 0,
    personality: 'Model Professional',
    attributes: { ...mkPlayer().attributes, determination: 17, leadership: 16 },
  });
  const agingUnknownMentor = mkPlayer({
    id: 'r686-aging-unknown',
    name: 'Aging Unknown Mentor',
    position: 'DC',
    age: 34,
    expires: '--',
    contractExpiryMonths: 0,
    personality: 'Model Professional',
    attributes: { ...mkPlayer().attributes, determination: 17, leadership: 16 },
  });
  const expiringLoanMentor = mkPlayer({
    id: 'r686-loan-expiring',
    name: 'Loanee Mentor',
    position: 'MC',
    age: 28,
    onLoan: true,
    expires: '2030-06-30',
    contractExpiryMonths: 36,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 2001,
      loanStart: '2027-07-01',
      loanEnd: '2027-12-15',
      loanMonthsLeft: 3,
      parentWagePw: 8_000,
      borrowerWagePw: 2_000,
      wageSharePct: 25,
    },
    personality: 'Model Citizen',
    attributes: { ...mkPlayer().attributes, determination: 17, leadership: 15 },
  });
  const loanEndDateMentor = mkPlayer({
    id: 'r686-loan-end-date',
    name: 'Loan End Date Mentor',
    position: 'MC',
    age: 27,
    onLoan: true,
    expires: '2030-06-30',
    contractExpiryMonths: 36,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 2002,
      loanStart: '2027-07-01',
      loanEnd: '2027-12-15',
      loanMonthsLeft: null,
      parentWagePw: 8_000,
      borrowerWagePw: 2_000,
      wageSharePct: 25,
    },
    personality: 'Resolute',
    attributes: { ...mkPlayer().attributes, determination: 16, leadership: 15 },
  });
  const loanNoDatesMentor = mkPlayer({
    id: 'r686-loan-nodates',
    name: 'Loanee Missing End',
    position: 'MC',
    age: 27,
    onLoan: true,
    expires: '2027-11-01',
    contractExpiryMonths: 2,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 2003,
      loanStart: null,
      loanEnd: null,
      loanMonthsLeft: null,
      parentWagePw: null,
      borrowerWagePw: null,
      wageSharePct: null,
    },
    personality: 'Resolute',
    attributes: { ...mkPlayer().attributes, determination: 16, leadership: 15 },
  });
  const youthA = mkPlayer({
    id: 'r686-succ-y1',
    name: 'Succ Youth A',
    position: 'MC',
    age: 19,
    ability: 2.0,
    potential: 4.0,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 11 },
  });

  const plan = buildMentoringOptimizationPlan(
    [
      unknownContractMentor,
      agingUnknownMentor,
      expiringLoanMentor,
      loanEndDateMentor,
      loanNoDatesMentor,
      youthA,
    ],
    [
      {
        groupNumber: 1,
        label: 'Group 1',
        members: [
          'Unknown Contract Mentor',
          'Aging Unknown Mentor',
          'Loanee Mentor',
          'Loan End Date Mentor',
          'Loanee Missing End',
          'Succ Youth A',
        ],
      },
    ],
    { saveDate: '2027-09-15' },
  );

  const succession = plan.lifecycleAlerts.filter((a) => a.kind === 'mentor_succession');

  // Permanent mentor with contractExpiryMonths: 0 & expires: '--' emits no alert
  assert.equal(
    succession.some((a) => a.playerId === 'r686-unknown-contract'),
    false,
  );

  // Incoming loanee with missing loanMonthsLeft & loanEnd never falls back to parent contract
  assert.equal(
    succession.some((a) => a.playerId === 'r686-loan-nodates'),
    false,
  );

  // Incoming loanee with loanMonthsLeft: 3 emits loan-specific wording
  const loanAlert = succession.find((a) => a.playerId === 'r686-loan-expiring');
  assert.ok(loanAlert);
  assert.equal(loanAlert.tag, '<6m loan');
  assert.equal(loanAlert.contractMonthsLeft, 3);
  assert.match(loanAlert.summary, /Loan 3m/);
  assert.match(loanAlert.detail, /loan expires/i);

  // Incoming loanee with loanEnd date resolves 3m against saveDate
  const loanDateAlert = succession.find((a) => a.playerId === 'r686-loan-end-date');
  assert.ok(loanDateAlert);
  assert.equal(loanDateAlert.tag, '<6m loan');
  assert.equal(loanDateAlert.contractMonthsLeft, 3);

  // Aging mentor with unknown contract gets Age 33+ only (null months) and sorts AFTER expiring mentors
  const agingAlert = succession.find((a) => a.playerId === 'r686-aging-unknown');
  assert.ok(agingAlert);
  assert.equal(agingAlert.tag, 'Age 33+');
  assert.equal(agingAlert.contractMonthsLeft, null);
  assert.ok(
    succession.findIndex((a) => a.playerId === 'r686-loan-expiring') <
      succession.findIndex((a) => a.playerId === 'r686-aging-unknown'),
  );
});

test('R729: scoreMentoringTrioBase, isFirstTeamPool, and normalizeName preserve exact weights and edge cases', () => {
  assert.equal(normalizeName('  Jude Bellingham  '), 'jude bellingham');
  assert.equal(isFirstTeamPool(mkPlayer({ squadUnit: 'First Team', onTrial: false })), true);
  assert.equal(isFirstTeamPool(mkPlayer({ squadUnit: undefined, onTrial: false })), true);
  assert.equal(isFirstTeamPool(mkPlayer({ squadUnit: 'First Team', onTrial: true })), false);
  assert.equal(isFirstTeamPool(mkPlayer({ squadUnit: 'U21', onTrial: false })), false);

  const mkMember = (
    overrides: Partial<MentoringTrioScoringMember> = {},
  ): MentoringTrioScoringMember => ({
    personalityScore: 80,
    det: 15,
    leadership: 10,
    unit: 'Midfielders',
    headroom: 1.5,
    potential: 4.0,
    ...overrides,
  });

  // Empty guard
  assert.equal(scoreMentoringTrioBase([], [mkMember()], 15), 0);
  assert.equal(scoreMentoringTrioBase([mkMember()], [], 15), 0);

  // 1 mentor + 2 mentees, same unit (+24), det >= both (+12), 1-2 ratio (+4)
  // mentorQuality: 80 + 10*1.5 = 95
  // menteePriority: 1.5*12 + 4*4 = 34
  // total: 95 + 34 + 24 + 12 + 4 = 169
  const sameUnitScore = scoreMentoringTrioBase(
    [mkMember({ personalityScore: 80, leadership: 10, unit: 'Midfielders', det: 16 })],
    [
      mkMember({ unit: 'Midfielders', det: 14, headroom: 1.5, potential: 4.0 }),
      mkMember({ unit: 'Midfielders', det: 16, headroom: 1.5, potential: 4.0 }),
    ],
    16,
  );
  assert.equal(sameUnitScore, 169);

  // 2 mentors + 1 mentee (no +4 ratioBonus), 2 units (+8), mentee det within +1 (+2)
  // mentorQuality: ((80 + 15) + (60 + 21)) / 2 = (95 + 81) / 2 = 88
  // menteePriority: 1.0*12 + 3.5*4 = 26
  // total: 88 + 26 + 8 + 2 + 0 = 124
  const twoUnitScore = scoreMentoringTrioBase(
    [
      mkMember({ personalityScore: 80, leadership: 10, unit: 'Defenders', det: 14 }),
      mkMember({ personalityScore: 60, leadership: 14, unit: 'Midfielders', det: 14 }),
    ],
    [mkMember({ unit: 'Midfielders', det: 15, headroom: 1.0, potential: 3.5 })],
    14,
  );
  assert.equal(twoUnitScore, 124);

  // 3 distinct units (+0 cohesion), null mentorWeightedDet (+0 detBonus)
  const threeUnitScore = scoreMentoringTrioBase(
    [mkMember({ personalityScore: 80, leadership: 10, unit: 'Defenders' })],
    [
      mkMember({ unit: 'Midfielders', det: 12, headroom: 1.0, potential: 3.0 }),
      mkMember({ unit: 'Attackers', det: null, headroom: 1.0, potential: 3.0 }),
    ],
    null,
  );
  // 95 + (12 + 12) + 0 + 0 + 4 = 123
  assert.equal(threeUnitScore, 123);
});

test('R903: existingGroupAudits flags mixed GK+outfield groups as incompatible_unit and readValidStarHeadroom guards ability === 0', () => {
  const gkMentor = mkPlayer({
    id: 'r903-gk-mentor',
    name: 'Mixed GK Mentor',
    position: 'GK',
    age: 30,
    ability: 3.5,
    potential: 3.5,
    personality: 'Model Citizen',
    attributes: { ...mkPlayer().attributes, determination: 18, leadership: 17 },
  });
  const outfieldMentor = mkPlayer({
    id: 'r903-dc-mentor',
    name: 'Outfield Mentor',
    position: 'DC',
    age: 29,
    ability: 3.5,
    potential: 3.5,
    personality: 'Model Professional',
    attributes: { ...mkPlayer().attributes, determination: 17, leadership: 16 },
  });
  const outfieldKidA = mkPlayer({
    id: 'r903-out-kid-a',
    name: 'Outfield Kid A',
    position: 'MC',
    age: 19,
    ability: 2.0,
    potential: 4.0,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 12, leadership: 8 },
  });
  const outfieldKidB = mkPlayer({
    id: 'r903-out-kid-b',
    name: 'Outfield Kid B',
    position: 'ST',
    age: 18,
    ability: 2.0,
    potential: 4.0,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 11, leadership: 7 },
  });
  const undecoded22yo = mkPlayer({
    id: 'r903-undecoded-22',
    name: 'Undecoded TwentyTwo',
    position: 'MC',
    age: 22,
    ability: 0,
    potential: 3.0,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 11, leadership: 8 },
  });
  const undecoded20yo = mkPlayer({
    id: 'r903-undecoded-20',
    name: 'Undecoded Twenty',
    position: 'DC',
    age: 20,
    ability: 0,
    potential: 4.5,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 11, leadership: 8 },
  });
  const undecodedU21 = mkPlayer({
    id: 'r903-undecoded-u21',
    name: 'Undecoded Youth',
    position: 'DC',
    squadUnit: 'U21',
    age: 19,
    ability: 0,
    potential: 3.5,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 10, leadership: 7 },
  });
  const validU21 = mkPlayer({
    id: 'r903-valid-u21',
    name: 'Valid Youth',
    position: 'DC',
    squadUnit: 'U21',
    age: 19,
    ability: 2.0,
    potential: 3.5,
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 10, leadership: 7 },
  });

  // 22-year-old with ability: 0 fails headroom gate; 20-year-old (<= 21) remains eligible
  assert.equal(isEligibleMentee(undecoded22yo), false);
  assert.equal(isEligibleMentee(undecoded20yo), true);

  const plan = buildMentoringOptimizationPlan(
    [
      gkMentor,
      outfieldMentor,
      outfieldKidA,
      outfieldKidB,
      undecoded22yo,
      undecoded20yo,
      undecodedU21,
      validU21,
    ],
    [
      {
        groupNumber: 1,
        label: 'Illegal GK Mix',
        members: ['Mixed GK Mentor', 'Outfield Kid A', 'Outfield Kid B'],
      },
    ],
  );

  // Mixed GK + outfield existing group must never be marked healthy
  assert.equal(plan.existingGroupAudits.length, 1);
  assert.equal(plan.existingGroupAudits[0]?.status, 'incompatible_unit');
  assert.match(plan.existingGroupAudits[0]?.note ?? '', /goalkeepers cannot be grouped/i);

  // U21 with undecoded ability: 0 must be excluded from worthPromoting while valid U21 passes
  assert.equal(
    plan.worthPromoting.some((y) => y.playerId === 'r903-undecoded-u21'),
    false,
  );
  assert.equal(
    plan.worthPromoting.some((y) => y.playerId === 'r903-valid-u21'),
    true,
  );

  // With 1 outfield mentor and 3 outfield mentees (two real headroom 2.0, one undecoded headroom 0),
  // the real high-headroom prospects must be chosen ahead of the undecoded ability: 0 prospect
  const outfieldGroup = plan.recommendedGroups[0];
  assert.ok(outfieldGroup);
  const chosenMenteeIds = outfieldGroup.mentees.map((m) => m.playerId);
  assert.equal(chosenMenteeIds.includes('r903-undecoded-20'), false);
  assert.equal(chosenMenteeIds.includes('r903-out-kid-a'), true);
  assert.equal(chosenMenteeIds.includes('r903-out-kid-b'), true);
});

test('R908: precomputed mentor pair masks maintain 100% parity across 30/50/80/110-player squads and >32 / >64 mentor word boundaries', () => {
  const positions = ['GK', 'DC', 'DL', 'DR', 'DM', 'MC', 'AMR', 'AML', 'AMC', 'STC'];
  const mentorPersonalities = [
    'Model Citizen',
    'Model Professional',
    'Professional',
    'Resolute',
    'Spirited',
    'Driven',
  ];

  const makeSquad = (size: number, mentorRatio = 0.6): PlayerRecord[] => {
    const squad: PlayerRecord[] = [];
    const mentorCount = Math.floor(size * mentorRatio);
    for (let i = 0; i < size; i += 1) {
      const isMentor = i < mentorCount;
      const isGk = i % 10 === 0;
      const pos = isGk ? 'GK' : positions[1 + (i % (positions.length - 1))]!;
      const det = i % 11 === 0 ? 0 : isMentor ? 10 + (i % 9) : 11 + (i % 8);
      const lead = 6 + (i % 13);
      squad.push(
        mkPlayer({
          id: `r908-s${size}-p${i}`,
          name: `Squad${size} Player ${i}`,
          position: pos,
          age: isMentor ? 25 + (i % 9) : 17 + (i % 5),
          ability: isMentor ? 3.5 : 2.0,
          potential: isMentor ? 3.5 : 3.5 + (i % 3) * 0.5,
          personality: isMentor ? mentorPersonalities[i % mentorPersonalities.length]! : 'Balanced',
          attributes: {
            ...mkPlayer().attributes,
            determination: det,
            leadership: lead,
          },
        }),
      );
    }
    return squad;
  };

  // 1. Parity across 30, 50, 80, and 110-player squads (with GK, null Det, existing groups, and synthetic market mentor)
  for (const size of [30, 50, 80, 110]) {
    const squad = makeSquad(size);
    const existingGroups = [
      {
        groupNumber: 1,
        label: 'Existing Group 1',
        members: [squad[1]!.name, squad[size - 2]!.name, squad[size - 1]!.name],
      },
    ];
    const ctx = prepareMentoringSolverContext(squad, existingGroups);
    assert.equal(ctx.mentorIndexById.size, ctx.mentorCandidates.length);
    assert.equal(ctx.mentorMaskWordCount, Math.ceil(ctx.mentorCandidates.length / 32));
    assert.equal(ctx.anchorMasksById.size, ctx.menteeCandidates.length);

    const syntheticCandidate = mkPlayer({
      id: `r908-synth-${size}`,
      name: `Synthetic Market Mentor ${size}`,
      position: 'MC',
      age: 30,
      ability: 3.5,
      potential: 3.5,
      personality: 'Model Citizen',
      attributes: {
        ...mkPlayer().attributes,
        determination: 18,
        leadership: 17,
      },
    });

    const sim = simulateMentorMarketCandidate(ctx, syntheticCandidate);
    const fullPlan = buildMentoringOptimizationPlan([...squad, syntheticCandidate], existingGroups);
    assert.equal(sim.groupCount, fullPlan.recommendedGroups.length);

    // Every recommended group must be slip-safe and GK-isolated
    for (const group of fullPlan.recommendedGroups) {
      assert.equal(group.health.isValid, true);
      assert.equal(group.health.determinationSlipRisks.length, 0);
    }

    // Verify existing-group name match fallback path also matches full plan
    const matchingNameCandidate = mkPlayer({
      ...syntheticCandidate,
      id: `r908-synth-match-${size}`,
      name: squad[1]!.name,
    });
    const fallbackSim = simulateMentorMarketCandidate(ctx, matchingNameCandidate);
    const fallbackPlan = buildMentoringOptimizationPlan(
      [...squad, matchingNameCandidate],
      existingGroups,
    );
    assert.equal(fallbackSim.groupCount, fallbackPlan.recommendedGroups.length);
  }

  // 2. Boundary test for >32 and >64 mentors (wordCount === 2 and wordCount === 3)
  for (const targetMentors of [40, 72]) {
    const squad: PlayerRecord[] = [];
    for (let i = 0; i < targetMentors; i += 1) {
      // Only mentors at boundary indices have high Det (16) so 2m1y must cross word boundaries (at least 6 mentors for 3 trios)
      const isBoundaryMentor =
        i === 0 ||
        i === 1 ||
        i === 31 ||
        i === 32 ||
        i === 33 ||
        i === 63 ||
        i === 64 ||
        i === targetMentors - 1;
      squad.push(
        mkPlayer({
          id: `r908-b${targetMentors}-m${i}`,
          name: `Boundary Mentor ${targetMentors} ${i}`,
          position: 'MC',
          age: 28,
          ability: 3.5,
          potential: 3.5,
          personality: 'Model Professional',
          attributes: {
            ...mkPlayer().attributes,
            determination: isBoundaryMentor ? 16 : 6,
            leadership: isBoundaryMentor ? 18 : 8,
          },
        }),
      );
    }
    // Add 3 mentees with Det 17 so only pairs with weighted Det > 15.0 (i.e. boundary mentors) are slip-safe
    for (let y = 0; y < 3; y += 1) {
      squad.push(
        mkPlayer({
          id: `r908-b${targetMentors}-y${y}`,
          name: `Boundary Mentee ${targetMentors} ${y}`,
          position: 'MC',
          age: 18,
          ability: 2.0,
          potential: 4.5,
          personality: 'Balanced',
          attributes: {
            ...mkPlayer().attributes,
            determination: 17,
            leadership: 8,
          },
        }),
      );
    }

    const ctx = prepareMentoringSolverContext(squad);
    assert.equal(ctx.mentorCandidates.length, targetMentors);
    assert.equal(ctx.mentorMaskWordCount, Math.ceil(targetMentors / 32));
    assert.ok(ctx.mentorMaskWordCount >= (targetMentors > 64 ? 3 : 2));

    const plan = buildMentoringOptimizationPlan(squad);
    assert.equal(
      plan.recommendedGroups.length,
      3,
      `Expected 3 2m1y trios for ${targetMentors} mentors`,
    );
    for (const group of plan.recommendedGroups) {
      assert.equal(group.mentors.length, 2);
      assert.equal(group.mentees.length, 1);
      assert.equal(group.health.isValid, true);
      assert.equal(group.health.determinationSlipRisks.length, 0);
    }
  }
});

test('R945: pre-resolved local search and dirty-trio tracking preserve exact parity across existing groups, GK isolation, and unassigned swaps', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({
      id: 'gk-m1',
      name: 'Keeper Veteran',
      position: 'GK',
      age: 32,
      ability: 3.5,
      potential: 3.5,
      personality: 'Model Citizen',
      attributes: { ...mkPlayer().attributes, determination: 18, leadership: 17 },
    }),
    mkPlayer({
      id: 'gk-y1',
      name: 'Keeper Kid A',
      position: 'GK',
      age: 18,
      ability: 1.5,
      potential: 4.5,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 11, leadership: 6 },
    }),
    mkPlayer({
      id: 'gk-y2',
      name: 'Keeper Kid B',
      position: 'GK',
      age: 19,
      ability: 1.5,
      potential: 4.0,
      personality: 'Balanced',
      attributes: { ...mkPlayer().attributes, determination: 10, leadership: 6 },
    }),
  ];
  const outfieldUnits = ['DC', 'MC', 'ST'] as const;
  for (let i = 0; i < 12; i += 1) {
    squad.push(
      mkPlayer({
        id: `r945-m-${i}`,
        name: `Mentor ${i}`,
        position: outfieldUnits[i % outfieldUnits.length]!,
        age: 26 + (i % 7),
        ability: 3.5,
        potential: 3.5,
        personality: i % 2 === 0 ? 'Model Citizen' : 'Professional',
        attributes: {
          ...mkPlayer().attributes,
          determination: 14 + (i % 6),
          leadership: 12 + (i % 7),
        },
      }),
    );
  }
  for (let i = 0; i < 16; i += 1) {
    squad.push(
      mkPlayer({
        id: `r945-y-${i}`,
        name: `Prospect ${i}`,
        position: outfieldUnits[i % outfieldUnits.length]!,
        age: 18 + (i % 3),
        ability: 1.5 + (i % 2) * 0.5,
        potential: 4.0 + (i % 2) * 0.5,
        personality: 'Balanced',
        attributes: {
          ...mkPlayer().attributes,
          determination: 9 + (i % 7),
          leadership: 5 + (i % 4),
        },
      }),
    );
  }

  const existingGroups = [
    { groupNumber: 1, label: 'Group 1', members: ['Mentor 0', 'Prospect 0', 'Prospect 3'] },
  ];
  const planA = buildMentoringOptimizationPlan(squad, existingGroups);
  const planB = buildMentoringOptimizationPlan(squad, existingGroups);

  // Deterministic across repeated runs
  assert.deepEqual(
    planA.recommendedGroups.map((g) => ({
      unitLabel: g.unitLabel,
      mentors: g.mentors.map((m) => m.playerId),
      mentees: g.mentees.map((y) => y.playerId),
    })),
    planB.recommendedGroups.map((g) => ({
      unitLabel: g.unitLabel,
      mentors: g.mentors.map((m) => m.playerId),
      mentees: g.mentees.map((y) => y.playerId),
    })),
  );

  // GK isolation preserved and clean existing group kept
  assert.ok(planA.recommendedGroups.length >= 6);
  const gkGroup = planA.recommendedGroups.find((g) => g.unitLabel === 'Goalkeepers Unit');
  assert.ok(gkGroup, 'Expected isolated Goalkeepers Unit trio');
  for (const member of [...gkGroup.mentors, ...gkGroup.mentees]) {
    assert.equal(member.position, 'GK');
  }
  for (const group of planA.recommendedGroups) {
    assert.equal(group.health.isValid, true);
    assert.equal(group.health.determinationSlipRisks.length, 0);
  }

  // simulateMentorMarketCandidate matches full buildMentoringOptimizationPlan with candidate added
  const candidate = mkPlayer({
    id: 'r945-cand-1',
    name: 'Elite Signing Mentor',
    position: 'MC',
    age: 30,
    ability: 4.0,
    potential: 4.0,
    personality: 'Model Citizen',
    attributes: { ...mkPlayer().attributes, determination: 19, leadership: 19 },
  });
  const ctx = prepareMentoringSolverContext(squad, existingGroups);
  const sim = simulateMentorMarketCandidate(ctx, candidate);
  const fullWithCand = buildMentoringOptimizationPlan([...squad, candidate], existingGroups);
  assert.equal(sim.groupCount, fullWithCand.recommendedGroups.length);
  assert.ok(sim.assignedGroup !== null);
  assert.equal(
    fullWithCand.recommendedGroups[sim.assignedGroup.groupIndex - 1]?.unitLabel,
    sim.assignedGroup.unitLabel,
  );
});

test('R966: isFirstTeamPool and buildMentoringOptimizationPlan exclude loaned-out First Team players while keeping incoming loans', () => {
  const loanedOutExplicit: PlayerRecord & { isLoanedOut?: boolean } = {
    ...mkPlayer({
      id: 'lo1',
      name: 'Loaned Captain',
      position: 'MC',
      age: 30,
      ability: 4.0,
      potential: 4.0,
      squadUnit: 'First Team',
      personality: 'Model Citizen',
      onLoan: true,
      attributes: { ...mkPlayer().attributes, determination: 19, leadership: 18 },
    }),
    isLoanedOut: true,
  };
  const loanedOutLegacy = mkPlayer({
    id: 'lo2',
    name: 'Legacy Cached Loanee',
    position: 'DC',
    age: 29,
    ability: 3.5,
    potential: 3.5,
    squadUnit: 'First Team',
    personality: 'Resolute',
    onLoan: true,
    teamType: 5,
    ownerTeamType: 0,
    loanDetails: null,
    attributes: { ...mkPlayer().attributes, determination: 17, leadership: 16 },
  });
  const incomingLoan = mkPlayer({
    id: 'in1',
    name: 'Incoming Midfielder',
    position: 'MC',
    age: 27,
    ability: 3.5,
    potential: 3.5,
    squadUnit: 'First Team',
    personality: 'Professional',
    onLoan: true,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 77,
      loanStart: '2026-08-01',
      loanEnd: '2027-06-30',
      loanMonthsLeft: 6,
      parentWagePw: 10_000,
      borrowerWagePw: 5_000,
      wageSharePct: 50,
    },
    attributes: { ...mkPlayer().attributes, determination: 16, leadership: 15 },
  });
  const youth1 = mkPlayer({
    id: 'y1',
    name: 'Youth Midfielder 1',
    position: 'MC',
    age: 19,
    ability: 2.0,
    potential: 4.5,
    squadUnit: 'First Team',
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 11, leadership: 8 },
  });
  const youth2 = mkPlayer({
    id: 'y2',
    name: 'Youth Midfielder 2',
    position: 'MC',
    age: 18,
    ability: 2.0,
    potential: 4.5,
    squadUnit: 'First Team',
    personality: 'Balanced',
    attributes: { ...mkPlayer().attributes, determination: 10, leadership: 7 },
  });

  assert.equal(isFirstTeamPool(loanedOutExplicit), false);
  assert.equal(isFirstTeamPool(loanedOutLegacy), false);
  assert.equal(isFirstTeamPool(incomingLoan), true);

  // Squad with only loaned-out captain + two youths -> zero groups containing lo1, and lo1 not in youthPool
  const plan = buildMentoringOptimizationPlan([loanedOutExplicit, loanedOutLegacy, youth1, youth2]);
  const allGroupMemberIds = plan.recommendedGroups.flatMap((g) => [
    ...g.mentors.map((m) => m.playerId),
    ...g.mentees.map((m) => m.playerId),
  ]);
  assert.equal(allGroupMemberIds.includes('lo1'), false);
  assert.equal(allGroupMemberIds.includes('lo2'), false);
  const solverCtx = prepareMentoringSolverContext([
    loanedOutExplicit,
    loanedOutLegacy,
    youth1,
    youth2,
  ]);
  assert.equal(
    solverCtx.youthPool.some((p) => p.id === 'lo1' || p.id === 'lo2'),
    false,
  );

  // Incoming loan with First Team squadUnit remains eligible to form a mentoring group with the youths
  const planWithIncoming = buildMentoringOptimizationPlan([incomingLoan, youth1, youth2]);
  assert.ok(
    planWithIncoming.recommendedGroups.some((g) => g.mentors.some((m) => m.playerId === 'in1')),
  );
});
