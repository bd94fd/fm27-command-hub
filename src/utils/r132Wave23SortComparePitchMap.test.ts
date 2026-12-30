import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { MISSING_VALUE } from './displayValue';
import {
  buildEnrichedSquadRows,
  filterAndSortSquadRows,
  readSquadSortNumericValue,
  type SquadSortKey,
} from './squadViewHelpers';
import {
  SQUAD_SORT_CATEGORIES,
  SQUAD_SORT_OPTIONS,
  SQUAD_STATS_SORT_KEYS,
  formatActiveSortBadge,
  getSortOptionsForCategory,
  getSquadSortCategory,
} from './squadSortCatalog';
import { buildHeadToHeadComparison, resolveCompareTrayComparable } from './headToHeadComparison';
import { PitchZoneHeatmap } from '../components/charts/PitchZoneHeatmap';
import { AgeMinutesCurveChart } from '../components/charts/AgeMinutesCurveChart';
import { SquadCompareView } from '../components/squad/SquadCompareView';
import { HeadToHeadPanel } from '../components/HeadToHeadPanel';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: overrides.id ?? 'p-1',
    uid: overrides.uid ?? 1001,
    number: overrides.number ?? 10,
    name: overrides.name ?? 'Test Player',
    position: overrides.position ?? 'MC',
    secondaryPositions: overrides.secondaryPositions,
    apps: overrides.apps ?? '10 (2)',
    minutes: overrides.minutes ?? 900,
    rating: overrides.rating === undefined ? 7.1 : overrides.rating,
    goals: overrides.goals ?? 3,
    xG: overrides.xG ?? 2.4,
    xGPer90: overrides.xGPer90 ?? 0.24,
    assists: overrides.assists ?? 2,
    xA: overrides.xA ?? 1.8,
    xAPer90: overrides.xAPer90 ?? 0.18,
    drbPer90: overrides.drbPer90 ?? 1.5,
    prPassesPer90: overrides.prPassesPer90 ?? 4.2,
    hdrPct: overrides.hdrPct ?? 58,
    intPer90: overrides.intPer90 ?? 1.1,
    tckPct: overrides.tckPct ?? 72,
    personality: overrides.personality ?? 'Balanced',
    age: overrides.age ?? 23,
    ability: overrides.ability ?? 3.5,
    potential: overrides.potential ?? 4.0,
    condition: overrides.condition === undefined ? 92 : overrides.condition,
    sharpness: overrides.sharpness === undefined ? 88 : overrides.sharpness,
    heightCm: overrides.heightCm ?? 181,
    expires: overrides.expires ?? '30/06/2028',
    nation: overrides.nation ?? 'Belgium',
    wagePw: overrides.wagePw ?? 550,
    marketValue: overrides.marketValue === undefined ? 150000 : overrides.marketValue,
    marketValueState: overrides.marketValueState,
    marketValueCapped: overrides.marketValueCapped,
    morale: overrides.morale === undefined ? 'Very Good' : overrides.morale,
    rawMorale: overrides.rawMorale === undefined ? 16 : overrides.rawMorale,
    status: overrides.status ?? 'Starter',
    teamSlot: overrides.teamSlot ?? 0,
    pressuresAttempted:
      overrides.pressuresAttempted === undefined ? 140 : overrides.pressuresAttempted,
    pressuresCompleted:
      overrides.pressuresCompleted === undefined ? 56 : overrides.pressuresCompleted,
    pressuresPer90: 'pressuresPer90' in overrides ? overrides.pressuresPer90 : 14.0,
    pressureSuccessPct:
      overrides.pressureSuccessPct === undefined ? 40 : overrides.pressureSuccessPct,
    xGPrevented: overrides.xGPrevented,
    savesTotal: overrides.savesTotal,
    positionRatings: overrides.positionRatings,
    onTrial: overrides.onTrial,
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 14,
      jumpingReach: 11,
      naturalFitness: 14,
      strength: 12,
      agility: 13,
      balance: 12,
      determination: 14,
      passing: 13,
      finishing: 11,
      tackling: 11,
      firstTouch: 13,
      decisions: 13,
      workRate: 14,
      offTheBall: 12,
      vision: 12,
      technique: 13,
      dribbling: 12,
      ...(overrides.attributes || {}),
    },
    ipRole: overrides.ipRole ?? 'Central Midfielder',
    oopRole: overrides.oopRole ?? 'Central Midfielder',
    notes: overrides.notes ?? '',
  };
}

