import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMultiPlayerComparison,
  computeRelativePercentile,
  estimateDivisionPercentile,
  getPercentileBucket,
  normalizePlayerForComparison,
} from './playerComparisonEngine';
import { RecruitmentTarget } from '../types/fmSave';
import { PlayerRecord } from '../types/fm27';

const makeTarget = (
  uid: number,
  name: string,
  pos: string,
  pace: number,
  passing: number,
): RecruitmentTarget => ({
  uid,
  name,
  age: 22,
  nationality: 'BEL',
  primaryPosition: pos,
  isFreeAgent: true,
  contractExpiryMonths: 0,
  demandedWageEur: 450,
  attributes: {
    pace,
    acceleration: pace - 1,
    stamina: 14,
    passing,
    finishing: 12,
    tackling: 11,
    decisions: 13,
    workRate: 15,
    determination: 16,
    firstTouch: 13,
  },
});

test('normalizePlayerForComparison maps RecruitmentTarget key* fallbacks', () => {
  const target: RecruitmentTarget = {
    uid: 99,
    name: 'Fallback Scout',
    age: 21,
    nationality: 'NED',
    primaryPosition: 'MC',
    isFreeAgent: true,
    contractExpiryMonths: 0,
    demandedWageEur: 300,
    attributes: {
      keyPace: 16,
      keyVision: 14,
      keyDecision: 13,
      keyStamina: 15,
    },
  };
  const normalized = normalizePlayerForComparison(target);
  assert.equal(normalized.id, 'target-99');
  assert.equal(normalized.attributes.pace, 16);
  assert.equal(normalized.attributes.vision, 14);
  assert.equal(normalized.attributes.decisions, 13);
  assert.equal(normalized.attributes.stamina, 15);
});

test('buildMultiPlayerComparison caps at 3 players and identifies leaders', () => {
  const t1 = makeTarget(1, 'Alpha', 'ST', 17, 11);
  const t2 = makeTarget(2, 'Beta', 'ST', 13, 16);
  const t3 = makeTarget(3, 'Gamma', 'ST', 15, 14);
  const t4 = makeTarget(4, 'Delta', 'ST', 18, 18);

  const dataset = buildMultiPlayerComparison([t1, t2, t3, t4]);
  assert.equal(dataset.players.length, 3);
  assert.equal(dataset.colors.length, 3);
  assert.equal(dataset.isGk, false);
  assert.equal(dataset.radarAxes.length, 6);
  assert.equal(dataset.pizzaSlices.length, 8);
  assert.equal(dataset.barMetrics.length, 8);

  const paceAxis = dataset.radarAxes.find((a) => a.key === 'pace');
  assert.ok(paceAxis);
  assert.equal(paceAxis.leaderIndex, 0);

  const passingAxis = dataset.radarAxes.find((a) => a.key === 'passing');
  assert.ok(passingAxis);
  assert.equal(passingAxis.leaderIndex, 1);
});

test('getPercentileBucket classifies percentiles cleanly', () => {
  assert.equal(getPercentileBucket(90), 'Elite');
  assert.equal(getPercentileBucket(72), 'Strong');
  assert.equal(getPercentileBucket(50), 'Solid');
  assert.equal(getPercentileBucket(20), 'Developing');
});

function makeBaselinePlayer(id: string, attributes: Record<string, number>): PlayerRecord {
  return { id, name: id, attributes } as unknown as PlayerRecord;
}

function makeKeeper(id: string, overrides: Record<string, number> = {}): PlayerRecord {
  return {
    id,
    name: id,
    position: 'GK',
    age: 28,
    wagePw: 700,
    status: 'Starter',
    ipRole: 'Goalkeeper',
    attributes: {
      reflexes: 15,
      handling: 14,
      oneOnOnes: 13,
      aerialReach: 14,
      commandOfArea: 13,
      kicking: 12,
      agility: 15,
      positioning: 14,
      decisions: 14,
      ...overrides,
    },
  } as unknown as PlayerRecord;
}

test('estimateDivisionPercentile clamps unknown or out-of-range attributes to 5..99', () => {
  assert.equal(estimateDivisionPercentile(10), 43);
  assert.equal(estimateDivisionPercentile(20), 99);
  assert.equal(estimateDivisionPercentile(0), 5);
  assert.equal(estimateDivisionPercentile(Number.NaN), 5);
});

