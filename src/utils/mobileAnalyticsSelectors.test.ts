import test from 'node:test';
import assert from 'node:assert/strict';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { LastMatchTacticBlueprint, SquadPlannerSlot } from '../types/fmSave';
import { buildSquadTransferAudit } from './transferAudit';
import {
  ANALYTICS_DECK_TABS,
  buildAgeMinutesProfile,
  buildFinishingDumbbellRows,
  buildMatchdayXgPulse,
  buildPitchZoneHeatmap,
  buildSquadWageReview,
  buildWageValueRows,
  expandFmPositionKeys,
  OVERPAID_PEER_RATIO_THRESHOLD,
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
    attributes: overrides.attributes ?? {},
    ...overrides,
  } as PlayerRecord;
}

test('ANALYTICS_DECK_TABS defines 5 unique non-duplicate analytics deck views (R85/R86/R128)', () => {
  const ids = ANALYTICS_DECK_TABS.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, ['pitch', 'finishing', 'pressing', 'age', 'depth']);
  assert.equal(resolveInitialAnalyticsDeckTab(), 'pitch');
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

test('R885: buildSquadWageReview classifies all 5 role buckets with lastMatchTactic & squadPlanner, excludes trialists/zero wages, and sums surplus savings', () => {
  const starter1 = makePlayer({
    id: 'st-1',
    uid: 101,
    name: 'Starter Keeper',
    position: 'GK',
    age: 26,
    ability: 3.5,
    potential: 3.5,
    wagePw: 10_000,
    rating: 7.1,
    status: 'Starter',
  });
  const starter2 = makePlayer({
    id: 'st-2',
    uid: 102,
    name: 'Starter Wing',
    position: 'RW',
    age: 25,
    ability: 3.5,
    potential: 3.5,
    wagePw: 12_000,
    rating: 7.0,
    status: 'Starter',
  });
  const subDepth = makePlayer({
    id: 'dp-1',
    uid: 103,
    name: 'Bench Midfielder',
    position: 'CM',
    age: 27,
    ability: 3.0,
    potential: 3.0,
    wagePw: 9_000,
    rating: 6.85,
    status: 'Rotation',
  });
  const plannerDepth = makePlayer({
    id: 'dp-2',
    uid: 104,
    name: 'Planner Backup CB',
    position: 'CB',
    age: 26,
    ability: 3.0,
    potential: 3.0,
    wagePw: 8_000,
    rating: 6.9,
    status: 'Rotation',
  });
  const prospect = makePlayer({
    id: 'pr-1',
    uid: 105,
    name: 'Academy Prospect',
    position: 'CM',
    age: 19,
    ability: 2.0,
    potential: 4.0,
    wagePw: 1_500,
    rating: null,
    minutes: 0,
    status: 'Youth',
    teamSlot: 1,
    squadUnit: 'U21',
  });
  const surplusHeavy = makePlayer({
    id: 'su-1',
    uid: 106,
    name: 'Surplus Striker',
    position: 'ST',
    age: 30,
    ability: 3.0,
    potential: 3.0,
    wagePw: 25_000,
    rating: 6.65,
    status: 'Surplus',
  });
  const surplusMid = makePlayer({
    id: 'su-2',
    uid: 107,
    name: 'Surplus Defender',
    position: 'CB',
    age: 28,
    ability: 3.0,
    potential: 3.0,
    wagePw: 15_000,
    rating: 6.7,
    status: 'Rotation',
  });
  const loanedOut = makePlayer({
    id: 'lo-1',
    uid: 108,
    name: 'Loaned Out Fullback',
    position: 'RB',
    age: 23,
    ability: 2.5,
    potential: 3.0,
    wagePw: 4_000,
    onLoan: true,
    teamType: 1,
    ownerTeamType: 0,
    status: 'Rotation',
  });
  const trialist = makePlayer({
    id: 'tr-1',
    uid: 109,
    name: 'Trialist',
    position: 'ST',
    age: 24,
    ability: 3.0,
    wagePw: 5_000,
    onTrial: true,
  });
  const zeroWage = makePlayer({
    id: 'zw-1',
    uid: 110,
    name: 'Unpaid Amateur',
    position: 'CM',
    age: 20,
    ability: 2.0,
    wagePw: 0,
  });
  const zeroShareLoanIn = makePlayer({
    id: 'li-0',
    uid: 111,
    name: 'Free Loanee',
    position: 'AM',
    age: 22,
    ability: 3.0,
    wagePw: 15_000,
    onLoan: true,
    loanDetails: {
      parentClub: 'Big Club',
      parentClubUid: 9001,
      loanStart: null,
      loanEnd: null,
      loanMonthsLeft: 6,
      parentWagePw: 15_000,
      borrowerWagePw: 0,
      wageSharePct: 0,
    },
  });

  const lastMatchTactic = {
    source: 'last_match_reconstructed',
    tacticName: '4-3-3',
    styleName: 'Gegenpress',
    mentality: 'Positive',
    inPossessionFormation: '4-3-3',
    outOfPossessionFormation: '4-4-2',
    teamInstructions: {},
    starters: [
      { slotIndex: 0, position: 'GK', playerUid: 101, playerName: 'Starter Keeper' },
      { slotIndex: 1, position: 'AMR', playerUid: 0, playerName: 'Starter Wing' },
    ],
    substitutes: [{ slot: 0, playerUid: 103, playerName: 'Bench Midfielder' }],
    hasDecodedInstructions: true,
    tacticalEffectivenessScore: 80,
    tacticalEffectivenessNotes: [],
  } as unknown as LastMatchTacticBlueprint;

  const squadPlanner: SquadPlannerSlot[] = [
    {
      seasonOffset: 0,
      slot: 5,
      positionCode: 'DC',
      playerUids: [101, 104],
      playerNames: ['Starter Keeper', 'Planner Backup CB'],
    },
  ];

  const review = buildSquadWageReview(
    [
      starter1,
      starter2,
      subDepth,
      plannerDepth,
      prospect,
      surplusHeavy,
      surplusMid,
      loanedOut,
      trialist,
      zeroWage,
      zeroShareLoanIn,
    ],
    { lastMatchTactic, squadPlanner },
  );

  assert.equal(review.classificationSource, 'tactic');
  assert.equal(review.paidPlayerCount, 8);
  assert.equal(review.weeklyWageBill, 84_500);
  assert.equal(review.surplusWeeklyTotal, 40_000);
  assert.equal(review.surplusSharePct, Number(((40_000 / 84_500) * 100).toFixed(1)));

  const byId = new Map(review.rows.map((row) => [row.player.id, row]));
  assert.equal(byId.get('st-1')?.roleBucket, 'Starter');
  assert.equal(byId.get('st-2')?.roleBucket, 'Starter');
  assert.equal(byId.get('dp-1')?.roleBucket, 'Depth');
  assert.equal(byId.get('dp-2')?.roleBucket, 'Depth');
  assert.equal(byId.get('pr-1')?.roleBucket, 'Prospect');
  assert.equal(byId.get('su-1')?.roleBucket, 'Surplus');
  assert.equal(byId.get('su-2')?.roleBucket, 'Surplus');
  assert.equal(byId.get('lo-1')?.roleBucket, 'Out on Loan');
  assert.equal(byId.has('tr-1'), false);
  assert.equal(byId.has('zw-1'), false);
  assert.equal(byId.has('li-0'), false);

  // Surplus rows sorted by weekly wage descending
  assert.deepEqual(
    review.surplusRows.map((row) => row.player.id),
    ['su-1', 'su-2'],
  );

  // Overpaid rows sorted by peerRatio descending and strictly >= 1.5x
  assert.ok(review.overpaidCount >= 1);
  assert.equal(review.overpaidRows[0]?.player.id, 'su-1');
  assert.ok(review.overpaidRows.every((row) => row.peerRatio >= OVERPAID_PEER_RATIO_THRESHOLD));
});

test('R885: buildSquadWageReview falls back cleanly to squadTransferAudit.positionalNeeds and visible stars when tactic & planner are null', () => {
  const squad = [
    makePlayer({
      id: 'gk1',
      name: 'GK Starter',
      position: 'GK',
      age: 27,
      ability: 4.0,
      wagePw: 12_000,
      status: 'Starter',
    }),
    makePlayer({
      id: 'gk2',
      name: 'GK Backup',
      position: 'GK',
      age: 25,
      ability: 3.0,
      wagePw: 6_000,
      status: 'Rotation',
    }),
    makePlayer({
      id: 'gk3',
      name: 'GK Surplus',
      position: 'GK',
      age: 31,
      ability: 2.5,
      wagePw: 9_000,
      status: 'Surplus',
    }),
    makePlayer({
      id: 'st1',
      name: 'ST Starter',
      position: 'ST',
      age: 26,
      ability: 4.0,
      wagePw: 14_000,
      status: 'Starter',
    }),
    makePlayer({
      id: 'st2',
      name: 'ST Backup',
      position: 'ST',
      age: 24,
      ability: 3.5,
      wagePw: 8_000,
      status: 'Rotation',
    }),
    makePlayer({
      id: 'st3',
      name: 'ST Kid',
      position: 'ST',
      age: 18,
      ability: 2.0,
      potential: 4.0,
      wagePw: 1_000,
      status: 'Youth',
      squadUnit: 'U19',
    }),
  ];

  const audit = buildSquadTransferAudit(squad, '15/08/2026', undefined, undefined);
  const reviewWithAudit = buildSquadWageReview(squad, {
    lastMatchTactic: null,
    squadPlanner: null,
    squadTransferAudit: audit,
  });

  assert.equal(reviewWithAudit.classificationSource, 'positional_needs');
  const byId = new Map(reviewWithAudit.rows.map((r) => [r.player.id, r]));
  assert.equal(byId.get('gk1')?.roleBucket, 'Starter');
  assert.equal(byId.get('gk2')?.roleBucket, 'Depth');
  assert.equal(byId.get('gk3')?.roleBucket, 'Surplus');
  assert.equal(byId.get('st1')?.roleBucket, 'Starter');
  assert.equal(byId.get('st2')?.roleBucket, 'Depth');
  assert.equal(byId.get('st3')?.roleBucket, 'Prospect');

  // Pure visible-star fallback when all optional context is omitted
  const reviewFallback = buildSquadWageReview(squad);
  assert.equal(reviewFallback.classificationSource, 'stars_fallback');
  assert.equal(
    reviewFallback.surplusRows.some((r) => r.player.id === 'gk3'),
    true,
  );

  // Squad Planner-only fallback (including future seasonOffset when no offset <= 0 exists)
  const plannerOnlyReview = buildSquadWageReview(squad, {
    lastMatchTactic: null,
    squadPlanner: [
      {
        seasonOffset: 1,
        slot: 1,
        positionCode: 'GK',
        playerUids: [],
        playerNames: ['GK Starter', 'GK Backup'],
      },
    ],
  });
  assert.equal(plannerOnlyReview.classificationSource, 'planner');
  const plannerById = new Map(plannerOnlyReview.rows.map((r) => [r.player.id, r]));
  assert.equal(plannerById.get('gk1')?.roleBucket, 'Starter');
  assert.equal(plannerById.get('gk2')?.roleBucket, 'Depth');

  // Empty / zero-wage squad returns clean zeroes
  const emptyReview = buildSquadWageReview([makePlayer({ id: 'z', wagePw: 0 })]);
  assert.equal(emptyReview.paidPlayerCount, 0);
  assert.equal(emptyReview.weeklyWageBill, 0);
  assert.equal(emptyReview.surplusWeeklyTotal, 0);
  assert.equal(emptyReview.overpaidCount, 0);
});

test('R885: buildSquadWageReview computes exact peer-group median (>=5 peers) and falls back cleanly through broader bands to squad median', () => {
  // 5 comparable 3.5★ peak (25-28) MID players -> exact peer group (median = 10,000)
  const exactPeers = [
    makePlayer({ id: 'm1', name: 'Mid 1', position: 'CM', age: 25, ability: 3.5, wagePw: 8_000 }),
    makePlayer({ id: 'm2', name: 'Mid 2', position: 'CM', age: 26, ability: 3.5, wagePw: 9_000 }),
    makePlayer({ id: 'm3', name: 'Mid 3', position: 'CM', age: 27, ability: 3.5, wagePw: 10_000 }),
    makePlayer({ id: 'm4', name: 'Mid 4', position: 'CM', age: 28, ability: 3.5, wagePw: 11_000 }),
    makePlayer({
      id: 'm5',
      name: 'Mid Overpaid',
      position: 'CM',
      age: 26,
      ability: 3.5,
      wagePw: 15_000,
    }),
  ];

  const exactReview = buildSquadWageReview(exactPeers);
  const overpaidMid = exactReview.rows.find((r) => r.player.id === 'm5');
  assert.ok(overpaidMid);
  assert.equal(overpaidMid.peerScope, 'exact');
  assert.equal(overpaidMid.peerSampleSize, 5);
  assert.equal(overpaidMid.peerMedianWagePw, 10_000);
  assert.equal(overpaidMid.peerRatio, 1.5);
  assert.equal(overpaidMid.isOverpaid, true);

  // Mixed age bands at same 3.5★ + positionGroup -> ability_position fallback
  const mixedAgeSamePos = [
    makePlayer({ id: 'ap1', name: 'Def 1', position: 'CB', age: 20, ability: 3.5, wagePw: 6_000 }),
    makePlayer({ id: 'ap2', name: 'Def 2', position: 'CB', age: 23, ability: 3.5, wagePw: 7_000 }),
    makePlayer({ id: 'ap3', name: 'Def 3', position: 'CB', age: 26, ability: 3.5, wagePw: 8_000 }),
    makePlayer({ id: 'ap4', name: 'Def 4', position: 'CB', age: 30, ability: 3.5, wagePw: 9_000 }),
    makePlayer({ id: 'ap5', name: 'Def 5', position: 'LB', age: 31, ability: 3.5, wagePw: 14_000 }),
  ];
  const apReview = buildSquadWageReview(mixedAgeSamePos);
  const ap5 = apReview.rows.find((r) => r.player.id === 'ap5');
  assert.equal(ap5?.peerScope, 'ability_position');
  assert.equal(ap5?.peerMedianWagePw, 8_000);
  assert.equal(ap5?.isOverpaid, true);

  // Mixed positions at same 3.0★ -> ability_band fallback; plus broader_ability (±0.5★) fallback
  const mixedPosSameAbility = [
    makePlayer({ id: 'ab1', name: 'P1', position: 'GK', age: 26, ability: 3.0, wagePw: 5_000 }),
    makePlayer({ id: 'ab2', name: 'P2', position: 'CB', age: 23, ability: 3.0, wagePw: 6_000 }),
    makePlayer({ id: 'ab3', name: 'P3', position: 'CM', age: 27, ability: 3.0, wagePw: 7_000 }),
    makePlayer({ id: 'ab4', name: 'P4', position: 'ST', age: 30, ability: 3.0, wagePw: 8_000 }),
    makePlayer({ id: 'ab5', name: 'P5', position: 'RW', age: 21, ability: 3.0, wagePw: 12_000 }),
    makePlayer({ id: 'ab6', name: 'P6', position: 'ST', age: 28, ability: 3.5, wagePw: 15_000 }),
    makePlayer({ id: 'ab7', name: 'P7', position: 'GK', age: 0, ability: 0, wagePw: 5_000 }),
  ];
  const abReview = buildSquadWageReview(mixedPosSameAbility);
  assert.equal(abReview.rows.find((r) => r.player.id === 'ab5')?.peerScope, 'ability_band');
  assert.equal(abReview.rows.find((r) => r.player.id === 'ab6')?.peerScope, 'broader_ability');
  assert.equal(abReview.rows.find((r) => r.player.id === 'ab7')?.peerScope, 'squad');
  assert.equal(abReview.rows.find((r) => r.player.id === 'ab7')?.ageBand, 'unknown');

  // Small squad (< 5 players total) -> falls back to squad median
  const tinySquad = [
    makePlayer({ id: 't1', name: 'Tiny 1', position: 'CB', age: 26, ability: 3.0, wagePw: 4_000 }),
    makePlayer({ id: 't2', name: 'Tiny 2', position: 'CM', age: 23, ability: 3.5, wagePw: 6_000 }),
    makePlayer({ id: 't3', name: 'Tiny 3', position: 'ST', age: 30, ability: 2.5, wagePw: 12_000 }),
  ];
  const tinyReview = buildSquadWageReview(tinySquad);
  const t3 = tinyReview.rows.find((r) => r.player.id === 't3');
  assert.ok(t3);
  assert.equal(t3.peerScope, 'squad');
  assert.equal(t3.peerMedianWagePw, 6_000);
  assert.equal(t3.peerRatio, 2.0);
  assert.equal(t3.isOverpaid, true);
});

test('R903: buildSquadWageReview caps stars_fallback depth at 11 Rotation players and uses retained wage share for loaned-out players', () => {
  const starters = Array.from({ length: 8 }, (_, idx) =>
    makePlayer({
      id: `st-${idx + 1}`,
      uid: 9001 + idx,
      name: `Starter ${idx + 1}`,
      position: 'CM',
      age: 26,
      ability: 4.0,
      potential: 4.0,
      wagePw: 10_000,
      status: 'Starter',
    }),
  );
  const rotationPlayers = Array.from({ length: 15 }, (_, idx) =>
    makePlayer({
      id: `rot-${idx + 1}`,
      uid: 9101 + idx,
      name: `Rotation ${idx + 1}`,
      position: 'CM',
      age: 27,
      ability: Number((3.5 - idx * 0.05).toFixed(2)),
      potential: 3.5,
      wagePw: 4_000,
      status: 'Rotation',
    }),
  );
  const loanedOutPlayer = {
    ...makePlayer({
      id: 'lo-retained',
      uid: 9201,
      name: 'Loaned Out Senior',
      position: 'ST',
      age: 28,
      ability: 3.0,
      potential: 3.0,
      wagePw: 20_000,
      status: 'Rotation',
      onLoan: true,
      loanDetails: {
        parentClub: null,
        parentClubUid: null,
        loanStart: '2027-08-01',
        loanEnd: '2028-06-30',
        loanMonthsLeft: 6,
        parentWagePw: 20_000,
        borrowerWagePw: 5_000,
        wageSharePct: 25,
      },
    }),
    isLoanedOut: true,
  } as PlayerRecord;

  const review = buildSquadWageReview([...starters, ...rotationPlayers, loanedOutPlayer]);
  assert.equal(review.classificationSource, 'stars_fallback');
  assert.equal(review.roleCounts.Starter, 8);
  assert.equal(review.roleCounts.Depth, 11);
  assert.equal(review.roleCounts.Surplus, 4);
  assert.equal(review.roleCounts['Out on Loan'], 1);
  assert.equal(review.surplusWeeklyTotal, 16_000);

  const loanedRow = review.rows.find((row) => row.player.id === 'lo-retained');
  assert.ok(loanedRow);
  assert.equal(loanedRow.roleBucket, 'Out on Loan');
  assert.equal(loanedRow.wagePw, 15_000);
});

test('mobile analytics selectors exclude trialists and loaned-out players while keeping incoming loans', () => {
  const permanent = makePlayer({
    id: 'perm-st',
    name: 'Club Striker',
    position: 'ST',
    age: 26,
    ability: 3.5,
    wagePw: 1_000,
    rating: 7.2,
    minutes: 900,
    goals: 6,
    xG: 4.5,
    assists: 2,
    xA: 1.5,
  });
  const incomingLoan = makePlayer({
    id: 'loan-in-cm',
    name: 'Borrowed Midfielder',
    position: 'MC',
    age: 22,
    ability: 3.5,
    wagePw: 4_000,
    rating: 7.3,
    minutes: 600,
    goals: 3,
    xG: 2.0,
    assists: 4,
    xA: 2.5,
    onLoan: true,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 101,
      loanStart: '2027-08-01',
      loanEnd: '2028-06-30',
      loanMonthsLeft: 6,
      parentWagePw: 4_000,
      borrowerWagePw: 1_000,
      wageSharePct: 25,
    },
  });
  const trialist = makePlayer({
    id: 'trial-st',
    name: 'Trialist Finisher',
    position: 'ST',
    age: 19,
    ability: 4.5,
    wagePw: 100,
    rating: 8.2,
    minutes: 1_200,
    goals: 15,
    xG: 6.0,
    assists: 8,
    xA: 3.0,
    onTrial: true,
  });
  const loanedOutExplicit = {
    ...makePlayer({
      id: 'loan-out-explicit',
      name: 'Loaned Out Explicit',
      position: 'ST',
      age: 20,
      ability: 4.5,
      wagePw: 1_000,
      rating: 8.1,
      minutes: 1_100,
      goals: 14,
      xG: 7.0,
      assists: 7,
      xA: 4.0,
      onLoan: true,
      loanDetails: {
        parentClub: null,
        parentClubUid: null,
        loanStart: '2027-08-01',
        loanEnd: '2028-06-30',
        loanMonthsLeft: 6,
        parentWagePw: 1_000,
        borrowerWagePw: 900,
        wageSharePct: 90,
      },
    }),
    isLoanedOut: true,
  } as PlayerRecord;
  const loanedOutInferred = makePlayer({
    id: 'loan-out-inferred',
    name: 'Loaned Out Inferred',
    position: 'DC',
    age: 30,
    ability: 4.0,
    wagePw: 800,
    rating: 7.9,
    minutes: 1_000,
    goals: 4,
    xG: 1.2,
    assists: 3,
    xA: 1.0,
    onLoan: true,
    ownerTeamType: 0,
    teamType: 1,
  });

  const squad = [permanent, incomingLoan, trialist, loanedOutExplicit, loanedOutInferred];
  const excludedIds = new Set(['trial-st', 'loan-out-explicit', 'loan-out-inferred']);

  // 1. buildPitchZoneHeatmap
  const heatmap = buildPitchZoneHeatmap(squad);
  const byCode = new Map(heatmap.map((z) => [z.code, z]));
  assert.deepEqual(
    byCode.get('ST')?.players.map((p) => p.id),
    ['perm-st'],
  );
  assert.deepEqual(
    byCode.get('CM')?.players.map((p) => p.id),
    ['loan-in-cm'],
  );
  assert.equal(byCode.get('CB')?.count, 0);
  assert.ok(heatmap.every((z) => z.players.every((p) => !excludedIds.has(p.id))));

  // 2. buildFinishingDumbbellRows (goals & assists)
  const goalRows = buildFinishingDumbbellRows(squad, 'goals');
  assert.deepEqual(goalRows.map((r) => r.player.id).sort(), ['loan-in-cm', 'perm-st']);
  const assistRows = buildFinishingDumbbellRows(squad, 'assists');
  assert.deepEqual(assistRows.map((r) => r.player.id).sort(), ['loan-in-cm', 'perm-st']);

  // 3. buildAgeMinutesProfile
  const ageProfile = buildAgeMinutesProfile(squad);
  assert.equal(ageProfile.totalPlayers, 2);
  assert.equal(ageProfile.totalMinutes, 1_500);
  assert.equal(ageProfile.averageAge, 24);
  assert.ok(ageProfile.bands.every((b) => b.players.every((p) => !excludedIds.has(p.id))));

  // 4. buildWageValueRows (small £100/wk retained share on loanedOutExplicit must not inflate valueScore)
  const wageRows = buildWageValueRows(squad);
  assert.deepEqual(wageRows.map((r) => r.player.id).sort(), ['loan-in-cm', 'perm-st']);
  assert.ok(wageRows.every((r) => !excludedIds.has(r.player.id)));
});
