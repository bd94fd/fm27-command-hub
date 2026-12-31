import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFilterPresetForMissingRole,
  buildFilterPresetForWeakUnit,
  countStaffMarketAvailability,
  DEFAULT_HIRE_FILTER_STATE,
  filterPreScoredStaffCandidates,
  preScoreStaffCandidates,
  type HireTargetFilterState,
} from './staffHireTargets';
import type { StaffAttributes } from '../types/fm27';
import type { StaffMarketCandidate } from '../types/fmSave';

const scoreAndFilter = (
  candidates: readonly StaffMarketCandidate[],
  filters: HireTargetFilterState,
) => filterPreScoredStaffCandidates(preScoreStaffCandidates(candidates), filters);

function makeAttrs(overrides: Partial<StaffAttributes> = {}): StaffAttributes {
  return {
    attacking: 10,
    defending: 10,
    fitness: 10,
    goalkeeping: 5,
    mental: 12,
    possession: 10,
    set_pieces: 10,
    tactical: 10,
    technical: 10,
    working_with_youngsters: 12,
    adaptability: 12,
    authority: 15,
    determination: 16,
    judging_player_ability: 10,
    judging_player_potential: 10,
    judging_staff_ability: 10,
    man_management: 13,
    motivating: 15,
    negotiating: 10,
    physiotherapy: 5,
    sports_science: 5,
    tactical_knowledge: 12,
    analysing_data: 10,
    ...overrides,
  };
}

const sampleCandidates: StaffMarketCandidate[] = [
  {
    id: 'mkt-1',
    uid: 101,
    name: 'Marco Setpiece',
    role: 'Set Piece Coach',
    age: 41,
    nation: 'ITA',
    club: 'Free Agent',
    availability: 'free_agent',
    contractExpiryMonths: null,
    marketCohort: 'coaching',
    wagePw: null,
    expires: 'Free Agent',
    jobRatings: {
      set_piece_coach: 19,
      coach: 16,
      fitness_coach: 4,
      goalkeeping_coach: 1,
      loan_manager: 5,
      physio: 1,
      sports_scientist: 2,
    },
    attributes: makeAttrs({ set_pieces: 19, tactical: 16, attacking: 15, defending: 17 }),
  },
  {
    id: 'mkt-2',
    uid: 102,
    name: 'Elena Scout',
    role: 'Scout',
    age: 35,
    nation: 'ESP',
    club: 'Club Brugge',
    availability: 'expiring',
    contractExpiryMonths: 3,
    marketCohort: 'scouting',
    wagePw: 850,
    expires: '30/06/2027',
    jobRatings: {
      scout: 20,
      chief_data_analyst: 14,
      fitness_coach: 1,
      goalkeeping_coach: 1,
      set_piece_coach: 2,
      loan_manager: 6,
      physio: 1,
      sports_scientist: 1,
    },
    attributes: makeAttrs({
      judging_player_ability: 18,
      judging_player_potential: 19,
      adaptability: 16,
    }),
  },
  {
    id: 'mkt-3',
    uid: 103,
    name: 'Dr. Hans Med',
    role: 'Physio',
    age: 44,
    nation: 'GER',
    club: 'Free Agent',
    availability: 'free_agent',
    contractExpiryMonths: null,
    marketCohort: 'medical',
    wagePw: null,
    expires: 'Free Agent',
    jobRatings: {
      physio: 20,
      sports_scientist: 15,
      fitness_coach: 3,
      goalkeeping_coach: 1,
      set_piece_coach: 1,
      loan_manager: 1,
    },
    attributes: makeAttrs({ physiotherapy: 19, sports_science: 15 }),
  },
  {
    id: 'mkt-4',
    uid: 104,
    name: 'Tom Keeper',
    role: 'Goalkeeping Coach',
    age: 46,
    nation: 'ENG',
    club: 'Free Agent',
    availability: 'free_agent',
    contractExpiryMonths: null,
    marketCohort: 'coaching',
    wagePw: null,
    expires: 'Free Agent',
    jobRatings: {
      goalkeeping_coach: 18,
      coach: 10,
      fitness_coach: 2,
      set_piece_coach: 2,
      loan_manager: 1,
      physio: 1,
      sports_scientist: 1,
    },
    attributes: makeAttrs({ goalkeeping: 18, determination: 17, authority: 16, motivating: 16 }),
  },
];

