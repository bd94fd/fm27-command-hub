import test from 'node:test';
import assert from 'node:assert/strict';
import { PlayerRecord } from '../types/fm27';
import { FM27_TOUCHLINE_ROLES, scoreTouchlineRole } from './dualPhaseRoleEngine';
import { resolveSquadUnit } from './hydratePlayerMerge';
import {
  MISSING_VALUE,
  formatAge,
  formatContractExpiry,
  formatNation,
  formatShortContractExpiry,
  isPlaceholderValue,
} from './displayValue';
import { formatCompactCurrency, formatWeeklyWage } from './formatting';
import {
  SQUAD_COLUMNS,
  SQUAD_VIEW_PRESETS,
  buildDynamicSquadUnitOptions,
  buildEnrichedSquadRows,
  cleanPlayerNote,
  computeSquadSummary,
  countActiveSecondaryFilters,
  countSquadPool,
  describeSquadPool,
  filterAndSortSquadRows,
  getSquadPositionOrder,
  hasActiveNumericRange,
  hasPlayerMatchStats,
  isFirstTeamPlayer,
  isSquadMissingMatchStats,
  parseAppsCount,
  resolveSquadUnitFromPlayer,
} from './squadViewHelpers';

function makePlayer(
  overrides: Partial<Omit<PlayerRecord, 'attributes'>> & {
    attributes?: Partial<PlayerRecord['attributes']>;
  } = {},
): PlayerRecord {
  return {
    id: overrides.id || 'p-1',
    number: overrides.number ?? 10,
    name: overrides.name || 'Test Player',
    position: overrides.position || 'MC',
    positionRatings: overrides.positionRatings,
    apps: overrides.apps ?? '0',
    minutes: overrides.minutes ?? 0,
    rating: overrides.rating ?? null,
    goals: overrides.goals ?? 0,
    xG: overrides.xG ?? 0,
    xGPer90: overrides.xGPer90 ?? 0,
    assists: overrides.assists ?? 0,
    xA: overrides.xA ?? 0,
    xAPer90: overrides.xAPer90 ?? 0,
    drbPer90: overrides.drbPer90 ?? 0,
    prPassesPer90: overrides.prPassesPer90 ?? 0,
    hdrPct: overrides.hdrPct ?? 0,
    intPer90: overrides.intPer90 ?? 0,
    tckPct: overrides.tckPct ?? 0,
    personality: overrides.personality || 'Balanced',
    age: overrides.age ?? 22,
    ability: overrides.ability ?? 3.5,
    potential: overrides.potential ?? 4.5,
    expires: overrides.expires || '30/06/2029',
    contractExpiryMonths: overrides.contractExpiryMonths ?? 22,
    nation: overrides.nation || 'Belgium',
    wagePw: overrides.wagePw ?? 600,
    marketValue: overrides.marketValue ?? 250000,
    status: overrides.status || 'Starter',
    teamSlot: overrides.teamSlot ?? 0,
    teamType: overrides.teamType,
    ownerTeamType: overrides.ownerTeamType,
    teamName: overrides.teamName,
    teamMaxAge: overrides.teamMaxAge,
    squadUnit: overrides.squadUnit,
    ipRole: overrides.ipRole || 'Central Midfielder',
    oopRole: overrides.oopRole || 'Central Midfielder',
    notes: overrides.notes ?? 'Synced directly from .fm save',
    attributes: {
      pace: 12,
      acceleration: 13,
      stamina: 14,
      jumpingReach: 10,
      naturalFitness: 14,
      determination: 13,
      passing: 12,
      finishing: 10,
      tackling: 11,
      firstTouch: 12,
      decisions: 12,
      workRate: 13,
      offTheBall: 11,
      ...(overrides.attributes || {}),
    },
    activeSuspensions: overrides.activeSuspensions,
    scoutBadges: overrides.scoutBadges,
    onLoan: overrides.onLoan,
    onTrial: overrides.onTrial,
    loanDetails: overrides.loanDetails,
  };
}

test('SQUAD_VIEW_PRESETS all reference valid column IDs and non-empty defaults', () => {
  assert.equal(SQUAD_VIEW_PRESETS.length, 6);
  for (const preset of SQUAD_VIEW_PRESETS) {
    assert.ok(preset.defaultColumns.length >= 4, `${preset.id} has default columns`);
    assert.ok(preset.cardMetrics.length >= 3, `${preset.id} has card metrics`);
    for (const col of [...preset.defaultColumns, ...preset.cardMetrics]) {
      assert.ok(col in SQUAD_COLUMNS, `${col} exists in SQUAD_COLUMNS`);
    }
  }
});

test('cleanPlayerNote strips .fm save boilerplate but preserves real manager notes', () => {
  assert.equal(cleanPlayerNote('Synced directly from .fm save'), null);
  assert.equal(cleanPlayerNote('  Synced directly from .fm save. '), null);
  assert.equal(cleanPlayerNote(''), null);
  assert.equal(cleanPlayerNote('Captaincy candidate'), 'Captaincy candidate');
});

