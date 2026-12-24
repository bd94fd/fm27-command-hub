import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  SCATTER_METRICS,
  SCATTER_METRIC_GROUPS,
  buildXgMomentumRankedRows,
  classifyCustomScatterQuadrant,
  classifyScatterQuadrant,
  describeMatchXgVerdict,
  extractPlayerScatterValue,
  extractTargetScatterValue,
  getCustomQuadrantCornerLabels,
  getResponsiveChartBox,
  getScatterMetricDefinition,
  rankScatterExplorerEntries,
  resolveTouchTooltipSelection,
  type ScatterPlotEntry,
} from './mobileChartHelpers';
import {
  computeScatterAxisBounds,
  formatScatterMetricValue,
} from '../components/charts/chartScaleHelpers';
import { InteractiveScatterExplorer } from '../components/charts/SquadScatterAndPlannerCharts';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    number: 9,
    name: 'Test Striker',
    position: 'STC',
    apps: '10',
    minutes: 850,
    rating: 7.2,
    goals: 6,
    xG: 5.1,
    xGPer90: 0.54,
    assists: 2,
    xA: 1.9,
    xAPer90: 0.2,
    drbPer90: 1.4,
    prPassesPer90: 3.2,
    hdrPct: 48,
    intPer90: 0.8,
    tckPct: 72,
    personality: 'Balanced',
    age: 23,
    ability: 3.5,
    potential: 4.5,
    expires: '30/06/2028',
    nation: 'Belgium',
    wagePw: 1200,
    marketValue: 450_000,
    status: 'Starter',
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 14,
      jumpingReach: 11,
      determination: 13,
      passing: 11,
      finishing: 14,
      tackling: 6,
      firstTouch: 13,
      decisions: 12,
      workRate: 13,
      offTheBall: 14,
    },
    ipRole: 'Centre Forward',
    oopRole: 'Central Outlet Centre Forward',
    notes: '',
    ...overrides,
  };
}