test('buildFilterPresetForMissingRole maps Action Plan missing roles cleanly', () => {
  assert.equal(
    buildFilterPresetForMissingRole('Set Piece Coach', 'Coaching').roleFilter,
    'set_piece_coach',
  );
  assert.equal(
    buildFilterPresetForMissingRole('Goalkeeping Coach', 'Coaching').unitFilter,
    'goalkeeping',
  );
  assert.equal(
    buildFilterPresetForMissingRole('Fitness Coach', 'Coaching').roleFilter,
    'fitness_coach',
  );
  assert.equal(buildFilterPresetForMissingRole('Fitness Coach', 'Coaching').unitFilter, 'fitness');
  assert.equal(buildFilterPresetForMissingRole('Physio', 'Medical').unitFilter, 'medical');
  assert.equal(
    buildFilterPresetForMissingRole('Sports Scientist', 'Medical').unitFilter,
    'medical',
  );
  assert.equal(
    buildFilterPresetForMissingRole('Performance Analyst', 'Scouting').unitFilter,
    'analysis',
  );
  assert.equal(buildFilterPresetForMissingRole('Scout', 'Scouting').roleFilter, 'scouting');
  assert.equal(
    buildFilterPresetForMissingRole('Assistant Manager', 'Coaching').roleFilter,
    'coaching',
  );
});

test('buildFilterPresetForWeakUnit maps Training Bottleneck unit keys to role and unit filters', () => {
  assert.deepEqual(buildFilterPresetForWeakUnit('def_tac'), {
    roleFilter: 'coaching',
    unitFilter: 'def_tac',
    preferredAffinityKey: 'all',
  });
  assert.deepEqual(buildFilterPresetForWeakUnit('goalkeeping'), {
    roleFilter: 'goalkeeping_coach',
    unitFilter: 'goalkeeping',
    preferredAffinityKey: 'all',
  });
  assert.deepEqual(buildFilterPresetForWeakUnit('fitness'), {
    roleFilter: 'fitness_coach',
    unitFilter: 'fitness',
    preferredAffinityKey: 'all',
  });
  assert.deepEqual(buildFilterPresetForWeakUnit('medical'), {
    roleFilter: 'medical',
    unitFilter: 'medical',
    preferredAffinityKey: 'all',
  });
  assert.equal(buildFilterPresetForWeakUnit('set_pieces').roleFilter, 'set_piece_coach');
  assert.equal(buildFilterPresetForWeakUnit('scouting').roleFilter, 'scouting');
  assert.equal(buildFilterPresetForWeakUnit('analysis').roleFilter, 'scouting');
  assert.equal(buildFilterPresetForWeakUnit('unknown_unit').unitFilter, 'all');
  assert.equal(buildFilterPresetForWeakUnit('gk_shot').unitFilter, 'all');
});

test('preScoreStaffCandidates + filterPreScoredStaffCandidates ranks by 5-star visible suitability and separates preferred affinity', () => {
  const counts = countStaffMarketAvailability(sampleCandidates);
  assert.deepEqual(counts, { all: 4, freeAgent: 3, expiring: 1 });

  const allScored = scoreAndFilter(sampleCandidates, DEFAULT_HIRE_FILTER_STATE);
  assert.equal(allScored.length, 4);
  assert.ok(allScored[0].displayStars >= allScored[allScored.length - 1].displayStars);
  assert.match(allScored[0].affinitySummary, /Set 19|GK 18|Phy 20/);

  // Filter by Free Agent + Set Piece Coach
  const setPiece = scoreAndFilter(sampleCandidates, {
    ...DEFAULT_HIRE_FILTER_STATE,
    availability: 'free_agent',
    roleFilter: 'set_piece_coach',
    unitFilter: 'set_pieces',
    minStars: 3.5,
  });
  assert.equal(setPiece.length, 1);
  assert.equal(setPiece[0].candidate.name, 'Marco Setpiece');

  // Filter by Expiring + Preferred Job Affinity (scout >= 12)
  const scouts = scoreAndFilter(sampleCandidates, {
    ...DEFAULT_HIRE_FILTER_STATE,
    availability: 'expiring',
    roleFilter: 'scouting',
    preferredAffinityKey: 'scout',
    search: 'brugge',
  });
  assert.equal(scouts.length, 1);
  assert.equal(scouts[0].candidate.name, 'Elena Scout');
  assert.equal(scouts[0].focusedAffinity, 20);

  // Filter by Medical
  const med = scoreAndFilter(sampleCandidates, {
    ...DEFAULT_HIRE_FILTER_STATE,
    roleFilter: 'medical',
    unitFilter: 'medical',
  });
  assert.equal(med.length, 1);
  assert.equal(med[0].candidate.name, 'Dr. Hans Med');
  assert.equal(med[0].focusedRating?.key, 'medical');

  // Filter by Goalkeeping Coach
  const gk = scoreAndFilter(sampleCandidates, {
    ...DEFAULT_HIRE_FILTER_STATE,
    roleFilter: 'goalkeeping_coach',
    unitFilter: 'goalkeeping',
  });
  assert.equal(gk.length, 1);
  assert.equal(gk[0].candidate.name, 'Tom Keeper');
  assert.equal(gk[0].focusedRating?.key, 'goalkeeping');
});