test('computeRelativePercentile falls back to the division estimate without enough baseline data', () => {
  const fallback = estimateDivisionPercentile(14);
  assert.equal(computeRelativePercentile(14, 'passing'), fallback);
  assert.equal(
    computeRelativePercentile(14, 'passing', [
      makeBaselinePlayer('a', { passing: 12 }),
      makeBaselinePlayer('b', { passing: 13 }),
    ]),
    fallback,
  );
  assert.equal(
    computeRelativePercentile(14, 'passing', [
      makeBaselinePlayer('a', { passing: 0 }),
      makeBaselinePlayer('b', { passing: 0 }),
      makeBaselinePlayer('c', { passing: 0 }),
    ]),
    fallback,
  );
});

test('computeRelativePercentile ranks against the squad and keeps ties at half weight', () => {
  const baseline = [
    makeBaselinePlayer('a', { passing: 8 }),
    makeBaselinePlayer('b', { passing: 10 }),
    makeBaselinePlayer('c', { passing: 12 }),
  ];
  assert.equal(computeRelativePercentile(12, 'passing', baseline), 83);
  assert.equal(computeRelativePercentile(8, 'passing', baseline), 17);
  assert.equal(computeRelativePercentile(20, 'passing', baseline), 99);
  assert.equal(computeRelativePercentile(1, 'passing', baseline), 5);

  const tied = [
    makeBaselinePlayer('a', { passing: 10 }),
    makeBaselinePlayer('b', { passing: 10 }),
    makeBaselinePlayer('c', { passing: 14 }),
    makeBaselinePlayer('d', { passing: 14 }),
  ];
  assert.equal(computeRelativePercentile(14, 'passing', tied), 75);
});

test('buildMultiPlayerComparison switches to goalkeeper axes when every selection is a keeper', () => {
  const dataset = buildMultiPlayerComparison([
    makeKeeper('gk1'),
    makeKeeper('gk2', { reflexes: 13 }),
  ]);

  assert.equal(dataset.isGk, true);
  assert.equal(dataset.players.length, 2);
  assert.deepEqual(
    dataset.radarAxes.map((axis) => axis.key),
    ['reflexes', 'handling', 'aerialReach', 'commandOfArea', 'agility', 'positioning'],
  );
  assert.ok(dataset.barMetrics.some((axis) => axis.key === 'kicking'));
  assert.ok(dataset.barMetrics.some((axis) => axis.key === 'oneOnOnes'));
});

test('buildMultiPlayerComparison leaves the leader unset when two players tie on an axis', () => {
  const dataset = buildMultiPlayerComparison([
    makeTarget(1, 'Twin A', 'ST', 15, 10),
    makeTarget(2, 'Twin B', 'ST', 15, 10),
  ]);

  assert.ok(dataset.radarAxes.every((axis) => axis.leaderIndex === null));
});

test('buildMultiPlayerComparison mixes squad players and targets without changing their source', () => {
  const dataset = buildMultiPlayerComparison([
    makeKeeper('squad-keeper'),
    makeTarget(7, 'Scouted Striker', 'ST', 12, 12),
  ]);

  assert.equal(dataset.isGk, false);
  assert.deepEqual(
    dataset.players.map((player) => player.source),
    ['squad', 'target'],
  );
  assert.deepEqual(dataset.colors, ['#10b981', '#38bdf8']);
  assert.equal(dataset.players[0].subtitle, 'Starter · GK');
  assert.equal(dataset.players[1].id, 'target-7');
});