test('R132: SQUAD_SORT_CATEGORIES cover all 5 categories with unique, cleanly ordered metrics', () => {
  assert.deepEqual(
    SQUAD_SORT_CATEGORIES.map((c) => c.id),
    ['core', 'stats', 'physical', 'contracts', 'attributes'],
  );

  const keys = SQUAD_SORT_OPTIONS.map((o) => o.value);
  assert.equal(new Set(keys).size, keys.length, 'no duplicate sort keys');

  for (const cat of SQUAD_SORT_CATEGORIES) {
    const opts = getSortOptionsForCategory(cat.id);
    assert.ok(opts.length >= 3, `${cat.id} has metrics`);
  }

  // Stats keys set matches stats category exactly
  assert.ok(SQUAD_STATS_SORT_KEYS.has('rating'));
  assert.ok(SQUAD_STATS_SORT_KEYS.has('xGPer90'));
  assert.ok(SQUAD_STATS_SORT_KEYS.has('pressuresPer90'));
  assert.ok(SQUAD_STATS_SORT_KEYS.has('xGPrevented'));
  assert.equal(SQUAD_STATS_SORT_KEYS.has('attr_pace'), false);

  // Category lookup covers all 5 categories and falls back to 'core' for unknown keys
  assert.equal(getSquadSortCategory('position'), 'core');
  assert.equal(getSquadSortCategory('rating'), 'stats');
  assert.equal(getSquadSortCategory('engine'), 'physical');
  assert.equal(getSquadSortCategory('wage'), 'contracts');
  assert.equal(getSquadSortCategory('attr_pace'), 'attributes');
  assert.equal(getSquadSortCategory('unknown_sort_key' as SquadSortKey), 'core');
});

