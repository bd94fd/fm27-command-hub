import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildJobMarketAnalystPrompt,
  computeManagedClubSquadStrength,
  countJobMarketFilters,
  extractVerifiedManagerJobs,
  filterAndSortManagerJobs,
  formatJobMoney,
  formatOrdinalPosition,
} from './jobMarketAdvisor';
import { classifyJobRealismTier, normalizeJobVacancy } from './jobVacancies';
import {
  hydrateAppFromDecodedFmSave,
  sanitizeStaffMarket,
  type DecodedFmSavePayload,
} from './fmSaveHydrator';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext';
import { calculateAllStaffRoleRatings } from './staffRatings';
import type { PlayerRecord } from '../types/fm27';
import type { JobVacancyEntry } from '../types/fmSave';

const sampleJobs: JobVacancyEntry[] = [
  {
    clubUid: 401,
    club: 'Real Sociedad',
    league: 'La Liga',
    role: 'Manager',
    roleCode: 16,
    teamSlot: 0,
    leaguePosition: 7,
    advertisedDate: '2027-03-13',
    clubReputation: 8240,
    reputationDelta: 710,
    isStepUp: true,
    realismTier: 'Stretch',
    balance: 48_500_000,
    transferBudget: 22_000_000,
    wageBudgetWeekly: 1_800_000,
    visibleSquadStrength: 14.5,
    verifiedOpenManager: true,
  },
  {
    clubUid: 400,
    club: 'Aston Villa',
    league: 'Premier League',
    role: 'Manager',
    roleCode: 16,
    teamSlot: 0,
    leaguePosition: 8,
    advertisedDate: '2027-03-12',
    clubReputation: 8150,
    reputationDelta: 620,
    isStepUp: true,
    realismTier: 'Step-Up',
    balance: 64_200_000,
    transferBudget: 35_000_000,
    wageBudgetWeekly: 2_400_000,
    visibleSquadStrength: 14.2,
    verifiedOpenManager: true,
  },
  {
    clubUid: 402,
    club: 'PSV Eindhoven',
    league: 'Eredivisie',
    role: 'Manager',
    roleCode: 16,
    teamSlot: 0,
    leaguePosition: 2,
    advertisedDate: '2027-03-08',
    clubReputation: 7510,
    reputationDelta: -20,
    isStepUp: false,
    realismTier: 'Realistic',
    balance: 38_000_000,
    transferBudget: 16_500_000,
    wageBudgetWeekly: 1_100_000,
    visibleSquadStrength: 13.3,
    verifiedOpenManager: true,
  },
  {
    clubUid: 403,
    club: 'Rebuild FC',
    league: 'Championship',
    role: 'Manager',
    roleCode: 16,
    teamSlot: 0,
    leaguePosition: 21,
    advertisedDate: '2027-03-01',
    clubReputation: 6500,
    reputationDelta: -1030,
    isStepUp: false,
    realismTier: 'Rebuilding',
    balance: 2_000_000,
    transferBudget: 500_000,
    wageBudgetWeekly: 250_000,
    visibleSquadStrength: 11.4,
    verifiedOpenManager: true,
  },
];

test('classifyJobRealismTier maps reputation deltas deterministically', () => {
  assert.equal(classifyJobRealismTier(null), null);
  assert.equal(classifyJobRealismTier(750), 'Stretch');
  assert.equal(classifyJobRealismTier(300), 'Step-Up');
  assert.equal(classifyJobRealismTier(0), 'Realistic');
  assert.equal(classifyJobRealismTier(-600), 'Rebuilding');
});

test('normalizeJobVacancy parses snake_case Job Market fields and computes delta from club reputation', () => {
  const norm = normalizeJobVacancy(
    {
      club_uid: 99,
      club_name: 'Olympique Lyon',
      competition_name: 'Ligue 1',
      team_slot: 0,
      role_code: 16,
      advertised_date: '2027-03-10',
      league_position: 6,
      club_reputation: 7980,
      balance: 31_000_000,
      transfer_budget_remaining: 14_500_000,
      wage_budget_weekly: 1_400_000,
      visible_squad_strength: 13.94,
      verified_open_manager: true,
    } as JobVacancyEntry,
    0,
    7530,
  );
  assert.equal(norm.clubUid, 99);
  assert.equal(norm.reputationDelta, 450);
  assert.equal(norm.isStepUp, true);
  assert.equal(norm.realismTier, 'Step-Up');
  assert.equal(norm.balance, 31_000_000);
  assert.equal(norm.transferBudget, 14_500_000);
  assert.equal(norm.wageBudgetWeekly, 1_400_000);
  assert.equal(norm.visibleSquadStrength, 13.9);
  assert.equal(norm.verifiedOpenManager, true);
});

