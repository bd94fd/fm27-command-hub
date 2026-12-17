import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27';
import {
  buildMentoringOptimizationPlan,
  classifyTacticalUnit,
  evaluateGroupHealth,
  formatMentoringPlanChecklist,
  formatMentoringPlanForAnalyst,
  scoreVisiblePersonality,
} from './mentoringOptimizer.ts';

function mkPlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: `p-${Math.random().toString(36).slice(2, 7)}`,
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
  assert.equal(plan.recommendedGroups[0]?.mentees.length, 1);
  assert.equal(plan.recommendedGroups[0]?.mentees[0]?.name, 'Young CB');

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
  assert.match(empty.headline, /Import a \.fm save/i);
});

test('R373: folds 2-player unit pairs (e.g. Goalkeepers + Defenders) into a 3+ player cross-unit group instead of emitting undersized pairs', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({
      id: 'gk-m',
      name: 'Veteran Keeper',
      position: 'GK',
      age: 31,
      personality: 'Model Professional',
      attributes: { ...mkPlayer().attributes, determination: 16, leadership: 15 },
    }),
    mkPlayer({
      id: 'gk-y',
      name: 'Young Keeper',
      position: 'GK',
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
  assert.equal(group.mentors.length + group.mentees.length, 4);
  assert.equal(group.health.status, 'healthy');
  assert.match(group.unitLabel, /Mixed First-Team Group/i);
});

test('R373: flags a 2-player group as undersized only when no 3rd eligible player exists in the squad', () => {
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
  assert.equal(plan.recommendedGroups.length, 1);
  assert.equal(plan.recommendedGroups[0]?.undersized, true);
  assert.equal(plan.recommendedGroups[0]?.health.isUndersized, true);
  assert.equal(plan.recommendedGroups[0]?.health.status, 'invalid');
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