test('normalizePlayerForComparison prefers positive demandedWageEur, falls back to currentWagePw, and returns 0 when missing or invalid', () => {
  const baseTarget: RecruitmentTarget = {
    uid: 201,
    name: 'Wage Scout',
    age: 24,
    nationality: 'BEL',
    primaryPosition: 'MC',
    isFreeAgent: false,
    contractExpiryMonths: 12,
    demandedWageEur: 900,
    attributes: {},
  };

  assert.equal(normalizePlayerForComparison({ ...baseTarget, currentWagePw: 650 }).wagePw, 900);
  assert.equal(
    normalizePlayerForComparison({ ...baseTarget, demandedWageEur: 0, currentWagePw: 650 }).wagePw,
    650,
  );
  assert.equal(normalizePlayerForComparison({ ...baseTarget, currentWagePw: 0 }).wagePw, 900);
  assert.equal(normalizePlayerForComparison({ ...baseTarget, currentWagePw: -100 }).wagePw, 900);
  assert.equal(
    normalizePlayerForComparison({ ...baseTarget, currentWagePw: Number.NaN }).wagePw,
    900,
  );
  assert.equal(
    normalizePlayerForComparison({ ...baseTarget, currentWagePw: Number.POSITIVE_INFINITY }).wagePw,
    900,
  );
  assert.equal(
    normalizePlayerForComparison({ ...baseTarget, currentWagePw: 0, demandedWageEur: 0 }).wagePw,
    0,
  );
  assert.equal(
    normalizePlayerForComparison({
      ...baseTarget,
      currentWagePw: null,
      demandedWageEur: -250,
    }).wagePw,
    0,
  );
  assert.equal(
    normalizePlayerForComparison({
      ...baseTarget,
      currentWagePw: undefined,
      demandedWageEur: Number.NaN,
    }).wagePw,
    0,
  );
});

test('normalizePlayerForComparison keeps explicit standard attributes ahead of key* fallbacks and normalizes missing bio fields', () => {
  const target: RecruitmentTarget = {
    uid: 202,
    name: 'Precedence Scout',
    age: -5,
    nationality: 'FRA',
    primaryPosition: ' ',
    isFreeAgent: true,
    contractExpiryMonths: 0,
    demandedWageEur: 0,
    attributes: {
      pace: 12,
      vision: 11,
      decisions: 10,
      stamina: 9,
      keyPace: 18,
      keyVision: 18,
      keyDecision: 18,
      keyStamina: 18,
    },
  };

  const normalized = normalizePlayerForComparison(target);
  assert.equal(normalized.position, '\u2014');
  assert.equal(normalized.age, 0);
  assert.equal(normalized.wagePw, 0);
  assert.equal(normalized.attributes.pace, 12);
  assert.equal(normalized.attributes.vision, 11);
  assert.equal(normalized.attributes.decisions, 10);
  assert.equal(normalized.attributes.stamina, 9);
});

test('R260: buildMultiPlayerComparison emits null for missing/0 attributes and computes leaderIndex strictly over decoded values', () => {
  const missingFin: RecruitmentTarget = {
    ...makeTarget(901, 'Missing Finisher', 'STC', 12, 12),
    attributes: {
      ...makeTarget(901, 'Missing Finisher', 'STC', 12, 12).attributes,
      finishing: undefined,
      pace: 0,
    },
  };
  const finNine: RecruitmentTarget = {
    ...makeTarget(902, 'Nine Finisher', 'STC', 12, 12),
    attributes: {
      ...makeTarget(902, 'Nine Finisher', 'STC', 12, 12).attributes,
      finishing: 9,
      pace: 0,
    },
  };

  const dataset = buildMultiPlayerComparison([missingFin, finNine]);
  const finAxis = dataset.radarAxes.find((a) => a.key === 'finishing');
  assert.ok(finAxis);
  assert.deepEqual(finAxis.values, [null, 9]);
  assert.equal(finAxis.percentiles[0], null);
  assert.equal(finAxis.buckets[0], null);
  assert.ok(typeof finAxis.percentiles[1] === 'number');
  assert.equal(finAxis.leaderIndex, 1);

  const paceAxis = dataset.radarAxes.find((a) => a.key === 'pace');
  assert.ok(paceAxis);
  assert.deepEqual(paceAxis.values, [null, null]);
  assert.deepEqual(paceAxis.percentiles, [null, null]);
  assert.deepEqual(paceAxis.buckets, [null, null]);
  assert.equal(paceAxis.leaderIndex, null);
});