function makeMatch(overrides: Partial<MatchLogEntry> = {}): MatchLogEntry {
  return {
    id: 'm-1',
    eventNumber: 1,
    date: '15/09/2026',
    opponent: 'Club Brugge NXT',
    venue: 'H',
    competition: 'Challenger Pro League',
    score: '2-1',
    result: 'W',
    xGFor: 2.15,
    xGAgainst: 0.85,
    possession: 54,
    shotsFor: '14 (6)',
    shotsAgainst: '7 (3)',
    cccFor: 2,
    cccAgainst: 1,
    passCompletion: 84,
    goalTimeline: "23', 67'",
    potm: 'Test Striker',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

test('getResponsiveChartBox narrows viewBox and enlarges touch hit targets on mobile', () => {
  const mobileScatter = getResponsiveChartBox('scatter', true);
  const desktopScatter = getResponsiveChartBox('scatter', false);

  assert.equal(mobileScatter.width, 360);
  assert.ok(mobileScatter.width < desktopScatter.width);
  assert.ok(mobileScatter.hitRadius >= 15);
  assert.ok(mobileScatter.dotRadius > desktopScatter.dotRadius);
  assert.equal(mobileScatter.plotW, mobileScatter.width - mobileScatter.padL - mobileScatter.padR);

  const mobileXg = getResponsiveChartBox('xgTrend', true);
  const desktopXg = getResponsiveChartBox('xgTrend', false);
  assert.equal(mobileXg.width, 360);
  assert.ok(mobileXg.width < desktopXg.width);
  assert.ok(mobileXg.hitRadius > desktopXg.hitRadius);

  const mobileSpark = getResponsiveChartBox('sparkline', true);
  assert.equal(mobileSpark.width, 320);
  assert.ok(mobileSpark.hitRadius >= 15);
});

test('resolveTouchTooltipSelection prefers active hover, then pinned tap, then fallback', () => {
  assert.equal(resolveTouchTooltipSelection('pinned', 'hovered', 'fallback'), 'hovered');
  assert.equal(resolveTouchTooltipSelection('pinned', null, 'fallback'), 'pinned');
  assert.equal(resolveTouchTooltipSelection(null, null, 'fallback'), 'fallback');
  assert.equal(resolveTouchTooltipSelection(null, null, null), null);
});

test('rankScatterExplorerEntries sorts transitionEngine preset by Pace + Stamina and tags quadrants', () => {
  const pace = getScatterMetricDefinition('pace');
  const stamina = getScatterMetricDefinition('stamina');
  const runner = makePlayer({
    id: 'runner',
    name: 'Fast Runner',
    attributes: { ...makePlayer().attributes, pace: 17, stamina: 16 },
  });
  const slow = makePlayer({
    id: 'slow',
    name: 'Slow Vet',
    attributes: { ...makePlayer().attributes, pace: 9, stamina: 8 },
  });
  const sprinter = makePlayer({
    id: 'sprinter',
    name: 'Fragile Sprinter',
    attributes: { ...makePlayer().attributes, pace: 16, stamina: 9 },
  });

  const entries: ScatterPlotEntry[] = [
    { kind: 'squad', id: 'squad:slow', player: slow, xVal: 9, yVal: 8 },
    { kind: 'squad', id: 'squad:sprinter', player: sprinter, xVal: 16, yVal: 9 },
    { kind: 'squad', id: 'squad:runner', player: runner, xVal: 17, yVal: 16 },
  ];

  const ranked = rankScatterExplorerEntries(entries, pace, stamina, 13, 12, 'transitionEngine');

  assert.equal(ranked[0].entry.id, 'squad:runner');
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[0].quadrantLabel, 'Elite 27.2.1 Runner');
  assert.equal(ranked[0].quadrantTone, 'emerald');

  assert.equal(ranked[1].entry.id, 'squad:sprinter');
  assert.equal(ranked[1].quadrantLabel, 'Explosive (Sub Risk)');

  assert.equal(ranked[2].entry.id, 'squad:slow');
  assert.equal(ranked[2].quadrantLabel, 'Fatigue / Speed Risk');
  assert.equal(ranked[2].quadrantTone, 'rose');
});

test('classifyScatterQuadrant covers transitionEngine, attackOutput, valueEfficiency, and ageValue presets', () => {
  assert.equal(
    classifyScatterQuadrant('transitionEngine', 10, 15, 13, 12).label,
    'Tireless Engine',
  );
  assert.equal(
    classifyScatterQuadrant('attackOutput', 0.6, 0.35, 0.3, 0.2).label,
    'Dual Goal + Creator',
  );
  assert.equal(
    classifyScatterQuadrant('valueEfficiency', 500, 7.4, 1500, 7.0).label,
    'Bargain Performer',
  );
  assert.equal(classifyScatterQuadrant('valueEfficiency', 3000, 6.4, 1500, 7.0).tone, 'rose');
  assert.equal(
    classifyScatterQuadrant('ageValue', 20, 900_000, 24, 300_000).label,
    'High-Value Young Core',
  );
});

test('rankScatterExplorerEntries handles valueEfficiency and ageValue presets with deterministic ordering', () => {
  const wage = getScatterMetricDefinition('wagePw');
  const rating = getScatterMetricDefinition('rating');
  const age = getScatterMetricDefinition('age');
  const marketValue = getScatterMetricDefinition('marketValue');

  const bargain = makePlayer({ id: 'bargain', name: 'Bargain Star', wagePw: 500, rating: 7.4 });
  const overpaid = makePlayer({ id: 'overpaid', name: 'Overpaid Vet', wagePw: 3000, rating: 6.4 });
  const valueRanked = rankScatterExplorerEntries(
    [
      { kind: 'squad', id: 'squad:overpaid', player: overpaid, xVal: 3000, yVal: 6.4 },
      { kind: 'squad', id: 'squad:bargain', player: bargain, xVal: 500, yVal: 7.4 },
    ],
    wage,
    rating,
    1500,
    7.0,
    'valueEfficiency',
  );
  assert.equal(valueRanked[0].entry.id, 'squad:bargain');
  assert.equal(valueRanked[0].quadrantLabel, 'Bargain Performer');

  const youth = makePlayer({ id: 'youth', name: 'Youth Gem', age: 20, marketValue: 900_000 });
  const veteran = makePlayer({ id: 'veteran', name: 'Veteran', age: 31, marketValue: 200_000 });
  const ageRanked = rankScatterExplorerEntries(
    [
      { kind: 'squad', id: 'squad:veteran', player: veteran, xVal: 31, yVal: 200_000 },
      { kind: 'squad', id: 'squad:youth', player: youth, xVal: 20, yVal: 900_000 },
    ],
    age,
    marketValue,
    24,
    300_000,
    'ageValue',
  );
  assert.equal(ageRanked[0].entry.id, 'squad:youth');
  assert.equal(ageRanked[0].quadrantLabel, 'High-Value Young Core');
});

test('buildXgMomentumRankedRows returns newest-first rows with plain-English finishing verdicts', () => {
  const older = makeMatch({
    id: 'm-old',
    date: '01/09/2026',
    score: '1-1',
    result: 'D',
    xGFor: 2.3,
    xGAgainst: 0.7,
  });
  const newer = makeMatch({
    id: 'm-new',
    date: '08/09/2026',
    score: '3-0',
    result: 'W',
    xGFor: 1.8,
    xGAgainst: 0.6,
  });

  const rows = buildXgMomentumRankedRows([older, newer]);
  assert.equal(rows[0].match.id, 'm-new');
  assert.equal(rows[0].goalsFor, 3);
  assert.ok(rows[0].verdict.includes('Dominated chances'));

  assert.equal(rows[1].match.id, 'm-old');
  assert.ok(rows[1].verdict.includes('Wasteful finishing'));
  assert.equal(rows[1].verdictTone, 'amber');

  const outCreated = describeMatchXgVerdict(-0.9, -0.2);
  assert.equal(outCreated.tone, 'rose');
});

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 901,
    name: 'L. Silveira',
    age: 21,
    nationality: 'Portugal',
    primaryPosition: 'CB',
    secondaryPositions: ['DM'],
    currentClub: 'Sporting CP',
    shortlistOrigin: 'in_game_shortlist',
    currentWagePw: 18_000,
    transferValue: 6_500_000,
    isFreeAgent: false,
    contractExpiryMonths: 24,
    demandedWageEur: 22_000,
    attributes: {
      pace: 16,
      tackling: 16,
      stamina: 15,
      passing: 13,
      marking: 15,
    },
    ...overrides,
  };
}

