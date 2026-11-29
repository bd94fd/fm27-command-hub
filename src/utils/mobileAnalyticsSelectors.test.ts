import test from 'node:test';
import assert from 'node:assert/strict';
import type { PlayerRecord } from '../types/fm27';
import {
  ANALYTICS_DECK_TABS,
  buildAgeMinutesProfile,
  buildFinishingDumbbellRows,
  buildPitchZoneHeatmap,
  resolveInitialAnalyticsDeckTab,
} from './mobileAnalyticsSelectors';

function makePlayer(overrides: Partial<PlayerRecord>): PlayerRecord {
  return {
    id: overrides.id ?? 'p-1',
    number: overrides.number ?? 9,
    name: overrides.name ?? 'Test Player',
    position: overrides.position ?? 'ST',
    secondaryPositions: overrides.secondaryPositions,
    age: overrides.age ?? 24,
    nation: 'BEL',
    ability: overrides.ability ?? 3.0,
    potential: overrides.potential ?? 3.5,
    wagePw: overrides.wagePw ?? 500,
    expires: '2028-06-30',
    morale: 'Good',
    condition: 95,
    apps: overrides.apps ?? '10',
    goals: overrides.goals ?? 0,
    assists: overrides.assists ?? 0,
    xG: overrides.xG ?? 0,
    xA: overrides.xA ?? 0,
    rating: overrides.rating ?? 7.0,
    minutes: overrides.minutes ?? 900,
    status: 'Starter',
    ...overrides,
  } as PlayerRecord;
}

test('ANALYTICS_DECK_TABS defines unique focused analytics deck views (R85/R86)', () => {
  const ids = ANALYTICS_DECK_TABS.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids[0], 'pitch');
  assert.ok(ids.includes('radar'));
  assert.ok(ids.includes('scatter'));
  assert.ok(ids.includes('xg'));
  assert.ok(ids.includes('depth'));
  assert.equal(resolveInitialAnalyticsDeckTab(true), 'pitch');
  assert.equal(resolveInitialAnalyticsDeckTab(false), 'pitch');
});

test('buildPitchZoneHeatmap classifies all 10 zones by real depth and relative stars (R86)', () => {
  const squad = [
    makePlayer({ id: 'gk1', name: 'Keeper One', position: 'GK', ability: 3.5 }),
    makePlayer({ id: 'gk2', name: 'Keeper Two', position: 'GK', ability: 2.5 }),
    makePlayer({ id: 'cb1', name: 'Defender One', position: 'D (C)', secondaryPositions: ['DC'], ability: 3.0 }),
    makePlayer({ id: 'dm1', name: 'Anchor One', position: 'DM', ability: 2.0 }),
    makePlayer({ id: 'st1', name: 'Striker One', position: 'ST (C)', secondaryPositions: ['ST', 'AML'], ability: 4.0 }),
    makePlayer({ id: 'st2', name: 'Striker Two', position: 'ST', ability: 2.5 }),
  ];

  const zones = buildPitchZoneHeatmap(squad);
  assert.equal(zones.length, 10);

  const byCode = new Map(zones.map((z) => [z.code, z]));

  // GK: 2 players, top 3.5★ => strong
  assert.equal(byCode.get('GK')?.count, 2);
  assert.equal(byCode.get('GK')?.topStars, 3.5);
  assert.equal(byCode.get('GK')?.avgStars, 3.0);
  assert.equal(byCode.get('GK')?.health, 'strong');
  assert.equal(byCode.get('GK')?.players[0].id, 'gk1');

  // ST: 2 players, top 4.0★ => strong
  assert.equal(byCode.get('ST')?.count, 2);
  assert.equal(byCode.get('ST')?.topStars, 4.0);
  assert.equal(byCode.get('ST')?.health, 'strong');

  // LW: matched via secondary position AML (1 player, 4.0★) => adequate
  assert.equal(byCode.get('LW')?.count, 1);
  assert.equal(byCode.get('LW')?.health, 'adequate');

  // CB: 1 player, 3.0★ => adequate
  assert.equal(byCode.get('CB')?.count, 1);
  assert.equal(byCode.get('CB')?.health, 'adequate');

  // DM: 1 player, 2.0★ => thin
  assert.equal(byCode.get('DM')?.count, 1);
  assert.equal(byCode.get('DM')?.health, 'thin');

  // RB: 0 players => gap
  assert.equal(byCode.get('RB')?.count, 0);
  assert.equal(byCode.get('RB')?.topStars, null);
  assert.equal(byCode.get('RB')?.avgStars, null);
  assert.equal(byCode.get('RB')?.health, 'gap');
});