test('generic-titled specialists match goalkeeping_coach and fitness_coach role filters via canonical ratings', () => {
  const genericSpecialists: StaffMarketCandidate[] = [
    {
      id: 'gen-gk',
      uid: 201,
      name: 'Generic GK Specialist',
      role: 'Coach',
      age: 39,
      nation: 'NED',
      club: 'Free Agent',
      availability: 'free_agent',
      contractExpiryMonths: null,
      marketCohort: 'coaching',
      wagePw: null,
      expires: 'Free Agent',
      attributes: makeAttrs({
        goalkeeping: 17,
        fitness: 4,
        determination: 16,
        authority: 15,
        motivating: 15,
      }),
    },
    {
      id: 'gen-fit',
      uid: 202,
      name: 'Generic Fitness Specialist',
      role: 'Coach',
      age: 37,
      nation: 'BEL',
      club: 'Free Agent',
      availability: 'free_agent',
      contractExpiryMonths: null,
      marketCohort: 'coaching',
      wagePw: null,
      expires: 'Free Agent',
      attributes: makeAttrs({
        fitness: 18,
        goalkeeping: 4,
        determination: 16,
        authority: 15,
        motivating: 15,
      }),
    },
  ];

  const gkHits = scoreAndFilter(genericSpecialists, {
    ...DEFAULT_HIRE_FILTER_STATE,
    roleFilter: 'goalkeeping_coach',
    unitFilter: 'goalkeeping',
  });
  assert.deepEqual(
    gkHits.map((r) => r.candidate.name),
    ['Generic GK Specialist'],
  );
  assert.equal(gkHits[0].focusedRating?.key, 'goalkeeping');
  assert.ok(gkHits[0].displayStars >= 4.0);

  const fitHits = scoreAndFilter(genericSpecialists, {
    ...DEFAULT_HIRE_FILTER_STATE,
    roleFilter: 'fitness_coach',
    unitFilter: 'fitness',
  });
  assert.deepEqual(
    fitHits.map((r) => r.candidate.name),
    ['Generic Fitness Specialist'],
  );
  assert.equal(fitHits[0].focusedRating?.key, 'fitness');
  assert.ok(fitHits[0].displayStars >= 4.0);
});