test('extractVerifiedManagerJobs, filterAndSortManagerJobs, and countJobMarketFilters work across all modes', () => {
  const mixed: JobVacancyEntry[] = [
    ...sampleJobs,
    { club: 'Assistant FC', role: 'Assistant Manager', roleCode: 20, teamSlot: 0 },
  ];
  const verified = extractVerifiedManagerJobs(mixed, 7530);
  assert.equal(verified.length, 4);

  const counts = countJobMarketFilters(verified);
  assert.deepEqual(counts, { all: 4, stepUp: 2, realistic: 1, stretch: 1, rebuilding: 1 });

  const stepUpOnly = filterAndSortManagerJobs(verified, {
    filter: 'step_up',
    search: '',
    sortBy: 'reputation',
  });
  assert.deepEqual(
    stepUpOnly.map((j) => j.club),
    ['Real Sociedad', 'Aston Villa'],
  );

  const byBalance = filterAndSortManagerJobs(verified, {
    filter: 'all',
    search: '',
    sortBy: 'balance',
  });
  assert.equal(byBalance[0].club, 'Aston Villa');

  const byTransferBudget = filterAndSortManagerJobs(verified, {
    filter: 'all',
    search: '',
    sortBy: 'transferBudget',
  });
  assert.equal(byTransferBudget[0].club, 'Aston Villa');

  const bySquad = filterAndSortManagerJobs(verified, {
    filter: 'all',
    search: '',
    sortBy: 'squadStrength',
  });
  assert.equal(bySquad[0].club, 'Real Sociedad');

  const byDate = filterAndSortManagerJobs(verified, {
    filter: 'all',
    search: '',
    sortBy: 'advertisedDate',
  });
  assert.equal(byDate[0].club, 'Real Sociedad');

  const searchHit = filterAndSortManagerJobs(verified, {
    filter: 'Realistic',
    search: 'eredivisie',
    sortBy: 'reputation',
  });
  assert.deepEqual(
    searchHit.map((j) => j.club),
    ['PSV Eindhoven'],
  );
});

test('computeManagedClubSquadStrength averages top outfield visible attributes and skips GK/reserves', () => {
  assert.equal(computeManagedClubSquadStrength([]), null);
  const mkPlayer = (id: string, pos: string, val: number, teamSlot = 0): PlayerRecord =>
    ({
      id,
      name: id,
      position: pos,
      teamSlot,
      attributes: {
        pace: val,
        acceleration: val,
        passing: val,
        vision: val,
        firstTouch: val,
        technique: val,
        tackling: val,
        marking: val,
        positioning: val,
        jumpingReach: val,
        heading: val,
        bravery: val,
        stamina: val,
        strength: val,
        balance: val,
        agility: val,
        naturalFitness: val,
        decisions: val,
        anticipation: val,
        composure: val,
        concentration: val,
        workRate: val,
        teamwork: val,
      },
    }) as unknown as PlayerRecord;

  const avg = computeManagedClubSquadStrength([
    mkPlayer('gk', 'GK', 20, 0),
    mkPlayer('u18', 'ST', 20, 2),
    mkPlayer('p1', 'MC', 14, 0),
    mkPlayer('p2', 'DC', 12, 0),
  ]);
  assert.equal(avg, 13.0);
});

test('formatOrdinalPosition, formatJobMoney, and buildJobMarketAnalystPrompt format cleanly', () => {
  assert.equal(formatOrdinalPosition(1), '1st');
  assert.equal(formatOrdinalPosition(2), '2nd');
  assert.equal(formatOrdinalPosition(3), '3rd');
  assert.equal(formatOrdinalPosition(11), '11th');
  assert.equal(formatOrdinalPosition(22), '22nd');
  assert.equal(formatOrdinalPosition(null), '--');

  assert.equal(formatJobMoney(null, '£'), '--');
  assert.match(formatJobMoney(35_000_000, '£'), /35/);

  const clubCtx = {
    clubName: 'KVV Zelzate',
    reputation: 7530,
    balance: 28_500_000,
    transferBudget: 11_200_000,
    wageBudgetWeekly: 1_300_000,
    leaguePosition: 6,
    visibleSquadStrength: 13.4,
  };
  const singlePrompt = buildJobMarketAnalystPrompt(sampleJobs[1], sampleJobs, clubCtx, '£');
  assert.match(singlePrompt, /Aston Villa/);
  assert.match(singlePrompt, /\+620/);

  const shortlistPrompt = buildJobMarketAnalystPrompt(null, sampleJobs, clubCtx, '£');
  assert.match(shortlistPrompt, /Real Sociedad/);
  assert.match(shortlistPrompt, /KVV Zelzate/);
});