test('isSquadMissingMatchStats detects Fast Sync snapshots vs populated match stats', () => {
  const fastSyncSquad = [makePlayer({ id: '1' }), makePlayer({ id: '2' })];
  assert.equal(isSquadMissingMatchStats(fastSyncSquad), true);

  const fullSyncSquad = [
    makePlayer({ id: '1' }),
    makePlayer({ id: '2', apps: '4', minutes: 340, rating: 7.21 }),
  ];
  assert.equal(isSquadMissingMatchStats(fullSyncSquad), false);
});

test('getSquadPositionOrder sorts GK -> DEF -> DM -> MID -> AM -> ST', () => {
  const order = ['ST', 'AMR', 'MC', 'DM', 'DR', 'DC', 'DL', 'GK'].sort(
    (a, b) => getSquadPositionOrder(a) - getSquadPositionOrder(b),
  );
  assert.deepEqual(order, ['GK', 'DL', 'DC', 'DR', 'DM', 'MC', 'AMR', 'ST']);
});

test('filterAndSortSquadRows filters by unit, position, availability and sorts by position then stars', () => {
  const players = [
    makePlayer({
      id: 'st-1',
      name: 'Striker Ace',
      position: 'ST',
      ability: 4.5,
      age: 24,
      wagePw: 1200,
      contractExpiryMonths: 4,
      expires: '30/06/2028',
    }),
    makePlayer({
      id: 'gk-1',
      name: 'Keeper One',
      position: 'GK',
      ability: 4.0,
      age: 27,
      wagePw: 900,
      activeSuspensions: [
        {
          playerUid: 101,
          competitionName: 'League',
          matchesRemaining: 1,
          reason: 'Red Card',
          scope: 'league',
        },
      ],
    }),
    makePlayer({
      id: 'dc-1',
      name: 'Defender Rock',
      position: 'DC',
      ability: 3.5,
      age: 21,
      wagePw: 500,
      status: 'Injured',
    }),
    makePlayer({
      id: 'youth-1',
      name: 'Youth Prospect',
      position: 'MC',
      ability: 2.0,
      age: 17,
      wagePw: 100,
      teamSlot: 2,
      status: 'Youth',
    }),
  ];

  const rows = buildEnrichedSquadRows(
    players,
    undefined,
    undefined,
    undefined,
    undefined,
    '28/02/2028',
  );

  // First Team sorted by position asc -> GK, DC, ST
  const firstTeam = filterAndSortSquadRows(rows, {
    unit: 'FIRST_TEAM',
    search: '',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'ALL',
    sortKey: 'position',
    sortDir: 'asc',
  });
  assert.deepEqual(
    firstTeam.map((r) => r.player.id),
    ['gk-1', 'dc-1', 'st-1'],
  );

  // Expiring soon filter -> only st-1 (4 months remaining)
  const expiring = filterAndSortSquadRows(rows, {
    unit: 'ALL',
    search: '',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'EXPIRING',
    sortKey: 'stars',
    sortDir: 'desc',
  });
  assert.deepEqual(
    expiring.map((r) => r.player.id),
    ['st-1'],
  );

  // Unavailable filter -> banned GK + injured DC
  const unavailable = filterAndSortSquadRows(rows, {
    unit: 'FIRST_TEAM',
    search: '',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'UNAVAILABLE',
    sortKey: 'wage',
    sortDir: 'desc',
  });
  assert.deepEqual(
    unavailable.map((r) => r.player.id),
    ['gk-1', 'dc-1'],
  );

  // Live summary counts
  const summary = computeSquadSummary(firstTeam);
  assert.equal(summary.count, 3);
  assert.equal(summary.avgAge, 24);
  assert.equal(summary.totalWagePw, 2600);
  assert.equal(summary.bannedCount, 1);
  assert.equal(summary.injuredCount, 1);
  assert.equal(summary.expiringSoonCount, 1);
});

test('countActiveSecondaryFilters and currency formatters work cleanly', () => {
  assert.equal(
    countActiveSecondaryFilters({
      posGroup: 'ALL',
      status: 'ALL',
      expiryYear: 'ALL',
      availability: 'ALL',
    }),
    0,
  );
  assert.equal(
    countActiveSecondaryFilters({
      posGroup: 'DEF',
      status: 'Starter',
      expiryYear: '2028',
      availability: 'EXPIRING',
    }),
    4,
  );

  assert.equal(formatCompactCurrency(null), '--');
  assert.equal(formatCompactCurrency(0), '£0');
  assert.equal(formatCompactCurrency(850), '£850');
  assert.equal(formatCompactCurrency(125000), '£125K');
  assert.equal(formatCompactCurrency(1450000), '£1.45M');
  assert.equal(formatWeeklyWage(625), '£625/wk');
  assert.equal(formatWeeklyWage(14250), '£14.3K/wk');
  assert.equal(formatWeeklyWage(0), '--');
  assert.equal(formatWeeklyWage(null), '--');
  assert.equal(formatWeeklyWage(Number.NaN), '--');

  const durabilityPreset = SQUAD_VIEW_PRESETS.find((p) => p.id === 'durability');
  assert.ok(durabilityPreset?.defaultColumns.includes('condSharp'));
  assert.ok(!durabilityPreset?.defaultColumns.includes('morale'));
});