test('focused unit filters never fall back to bestRole for unrelated coaches or unrated candidates', () => {
  const pool: StaffMarketCandidate[] = [
    {
      id: 'att-only',
      uid: 301,
      name: 'Attack Coach (Poor GK)',
      role: 'Coach',
      age: 40,
      nation: 'ENG',
      club: 'Free Agent',
      availability: 'free_agent',
      contractExpiryMonths: null,
      marketCohort: 'coaching',
      wagePw: null,
      expires: 'Free Agent',
      attributes: makeAttrs({
        attacking: 20,
        technical: 19,
        goalkeeping: 2,
        determination: 18,
        authority: 18,
        motivating: 18,
      }),
    },
    {
      id: 'unrated-gk',
      uid: 302,
      name: 'Unrated Coach',
      role: 'Coach',
      age: 36,
      nation: 'ENG',
      club: 'Free Agent',
      availability: 'free_agent',
      contractExpiryMonths: null,
      marketCohort: 'coaching',
      wagePw: null,
      expires: 'Free Agent',
      attributes: {},
    },
    sampleCandidates[3], // Tom Keeper
  ];

  const gkRanked = scoreAndFilter(pool, {
    ...DEFAULT_HIRE_FILTER_STATE,
    roleFilter: 'all',
    unitFilter: 'goalkeeping',
  });

  assert.equal(gkRanked[0].candidate.name, 'Tom Keeper');
  assert.equal(gkRanked[0].focusedRating?.key, 'goalkeeping');

  const attackCoach = gkRanked.find((r) => r.candidate.name === 'Attack Coach (Poor GK)');
  assert.ok(attackCoach);
  assert.equal(attackCoach.focusedRating?.key, 'goalkeeping');
  assert.ok(attackCoach.displayStars < gkRanked[0].displayStars);

  const unrated = gkRanked.find((r) => r.candidate.name === 'Unrated Coach');
  assert.ok(unrated);
  assert.equal(unrated.focusedRating?.stars, null);
  assert.equal(unrated.displayStars, 0);
  assert.equal(unrated.displayLabel, 'Goalkeeping Coaching');
});

test('wage tie-break sorting places verified positive wages ahead of null or non-positive wages', () => {
  const sameAttrs = makeAttrs({ attacking: 16, technical: 16 });
  const candidatesWithWages: StaffMarketCandidate[] = [
    {
      id: 'w-null',
      uid: 401,
      name: 'Aaron NullWage',
      role: 'Coach',
      age: 40,
      nation: 'ENG',
      club: 'Club A',
      availability: 'expiring',
      contractExpiryMonths: 4,
      marketCohort: 'coaching',
      wagePw: null,
      expires: '30/06/2027',
      attributes: sameAttrs,
    },
    {
      id: 'w-zero',
      uid: 402,
      name: 'Ben ZeroWage',
      role: 'Coach',
      age: 40,
      nation: 'ENG',
      club: 'Club B',
      availability: 'expiring',
      contractExpiryMonths: 4,
      marketCohort: 'coaching',
      wagePw: 0,
      expires: '30/06/2027',
      attributes: sameAttrs,
    },
    {
      id: 'w-high',
      uid: 403,
      name: 'Carl HigherWage',
      role: 'Coach',
      age: 40,
      nation: 'ENG',
      club: 'Club C',
      availability: 'expiring',
      contractExpiryMonths: 4,
      marketCohort: 'coaching',
      wagePw: 2500,
      expires: '30/06/2027',
      attributes: sameAttrs,
    },
    {
      id: 'w-low',
      uid: 404,
      name: 'Dan LowerWage',
      role: 'Coach',
      age: 40,
      nation: 'ENG',
      club: 'Club D',
      availability: 'expiring',
      contractExpiryMonths: 4,
      marketCohort: 'coaching',
      wagePw: 900,
      expires: '30/06/2027',
      attributes: sameAttrs,
    },
  ];

  const ranked = scoreAndFilter(candidatesWithWages, {
    ...DEFAULT_HIRE_FILTER_STATE,
    unitFilter: 'att_tech',
  });

  assert.deepEqual(
    ranked.map((r) => r.candidate.name),
    ['Dan LowerWage', 'Carl HigherWage', 'Aaron NullWage', 'Ben ZeroWage'],
  );
});