test('R308: SCATTER_METRICS exposes 8 per-90, 6 profile/financial, all 47 attributes, and zero raw CA/PA fields', () => {
  const per90Group = SCATTER_METRIC_GROUPS.find((g) => g.id === 'per90');
  const profileGroup = SCATTER_METRIC_GROUPS.find((g) => g.id === 'profile');
  const attrCount = SCATTER_METRIC_GROUPS.filter(
    (g) => g.id !== 'per90' && g.id !== 'profile',
  ).reduce((sum, g) => sum + g.metrics.length, 0);

  assert.equal(per90Group?.metrics.length, 8);
  assert.equal(profileGroup?.metrics.length, 6);
  assert.equal(attrCount, 47);
  assert.equal(SCATTER_METRICS.length, 61);

  // Zero Raw CA/PA Guarantee
  const forbiddenIds = new Set([
    'ca',
    'pa',
    'currentAbility',
    'potentialAbility',
    'rawCa',
    'rawPa',
    'current_ability',
    'potential_ability',
  ]);
  for (const metric of SCATTER_METRICS) {
    assert.equal(forbiddenIds.has(metric.id), false, `Forbidden metric id exposed: ${metric.id}`);
    assert.ok(
      !/\b(?:raw\s*)?(?:ca|pa)\b|current ability|potential ability/i.test(metric.label),
      `Forbidden raw CA/PA label exposed: ${metric.label}`,
    );
  }

  // Age and Weekly Wage are lower-is-better; attributes and per-90 outputs are higher-is-better
  assert.equal(getScatterMetricDefinition('age').higherIsBetter, false);
  assert.equal(getScatterMetricDefinition('wagePw').higherIsBetter, false);
  assert.equal(getScatterMetricDefinition('pace').higherIsBetter, true);
  assert.equal(getScatterMetricDefinition('prPassesPer90').higherIsBetter, true);
  assert.equal(getScatterMetricDefinition('xGPer90').supportsTargets, false);
  assert.equal(getScatterMetricDefinition('tackling').supportsTargets, true);
});

