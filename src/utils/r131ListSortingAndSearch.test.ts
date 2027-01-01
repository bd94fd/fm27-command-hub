import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { PlayerRecord, StaffRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ContractCentreRow } from './contractExpiryCentre';
import type { ShortlistTargetAdvice } from './shortlistAdviceEngine';
import type { PlayerTransferAdvice } from './transferAudit';
import {
  CONTRACT_EXPIRY_SORT_OPTIONS,
  filterAndSortContractExpiryRows,
  getDefaultSortDir,
  SHORTLIST_SORT_OPTIONS,
  sortShortlistItems,
  sortSquadAdviceItems,
  SQUAD_ADVICE_SORT_OPTIONS,
} from './listSortHelpers';
import { sortStaffDirectory, STAFF_SORT_OPTIONS } from './staffSortHelpers';
import {
  buildPlayerSearchStatus,
  buildScoutTargetSearchKeywords,
  buildStaffSearchKeywords,
  rankPaletteItems,
} from './paletteSearch';

const readSrc = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

function makeStaff(overrides: Partial<StaffRecord> & { id: string; name: string }): StaffRecord {
  return {
    role: 'Coach',
    age: 40,
    nation: 'BEL',
    club: 'KVV Zelzate',
    wagePw: 500,
    expires: '30/06/2028',
    attributes: {
      attacking: 12,
      defending: 12,
      fitness: 12,
      goalkeeping: 8,
      mental: 12,
      possession: 12,
      set_pieces: 12,
      tactical: 12,
      technical: 12,
      working_with_youngsters: 12,
      adaptability: 12,
      authority: 12,
      determination: 12,
      judging_player_ability: 12,
      judging_player_potential: 12,
      judging_staff_ability: 12,
      man_management: 12,
      motivating: 12,
      negotiating: 10,
      physiotherapy: 10,
      sports_science: 10,
      tactical_knowledge: 12,
      analysing_data: 10,
    },
    ...overrides,
  };
}

function makePlayer(overrides: Partial<PlayerRecord> & { id: string; name: string }): PlayerRecord {
  return {
    number: 1,
    position: 'CM',
    apps: '10',
    minutes: 900,
    rating: 7.0,
    goals: 2,
    xG: 1.5,
    xGPer90: 0.15,
    assists: 2,
    xA: 1.8,
    xAPer90: 0.18,
    drbPer90: 1.2,
    prPassesPer90: 4.0,
    hdrPct: 50,
    intPer90: 1.5,
    tckPct: 75,
    personality: 'Balanced',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '30/06/2029',
    nation: 'BEL',
    wagePw: 800,
    status: 'Starter',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 14,
      jumpingReach: 11,
      determination: 14,
      passing: 14,
      finishing: 11,
      tackling: 12,
      firstTouch: 13,
      decisions: 13,
      workRate: 14,
      offTheBall: 13,
    },
    ipRole: 'Box-to-Box Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    ...overrides,
  };
}

test('R131: sortStaffDirectory sorts by rating, wage, expiry, age, and name while sinking missing values', () => {
  const highCoach = makeStaff({
    id: 's1',
    name: 'Bram De Vries',
    wagePw: 900,
    age: 46,
    expires: '30/06/2028',
    attributes: {
      ...makeStaff({ id: 'tmp', name: 'tmp' }).attributes,
      attacking: 18,
      tactical: 18,
      technical: 18,
      determination: 18,
      motivating: 18,
      authority: 18,
    },
  });
  const expiringScout = makeStaff({
    id: 's2',
    name: 'Aron Peeters',
    role: 'Scout',
    wagePw: 450,
    age: 31,
    expires: '30/06/2027',
    attributes: {
      ...makeStaff({ id: 'tmp2', name: 'tmp2' }).attributes,
      judging_player_ability: 6,
      judging_player_potential: 6,
      adaptability: 6,
      tactical_knowledge: 6,
    },
  });
  const unpaidChair = makeStaff({
    id: 's3',
    name: 'Chris Maes',
    role: 'Chairperson',
    wagePw: null,
    age: 58,
    expires: '--',
  });

  const staff = [unpaidChair, expiringScout, highCoach];
  const saveDate = '01/03/2027';

  assert.equal(getDefaultSortDir(STAFF_SORT_OPTIONS, 'rating'), 'desc');
  assert.equal(getDefaultSortDir(STAFF_SORT_OPTIONS, 'expiry'), 'asc');

  // Rating desc: highest stars first, unrated board sinks to bottom
  assert.deepEqual(
    sortStaffDirectory(staff, 'rating', 'desc', saveDate).map((s) => s.id),
    ['s1', 's2', 's3'],
  );
  // Wage asc: lowest known wage first, null wage still sinks to bottom
  assert.deepEqual(
    sortStaffDirectory(staff, 'wage', 'asc', saveDate).map((s) => s.id),
    ['s2', 's1', 's3'],
  );
  // Wage desc: highest known wage first, null wage still sinks to bottom
  assert.deepEqual(
    sortStaffDirectory(staff, 'wage', 'desc', saveDate).map((s) => s.id),
    ['s1', 's2', 's3'],
  );
  // Contract expiry asc: soonest first, missing date sinks to bottom
  assert.deepEqual(
    sortStaffDirectory(staff, 'expiry', 'asc', saveDate).map((s) => s.id),
    ['s2', 's1', 's3'],
  );
  // Age asc & desc
  assert.deepEqual(
    sortStaffDirectory(staff, 'age', 'asc', saveDate).map((s) => s.id),
    ['s2', 's1', 's3'],
  );
  // Name asc
  assert.deepEqual(
    sortStaffDirectory(staff, 'name', 'asc', saveDate).map((s) => s.id),
    ['s2', 's1', 's3'],
  );
});