test('R132: filterAndSortSquadRows sorts across new metrics, attributes, GK stats, and keeps missing values last', () => {
  const fastAttacker = makePlayer({
    id: 'a',
    name: 'Alpha Fast',
    position: 'AMR',
    ability: 4.0,
    xG: 6.0,
    xA: 2.0,
    xGPer90: 0.55,
    xAPer90: 0.18,
    prPassesPer90: 3.1,
    drbPer90: 3.6,
    pressuresAttempted: 180,
    pressuresPer90: undefined,
    pressureSuccessPct: 48,
    intPer90: 0.7,
    tckPct: 60,
    hdrPct: 42,
    condition: 98,
    sharpness: 95,
    rawMorale: 19,
    heightCm: 176,
    marketValue: 500000,
    attributes: {
      pace: 17,
      acceleration: 16,
      stamina: 13,
      jumpingReach: 9,
      determination: 14,
      passing: 12,
      finishing: 14,
      tackling: 7,
      firstTouch: 13,
      decisions: 12,
      workRate: 13,
      offTheBall: 15,
    },
  });

  const gk = makePlayer({
    id: 'gk',
    name: 'Bravo Keeper',
    position: 'GK',
    ability: 3.5,
    minutes: 900,
    apps: '10',
    rating: 7.35,
    xGPrevented: 2.15,
    savesTotal: 36,
    pressuresAttempted: null,
    pressuresPer90: null,
    pressureSuccessPct: null,
    heightCm: 192,
    marketValueCapped: true,
    marketValueState: 'capped',
    marketValue: 300_000_000,
    wagePw: 0,
    attributes: {
      pace: 9,
      acceleration: 10,
      stamina: 11,
      jumpingReach: 14,
      determination: 15,
      passing: 10,
      finishing: 3,
      tackling: 4,
      firstTouch: 10,
      decisions: 14,
      workRate: 12,
      offTheBall: 5,
      reflexes: 16,
      handling: 14,
    },
  });

  const unplayedYouth = makePlayer({
    id: 'y',
    name: 'Charlie Youth',
    position: 'ST',
    ability: 2.0,
    minutes: 0,
    apps: '0',
    rating: null,
    goals: 0,
    assists: 0,
    xG: 0,
    xA: 0,
    xGPer90: 0,
    xAPer90: 0,
    prPassesPer90: 0,
    drbPer90: 0,
    intPer90: 0,
    tckPct: 0,
    hdrPct: 0,
    pressuresAttempted: null,
    pressuresPer90: null,
    pressureSuccessPct: null,
    condition: null,
    sharpness: null,
    rawMorale: null,
    marketValue: null,
    wagePw: 120,
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 10,
      jumpingReach: 11,
      determination: 11,
      passing: 9,
      finishing: 11,
      tackling: 6,
      firstTouch: 10,
      decisions: 9,
      workRate: 10,
      offTheBall: 11,
    },
  });

  const extraScores = {
    roleFitById: new Map([
      ['a', 81],
      ['gk', 76],
      ['y', 62],
    ]),
    metaScoreById: new Map([
      ['a', 14.2],
      ['gk', 13.1],
      ['y', 11.4],
    ]),
  };

  const rows = buildEnrichedSquadRows(
    [unplayedYouth, gk, fastAttacker],
    undefined,
    null,
    null,
    extraScores,
  );

  const sortIds = (sortKey: SquadSortKey, sortDir: 'asc' | 'desc' = 'desc') =>
    filterAndSortSquadRows(rows, {
      unit: 'ALL',
      search: '',
      posGroup: 'ALL',
      status: 'ALL',
      expiryYear: 'ALL',
      availability: 'ALL',
      sortKey,
      sortDir,
    }).map((r) => r.player.id);

  assert.deepEqual(sortIds('roleFit'), ['a', 'gk', 'y']);
  assert.deepEqual(sortIds('metaScore'), ['a', 'gk', 'y']);
  assert.deepEqual(sortIds('attr_pace'), ['a', 'y', 'gk']);
  assert.deepEqual(sortIds('attr_reflexes'), ['gk', 'a', 'y']);
  assert.deepEqual(sortIds('xGPrevented'), ['gk', 'a', 'y']);
  assert.deepEqual(sortIds('savesTotal'), ['gk', 'a', 'y']);
  assert.deepEqual(sortIds('heightCm'), ['gk', 'y', 'a']);
  assert.deepEqual(sortIds('pressuresPer90'), ['a', 'gk', 'y']);
  // Capped 300M valuation must NOT beat real numeric value
  assert.deepEqual(sortIds('value'), ['a', 'gk', 'y']);
  // £0/wk wage treated as missing and sorted last even in ascending order
  assert.deepEqual(sortIds('wage', 'asc'), ['y', 'a', 'gk']);
  // Unplayed youth has null xGPer90 so stays last even in ascending order
  assert.deepEqual(sortIds('xGPer90', 'asc'), ['gk', 'a', 'y']);
  assert.equal(readSquadSortNumericValue(rows[0], 'xGPer90'), null);
  assert.equal(readSquadSortNumericValue(rows[2], 'pressuresPer90'), 18);
});