test('Phase 3: cup-only ban stays Available for league fixtures with amber Cup Ban Only flag', () => {
  const cupBannedPlayer = makePlayer({
    id: 'cup-ban-1',
    name: 'Cup Banned Winger',
    position: 'AML',
    activeSuspensions: [
      {
        playerUid: 501,
        playerName: 'Cup Banned Winger',
        matchesRemaining: 1,
        competitionName: 'Croky Cup',
        scope: 'cup',
        reason: 'Red card',
      },
    ],
  });

  const leagueRows = buildEnrichedSquadRows(
    [cupBannedPlayer],
    undefined,
    'Belgian National Division 1',
  );
  assert.equal(leagueRows[0].isBanned, false);
  assert.equal(leagueRows[0].hasOtherCompBan, true);
  assert.equal(leagueRows[0].otherCompBanLabel, 'Cup Ban Only');

  const available = filterAndSortSquadRows(leagueRows, {
    unit: 'ALL',
    search: '',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'AVAILABLE',
    sortKey: 'stars',
    sortDir: 'desc',
  });
  assert.equal(available.length, 1);

  const cupRows = buildEnrichedSquadRows([cupBannedPlayer], undefined, 'Croky Cup');
  assert.equal(cupRows[0].isBanned, true);
  assert.equal(cupRows[0].hasOtherCompBan, false);
});

test('Placeholder contract (§9): every empty marker is recognised and renders as --', () => {
  for (const marker of [
    '',
    ' ',
    '-',
    '--',
    '—',
    '–',
    'N/A',
    'n/a',
    'null',
    'undefined',
    'Unknown',
    'none',
    'tbd',
  ]) {
    assert.equal(
      isPlaceholderValue(marker),
      true,
      `expected ${JSON.stringify(marker)} to be a placeholder`,
    );
    assert.equal(formatContractExpiry(marker), MISSING_VALUE);
    assert.equal(formatShortContractExpiry(marker), MISSING_VALUE);
  }
  assert.equal(isPlaceholderValue(null), true);
  assert.equal(isPlaceholderValue(undefined), true);

  assert.equal(isPlaceholderValue('30/06/2028'), false);
  assert.equal(formatContractExpiry('30/06/2028'), '2028-06-30');
  assert.equal(formatContractExpiry('End of season'), 'End of season');
  assert.equal(formatShortContractExpiry('30/06/2028'), '06/28');
  assert.equal(formatShortContractExpiry('2028-06-30'), '06/28');
  // Unknown shapes pass through rather than being invented.
  assert.equal(formatShortContractExpiry('End of season'), 'End of season');
});

test('Squad pool counts distinguish First Team from Full Pool on every surface (§2, §3)', () => {
  const squad = [
    makePlayer({ id: 'a', name: 'Senior A' }),
    makePlayer({ id: 'b', name: 'Senior B', teamSlot: 0 }),
    makePlayer({ id: 'c', name: 'Reserve C', teamSlot: 1 }),
    makePlayer({ id: 'd', name: 'U21 D', teamSlot: 2, squadUnit: 'U21' }),
  ];
  const counts = countSquadPool(squad);
  assert.deepEqual(counts, { firstTeam: 2, youthReserves: 2, fullPool: 4 });
  assert.equal(describeSquadPool(counts), '2 First Team · 4 Full Pool (2 Youth/Reserves)');
  assert.equal(
    describeSquadPool({ firstTeam: 3, youthReserves: 0, fullPool: 3 }),
    '3 First Team · 3 Full Pool',
  );
  assert.deepEqual(countSquadPool([]), { firstTeam: 0, youthReserves: 0, fullPool: 0 });
  assert.equal(isFirstTeamPlayer(makePlayer({ id: 'e' })), true);
  assert.equal(isFirstTeamPlayer(makePlayer({ id: 'f', teamSlot: 3 })), false);
});

test('Shared "has played" predicate (§11): apps without minutes or a 0.00 rating count as no data', () => {
  assert.equal(hasPlayerMatchStats(makePlayer({ id: 'x', apps: '4', minutes: 0 })), true);
  assert.equal(
    hasPlayerMatchStats(makePlayer({ id: 'y', apps: '0', minutes: 0, rating: 0 })),
    false,
  );
  assert.equal(
    hasPlayerMatchStats(makePlayer({ id: 'z', apps: '0', minutes: 0, rating: 6.8 })),
    true,
  );
  assert.equal(hasPlayerMatchStats(makePlayer({ id: 'w', apps: '0', minutes: 90 })), true);
});

test('age and nationality render an explicit gap, never 20/22/35/FM/Unknown', () => {
  for (const age of [null, undefined, NaN, 0, -1]) {
    assert.equal(formatAge(age), MISSING_VALUE);
  }
  assert.equal(formatAge(22), '22');
  assert.equal(formatAge(35.4), '35');

  for (const nation of [null, undefined, '', ' ', 'Unknown', 'N/A', 'FM', '--', 'none']) {
    assert.equal(formatNation(nation), MISSING_VALUE);
  }
  assert.equal(formatNation('Belgium'), 'Belgium');
  assert.equal(formatNation(' Côte d’Ivoire '), 'Côte d’Ivoire');
});