test('sanitizeStaffMarket strips ca/pa keys, preserves valid 1..20 attributes, and omits <= 0 or missing values', () => {
  assert.equal(sanitizeStaffMarket(null).length, 0);
  const cleaned = sanitizeStaffMarket([
    {
      id: 'mkt-1',
      name: 'Marco Setpiece',
      role: 'Set Piece Coach',
      age: 41,
      nation: 'ITA',
      club: 'Free Agent',
      availability: 'free_agent',
      wagePw: null,
      expires: 'Free Agent',
      ca: 170,
      pa: 185,
      current_ability: 170,
      potential_ability: 185,
      attributes: {
        set_pieces: 25,
        ca: 150,
        pa: 175,
        current_ability: 150,
        potential_ability: 175,
        defending: 0,
        attacking: -2,
        fitness: null,
        goalkeeping: 'invalid',
      },
    },
    {
      id: 'mkt-2',
      name: 'Undecoded Staff',
      role: 'Coach',
      age: 38,
      nation: 'ENG',
      club: 'Free Agent',
      availability: 'free_agent',
      wagePw: null,
      expires: 'Free Agent',
      attributes: { attacking: 0, goalkeeping: 0 },
    },
  ]);
  assert.equal(cleaned.length, 2);
  assert.equal('ca' in cleaned[0], false);
  assert.equal('pa' in cleaned[0], false);
  assert.equal('current_ability' in cleaned[0], false);
  assert.equal('potential_ability' in cleaned[0], false);
  assert.equal('ca' in cleaned[0].attributes, false);
  assert.equal('pa' in cleaned[0].attributes, false);
  assert.equal('current_ability' in cleaned[0].attributes, false);
  assert.equal('potential_ability' in cleaned[0].attributes, false);
  assert.equal(cleaned[0].attributes.set_pieces, 20);
  assert.equal(cleaned[0].attributes.defending, undefined);
  assert.equal(cleaned[0].attributes.attacking, undefined);
  assert.equal(cleaned[0].attributes.fitness, undefined);
  assert.equal(cleaned[0].attributes.goalkeeping, undefined);

  assert.deepEqual(cleaned[1].attributes, {});
  assert.ok(calculateAllStaffRoleRatings(cleaned[1].attributes).every((r) => r.stars === null));
});

test('extractVerifiedManagerJobs and Analyst contexts omit reputation deltas when clubReputation is 0', () => {
  const rawOpenings: JobVacancyEntry[] = [
    {
      clubUid: 501,
      club: 'Standard Liege',
      league: 'Pro League',
      role: 'Manager',
      roleCode: 16,
      teamSlot: 0,
      clubReputation: 4500,
      visibleSquadStrength: 0,
      verifiedOpenManager: true,
    },
  ];

  const withZeroRep = extractVerifiedManagerJobs(rawOpenings, 0);
  assert.equal(withZeroRep.length, 1);
  assert.equal(withZeroRep[0].reputationDelta, null);
  assert.equal(withZeroRep[0].isStepUp, null);
  assert.equal(withZeroRep[0].realismTier, null);
  assert.equal(withZeroRep[0].visibleSquadStrength, null);

  const payload = {
    meta: {
      game: 'FM27',
      build: '27.2.1',
      knownBuild: true,
      saveName: 'unemployed.fm',
      gameDateIso: '2027-03-15',
      gameDateDmy: '15/03/2027',
      clubUid: 0,
      clubName: 'Unemployed',
      clubReputation: 0,
      managerName: 'Alex Boss',
      balance: 0,
      fmsaveVersion: '0.21.0',
    },
    players: [],
    playedMatches: [],
    upcomingFixtures: [],
    leagueStanding: null,
    finances: null,
    activeInjuries: [],
    tactics: [],
    mentoring: [],
    jobVacancies: rawOpenings,
  } as unknown as DecodedFmSavePayload;

  const hydrated = hydrateAppFromDecodedFmSave(payload, [], []);
  assert.doesNotMatch(hydrated.analystPromptContext, /\+4500/);
  assert.doesNotMatch(hydrated.analystPromptContext, /Stretch/);

  const tactical = buildLiveTacticalAnalystContext({
    players: [],
    staff: [],
    matches: [],
    hydratedFmSave: hydrated,
    clubName: 'Unemployed',
    managerName: 'Alex Boss',
    saveDate: '15/03/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
  });
  assert.doesNotMatch(tactical, /\+4500/);
});