test('R131: sortSquadAdviceItems sorts by priority, wage, rating, age, and expiry', () => {
  const makeAdvice = (player: PlayerRecord, monthsLeft: number | null): PlayerTransferAdvice =>
    ({
      player,
      monthsLeft,
      verdict: 'Hold',
    }) as unknown as PlayerTransferAdvice;

  const p1 = makeAdvice(
    makePlayer({ id: 'p1', name: 'Zeno', wagePw: 1200, ability: 4.0, age: 29 }),
    18,
  );
  const p2 = makeAdvice(
    makePlayer({ id: 'p2', name: 'Adam', wagePw: 300, ability: 3.0, age: 19 }),
    4,
  );
  const p3 = makeAdvice(
    makePlayer({ id: 'p3', name: 'Liam', wagePw: 0, ability: 4.5, age: 24 }),
    null,
  );

  const items = [p1, p2, p3];
  assert.equal(getDefaultSortDir(SQUAD_ADVICE_SORT_OPTIONS, 'priority'), 'asc');
  assert.deepEqual(
    sortSquadAdviceItems(items, 'priority', 'asc').map((i) => i.player.id),
    ['p1', 'p2', 'p3'],
  );
  assert.deepEqual(
    sortSquadAdviceItems(items, 'priority', 'desc').map((i) => i.player.id),
    ['p3', 'p2', 'p1'],
  );
  assert.deepEqual(
    sortSquadAdviceItems(items, 'wage', 'desc').map((i) => i.player.id),
    ['p1', 'p2', 'p3'],
  );
  assert.deepEqual(
    sortSquadAdviceItems(items, 'wage', 'asc').map((i) => i.player.id),
    ['p2', 'p1', 'p3'],
  );
  assert.deepEqual(
    sortSquadAdviceItems(items, 'rating', 'desc').map((i) => i.player.id),
    ['p3', 'p1', 'p2'],
  );
  assert.deepEqual(
    sortSquadAdviceItems(items, 'age', 'asc').map((i) => i.player.id),
    ['p2', 'p3', 'p1'],
  );
  assert.deepEqual(
    sortSquadAdviceItems(items, 'expiry', 'asc').map((i) => i.player.id),
    ['p2', 'p1', 'p3'],
  );
});