test('R221: numeric range boundaries filter Age, Wage, Rating, Ability, and Potential inclusively and exclude null/missing values', () => {
  const players = [
    makePlayer({
      id: 'young-star',
      name: 'Young Star',
      age: 20,
      wagePw: 25000,
      rating: 7.4,
      ability: 3.5,
      potential: 5.0,
    }),
    makePlayer({
      id: 'prime-mid',
      name: 'Prime Mid',
      age: 23,
      wagePw: 50000,
      rating: 7.0,
      ability: 4.0,
      potential: 4.5,
    }),
    makePlayer({
      id: 'veteran',
      name: 'Veteran',
      age: 31,
      wagePw: 95000,
      rating: 6.7,
      ability: 4.5,
      potential: 4.5,
    }),
    makePlayer({
      id: 'unrated-trialist',
      name: 'Unrated Trialist',
      age: 22,
      wagePw: 0,
      rating: null,
      ability: 0,
      potential: 0,
    }),
  ];
  const rows = buildEnrichedSquadRows(players);

  const baseOpts = {
    unit: 'ALL' as const,
    search: '',
    posGroup: 'ALL' as const,
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'ALL' as const,
    sortKey: 'age' as const,
    sortDir: 'asc' as const,
  };

  // Inclusive Age boundary [20, 23] + Wage max 50000 excludes veteran (age 31, wage 95k) and unrated-trialist (wagePw 0 -> null)
  const ageAndWage = filterAndSortSquadRows(rows, {
    ...baseOpts,
    ranges: {
      age: { min: 20, max: 23 },
      wage: { max: 50000 },
    },
  });
  assert.deepEqual(
    ageAndWage.map((r) => r.player.id),
    ['young-star', 'prime-mid'],
  );

  // Average rating >= 7.0 excludes veteran (6.7) and unrated-trialist (null)
  const rated = filterAndSortSquadRows(rows, {
    ...baseOpts,
    ranges: {
      rating: { min: 7.0 },
    },
  });
  assert.deepEqual(
    rated.map((r) => r.player.id),
    ['young-star', 'prime-mid'],
  );

  // Ability Stars [3.5, 4.0] + Potential Stars >= 4.5
  const stars = filterAndSortSquadRows(rows, {
    ...baseOpts,
    ranges: {
      ability: { min: 3.5, max: 4.0 },
      potential: { min: 4.5 },
    },
  });
  assert.deepEqual(
    stars.map((r) => r.player.id),
    ['young-star', 'prime-mid'],
  );

  // Potential Stars >= 5.0 narrows to young-star only
  const elitePot = filterAndSortSquadRows(rows, {
    ...baseOpts,
    ranges: {
      potential: { min: 5.0 },
    },
  });
  assert.deepEqual(
    elitePot.map((r) => r.player.id),
    ['young-star'],
  );

  assert.equal(hasActiveNumericRange(undefined), false);
  assert.equal(hasActiveNumericRange({ min: null, max: null }), false);
  assert.equal(hasActiveNumericRange({ min: 18 }), true);
  assert.equal(hasActiveNumericRange({ max: 24 }), true);
});

test('R221: multi-attribute AND rules filter players using readSquadSortNumericValue and exclude missing attributes', () => {
  const players = [
    makePlayer({
      id: 'fast-passer',
      name: 'Fast Passer',
      attributes: { pace: 16, passing: 15, finishing: 12 },
    }),
    makePlayer({
      id: 'fast-only',
      name: 'Fast Only',
      attributes: { pace: 17, passing: 11, finishing: 14 },
    }),
    makePlayer({
      id: 'passer-only',
      name: 'Passer Only',
      attributes: { pace: 12, passing: 16, finishing: 10 },
    }),
    makePlayer({
      id: 'missing-attr',
      name: 'Missing Attr',
      attributes: { pace: 16, passing: 0 },
    }),
  ];
  const rows = buildEnrichedSquadRows(players);

  const matched = filterAndSortSquadRows(rows, {
    unit: 'ALL',
    search: '',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'ALL',
    sortKey: 'name',
    sortDir: 'asc',
    attributeRules: [
      { id: 'r1', key: 'attr_pace', min: 15, max: null },
      { id: 'r2', key: 'attr_passing', min: 14, max: 18 },
    ],
  });
  assert.deepEqual(
    matched.map((r) => r.player.id),
    ['fast-passer'],
  );

  // Max-only attribute bound
  const maxPace = filterAndSortSquadRows(rows, {
    unit: 'ALL',
    search: '',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'ALL',
    sortKey: 'name',
    sortDir: 'asc',
    attributeRules: [{ id: 'r3', key: 'attr_pace', min: null, max: 13 }],
  });
  assert.deepEqual(
    maxPace.map((r) => r.player.id),
    ['passer-only'],
  );
});

