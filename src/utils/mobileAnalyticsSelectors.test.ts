import test from 'node:test';
import assert from 'node:assert/strict';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import {
  ANALYTICS_DECK_TABS,
  buildAgeMinutesProfile,
  buildFinishingDumbbellRows,
  buildMatchdayXgPulse,
  buildPitchZoneHeatmap,
  buildWageValueRows,
  expandFmPositionKeys,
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

test('ANALYTICS_DECK_TABS defines 5 unique non-duplicate analytics deck views (R85/R86/R128)', () => {
  const ids = ANALYTICS_DECK_TABS.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, ['pitch', 'finishing', 'pressing', 'age', 'depth']);
  assert.equal(resolveInitialAnalyticsDeckTab(true), 'pitch');
  assert.equal(resolveInitialAnalyticsDeckTab(false), 'pitch');
});

test('expandFmPositionKeys parses flat and bracketed FM27 positions without conflating LM/LWB (R134)', () => {
  assert.deepEqual(Array.from(expandFmPositionKeys('D/WB (RL)')).sort(), [
    'DL',
    'DR',
    'WBL',
    'WBR',
  ]);
  assert.deepEqual(Array.from(expandFmPositionKeys('MR, ML, AML, AMR')).sort(), [
    'AML',
    'AMR',
    'ML',
    'MR',
  ]);
  assert.deepEqual(Array.from(expandFmPositionKeys('M/AM (LC)')).sort(), [
    'AMC',
    'AML',
    'MC',
    'ML',
  ]);
  assert.deepEqual(Array.from(expandFmPositionKeys('D (C)')), ['DC']);
  assert.deepEqual(Array.from(expandFmPositionKeys('ST (C)')), ['ST']);
});

test('buildPitchZoneHeatmap classifies all 14 FM27 zones including LM, RM, LWB, RWB and excludes trialists (R86/R134)', () => {
  const squad = [
    makePlayer({ id: 'gk1', name: 'Keeper One', position: 'GK', ability: 3.5 }),
    makePlayer({ id: 'gk2', name: 'Keeper Two', position: 'GK', ability: 2.5 }),
    makePlayer({ id: 'cb1', name: 'Defender One', position: 'D (C)', ability: 3.0 }),
    makePlayer({ id: 'wb1', name: 'Wingback Left', position: 'D/WB (L)', ability: 3.5 }),
    makePlayer({ id: 'mid1', name: 'Wide Mid', position: 'MR, ML', ability: 4.0 }),
    makePlayer({
      id: 'rwb1',
      name: 'Right Flank',
      position: 'DR',
      positionRatings: { DR: 20, WBR: 17, MR: 12 },
      ability: 3.0,
    }),
    makePlayer({ id: 'dm1', name: 'Anchor One', position: 'DM', ability: 2.0 }),
    makePlayer({
      id: 'st1',
      name: 'Striker One',
      position: 'ST (C)',
      secondaryPositions: ['ST', 'AML'],
      ability: 4.0,
    }),
    makePlayer({ id: 'st2', name: 'Striker Two', position: 'ST', ability: 2.5 }),
    makePlayer({
      id: 'trial1',
      name: 'Trialist Forward',
      position: 'ST',
      ability: 4.5,
      onTrial: true,
    }),
  ];

  const zones = buildPitchZoneHeatmap(squad);
  assert.equal(zones.length, 14);

  const byCode = new Map(zones.map((z) => [z.code, z]));

  // GK: 2 players, top 3.5★ => strong
  assert.equal(byCode.get('GK')?.count, 2);
  assert.equal(byCode.get('GK')?.topStars, 3.5);
  assert.equal(byCode.get('GK')?.avgStars, 3.0);
  assert.equal(byCode.get('GK')?.health, 'strong');
  assert.equal(byCode.get('GK')?.players[0].id, 'gk1');

  // ST: 2 club players (trialist excluded), top 4.0★ => strong
  assert.equal(byCode.get('ST')?.count, 2);
  assert.equal(byCode.get('ST')?.topStars, 4.0);
  assert.equal(byCode.get('ST')?.health, 'strong');

  // LW: only st1 (AML), NOT mid1 (ML belongs to LM)
  assert.equal(byCode.get('LW')?.count, 1);
  assert.equal(byCode.get('LW')?.players[0].id, 'st1');

  // LM & RM: mid1 covers both LM and RM (positionRatings MR: 12 < 15 does not count)
  assert.equal(byCode.get('LM')?.count, 1);
  assert.equal(byCode.get('LM')?.players[0].id, 'mid1');
  assert.equal(byCode.get('RM')?.count, 1);
  assert.equal(byCode.get('RM')?.players[0].id, 'mid1');

  // LWB & LB: wb1 covers both via D/WB (L)
  assert.equal(byCode.get('LWB')?.count, 1);
  assert.equal(byCode.get('LWB')?.players[0].id, 'wb1');
  assert.equal(byCode.get('LB')?.count, 1);

  // RWB & RB: rwb1 covers both via DR + Accomplished positionRatings WBR: 17
  assert.equal(byCode.get('RWB')?.count, 1);
  assert.equal(byCode.get('RWB')?.players[0].id, 'rwb1');
  assert.equal(byCode.get('RB')?.count, 1);

  // CB: matched via bracketed "D (C)" without secondaryPositions
  assert.equal(byCode.get('CB')?.count, 1);
  assert.equal(byCode.get('CB')?.health, 'adequate');

  // DM: 1 player, 2.0★ => thin
  assert.equal(byCode.get('DM')?.count, 1);
  assert.equal(byCode.get('DM')?.health, 'thin');

  // AM & CM: 0 players => gap
  assert.equal(byCode.get('AM')?.count, 0);
  assert.equal(byCode.get('AM')?.health, 'gap');
  assert.equal(byCode.get('CM')?.count, 0);
  assert.equal(byCode.get('CM')?.health, 'gap');
});