test('R308: extractPlayerScatterValue & extractTargetScatterValue handle shared axes, fallbacks, and match-only nulls', () => {
  const player = makePlayer({ pressuresPer90: 14.2, rating: 7.35, wagePw: 1800 });
  assert.equal(extractPlayerScatterValue(player, 'prPassesPer90'), 3.2);
  assert.equal(extractPlayerScatterValue(player, 'drbPer90'), 1.4);
  assert.equal(extractPlayerScatterValue(player, 'pressuresPer90'), 14.2);
  assert.equal(extractPlayerScatterValue(player, 'pace'), 15);
  assert.equal(extractPlayerScatterValue(player, 'ability'), 3.5);

  const target = makeTarget({ currentWagePw: 0, demandedWageEur: 14_500 });
  assert.equal(extractTargetScatterValue(target, 'age'), 21);
  assert.equal(extractTargetScatterValue(target, 'wagePw'), 14_500);
  assert.equal(extractTargetScatterValue(target, 'marketValue'), 6_500_000);
  assert.equal(extractTargetScatterValue(target, 'pace'), 16);
  assert.equal(extractTargetScatterValue(target, 'tackling'), 16);
  // Match-only metrics return null so targets are never plotted at zero
  assert.equal(extractTargetScatterValue(target, 'xGPer90'), null);
  assert.equal(extractTargetScatterValue(target, 'rating'), null);
  assert.equal(extractTargetScatterValue(target, 'ability'), null);

  // Key attribute fallback (keyPace / keyStamina / keyVision / keyDecision)
  const keyOnlyTarget = makeTarget({
    attributes: { keyPace: 17, keyStamina: 14, keyVision: 15, keyDecision: 13 },
  });
  assert.equal(extractTargetScatterValue(keyOnlyTarget, 'pace'), 17);
  assert.equal(extractTargetScatterValue(keyOnlyTarget, 'stamina'), 14);
  assert.equal(extractTargetScatterValue(keyOnlyTarget, 'vision'), 15);
  assert.equal(extractTargetScatterValue(keyOnlyTarget, 'decisions'), 13);
});

test('R308: computeScatterAxisBounds & formatScatterMetricValue produce clean scales and ticks', () => {
  const attrBounds = computeScatterAxisBounds('attribute', [11, 14, 17]);
  assert.equal(attrBounds.min, 6);
  assert.equal(attrBounds.max, 20);

  const starBounds = computeScatterAxisBounds('stars', [2.5, 4.0]);
  assert.deepEqual(starBounds, { min: 1, max: 5, ticks: [1, 3, 5] });

  const pctBounds = computeScatterAxisBounds('percent', [42, 78]);
  assert.deepEqual(pctBounds, { min: 0, max: 100, ticks: [0, 50, 100] });

  const per90Bounds = computeScatterAxisBounds('per90', [0.2, 0.8]);
  assert.equal(per90Bounds.min, 0);
  assert.ok(per90Bounds.max >= 0.9);

  assert.equal(formatScatterMetricValue('age', 21, '€'), '21y');
  assert.equal(formatScatterMetricValue('stars', 3.5, '€'), '3.5★');
  assert.equal(formatScatterMetricValue('percent', 72.4, '€'), '72%');
  assert.equal(formatScatterMetricValue('per90', 1.25, '€'), '1.25');
  assert.equal(formatScatterMetricValue('rating', 0, '€'), '--');
});