test('R221: IP/OOP role filters support both assigned role matching and lazy Role Fit % threshold matching', () => {
  const players = [
    makePlayer({
      id: 'if-winger',
      name: 'Kofi Mensah',
      position: 'AML',
      ipRole: 'Inside Forward',
      oopRole: 'Tracking Winger',
      attributes: {
        pace: 17,
        acceleration: 17,
        dribbling: 16,
        finishing: 16,
        firstTouch: 16,
        offTheBall: 16,
        technique: 16,
        passing: 15,
        agility: 16,
        composure: 15,
        decisions: 15,
        workRate: 16,
        stamina: 16,
        positioning: 15,
        tackling: 14,
        anticipation: 15,
        teamwork: 16,
      },
    }),
    makePlayer({
      id: 'ap-mid',
      name: 'Diego Morales',
      position: 'MC',
      ipRole: 'Advanced Playmaker',
      oopRole: 'Pressing Central Midfielder',
      attributes: {
        pace: 10,
        acceleration: 10,
        dribbling: 11,
        finishing: 9,
        firstTouch: 12,
        offTheBall: 11,
        technique: 12,
        passing: 12,
        agility: 10,
        composure: 11,
        decisions: 11,
        workRate: 10,
        stamina: 10,
        positioning: 10,
        tackling: 9,
        anticipation: 10,
        teamwork: 10,
      },
    }),
  ];
  const rows = buildEnrichedSquadRows(players);

  // Assigned IP + OOP role matching
  const assignedMatch = filterAndSortSquadRows(rows, {
    unit: 'ALL',
    search: '',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'ALL',
    ipRole: 'Inside Forward',
    oopRole: 'Tracking Winger',
    roleMatchMode: 'assigned',
    sortKey: 'name',
    sortDir: 'asc',
  });
  assert.deepEqual(
    assignedMatch.map((r) => r.player.id),
    ['if-winger'],
  );

  // Role Fit % threshold matching using canonical FM27_TOUCHLINE_ROLES + scoreTouchlineRole
  const insideForwardDef = FM27_TOUCHLINE_ROLES.find(
    (r) => r.phase === 'in' && r.name === 'Inside Forward',
  );
  const trackingWingerDef = FM27_TOUCHLINE_ROLES.find(
    (r) => r.phase === 'out' && r.name === 'Tracking Winger',
  );
  assert.ok(insideForwardDef, 'Inside Forward must exist in canonical FM27_TOUCHLINE_ROLES');
  assert.ok(trackingWingerDef, 'Tracking Winger must exist in canonical FM27_TOUCHLINE_ROLES');

  const ipRoleFitById = new Map<string, number>();
  const oopRoleFitById = new Map<string, number>();
  for (const p of players) {
    const ipScore = scoreTouchlineRole(insideForwardDef, p);
    if (ipScore) ipRoleFitById.set(p.id, ipScore.fit);
    const oopScore = scoreTouchlineRole(trackingWingerDef, p);
    if (oopScore) oopRoleFitById.set(p.id, oopScore.fit);
  }

  const fitMatch = filterAndSortSquadRows(rows, {
    unit: 'ALL',
    search: '',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'ALL',
    ipRole: 'Inside Forward',
    oopRole: 'Tracking Winger',
    roleMatchMode: 'fit',
    roleFitMinPct: 75,
    ipRoleFitById,
    oopRoleFitById,
    sortKey: 'name',
    sortDir: 'asc',
  });
  assert.deepEqual(
    fitMatch.map((r) => r.player.id),
    ['if-winger'],
  );
});

test('R221: countActiveSecondaryFilters counts numeric ranges, IP/OOP roles, and active attribute rules', () => {
  assert.equal(
    countActiveSecondaryFilters({
      posGroup: 'MID',
      status: 'ALL',
      expiryYear: 'ALL',
      availability: 'ALL',
      ranges: {
        age: { max: 23 },
        wage: { max: 50000 },
        rating: { min: null, max: null },
        ability: { min: 3.5 },
        potential: { min: 4.0, max: 5.0 },
      },
      ipRole: 'Inside Forward',
      oopRole: 'Tracking Winger',
      attributeRules: [
        { id: 'a1', key: 'attr_pace', min: 15, max: null },
        { id: 'a2', key: 'attr_passing', min: 14, max: null },
        { id: 'a3', key: 'attr_finishing', min: null, max: null },
      ],
    }),
    9,
  );
});

test('R659: buildEnrichedSquadRows and computeSquadSummary exclude incoming loans and trialists from isExpiringSoon', () => {
  const incomingLoanExpiring = makePlayer({
    id: 'loan-exp',
    name: 'Expiring Loanee',
    onLoan: true,
    expires: '30/06/2027',
    contractExpiryMonths: 4,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 101,
      loanStart: '01/07/2026',
      loanEnd: '30/06/2027',
      loanMonthsLeft: 4,
      parentWagePw: 2_000,
      borrowerWagePw: 500,
      wageSharePct: 25,
    },
  });
  const trialist = makePlayer({
    id: 'trial-1',
    name: 'Trialist',
    onTrial: true,
    expires: '30/06/2027',
    contractExpiryMonths: 1,
  });
  const permanentExpiring = makePlayer({
    id: 'perm-exp',
    name: 'Permanent Expiring',
    onLoan: false,
    expires: '30/06/2027',
    contractExpiryMonths: 4,
  });

  const rows = buildEnrichedSquadRows(
    [incomingLoanExpiring, trialist, permanentExpiring],
    undefined,
    null,
    null,
    undefined,
    '15/02/2027',
  );

  assert.equal(rows.find((r) => r.player.id === 'loan-exp')?.isExpiringSoon, false);
  assert.equal(rows.find((r) => r.player.id === 'trial-1')?.isExpiringSoon, false);
  assert.equal(rows.find((r) => r.player.id === 'perm-exp')?.isExpiringSoon, true);

  const summary = computeSquadSummary(rows);
  assert.equal(summary.expiringSoonCount, 1);

  const expiringOnly = filterAndSortSquadRows(rows, {
    unit: 'ALL',
    search: '',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'EXPIRING',
    sortKey: 'name',
    sortDir: 'asc',
  });
  assert.deepEqual(
    expiringOnly.map((r) => r.player.id),
    ['perm-exp'],
  );
});