test('R132: formatActiveSortBadge formats every metric category cleanly with -- for missing values', () => {
  const player = makePlayer({
    id: 'p1',
    name: 'Badge Player',
    position: 'AMR',
    xGPrevented: 1.25,
    savesTotal: 14,
    marketValue: 250000,
    condition: 94,
    sharpness: 86,
    heightCm: 183,
  });
  const missingPlayer = makePlayer({
    id: 'p2',
    name: 'Missing Stats',
    position: 'MC',
    minutes: 0,
    apps: '0',
    rating: null,
    condition: null,
    sharpness: null,
    morale: null,
    rawMorale: null,
    marketValueCapped: true,
    marketValueState: 'capped',
    xGPrevented: null,
    pressuresAttempted: null,
    pressuresPer90: null,
  });

  const [row1, row2] = buildEnrichedSquadRows([player, missingPlayer], undefined, null, null, {
    roleFitById: new Map([['p1', 79]]),
    metaScoreById: new Map([['p1', 13.4]]),
  });

  // Always-visible card metrics return null
  assert.equal(formatActiveSortBadge(row1, 'position'), null);
  assert.equal(formatActiveSortBadge(row1, 'stars'), null);
  assert.equal(formatActiveSortBadge(row1, 'wage'), null);

  assert.deepEqual(formatActiveSortBadge(row1, 'roleFit'), { label: 'Role Fit', value: '79%' });
  assert.deepEqual(formatActiveSortBadge(row1, 'metaScore'), { label: 'Meta', value: '13.4' });
  assert.deepEqual(formatActiveSortBadge(row1, 'attr_pace'), { label: 'Pac', value: '13' });
  assert.deepEqual(formatActiveSortBadge(row1, 'xGPer90'), { label: 'xG/90', value: '0.24' });
  assert.deepEqual(formatActiveSortBadge(row1, 'pressuresPer90'), {
    label: 'Pr/90',
    value: '14.0',
  });
  assert.deepEqual(formatActiveSortBadge(row1, 'xGPrevented'), { label: 'xGP', value: '+1.25' });
  assert.deepEqual(formatActiveSortBadge(row1, 'apps'), { label: 'Mins', value: "900'" });
  assert.deepEqual(formatActiveSortBadge(row1, 'appearances'), { label: 'Apps', value: '12' });
  assert.deepEqual(formatActiveSortBadge(row1, 'heightCm'), { label: 'Height', value: '183cm' });
  assert.deepEqual(formatActiveSortBadge(row1, 'durability'), {
    label: 'Durability',
    value: row1.durability.tier,
  });
  assert.deepEqual(formatActiveSortBadge(row1, 'morale'), { label: 'Morale', value: 'Very Good' });
  assert.equal(formatActiveSortBadge(row1, 'value')?.value, '£250K');

  assert.deepEqual(formatActiveSortBadge(row2, 'value'), {
    label: 'Value',
    value: 'Not for sale',
  });
  assert.deepEqual(formatActiveSortBadge(row2, 'xGPrevented'), {
    label: 'xGP',
    value: MISSING_VALUE,
  });
  assert.deepEqual(formatActiveSortBadge(row2, 'morale'), {
    label: 'Morale',
    value: MISSING_VALUE,
  });
});