test('Analyst contexts omit filled-role warning for verified open manager jobs and include rep & budget', () => {
  const payload = {
    meta: {
      game: 'FM27',
      build: '27.2.1',
      knownBuild: true,
      saveName: 'career.fm',
      gameDateIso: '2027-03-15',
      gameDateDmy: '15/03/2027',
      clubUid: 100,
      clubName: 'KVV Zelzate',
      clubReputation: 7530,
      managerName: 'Alex Boss',
      balance: 28_500_000,
      fmsaveVersion: '0.20.0',
    },
    players: [],
    playedMatches: [],
    upcomingFixtures: [],
    leagueStanding: null,
    finances: null,
    activeInjuries: [],
    tactics: [],
    mentoring: [],
    jobVacancies: sampleJobs,
  } as unknown as DecodedFmSavePayload;

  const hydrated = hydrateAppFromDecodedFmSave(payload, [], []);
  assert.match(hydrated.analystPromptContext, /Verified Open First-Team Manager Jobs \(4\)/);
  assert.match(hydrated.analystPromptContext, /Aston Villa/);
  assert.doesNotMatch(hydrated.analystPromptContext, /may include filled roles/);

  const tactical = buildLiveTacticalAnalystContext({
    players: [],
    staff: [],
    matches: [],
    hydratedFmSave: hydrated,
    clubName: 'KVV Zelzate',
    managerName: 'Alex Boss',
    saveDate: '15/03/2027',
    nextFixture: 'vs Antwerp (H)',
    leagueStandingSub: '6th · 44 pts',
    wageSpend: '£42,000/wk',
    balance: '£28.5m',
  });
  assert.match(tactical, /Open Manager Jobs: 4 verified/);
  assert.doesNotMatch(tactical, /may include filled/);
});

test('R613: computeManagedClubSquadStrength excludes trialists while keeping permanent players and incoming loanees', () => {
  const mkPlayer = (id: string, val: number, overrides: Partial<PlayerRecord> = {}): PlayerRecord =>
    ({
      id,
      name: id,
      position: 'MC',
      teamSlot: 0,
      attributes: {
        pace: val,
        acceleration: val,
        passing: val,
        vision: val,
        firstTouch: val,
        technique: val,
        tackling: val,
        marking: val,
        positioning: val,
        jumpingReach: val,
        heading: val,
        bravery: val,
        stamina: val,
        strength: val,
        balance: val,
        agility: val,
        naturalFitness: val,
        decisions: val,
        anticipation: val,
        composure: val,
        concentration: val,
        workRate: val,
        teamwork: val,
      },
      ...overrides,
    }) as unknown as PlayerRecord;

  const avg = computeManagedClubSquadStrength([
    mkPlayer('trial-star', 20, { onTrial: true, onLoan: false }),
    mkPlayer('perm-1', 10, { onTrial: false, onLoan: false }),
    mkPlayer('loan-1', 14, { onTrial: false, onLoan: true }),
  ]);
  assert.equal(avg, 12.0);
  assert.equal(
    computeManagedClubSquadStrength([mkPlayer('only-trial', 18, { onTrial: true })]),
    null,
  );
});

test('filterAndSortManagerJobs treats negative transferBudget sentinels as unknown so reputation tie-break applies', () => {
  const jobs: JobVacancyEntry[] = [
    {
      clubUid: 701,
      club: 'Low Rep Sentinel FC',
      league: 'League Two',
      role: 'Manager',
      roleCode: 16,
      teamSlot: 0,
      clubReputation: 4000,
      transferBudget: -1,
      verifiedOpenManager: true,
    },
    {
      clubUid: 702,
      club: 'High Rep Null Budget FC',
      league: 'Premier League',
      role: 'Manager',
      roleCode: 16,
      teamSlot: 0,
      clubReputation: 8200,
      transferBudget: null,
      verifiedOpenManager: true,
    },
    {
      clubUid: 703,
      club: 'Known Zero Budget FC',
      league: 'Championship',
      role: 'Manager',
      roleCode: 16,
      teamSlot: 0,
      clubReputation: 3500,
      transferBudget: 0,
      verifiedOpenManager: true,
    },
  ];

  const sorted = filterAndSortManagerJobs(jobs, {
    filter: 'all',
    search: '',
    sortBy: 'transferBudget',
  });

  assert.deepEqual(
    sorted.map((j) => j.club),
    ['Known Zero Budget FC', 'High Rep Null Budget FC', 'Low Rep Sentinel FC'],
  );
});