test('R308: classifyCustomScatterQuadrant, corner labels, and rankScatterExplorerEntries respond deterministically to polarity and axis swaps', () => {
  const pace = getScatterMetricDefinition('pace');
  const tackling = getScatterMetricDefinition('tackling');
  const wage = getScatterMetricDefinition('wagePw');

  // Higher-is-better pair: Pace vs Tackling
  assert.deepEqual(classifyCustomScatterQuadrant(pace, tackling, 16, 16, 14, 14), {
    label: 'Upgrade Zone',
    tone: 'emerald',
  });
  assert.deepEqual(classifyCustomScatterQuadrant(pace, tackling, 12, 12, 14, 14), {
    label: 'Depth Risk',
    tone: 'rose',
  });
  assert.equal(classifyCustomScatterQuadrant(pace, tackling, 16, 12, 14, 14).label, 'Pace Leader');
  assert.equal(classifyCustomScatterQuadrant(tackling, pace, 12, 16, 14, 14).label, 'Pace Leader');

  // Lower-is-better X axis (Weekly Wage) vs Higher-is-better Y axis (Tackling)
  const wageCorners = getCustomQuadrantCornerLabels(wage, tackling, null);
  assert.equal(wageCorners.bestCorner, 'top-left');
  assert.equal(wageCorners.worstCorner, 'bottom-right');
  assert.equal(
    classifyCustomScatterQuadrant(wage, tackling, 1000, 16, 5000, 14).label,
    'Upgrade Zone',
  );

  // Unified ranking across squad player + shortlist target, plus deterministic swap re-ordering
  const squadDef = makePlayer({
    id: 'cb-1',
    name: 'W. Saliba',
    position: 'CB',
    status: 'Starter',
    attributes: { ...makePlayer().attributes, pace: 17, tackling: 13 },
  });
  const targetDef = makeTarget({
    uid: 901,
    name: 'L. Silveira',
    primaryPosition: 'CB',
    attributes: { pace: 13, tackling: 17 },
  });

  const entriesXY: ScatterPlotEntry[] = [
    { kind: 'squad', id: 'squad:cb-1', player: squadDef, xVal: 17, yVal: 13 },
    { kind: 'target', id: 'target:901', target: targetDef, xVal: 13, yVal: 17 },
  ];
  const rankedXY = rankScatterExplorerEntries(entriesXY, pace, tackling, 14, 14, null);
  assert.equal(rankedXY[0].entry.id, 'target:901');
  assert.equal(rankedXY[0].quadrantLabel, 'Tackling Leader');

  // Swap X and Y -> Tackling on X, Pace on Y
  const entriesYX: ScatterPlotEntry[] = [
    { kind: 'squad', id: 'squad:cb-1', player: squadDef, xVal: 13, yVal: 17 },
    { kind: 'target', id: 'target:901', target: targetDef, xVal: 17, yVal: 13 },
  ];
  const rankedYX = rankScatterExplorerEntries(entriesYX, tackling, pace, 14, 14, null);
  assert.equal(rankedYX[0].entry.id, 'squad:cb-1');
  assert.equal(rankedYX[0].quadrantLabel, 'Pace Leader');
});

test('R308: InteractiveScatterExplorer renders grouped axis pickers & overlay controls', () => {
  const t1 = makeTarget({ uid: 101, name: 'Target One' });
  const t2 = makeTarget({ uid: 102, name: 'Target Two' });

  const html = renderToStaticMarkup(
    React.createElement(InteractiveScatterExplorer, {
      players: [
        makePlayer({ id: 'p-1', name: 'W. Saliba', position: 'CB', status: 'Starter' }),
        makePlayer({ id: 'p-2', name: 'B. White', position: 'RB', status: 'Rotation' }),
      ],
      recruitmentTargets: [t1, t2],
    }),
  );

  assert.ok(html.includes('Select X axis metric'));
  assert.ok(html.includes('Select Y axis metric'));
  assert.ok(html.includes('Swap X and Y axes'));
  assert.ok(html.includes('Per-90 Outputs'));
  assert.ok(html.includes('Profile &amp; Financial'));
  assert.ok(html.includes('Technical Attributes'));
  assert.ok(html.includes('Mental Attributes'));
  assert.ok(html.includes('Physical Attributes'));
  assert.ok(html.includes('Goalkeeping Attributes'));
  assert.ok(html.includes('Overlay Shortlist Targets (2)'));
  assert.ok(html.includes('Starters'));
  assert.ok(html.includes('Squad Avg'));
  assert.ok(!html.includes('Current Ability'));
  assert.ok(!html.includes('Potential Ability'));
});