test('buildPitchZoneHeatmap returns clean gap zones for an empty squad (zero fake data)', () => {
  const zones = buildPitchZoneHeatmap([]);
  assert.equal(zones.length, 10);
  assert.ok(zones.every((z) => z.count === 0 && z.topStars === null && z.health === 'gap'));
});

test('buildFinishingDumbbellRows ranks Goals vs xG and Assists vs xA and classifies trends (R87)', () => {
  const squad = [
    makePlayer({ id: 'hot', name: 'Clinical Nine', goals: 8, xG: 5.2, assists: 2, xA: 1.9 }),
    makePlayer({ id: 'cold', name: 'Cold Striker', goals: 2, xG: 4.5, assists: 1, xA: 3.0 }),
    makePlayer({ id: 'par', name: 'Steady Mid', goals: 3, xG: 3.1, assists: 5, xA: 2.1 }),
    makePlayer({ id: 'zero', name: 'Backup GK', goals: 0, xG: 0, assists: 0, xA: 0 }),
  ];

  const goalRows = buildFinishingDumbbellRows(squad, 'goals');
  assert.equal(goalRows.length, 3);
  assert.equal(goalRows[0].player.id, 'hot');
  assert.equal(goalRows[0].trend, 'hot');
  assert.equal(goalRows[0].delta, 2.8);

  assert.equal(goalRows[1].player.id, 'cold');
  assert.equal(goalRows[1].trend, 'cold');
  assert.equal(goalRows[1].delta, -2.5);

  assert.equal(goalRows[2].player.id, 'par');
  assert.equal(goalRows[2].trend, 'par');

  const assistRows = buildFinishingDumbbellRows(squad, 'assists');
  assert.equal(assistRows.length, 3);
  assert.equal(assistRows[0].player.id, 'par');
  assert.equal(assistRows[0].trend, 'hot');
  assert.equal(assistRows[1].player.id, 'cold');
  assert.equal(assistRows[1].trend, 'cold');
});

test('buildFinishingDumbbellRows returns empty array in pre-season with zero output (zero fake data)', () => {
  const preSeasonSquad = [
    makePlayer({ id: 'p1', goals: 0, xG: 0, assists: 0, xA: 0 }),
    makePlayer({ id: 'p2', goals: 0, xG: 0, assists: 0, xA: 0 }),
  ];
  assert.deepEqual(buildFinishingDumbbellRows(preSeasonSquad, 'goals'), []);
  assert.deepEqual(buildFinishingDumbbellRows(preSeasonSquad, 'assists'), []);
});

test('buildAgeMinutesProfile groups players into 4 football bands with minutes shares and verdict (R88)', () => {
  const squad = [
    makePlayer({ id: 'u20', name: 'Teen Winger', age: 19, minutes: 300 }),
    makePlayer({ id: 'u24', name: 'Rising Mid', age: 23, minutes: 700 }),
    makePlayer({ id: 'pk1', name: 'Prime CB', age: 26, minutes: 1200 }),
    makePlayer({ id: 'pk2', name: 'Prime ST', age: 27, minutes: 800 }),
    makePlayer({ id: 'vet', name: 'Veteran GK', age: 31, minutes: 1000 }),
  ];

  const profile = buildAgeMinutesProfile(squad);
  assert.equal(profile.totalPlayers, 5);
  assert.equal(profile.totalMinutes, 4000);
  assert.equal(profile.averageAge, 25.2);

  const byId = new Map(profile.bands.map((b) => [b.id, b]));
  assert.equal(byId.get('developing')?.count, 1);
  assert.equal(byId.get('developing')?.minutesSharePct, 8);
  assert.equal(byId.get('rising')?.count, 1);
  assert.equal(byId.get('rising')?.minutesSharePct, 18);
  assert.equal(byId.get('peak')?.count, 2);
  assert.equal(byId.get('peak')?.minutesSharePct, 50);
  assert.equal(byId.get('peak')?.players[0].id, 'pk1');
  assert.equal(byId.get('veteran')?.count, 1);
  assert.equal(byId.get('veteran')?.minutesSharePct, 25);
  assert.match(profile.verdict, /peak core/i);
});

test('buildAgeMinutesProfile handles pre-season zero minutes and empty squads cleanly', () => {
  const empty = buildAgeMinutesProfile([]);
  assert.equal(empty.totalPlayers, 0);
  assert.equal(empty.averageAge, null);
  assert.match(empty.verdict, /Load a real FM27 save/i);

  const preSeason = buildAgeMinutesProfile([
    makePlayer({ id: 'a', age: 25, minutes: 0 }),
    makePlayer({ id: 'b', age: 30, minutes: 0 }),
  ]);
  assert.equal(preSeason.totalMinutes, 0);
  assert.equal(preSeason.bands.find((b) => b.id === 'peak')?.squadSharePct, 50);
  assert.match(preSeason.verdict, /Pre-season/i);
});