test('preScoreStaffCandidates + filterPreScoredStaffCandidates avoids rescoring', () => {
  let attributeReads = 0;
  const baseAttrs = makeAttrs({ set_pieces: 18, tactical: 16, attacking: 15, defending: 16 });
  const trackedCandidate: StaffMarketCandidate = {
    id: 'spy-1',
    uid: 901,
    name: 'Marco Rossi',
    role: 'Set Piece Coach',
    age: 42,
    nation: 'ITA',
    club: 'Free Agent',
    availability: 'free_agent',
    contractExpiryMonths: null,
    marketCohort: 'coaching',
    wagePw: null,
    expires: 'Free Agent',
    jobRatings: { set_piece_coach: 19, coach: 15 },
    get attributes() {
      attributeReads += 1;
      return baseAttrs;
    },
  };

  const nullStarsCandidate: StaffMarketCandidate = {
    id: 'null-stars',
    uid: 902,
    name: 'Blank Staff',
    role: 'Coach',
    age: 38,
    nation: 'ENG',
    club: 'FC Alpha',
    availability: 'expiring',
    contractExpiryMonths: 2,
    marketCohort: 'coaching',
    wagePw: 500,
    expires: '30/06/2027',
    attributes: {},
  };

  const pool: StaffMarketCandidate[] = [trackedCandidate, nullStarsCandidate];

  const preScored = preScoreStaffCandidates(pool);
  assert.equal(attributeReads, 1, 'preScoreStaffCandidates reads attributes once per candidate');
  assert.equal(preScored[1]!.bestRole, null, 'all-null stars candidate preserves bestRole = null');

  const filterMatrix: HireTargetFilterState[] = [
    DEFAULT_HIRE_FILTER_STATE,
    { ...DEFAULT_HIRE_FILTER_STATE, availability: 'free_agent' },
    { ...DEFAULT_HIRE_FILTER_STATE, availability: 'expiring' },
    { ...DEFAULT_HIRE_FILTER_STATE, roleFilter: 'set_piece_coach' },
    { ...DEFAULT_HIRE_FILTER_STATE, roleFilter: 'coaching' },
    { ...DEFAULT_HIRE_FILTER_STATE, unitFilter: 'set_pieces', minStars: 3.0 },
    { ...DEFAULT_HIRE_FILTER_STATE, preferredAffinityKey: 'set_piece_coach' },
    { ...DEFAULT_HIRE_FILTER_STATE, search: 'marco' },
    { ...DEFAULT_HIRE_FILTER_STATE, search: 'ita' },
    // Cross-field query must NOT match across name + role boundary (\0 delimiter)
    { ...DEFAULT_HIRE_FILTER_STATE, search: 'rossi set' },
  ];

  for (const filters of filterMatrix) {
    const readsBefore: number = attributeReads;
    filterPreScoredStaffCandidates(preScored, filters);
    assert.equal(
      attributeReads,
      readsBefore,
      'filterPreScoredStaffCandidates must never rescore candidate attributes',
    );
  }

  // Verify null-stars candidate has displayStars === 0
  const allRows = filterPreScoredStaffCandidates(preScored, DEFAULT_HIRE_FILTER_STATE);
  const blankRow = allRows.find((r) => r.candidate.id === 'null-stars');
  assert.ok(blankRow);
  assert.equal(blankRow.bestRole, null);
  assert.equal(blankRow.displayStars, 0);
});

test('R948: preScoreStaffCandidates and filterPreScoredStaffCandidates propagate compactAffinitySummary alongside full affinitySummary', () => {
  const preScored = preScoreStaffCandidates(sampleCandidates);
  const marcoPre = preScored.find((entry) => entry.candidate.id === 'mkt-1');
  assert.ok(marcoPre);
  assert.equal(
    marcoPre.compactAffinitySummary,
    'Set 19 · Coach 16 · Loan 5 · Fit 4 · Sci 2 · GK 1 · Phy 1',
  );
  assert.equal(marcoPre.affinitySummary, 'Fit 4/GK 1/Set 19/Loan 5/Phy 1/Sci 2/Coach 16');

  const filtered = filterPreScoredStaffCandidates(preScored, DEFAULT_HIRE_FILTER_STATE);
  const elenaRow = filtered.find((row) => row.candidate.id === 'mkt-2');
  assert.ok(elenaRow);
  assert.equal(
    elenaRow.compactAffinitySummary,
    'Scout 20 · CDA 14 · Loan 6 · Set 2 · Fit 1 · GK 1 · Phy 1 · Sci 1',
  );
  assert.equal(elenaRow.affinitySummary, 'Fit 1/GK 1/Set 2/Loan 6/Phy 1/Sci 1/Scout 20/CDA 14');

  const emptyJobRatings = preScoreStaffCandidates([
    { ...sampleCandidates[0]!, id: 'mkt-empty', jobRatings: null },
  ]);
  assert.equal(emptyJobRatings[0]!.compactAffinitySummary, '--');
  assert.equal(emptyJobRatings[0]!.affinitySummary, '--');
});