test('mobileChartHelpers covers xgTrend/sparkline geometry, target fallbacks, corner labels, and xG verdicts', () => {
  // getResponsiveChartBox for xgTrend and sparkline on mobile vs desktop
  const xgMob = getResponsiveChartBox('xgTrend', true);
  const xgDesk = getResponsiveChartBox('xgTrend', false);
  assert.equal(xgMob.width, 360);
  assert.equal(xgDesk.width, 540);
  assert.ok(xgMob.hitRadius > xgDesk.hitRadius);

  const spMob = getResponsiveChartBox('sparkline', true);
  const spDesk = getResponsiveChartBox('sparkline', false);
  assert.equal(spMob.width, 320);
  assert.equal(spDesk.width, 360);

  // extractTargetScatterValue edge cases and demandedWageEur fallback
  const sparseTarget = makeTarget({
    age: 0,
    currentWagePw: 0,
    demandedWageEur: 45000,
    transferValue: 0,
    attributes: undefined,
  });
  assert.equal(extractTargetScatterValue(sparseTarget, 'age'), null);
  assert.equal(extractTargetScatterValue(sparseTarget, 'wagePw'), 45000);
  assert.equal(extractTargetScatterValue(sparseTarget, 'marketValue'), null);
  assert.equal(extractTargetScatterValue(sparseTarget, 'pace'), null);

  const noWageTarget = makeTarget({
    currentWagePw: 0,
    demandedWageEur: 0,
    attributes: {},
  });
  assert.equal(extractTargetScatterValue(noWageTarget, 'wagePw'), null);
  assert.equal(extractTargetScatterValue(noWageTarget, 'pace'), null);

  // getCustomQuadrantCornerLabels for all 4 presets + all 4 polarity combinations
  const pace = getScatterMetricDefinition('pace');
  const tackling = getScatterMetricDefinition('tackling');
  const age = getScatterMetricDefinition('age');
  const wage = getScatterMetricDefinition('wagePw');

  assert.equal(getCustomQuadrantCornerLabels(pace, tackling, 'ageValue').bestCorner, 'top-left');
  assert.equal(
    getCustomQuadrantCornerLabels(pace, tackling, 'attackOutput').bestCorner,
    'top-right',
  );
  assert.equal(
    getCustomQuadrantCornerLabels(pace, tackling, 'transitionEngine').bestCorner,
    'top-right',
  );
  assert.equal(
    getCustomQuadrantCornerLabels(pace, tackling, 'valueEfficiency').bestCorner,
    'top-left',
  );
  assert.equal(getCustomQuadrantCornerLabels(pace, tackling, null).bestCorner, 'top-right');
  assert.equal(getCustomQuadrantCornerLabels(pace, age, null).bestCorner, 'bottom-right');
  assert.equal(getCustomQuadrantCornerLabels(wage, age, null).bestCorner, 'bottom-left');

  // describeMatchXgVerdict all 5 outcomes
  assert.equal(describeMatchXgVerdict(1.2, 0.1).tone, 'emerald');
  assert.equal(describeMatchXgVerdict(0.8, -0.7).tone, 'amber');
  assert.equal(describeMatchXgVerdict(0.1, 0.9).tone, 'sky');
  assert.equal(describeMatchXgVerdict(-0.9, -0.1).tone, 'rose');
  assert.match(describeMatchXgVerdict(0.1, 0.0).verdict, /Tight xG battle/);
  assert.match(describeMatchXgVerdict(-0.1, 0.0).verdict, /Tight xG battle/);
});

test('R753: rankScatterExplorerEntries handles 2,500+ targets without spread overflow and preserves deterministic tie-breaking', () => {
  const pace = getScatterMetricDefinition('pace');
  const stamina = getScatterMetricDefinition('stamina');
  const entries: ScatterPlotEntry[] = [
    {
      kind: 'target',
      id: 'target:tie-b',
      target: makeTarget({ uid: 9902, name: 'Bravo Target' }),
      xVal: 18,
      yVal: 18,
    },
    {
      kind: 'target',
      id: 'target:tie-a',
      target: makeTarget({ uid: 9901, name: 'Alpha Target' }),
      xVal: 18,
      yVal: 18,
    },
  ];
  for (let i = 0; i < 2500; i += 1) {
    entries.push({
      kind: 'target',
      id: `target:${i}`,
      target: makeTarget({ uid: i + 1, name: `Scout ${i}` }),
      xVal: 5 + (i % 12),
      yVal: 5 + ((i * 7) % 12),
    });
  }

  const ranked = rankScatterExplorerEntries(entries, pace, stamina, 11, 11, null);
  assert.equal(ranked.length, 2502);
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[0].entry.id, 'target:tie-a');
  assert.equal(ranked[1].rank, 2);
  assert.equal(ranked[1].entry.id, 'target:tie-b');
  assert.equal(ranked[ranked.length - 1].rank, 2502);
});