test('R131: filterAndSortContractExpiryRows toggles All / Players / Staff and sorts by expiry, wage, and name', () => {
  const rows: ContractCentreRow[] = [
    {
      key: 'player:1',
      kind: 'player',
      id: '1',
      name: 'Quinten Boudry',
      roleLabel: 'DM',
      age: 26,
      expiresLabel: '30/06/2027',
      monthsLeft: 4,
      daysLeft: 120,
      urgency: 'critical',
      weeklyWage: 950,
      marketValue: 150000,
      marketValueCapped: false,
      recommendation: 'Renew Now',
      suggestedDecision: 'renew',
      decision: null,
    },
    {
      key: 'staff:9',
      kind: 'staff',
      id: '9',
      name: 'Alex Coach',
      roleLabel: 'Coaching — Assistant Manager',
      age: 42,
      expiresLabel: '31/05/2027',
      monthsLeft: 3,
      daysLeft: 90,
      urgency: 'critical',
      weeklyWage: 400,
      marketValue: null,
      marketValueCapped: false,
      recommendation: 'Renew before summer',
      suggestedDecision: 'renew',
      decision: null,
    },
    {
      key: 'player:2',
      kind: 'player',
      id: '2',
      name: 'Bram Janssens',
      roleLabel: 'CB',
      age: 22,
      expiresLabel: '30/09/2027',
      monthsLeft: 7,
      daysLeft: 210,
      urgency: 'warning',
      weeklyWage: null,
      marketValue: 60000,
      marketValueCapped: false,
      recommendation: 'Evaluate',
      suggestedDecision: null,
      decision: null,
    },
  ];

  assert.equal(getDefaultSortDir(CONTRACT_EXPIRY_SORT_OPTIONS, 'expiry'), 'asc');
  assert.deepEqual(
    filterAndSortContractExpiryRows(rows, 'all', '', 'expiry', 'asc').map((r) => r.key),
    ['staff:9', 'player:1', 'player:2'],
  );
  assert.deepEqual(
    filterAndSortContractExpiryRows(rows, 'player', '', 'wage', 'desc').map((r) => r.key),
    ['player:1', 'player:2'],
  );
  assert.deepEqual(
    filterAndSortContractExpiryRows(rows, 'staff', '', 'name', 'asc').map((r) => r.key),
    ['staff:9'],
  );
  assert.deepEqual(
    filterAndSortContractExpiryRows(rows, 'all', 'assistant', 'name', 'asc').map((r) => r.key),
    ['staff:9'],
  );
});

test('R131: sortShortlistItems sorts by upgrade score, role fit, wage, age, and name', () => {
  const makeShortlistItem = (
    name: string,
    priorityScore: number,
    ipRoleFitPct: number,
    oopRoleFitPct: number,
    expectedWagePw: number,
    age: number | null,
  ): ShortlistTargetAdvice =>
    ({
      target: { name, age } as RecruitmentTarget,
      priorityScore,
      footballDelta: priorityScore - 50,
      ipRoleFitPct,
      oopRoleFitPct,
      dnaFitPct: 70,
      budget: { expectedWagePw },
    }) as unknown as ShortlistTargetAdvice;

  const items = [
    makeShortlistItem('Caleb', 72, 74, 70, 900, 25),
    makeShortlistItem('Aaron', 88, 78, 82, 0, 21),
    makeShortlistItem('Bruno', 64, 85, 79, 500, null),
  ];

  assert.equal(getDefaultSortDir(SHORTLIST_SORT_OPTIONS, 'upgrade'), 'desc');
  assert.deepEqual(
    sortShortlistItems(items, 'upgrade', 'desc').map((i) => i.target.name),
    ['Aaron', 'Caleb', 'Bruno'],
  );
  assert.deepEqual(
    sortShortlistItems(items, 'role_fit', 'desc').map((i) => i.target.name),
    ['Bruno', 'Aaron', 'Caleb'],
  );
  // Wage asc: cheapest known wage first, 0/unknown sinks to bottom
  assert.deepEqual(
    sortShortlistItems(items, 'wage', 'asc').map((i) => i.target.name),
    ['Bruno', 'Caleb', 'Aaron'],
  );
  // Age asc: youngest known age first, null age sinks to bottom
  assert.deepEqual(
    sortShortlistItems(items, 'age', 'asc').map((i) => i.target.name),
    ['Aaron', 'Caleb', 'Bruno'],
  );
  assert.deepEqual(
    sortShortlistItems(items, 'name', 'asc').map((i) => i.target.name),
    ['Aaron', 'Bruno', 'Caleb'],
  );
});