test('R686: computeSquadSummary and wage sort use resolveClubWeeklyWageShare for incoming loanees and trialists', () => {
  const zeroShareLoanee = makePlayer({
    id: 'loan-zero',
    name: 'Zero Share Loanee',
    onLoan: true,
    wagePw: 18_000,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 1001,
      loanStart: '01/07/2026',
      loanEnd: '30/06/2027',
      loanMonthsLeft: 4,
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
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 1002,
      loanStart: '01/07/2026',
      loanEnd: '31/08/2027',
      loanMonthsLeft: 6,
      parentWagePw: 10_000,
      borrowerWagePw: 2_200,
      wageSharePct: 22,
    },
  });
  const trialist = makePlayer({
    id: 'trial-wage',
    name: 'Trialist Player',
    onTrial: true,
    wagePw: 1_500,
  });

  const rows = buildEnrichedSquadRows(
    [zeroShareLoanee, partialShareLoanee, trialist],
    undefined,
    '15/02/2027',
  );

  // £0-share loanee (£18k parent wage) + partial-share loanee (£2.2k share) + trialist (£0) = £2,200/wk
  const summary = computeSquadSummary(rows);
  assert.equal(summary.totalWagePw, 2_200);

  const sortedByWageDesc = filterAndSortSquadRows(rows, {
    unit: 'ALL',
    search: '',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'ALL',
    sortKey: 'wage',
    sortDir: 'desc',
  });
  assert.deepEqual(
    sortedByWageDesc.map((r) => r.player.id),
    ['loan-partial', 'loan-zero', 'trial-wage'],
  );
});

test('R715: decoded TeamType and ownerTeamType drive dynamic squad units and keep loaned-out youth out of First Team', () => {
  const senior = makePlayer({ id: 'senior', name: 'Senior', teamSlot: 0, teamType: 0 });
  const bTeam = makePlayer({ id: 'b-team', name: 'B-Team Mid', teamSlot: 1, teamType: 3 });
  const u19 = makePlayer({ id: 'u19', name: 'U19 Winger', teamSlot: 2, teamType: 11 });
  const loanedOutYouth = makePlayer({
    id: 'loaned-u19',
    name: 'Loaned U19',
    teamSlot: 0, // loan club first team slot
    teamType: 0,
    ownerTeamType: 11, // parent club U19
    onLoan: true,
  });
  const legacyReserve = makePlayer({ id: 'legacy-res', name: 'Legacy Reserve', teamSlot: 1 });

  assert.equal(resolveSquadUnitFromPlayer(senior), 'First Team');
  assert.equal(resolveSquadUnitFromPlayer(bTeam), 'B-Team / II');
  assert.equal(resolveSquadUnitFromPlayer(u19), 'U19');
  assert.equal(resolveSquadUnitFromPlayer(loanedOutYouth), 'U19');
  assert.equal(resolveSquadUnitFromPlayer(legacyReserve), 'Reserves');

  assert.equal(isFirstTeamPlayer(senior), true);
  assert.equal(isFirstTeamPlayer(bTeam), false);
  assert.equal(isFirstTeamPlayer(loanedOutYouth), false);

  const squad = [senior, bTeam, u19, loanedOutYouth];
  const options = buildDynamicSquadUnitOptions(squad);
  assert.deepEqual(
    options.map((o) => o.id),
    ['FIRST_TEAM', 'UNIT:B-Team / II', 'UNIT:U19', 'LOANED_OUT', 'ALL'],
  );
  assert.equal(options.find((o) => o.id === 'LOANED_OUT')?.tone, 'amber');

  const rows = buildEnrichedSquadRows(squad);
  const bTeamRows = filterAndSortSquadRows(rows, {
    unit: 'UNIT:B-Team / II',
    search: '',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'ALL',
    sortKey: 'name',
    sortDir: 'asc',
  });
  assert.deepEqual(
    bTeamRows.map((r) => r.player.id),
    ['b-team'],
  );

  const loanedRows = filterAndSortSquadRows(rows, {
    unit: 'LOANED_OUT',
    search: '',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'ALL',
    sortKey: 'name',
    sortDir: 'asc',
  });
  assert.deepEqual(
    loanedRows.map((r) => r.player.id),
    ['loaned-u19'],
  );
});