test('buildPitchZoneHeatmap returns 14 clean gap zones for an empty squad (zero fake data)', () => {
  const zones = buildPitchZoneHeatmap([]);
  assert.equal(zones.length, 14);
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

test('buildWageValueRows excludes £0/missing wages and classifies bargain/fair/heavy (R89)', () => {
  const squad = [
    makePlayer({ id: 'bargain', name: 'Bargain Gem', wagePw: 200, rating: 7.4 }),
    makePlayer({ id: 'fair', name: 'Fair Starter', wagePw: 500, rating: 7.0 }),
    makePlayer({ id: 'heavy', name: 'Heavy Earner', wagePw: 1500, rating: 6.7 }),
    makePlayer({
      id: 'star-fallback',
      name: 'Unplayed Star',
      wagePw: 400,
      rating: null,
      ability: 4.0,
    }),
    makePlayer({ id: 'zero-wage', name: 'Youth Amateur', wagePw: 0, rating: 7.5 }),
  ];

  const rows = buildWageValueRows(squad);
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => r.player.id !== 'zero-wage'));
  assert.equal(rows[0].player.id, 'bargain');
  assert.equal(rows[0].tier, 'bargain');
  assert.equal(rows[rows.length - 1].player.id, 'heavy');
  assert.equal(rows[rows.length - 1].tier, 'heavy');
  assert.ok(rows.some((r) => r.player.id === 'star-fallback' && r.impactLabel === '4.0★'));
});