test('R401: buildMultiPlayerComparison selects defender, attacker, midfielder, and GK pizza profiles via fmPositionParser', () => {
  const defenderLabels = [
    'Tackling',
    'Marking',
    'Positioning',
    'Jumping',
    'Pace',
    'Stamina',
    'Passing',
    'Decisions',
  ];
  const attackerLabels = [
    'Finishing',
    'Off Ball',
    '1st Touch',
    'Passing',
    'Pace',
    'Accel.',
    'Decisions',
    'Work Rate',
  ];
  const midfielderLabels = [
    'Passing',
    '1st Touch',
    'Vision',
    'Decisions',
    'Work Rate',
    'Stamina',
    'Pace',
    'Tackling',
  ];
  const gkLabels = [
    'Reflexes',
    'Handling',
    '1v1s',
    'Aerial',
    'Command',
    'Kicking',
    'Positioning',
    'Decisions',
  ];

  // Standard parenthesized, multi-flank, slash-compound, and compact defenders
  for (const pos of [
    'D (C)',
    'D (L)',
    'D (R)',
    'D (LC)',
    'D (RC)',
    'D (RLC)',
    'D/WB (RL)',
    'LB',
    'RB',
    'DM',
  ]) {
    const dataset = buildMultiPlayerComparison([
      makeTarget(1, `Def ${pos}`, pos, 13, 12),
      makeTarget(2, 'Partner', 'D (LC)', 12, 11),
    ]);
    assert.equal(dataset.isGk, false);
    assert.deepEqual(
      dataset.pizzaSlices.map((s) => s.label),
      defenderLabels,
      `Expected defender pizza slices for ${pos}`,
    );
  }

  // Attackers including multi-flank and slash-compound AM strings
  for (const pos of ['ST (C)', 'AM (RLC)', 'M/AM (RLC)', 'M/AM (C)']) {
    const dataset = buildMultiPlayerComparison([makeTarget(10, `Att ${pos}`, pos, 15, 14)]);
    assert.deepEqual(
      dataset.pizzaSlices.map((s) => s.label),
      attackerLabels,
      `Expected attacker pizza slices for ${pos}`,
    );
  }

  // Central and wide midfielders
  for (const pos of ['M (C)', 'M (L)', 'M (R)', 'M (LC)']) {
    const dataset = buildMultiPlayerComparison([makeTarget(20, `Mid ${pos}`, pos, 14, 15)]);
    assert.deepEqual(
      dataset.pizzaSlices.map((s) => s.label),
      midfielderLabels,
      `Expected midfielder pizza slices for ${pos}`,
    );
  }

  // Goalkeeper canonical parsing
  const gkDataset = buildMultiPlayerComparison([
    { ...makeKeeper('gk-c'), position: 'GK (C)' },
    makeKeeper('gk-plain'),
  ]);
  assert.equal(gkDataset.isGk, true);
  assert.deepEqual(
    gkDataset.pizzaSlices.map((s) => s.label),
    gkLabels,
  );
});

test('R402: buildMultiPlayerComparison filters outfielders out of squadBaseline for 2-GK squads and uses division estimate fallback (71st pct)', () => {
  const starterGk = makeKeeper('gk-starter', {
    positioning: 14,
    decisions: 14,
    agility: 14,
  });
  const backupGk = makeKeeper('gk-backup', {
    positioning: 11,
    decisions: 11,
    agility: 11,
  });
  const outfielders = Array.from({ length: 22 }, (_, i) => ({
    id: `out-${i + 1}`,
    name: `Outfielder ${i + 1}`,
    position: i < 8 ? 'DC' : i < 16 ? 'MC' : 'ST',
    age: 24,
    wagePw: 600,
    status: 'Starter',
    attributes: {
      positioning: 16,
      decisions: 16,
      agility: 16,
      pace: 16,
      passing: 16,
      stamina: 16,
      finishing: 16,
      tackling: 16,
    },
  })) as unknown as PlayerRecord[];
  const squad24 = [starterGk, backupGk, ...outfielders];

  const dataset = buildMultiPlayerComparison([starterGk, backupGk], squad24);
  assert.equal(dataset.isGk, true);

  // Only 2 GKs remain after filtering -> falls back to estimateDivisionPercentile(14) = 71 (not 6!)
  const expectedDivisionPct = estimateDivisionPercentile(14);
  assert.equal(expectedDivisionPct, 71);

  const radarPos = dataset.radarAxes.find((a) => a.key === 'positioning');
  const radarAgi = dataset.radarAxes.find((a) => a.key === 'agility');
  const barDec = dataset.barMetrics.find((a) => a.key === 'decisions');
  const pizzaPos = dataset.pizzaSlices.find((a) => a.key === 'positioning');

  assert.equal(radarPos?.percentiles[0], 71);
  assert.equal(radarAgi?.percentiles[0], 71);
  assert.equal(barDec?.percentiles[0], 71);
  assert.equal(pizzaPos?.percentiles[0], 71);
});