test('R698: listSortHelpers uses cached Intl.Collator with case- and diacritic-insensitive sorting and tie-breaking in both directions across all four helpers', () => {
  const src = readSrc('src/utils/listSortHelpers.ts');
  assert.match(
    src,
    /new Intl\.Collator\(\s*undefined\s*,\s*\{\s*sensitivity:\s*'base'\s*\}\s*\)/,
    'listSortHelpers.ts must reuse a cached base-sensitivity Intl.Collator',
  );
  assert.doesNotMatch(
    src,
    /\.localeCompare\s*\([^)]*\{/,
    'listSortHelpers.ts must not call localeCompare with an options object per comparison',
  );

  // 1. sortStaffDirectory: primary name asc/desc + tie-breaker on equal age
  const staff = [
    makeStaff({ id: 's1', name: 'Óscar', age: 40 }),
    makeStaff({ id: 's2', name: 'alvaro', age: 40 }),
    makeStaff({ id: 's3', name: 'Émile', age: 40 }),
    makeStaff({ id: 's4', name: 'Bram', age: 40 }),
  ];
  assert.deepEqual(
    sortStaffDirectory(staff, 'name', 'asc').map((s) => s.name),
    ['alvaro', 'Bram', 'Émile', 'Óscar'],
  );
  assert.deepEqual(
    sortStaffDirectory(staff, 'name', 'desc').map((s) => s.name),
    ['Óscar', 'Émile', 'Bram', 'alvaro'],
  );
  assert.deepEqual(
    sortStaffDirectory(staff, 'age', 'asc').map((s) => s.name),
    ['alvaro', 'Bram', 'Émile', 'Óscar'],
  );

  // 2. sortSquadAdviceItems: tie-breaking on equal age in both asc and desc
  const makeAdvice = (id: string, name: string): PlayerTransferAdvice =>
    ({
      player: makePlayer({ id, name, age: 23, wagePw: 500 }),
      verdict: 'KEEP_CORE',
      priorityRank: 5,
      expiryMonths: 18,
    }) as unknown as PlayerTransferAdvice;
  const adviceItems = [
    makeAdvice('p1', 'Óscar'),
    makeAdvice('p2', 'alvaro'),
    makeAdvice('p3', 'Émile'),
    makeAdvice('p4', 'Bram'),
  ];
  assert.deepEqual(
    sortSquadAdviceItems(adviceItems, 'age', 'asc').map((a) => a.player.name),
    ['alvaro', 'Bram', 'Émile', 'Óscar'],
  );
  assert.deepEqual(
    sortSquadAdviceItems(adviceItems, 'age', 'desc').map((a) => a.player.name),
    ['alvaro', 'Bram', 'Émile', 'Óscar'],
  );

  // 3. filterAndSortContractExpiryRows: name asc/desc + tie-breaking on equal wage
  const makeRow = (key: string, name: string): ContractCentreRow => ({
    key,
    kind: 'player',
    id: key,
    name,
    roleLabel: 'CM',
    age: 23,
    expiresLabel: '30/06/2027',
    monthsLeft: 4,
    daysLeft: 120,
    urgency: 'critical',
    weeklyWage: 600,
    marketValue: 100000,
    marketValueCapped: false,
    recommendation: 'Renew',
    suggestedDecision: 'renew',
    decision: null,
  });
  const rows = [
    makeRow('r1', 'Óscar'),
    makeRow('r2', 'alvaro'),
    makeRow('r3', 'Émile'),
    makeRow('r4', 'Bram'),
  ];
  assert.deepEqual(
    filterAndSortContractExpiryRows(rows, 'all', '', 'name', 'asc').map((r) => r.name),
    ['alvaro', 'Bram', 'Émile', 'Óscar'],
  );
  assert.deepEqual(
    filterAndSortContractExpiryRows(rows, 'all', '', 'name', 'desc').map((r) => r.name),
    ['Óscar', 'Émile', 'Bram', 'alvaro'],
  );
  assert.deepEqual(
    filterAndSortContractExpiryRows(rows, 'all', '', 'wage', 'asc').map((r) => r.name),
    ['alvaro', 'Bram', 'Émile', 'Óscar'],
  );

  // 4. sortShortlistItems: name asc/desc + tie-breaking on equal age
  const makeShortlist = (name: string): ShortlistTargetAdvice =>
    ({
      target: { name, age: 22 } as RecruitmentTarget,
      priorityScore: 75,
      footballDelta: 10,
      ipRoleFitPct: 80,
      oopRoleFitPct: 78,
      dnaFitPct: 72,
      budget: { expectedWagePw: 500 },
    }) as unknown as ShortlistTargetAdvice;
  const shortlist = [
    makeShortlist('Óscar'),
    makeShortlist('alvaro'),
    makeShortlist('Émile'),
    makeShortlist('Bram'),
  ];
  assert.deepEqual(
    sortShortlistItems(shortlist, 'name', 'asc').map((i) => i.target.name),
    ['alvaro', 'Bram', 'Émile', 'Óscar'],
  );
  assert.deepEqual(
    sortShortlistItems(shortlist, 'name', 'desc').map((i) => i.target.name),
    ['Óscar', 'Émile', 'Bram', 'alvaro'],
  );
  assert.deepEqual(
    sortShortlistItems(shortlist, 'age', 'asc').map((i) => i.target.name),
    ['alvaro', 'Bram', 'Émile', 'Óscar'],
  );
});

test('R131: Quick Search indexes status keywords (trial, expiring, surplus, injured, suspended, free)', () => {
  const saveDate = '01/03/2027';
  const trialPlayer = makePlayer({
    id: 't1',
    name: 'Milan Trialist',
    onTrial: true,
    expires: '30/06/2027',
  });
  const expiringPlayer = makePlayer({ id: 'e1', name: 'Daan Expiring', expires: '30/06/2027' });
  const surplusPlayer = makePlayer({
    id: 's1',
    name: 'Kobe Surplus',
    status: 'Surplus',
    expires: '30/06/2029',
  });
  const injuredPlayer = makePlayer({
    id: 'i1',
    name: 'Niels Injured',
    status: 'Injured',
    expires: '30/06/2029',
  });
  const suspendedPlayer = makePlayer({
    id: 'b1',
    name: 'Sander Banned',
    expires: '30/06/2029',
    activeSuspensions: [
      {
        playerUid: 501,
        competitionName: 'League',
        scope: 'league',
        matchesRemaining: 1,
        reason: 'Red card',
      },
    ],
  });

  const freeTarget = {
    uid: 99,
    name: 'Free Agent Target',
    age: 23,
    nationality: 'BEL',
    primaryPosition: 'ST',
    isFreeAgent: true,
    contractExpiryMonths: 0,
    demandedWageEur: 400,
  } as RecruitmentTarget;

  const expiringStaff = makeStaff({ id: 'st1', name: 'Expiring Coach', expires: '30/06/2027' });

  const paletteItems = [
    ...[trialPlayer, expiringPlayer, surplusPlayer, injuredPlayer, suspendedPlayer].map((p) => {
      const status = buildPlayerSearchStatus(p, saveDate);
      return {
        title: p.name,
        category: 'Squad Player',
        subtitle: `${p.position} ${status.statusLabels.join(' ')}`,
        keywords: status.keywords,
      };
    }),
    {
      title: freeTarget.name,
      category: 'Scout Target',
      subtitle: 'ST · Free Agent',
      keywords: buildScoutTargetSearchKeywords(freeTarget),
    },
    {
      title: expiringStaff.name,
      category: 'Staff',
      subtitle: 'Coach',
      keywords: buildStaffSearchKeywords(expiringStaff, saveDate),
    },
  ];

  // Trialist matches "trial" and "free", but NOT "expiring" (trialists are not club contracts)
  assert.deepEqual(
    rankPaletteItems(paletteItems, 'trial').map((i) => i.title),
    ['Milan Trialist'],
  );
  assert.deepEqual(
    rankPaletteItems(paletteItems, 'expiring')
      .map((i) => i.title)
      .sort(),
    ['Daan Expiring', 'Expiring Coach'],
  );
  assert.deepEqual(
    rankPaletteItems(paletteItems, 'surplus').map((i) => i.title),
    ['Kobe Surplus'],
  );
  assert.deepEqual(
    rankPaletteItems(paletteItems, 'injured').map((i) => i.title),
    ['Niels Injured'],
  );
  assert.deepEqual(
    rankPaletteItems(paletteItems, 'suspended').map((i) => i.title),
    ['Sander Banned'],
  );
  const freeHits = rankPaletteItems(paletteItems, 'free').map((i) => i.title);
  assert.ok(freeHits.includes('Free Agent Target'));
  assert.ok(freeHits.includes('Milan Trialist'));
});

test('R131: all four list views reuse CompactListToolbar and CommandPaletteModal indexes status keywords', () => {
  for (const rel of [
    'src/components/StaffDirectory.tsx',
    'src/components/recruitment/SquadAdviceView.tsx',
    'src/components/recruitment/ContractExpiryCentre.tsx',
    'src/components/recruitment/ShortlistView.tsx',
  ]) {
    assert.match(readSrc(rel), /CompactListToolbar/, `${rel} must use CompactListToolbar`);
  }
  const paletteSrc = readSrc('src/components/CommandPaletteModal.tsx');
  assert.match(paletteSrc, /buildPlayerSearchStatus/);
  assert.match(paletteSrc, /buildStaffSearchKeywords/);
  assert.match(paletteSrc, /buildScoutTargetSearchKeywords/);
});