test('R737: resolveSquadUnitFromPlayer and resolveSquadUnit respect loan direction and explicit isLoanedOut', () => {
  const loanDetails = {
    parentClub: 'Parent FC',
    parentClubUid: 99,
    loanStart: null,
    loanEnd: null,
    loanMonthsLeft: 6,
    parentWagePw: 1000,
    borrowerWagePw: 500,
    wageSharePct: 50,
  };
  const loanedInStarter = makePlayer({
    id: 'loaned-in-starter',
    name: 'Loaned In Starter',
    teamSlot: 0,
    teamType: 0,
    ownerTeamType: 5,
    onLoan: true,
    loanDetails,
  });
  assert.equal(resolveSquadUnitFromPlayer(loanedInStarter), 'First Team');
  assert.equal(isFirstTeamPlayer(loanedInStarter), true);

  const loanedInWithoutTeamType = makePlayer({
    id: 'loaned-in-no-tt',
    name: 'Loaned In No TeamType',
    teamSlot: 0,
    ownerTeamType: 5,
    onLoan: true,
    loanDetails,
  });
  assert.equal(resolveSquadUnitFromPlayer(loanedInWithoutTeamType), 'First Team');
  assert.equal(isFirstTeamPlayer(loanedInWithoutTeamType), true);

  const loanedOutYouth = makePlayer({
    id: 'loaned-out-u19',
    name: 'Loaned Out U19',
    teamSlot: 0,
    teamType: 0,
    ownerTeamType: 11,
    onLoan: true,
  });
  assert.equal(resolveSquadUnitFromPlayer(loanedOutYouth), 'U19');
  assert.equal(isFirstTeamPlayer(loanedOutYouth), false);

  const permanentPreferTeamType = makePlayer({
    id: 'perm-tt',
    name: 'Permanent Senior',
    teamSlot: 0,
    teamType: 0,
    ownerTeamType: 5,
    onLoan: false,
  });
  assert.equal(resolveSquadUnitFromPlayer(permanentPreferTeamType), 'First Team');

  const permanentOwnerFallback = makePlayer({
    id: 'perm-owner',
    name: 'Permanent Owner Fallback',
    teamSlot: 0,
    ownerTeamType: 11,
    onLoan: false,
  });
  assert.equal(resolveSquadUnitFromPlayer(permanentOwnerFallback), 'U19');

  // resolveSquadUnit in hydratePlayerMerge forwards explicit isLoanedOut
  assert.equal(
    resolveSquadUnit(0, {
      teamType: 0,
      ownerTeamType: 11,
      onLoan: true,
      isLoanedOut: true,
      loanDetails: { parentClub: 'Parent FC' },
    }),
    'U19',
  );
});

test('buildEnrichedSquadRows excludes expired/invalid suspensions from otherCompBan and computeSquadSummary ignores non-finite ages', () => {
  const zeroBan = makePlayer({
    id: 'ban-zero',
    name: 'Served Ban',
    age: 25,
    activeSuspensions: [
      {
        playerUid: 10,
        playerName: 'Served Ban',
        competitionName: 'Premier League',
        scope: 'league',
        matchesRemaining: 0,
        reason: 'Red card',
      },
    ],
  });
  const negativeBan = makePlayer({
    id: 'ban-neg',
    name: 'Negative Ban',
    age: Number.POSITIVE_INFINITY,
    activeSuspensions: [
      {
        playerUid: 11,
        playerName: 'Negative Ban',
        competitionName: 'Premier League',
        scope: 'league',
        matchesRemaining: -1,
        reason: 'Red card',
      },
    ],
  });
  const nanBan = makePlayer({
    id: 'ban-nan',
    name: 'NaN Ban',
    age: Number.NaN,
    activeSuspensions: [
      {
        playerUid: 12,
        playerName: 'NaN Ban',
        competitionName: 'FA Cup',
        scope: 'cup',
        matchesRemaining: Number.NaN,
        reason: 'Accumulated yellows',
      },
    ],
  });
  const servedLeaguePlusActiveCup = makePlayer({
    id: 'ban-mixed',
    name: 'Mixed Bans',
    age: 25,
    activeSuspensions: [
      {
        playerUid: 13,
        playerName: 'Mixed Bans',
        competitionName: 'Premier League',
        scope: 'league',
        matchesRemaining: 0,
        reason: 'Served ban',
      },
      {
        playerUid: 13,
        playerName: 'Mixed Bans',
        competitionName: 'FA Cup',
        scope: 'cup',
        matchesRemaining: 2,
        reason: 'Violent conduct',
      },
    ],
  });
  const undefinedMatchesBan = makePlayer({
    id: 'ban-undef',
    name: 'Undefined Matches Ban',
    age: 25,
    activeSuspensions: [
      {
        playerUid: 14,
        playerName: 'Undefined Matches Ban',
        competitionName: 'FA Cup',
        scope: 'cup',
        matchesRemaining: undefined as unknown as number,
        reason: 'Pending count',
      },
    ],
  });

  const rows = buildEnrichedSquadRows(
    [zeroBan, negativeBan, nanBan, servedLeaguePlusActiveCup, undefinedMatchesBan],
    undefined,
    'Premier League',
  );

  const byId = new Map(rows.map((r) => [r.player.id, r]));
  assert.equal(byId.get('ban-zero')?.isBanned, false);
  assert.equal(byId.get('ban-zero')?.hasOtherCompBan, false);
  assert.equal(byId.get('ban-zero')?.activeBanMatches, 0);

  assert.equal(byId.get('ban-neg')?.isBanned, false);
  assert.equal(byId.get('ban-neg')?.hasOtherCompBan, false);

  assert.equal(byId.get('ban-nan')?.isBanned, false);
  assert.equal(byId.get('ban-nan')?.hasOtherCompBan, false);

  assert.equal(byId.get('ban-mixed')?.isBanned, false);
  assert.equal(byId.get('ban-mixed')?.hasOtherCompBan, true);
  assert.equal(byId.get('ban-mixed')?.otherCompBanLabel, 'Cup Ban Only');
  assert.equal(byId.get('ban-mixed')?.activeBanMatches, 2);

  assert.equal(byId.get('ban-undef')?.isBanned, false);
  assert.equal(byId.get('ban-undef')?.hasOtherCompBan, true);
  assert.equal(byId.get('ban-undef')?.otherCompBanLabel, 'Cup Ban Only');

  const mixedAgeSummary = computeSquadSummary([byId.get('ban-zero')!, byId.get('ban-neg')!]);
  assert.equal(mixedAgeSummary.avgAge, 25);

  const allInvalidAgeSummary = computeSquadSummary([byId.get('ban-neg')!, byId.get('ban-nan')!]);
  assert.equal(allInvalidAgeSummary.avgAge, null);
});