test('R402: buildMultiPlayerComparison handles 0-GK, 1-GK, and 3-GK squadBaseline cohorts cleanly', () => {
  const gk1 = makeKeeper('gk1', { positioning: 14, reflexes: 16 });
  const gk2 = makeKeeper('gk2', { positioning: 12, reflexes: 13 });
  const gk3 = makeKeeper('gk3', { positioning: 10, reflexes: 10 });
  const outfielders = Array.from({ length: 6 }, (_, i) => ({
    id: `mc-${i}`,
    name: `Mid ${i}`,
    position: 'MC',
    age: 24,
    wagePw: 500,
    status: 'Starter',
    attributes: { positioning: 18, agility: 18, decisions: 18 },
  })) as unknown as PlayerRecord[];

  // 0-GK baseline -> division fallback
  const zeroGk = buildMultiPlayerComparison([gk1, gk2], outfielders);
  assert.equal(zeroGk.radarAxes.find((a) => a.key === 'positioning')?.percentiles[0], 71);

  // 1-GK baseline -> division fallback
  const oneGk = buildMultiPlayerComparison([gk1, gk2], [gk1, ...outfielders]);
  assert.equal(oneGk.radarAxes.find((a) => a.key === 'positioning')?.percentiles[0], 71);

  // 3-GK baseline -> ranks strictly within the 3 GKs: ((2 + 0.5) / 3) * 100 = 83
  const threeGk = buildMultiPlayerComparison([gk1, gk2], [gk1, gk2, gk3, ...outfielders]);
  assert.equal(threeGk.radarAxes.find((a) => a.key === 'positioning')?.percentiles[0], 83);
});

test('R402: buildMultiPlayerComparison excludes goalkeepers from squadBaseline when comparing outfielders or mixed pairs', () => {
  const outA = makeTarget(1, 'Striker A', 'ST', 10, 10);
  const outB = makeTarget(2, 'Striker B', 'ST', 14, 14);
  const outfieldBaseline = Array.from({ length: 4 }, (_, i) => ({
    id: `out-${i}`,
    name: `Out ${i}`,
    position: 'MC',
    age: 24,
    wagePw: 500,
    status: 'Starter',
    attributes: {
      pace: 14,
      passing: 14,
      stamina: 14,
      finishing: 14,
      tackling: 14,
      decisions: 14,
    },
  })) as unknown as PlayerRecord[];
  const gkBaseline = Array.from({ length: 4 }, (_, i) =>
    makeKeeper(`gk-${i}`, {
      pace: 1,
      passing: 1,
      stamina: 1,
      finishing: 1,
      tackling: 1,
      decisions: 1,
    }),
  );

  const withoutGks = buildMultiPlayerComparison([outA, outB], outfieldBaseline);
  const withGks = buildMultiPlayerComparison([outA, outB], [...outfieldBaseline, ...gkBaseline]);
  assert.equal(withGks.isGk, false);
  assert.deepEqual(withGks.radarAxes, withoutGks.radarAxes);
  assert.deepEqual(withGks.pizzaSlices, withoutGks.pizzaSlices);
  assert.deepEqual(withGks.barMetrics, withoutGks.barMetrics);

  // Mixed GK + outfield comparison: isGk is false, filters baseline to outfielders cleanly
  const mixed = buildMultiPlayerComparison(
    [makeKeeper('gk-mix', { pace: 8 }), outA],
    [...outfieldBaseline, ...gkBaseline],
  );
  assert.equal(mixed.isGk, false);
  assert.equal(mixed.radarAxes.find((a) => a.key === 'pace')?.percentiles[1], 5);
});