function makeMatch(overrides: Partial<MatchLogEntry>): MatchLogEntry {
  return {
    id: overrides.id ?? 'm-1',
    eventNumber: overrides.eventNumber ?? 1,
    date: overrides.date ?? '2026-09-12',
    competition: overrides.competition ?? 'Belgian National 1',
    opponent: overrides.opponent ?? 'KVK Tienen',
    venue: overrides.venue ?? 'H',
    result: overrides.result ?? 'W',
    score: overrides.score ?? '2-0',
    xGFor: overrides.xGFor ?? 1.8,
    xGAgainst: overrides.xGAgainst ?? 0.6,
    possession: 55,
    shotsFor: '14 (6)',
    shotsAgainst: '7 (2)',
    cccFor: 2,
    cccAgainst: 0,
    passCompletion: 84,
    goalTimeline: '',
    potm: '',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

test('buildMatchdayXgPulse keeps competitive League/Cup fixtures only and excludes friendlies (R89)', () => {
  const matches = [
    makeMatch({
      id: 'fr1',
      competition: 'Friendly',
      opponent: 'Preseason XI',
      xGFor: 3.5,
      xGAgainst: 0.2,
    }),
    makeMatch({
      id: 'lg1',
      competition: 'Belgian National 1',
      opponent: 'Tienen',
      result: 'W',
      xGFor: 2.1,
      xGAgainst: 0.7,
    }),
    makeMatch({
      id: 'lg2',
      competition: 'Belgian National 1',
      opponent: 'Knokke',
      result: 'D',
      xGFor: 1.1,
      xGAgainst: 1.0,
    }),
    makeMatch({
      id: 'cup1',
      competition: 'Croky Cup',
      opponent: 'Gent',
      result: 'L',
      xGFor: 0.5,
      xGAgainst: 1.9,
    }),
    makeMatch({
      id: 'no-xg',
      competition: 'Belgian National 1',
      opponent: 'Missing',
      xGFor: null,
      xGAgainst: null,
    }),
  ];

  const pulse = buildMatchdayXgPulse(matches, 10);
  assert.equal(pulse.length, 3);
  assert.deepEqual(
    pulse.map((p) => p.match.id),
    ['lg1', 'lg2', 'cup1'],
  );
  assert.equal(pulse[0].xgDiff, 1.4);
  assert.equal(pulse[0].dominance, 'dominated');
  assert.equal(pulse[1].dominance, 'even');
  assert.equal(pulse[2].xgDiff, -1.4);
  assert.equal(pulse[2].dominance, 'outplayed');

  const withFriendlies = buildMatchdayXgPulse(matches, 10, { includeFriendlies: true });
  assert.equal(withFriendlies.length, 4);
  assert.deepEqual(
    withFriendlies.map((p) => p.match.id),
    ['fr1', 'lg1', 'lg2', 'cup1'],
  );
  assert.equal(withFriendlies[0].xgDiff, 3.3);
  assert.equal(withFriendlies[0].dominance, 'dominated');
});

test('R396: buildMatchdayXgPulse sorts newest-first D Mon YYYY fixtures chronologically before slicing recent matches', () => {
  const newestFirst = [
    makeMatch({
      id: 'm5',
      eventNumber: 5,
      date: '5 Nov 2026',
      opponent: 'Club E',
      xGFor: 2.5,
      xGAgainst: 0.6,
    }),
    makeMatch({
      id: 'm4',
      eventNumber: 4,
      date: '29 Oct 2026',
      opponent: 'Club D',
      xGFor: 2.1,
      xGAgainst: 0.8,
    }),
    makeMatch({
      id: 'm3',
      eventNumber: 3,
      date: '22 Oct 2026',
      opponent: 'Club C',
      xGFor: 1.4,
      xGAgainst: 1.3,
    }),
    makeMatch({
      id: 'm2',
      eventNumber: 2,
      date: '15 Oct 2026',
      opponent: 'Club B',
      xGFor: 0.8,
      xGAgainst: 1.7,
    }),
    makeMatch({
      id: 'm1',
      eventNumber: 1,
      date: '1 Oct 2026',
      opponent: 'Club A',
      xGFor: 0.5,
      xGAgainst: 1.9,
    }),
  ];
  const originalOrder = newestFirst.map((m) => m.id);

  const pulse = buildMatchdayXgPulse(newestFirst, 3);
  assert.deepEqual(
    pulse.map((p) => p.match.id),
    ['m3', 'm4', 'm5'],
  );
  assert.equal(pulse[0].dominance, 'even');
  assert.equal(pulse[2].dominance, 'dominated');
  assert.deepEqual(
    newestFirst.map((m) => m.id),
    originalOrder,
  );
});

test('R686: buildWageValueRows excludes £0-share incoming loanees and scores partial-share loanees on borrowerWagePw', () => {
  const zeroShareLoanee = makePlayer({
    id: 'loan-zero',
    name: 'Zero Cost Loanee',
    onLoan: true,
    wagePw: 18_000,
    rating: 7.2,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 1001,
      loanStart: '01/07/2027',
      loanEnd: '31/12/2027',
      loanMonthsLeft: 5,
      parentWagePw: 18_000,
      borrowerWagePw: 0,
      wageSharePct: 0,
    },
  });
  const partialShareLoanee = makePlayer({
    id: 'loan-partial',
    name: 'Partial Share Loanee',
    onLoan: true,
    wagePw: 10_000,
    rating: 7.4,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 1002,
      loanStart: '01/07/2027',
      loanEnd: '31/12/2027',
      loanMonthsLeft: 5,
      parentWagePw: 10_000,
      borrowerWagePw: 2_200,
      wageSharePct: 22,
    },
  });
  const permanentStarter = makePlayer({
    id: 'perm-1',
    name: 'Permanent Starter',
    wagePw: 2_200,
    rating: 7.0,
  });
  const trialist = makePlayer({
    id: 'trial-1',
    name: 'Trialist Forward',
    onTrial: true,
    wagePw: 500,
    rating: 7.5,
  });

  const rows = buildWageValueRows([
    zeroShareLoanee,
    partialShareLoanee,
    permanentStarter,
    trialist,
  ]);
  const ids = rows.map((r) => r.player.id);
  assert.equal(ids.includes('loan-zero'), false);
  assert.equal(ids.includes('trial-1'), false);

  const partialRow = rows.find((r) => r.player.id === 'loan-partial');
  assert.ok(partialRow);
  assert.equal(partialRow.wagePw, 2_200);
  assert.equal(partialRow.valueScore, Number((7.4 / (2_200 / 100)).toFixed(2)));
});
