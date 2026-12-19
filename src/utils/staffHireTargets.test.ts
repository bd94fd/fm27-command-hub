import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFilterPresetForMissingRole,
  buildFilterPresetForWeakUnit,
  countStaffMarketAvailability,
  DEFAULT_HIRE_FILTER_STATE,
  scoreAndFilterStaffCandidates,
} from './staffHireTargets';
import type { StaffAttributes } from '../types/fm27';
import type { StaffMarketCandidate } from '../types/fmSave';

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
    'gk_shot',
  );
  assert.equal(
    buildFilterPresetForMissingRole('Fitness Coach', 'Coaching').roleFilter,
    'fitness_coach',
  );
  assert.equal(buildFilterPresetForMissingRole('Physio', 'Medical').unitFilter, 'physio');
  assert.equal(
    buildFilterPresetForMissingRole('Sports Scientist', 'Medical').unitFilter,
    'sport_sci',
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
  assert.equal(buildFilterPresetForWeakUnit('gk_shot').roleFilter, 'goalkeeping_coach');
  assert.equal(buildFilterPresetForWeakUnit('fit_quick').roleFilter, 'fitness_coach');
  assert.equal(buildFilterPresetForWeakUnit('set_pieces').roleFilter, 'set_piece_coach');
  assert.equal(buildFilterPresetForWeakUnit('scouting').roleFilter, 'scouting');
  assert.equal(buildFilterPresetForWeakUnit('physio').roleFilter, 'medical');
  assert.equal(buildFilterPresetForWeakUnit('unknown_unit').unitFilter, 'all');
});

test('scoreAndFilterStaffCandidates ranks by 5-star visible suitability and separates preferred affinity', () => {
  const counts = countStaffMarketAvailability(sampleCandidates);
  assert.deepEqual(counts, { all: 4, freeAgent: 3, expiring: 1 });

  const allScored = scoreAndFilterStaffCandidates(sampleCandidates, DEFAULT_HIRE_FILTER_STATE);
  assert.equal(allScored.length, 4);
  assert.ok(allScored[0].displayStars >= allScored[allScored.length - 1].displayStars);
  assert.match(allScored[0].affinitySummary, /Set 19|GK 18|Phy 20/);

  // Filter by Free Agent + Set Piece Coach
  const setPiece = scoreAndFilterStaffCandidates(sampleCandidates, {
    ...DEFAULT_HIRE_FILTER_STATE,
    availability: 'free_agent',
    roleFilter: 'set_piece_coach',
    unitFilter: 'set_pieces',
    minStars: 3.5,
  });
  assert.equal(setPiece.length, 1);
  assert.equal(setPiece[0].candidate.name, 'Marco Setpiece');

  // Filter by Expiring + Preferred Job Affinity (scout >= 12)
  const scouts = scoreAndFilterStaffCandidates(sampleCandidates, {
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
  const med = scoreAndFilterStaffCandidates(sampleCandidates, {
    ...DEFAULT_HIRE_FILTER_STATE,
    roleFilter: 'medical',
    unitFilter: 'physio',
  });
  assert.equal(med.length, 1);
  assert.equal(med[0].candidate.name, 'Dr. Hans Med');

  // Filter by Goalkeeping Coach
  const gk = scoreAndFilterStaffCandidates(sampleCandidates, {
    ...DEFAULT_HIRE_FILTER_STATE,
    roleFilter: 'goalkeeping_coach',
    unitFilter: 'gk_shot',
  });
  assert.equal(gk.length, 1);
  assert.equal(gk[0].candidate.name, 'Tom Keeper');
});