test('R133: buildHeadToHeadComparison supports GK matchups, shortlist-vs-shortlist, and Compare Tray resolution', () => {
  const gk1 = makePlayer({
    id: 'gk1',
    uid: 501,
    name: 'Romain Jean-Baptiste',
    position: 'GK',
    minutes: 1080,
    rating: 7.22,
    savesTotal: 42,
    xGPrevented: 2.6,
    wagePw: 620,
    attributes: {
      pace: 9,
      acceleration: 10,
      stamina: 11,
      jumpingReach: 13,
      determination: 14,
      passing: 10,
      finishing: 3,
      tackling: 4,
      firstTouch: 10,
      decisions: 13,
      workRate: 11,
      offTheBall: 5,
      reflexes: 15,
      handling: 13,
      aerialReach: 14,
      commandOfArea: 14,
      agility: 13,
      positioning: 13,
    },
  });
  const gk2 = makePlayer({
    id: 'gk2',
    uid: 502,
    name: 'René Vanden Borre',
    position: 'GK',
    minutes: 900,
    rating: 6.95,
    savesTotal: 25,
    xGPrevented: -0.4,
    wagePw: 480,
    attributes: {
      pace: 8,
      acceleration: 9,
      stamina: 10,
      jumpingReach: 12,
      determination: 12,
      passing: 9,
      finishing: 2,
      tackling: 3,
      firstTouch: 9,
      decisions: 12,
      workRate: 10,
      offTheBall: 4,
      reflexes: 13,
      handling: 14,
      aerialReach: 12,
      commandOfArea: 11,
      agility: 14,
      positioning: 13,
    },
  });

  const gkModel = buildHeadToHeadComparison(gk1, gk2);
  assert.equal(gkModel.isGoalkeeperMatchup, true);
  assert.equal(gkModel.mode, 'squad_vs_squad');
  assert.deepEqual(
    gkModel.outputRows.map((r) => r.key),
    ['rating', 'savesPer90', 'xGPrevented'],
  );
  assert.ok(gkModel.edges.some((e) => e.category === 'Shot Stopping'));

  // Shortlist vs shortlist works cleanly
  const targetA: RecruitmentTarget = {
    uid: 9001,
    name: 'Scouted Winger A',
    primaryPosition: 'AMR',
    age: 21,
    nationality: 'Belgium',
    isFreeAgent: false,
    contractExpiryMonths: 12,
    demandedWageEur: 400,
    currentWagePw: 400,
    attributes: { pace: 15, acceleration: 15, dribbling: 14, passing: 12 },
  };
  const targetB: RecruitmentTarget = {
    uid: 9002,
    name: 'Scouted Winger B',
    primaryPosition: 'AMR',
    age: 25,
    nationality: 'Belgium',
    isFreeAgent: false,
    contractExpiryMonths: 18,
    demandedWageEur: 700,
    currentWagePw: 700,
    attributes: { pace: 13, acceleration: 13, dribbling: 12, passing: 13 },
  };
  const shortlistModel = buildHeadToHeadComparison(targetA, targetB);
  assert.equal(shortlistModel.mode, 'shortlist_vs_shortlist');
  assert.equal(shortlistModel.outputRows.length, 0);
  assert.ok(shortlistModel.profileRows.length >= 4);

  // Compare Tray resolves squad entries back to full PlayerRecord (preserving per-90 stats)
  const resolvedSquad = resolveCompareTrayComparable(
    {
      uid: 501,
      name: 'Romain Jean-Baptiste',
      primaryPosition: 'GK',
      age: 25,
      nationality: 'Belgium',
      isFreeAgent: false,
      contractExpiryMonths: 18,
      demandedWageEur: 620,
      attributes: {},
    },
    [gk1, gk2],
  );
  assert.equal('ipRole' in resolvedSquad, true);

  const resolvedShortlist = resolveCompareTrayComparable(targetA, [gk1, gk2]);
  assert.equal('ipRole' in resolvedShortlist, false);
});