test('buildEnrichedSquadRows aligns isGoalkeeper, posGroup, and posOrder with canonical isGoalkeeperPlayer', () => {
  const keeperWithStaleOutfieldText = makePlayer({
    id: 'gk-stale-dc',
    name: 'Stale DC Keeper',
    position: 'D (C)',
    positionRatings: { GK: 20, DC: 1 },
  });
  const outfieldWithStaleGkText = makePlayer({
    id: 'outfield-stale-gk',
    name: 'Stale GK Outfielder',
    position: 'GK',
    positionRatings: { GK: 1, DC: 20 },
  });
  const keeperWithAllOneSentinel = makePlayer({
    id: 'gk-all-one',
    name: 'All-One Keeper',
    position: 'GK',
    positionRatings: { GK: 1, DC: 1, ST: 1 },
  });
  const defenderWithoutRatings = makePlayer({
    id: 'def-no-ratings',
    name: 'No Ratings Defender',
    position: 'D (C)',
    positionRatings: undefined,
  });

  const rows = buildEnrichedSquadRows([
    keeperWithStaleOutfieldText,
    outfieldWithStaleGkText,
    keeperWithAllOneSentinel,
    defenderWithoutRatings,
  ]);
  const byId = new Map(rows.map((r) => [r.player.id, r]));

  assert.equal(byId.get('gk-stale-dc')?.isGoalkeeper, true);
  assert.equal(byId.get('gk-stale-dc')?.posGroup, 'GK');
  assert.equal(byId.get('gk-stale-dc')?.posOrder, 0);

  assert.equal(byId.get('outfield-stale-gk')?.isGoalkeeper, false);
  assert.notEqual(byId.get('outfield-stale-gk')?.posGroup, 'GK');
  assert.notEqual(byId.get('outfield-stale-gk')?.posOrder, 0);

  assert.equal(byId.get('gk-all-one')?.isGoalkeeper, true);
  assert.equal(byId.get('gk-all-one')?.posGroup, 'GK');
  assert.equal(byId.get('gk-all-one')?.posOrder, 0);

  assert.equal(byId.get('def-no-ratings')?.isGoalkeeper, false);
  assert.equal(byId.get('def-no-ratings')?.posGroup, 'DEF');
  assert.equal(byId.get('def-no-ratings')?.posOrder, 2);
});

test('parseAppsCount sums starts and substitute appearances via canonical parseAppearanceCount', () => {
  assert.equal(parseAppsCount('0 (15)'), 15);
  assert.equal(parseAppsCount('2 (5)'), 7);
  assert.equal(parseAppsCount('5 (12)'), 17);
  assert.equal(parseAppsCount('0 (0)'), 0);
  assert.equal(parseAppsCount('--'), 0);
  assert.equal(parseAppsCount(undefined), 0);

  const subHeavy = makePlayer({ id: 'sub-heavy', name: 'Sub Heavy', apps: '0 (15)' });
  const mixed = makePlayer({ id: 'mixed', name: 'Mixed', apps: '2 (5)' });
  const starterOnly = makePlayer({ id: 'starter', name: 'Starter', apps: '4' });
  const rows = buildEnrichedSquadRows([starterOnly, mixed, subHeavy]);
  const sorted = filterAndSortSquadRows(rows, {
    unit: 'ALL',
    search: '',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'ALL',
    sortKey: 'apps',
    sortDir: 'desc',
  });

  assert.deepEqual(
    sorted.map((r) => r.player.id),
    ['sub-heavy', 'mixed', 'starter'],
  );
});