test('R133 & R134: Unified SquadCompareView, HeadToHeadPanel, and 14-zone PitchZoneHeatmap render cleanly', () => {
  const p1 = makePlayer({
    id: 'p1',
    name: 'Nathan Kaninda',
    position: 'AMR',
    ability: 4.5,
    wagePw: 625,
  });
  const p2 = makePlayer({
    id: 'p2',
    name: 'Matteo Polizzi',
    position: 'MR, ML, AML, AMR',
    ability: 4.0,
    wagePw: 582,
  });
  const p3 = makePlayer({ id: 'p3', name: 'Flank Wingback', position: 'D/WB (RL)', ability: 3.5 });

  // Unified SquadCompareView renders Head-to-Head inline with streamlined 3-tab switcher (R137)
  const compareHtml = renderToStaticMarkup(
    React.createElement(SquadCompareView, {
      players: [p1, p2, p3],
      onAskAnalyst: () => undefined,
    }),
  );
  assert.match(compareHtml, /Head-to-Head/);
  assert.match(compareHtml, />Charts</);
  assert.match(compareHtml, />Attributes</);
  assert.match(compareHtml, /Who Has the Edge/);
  assert.match(compareHtml, /Ask Analyst Who Should Start/);
  assert.doesNotMatch(compareHtml, /Visual Head-to-Head/);

  // HeadToHeadPanel renders cleanly
  const h2hHtml = renderToStaticMarkup(
    React.createElement(HeadToHeadPanel, {
      model: buildHeadToHeadComparison(p1, p2),
    }),
  );
  assert.match(h2hHtml, /Nathan Kaninda/);
  assert.match(h2hHtml, /Matteo Polizzi/);

  // 14-zone PitchZoneHeatmap renders LM, RM, LWB, RWB alongside the original 10 zones
  const pitchHtml = renderToStaticMarkup(
    React.createElement(PitchZoneHeatmap, { players: [p1, p2, p3] }),
  );
  for (const zone of [
    'ST',
    'LW',
    'AM',
    'RW',
    'LM',
    'CM',
    'RM',
    'LWB',
    'DM',
    'RWB',
    'LB',
    'CB',
    'RB',
    'GK',
  ]) {
    assert.ok(pitchHtml.includes(`>${zone}<`), `PitchZoneHeatmap renders ${zone}`);
  }
});

test('R724: PitchZoneHeatmap populated ST drill-down and AgeMinutesCurveChart minutes/overflow states render cleanly', () => {
  const striker = makePlayer({
    id: 'st-1',
    name: 'Kylian',
    position: 'ST (C)',
    age: 24,
    ability: 4.5,
    potential: 4.5,
    wagePw: 1200,
    minutes: 1800,
  });

  // Populated default ST zone renders single-player count, avgStars, and drill-down button
  const populatedPitchHtml = renderToStaticMarkup(
    React.createElement(PitchZoneHeatmap, { players: [striker] }),
  );
  assert.match(populatedPitchHtml, /1 player/);
  assert.match(populatedPitchHtml, /Avg 4\.5★/);
  assert.match(populatedPitchHtml, /Kylian/);

  // AgeMinutesCurveChart zero-minutes branch (Full Sync preseason)
  const preSeasonHtml = renderToStaticMarkup(
    React.createElement(AgeMinutesCurveChart, {
      players: [makePlayer({ id: 'pre-1', name: 'Pele', age: 21, minutes: 0 })],
    }),
  );
  assert.match(preSeasonHtml, /minutes share updates once matches are played/);
  assert.match(preSeasonHtml, /Pre-season squad mix/);
  assert.match(preSeasonHtml, /Pele/);

  // R868: AgeMinutesCurveChart zero-minutes branch under Fast Sync
  const fastSyncAgeHtml = renderToStaticMarkup(
    React.createElement(AgeMinutesCurveChart, {
      players: [makePlayer({ id: 'pre-1', name: 'Pele', age: 21, minutes: 0 })],
      isFastSync: true,
    }),
  );
  assert.match(fastSyncAgeHtml, /Fast Sync skipped season minutes/);
  assert.doesNotMatch(fastSyncAgeHtml, /once matches are played/);
  assert.doesNotMatch(fastSyncAgeHtml, /Pre-season squad mix/);
  assert.doesNotMatch(fastSyncAgeHtml, /after matchday 1/);
  assert.match(fastSyncAgeHtml, /Pele/);

  // AgeMinutesCurveChart active-minutes branch with heavy regular, light rotation, and >8 overflow
  const activeSquad = [
    striker,
    ...Array.from({ length: 9 }, (_, idx) =>
      makePlayer({
        id: `peak-${idx}`,
        name: `Squad Member ${idx + 1}`,
        age: 25,
        minutes: idx === 0 ? 1500 : 120,
      }),
    ),
  ];
  const activeAgeHtml = renderToStaticMarkup(
    React.createElement(AgeMinutesCurveChart, { players: activeSquad }),
  );
  assert.match(activeAgeHtml, /Share of real season minutes/);
  assert.match(activeAgeHtml, /\+1 more/);
});
