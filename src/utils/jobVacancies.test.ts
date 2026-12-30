import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaffDirectory } from '../components/StaffDirectory';
import { DecodedFmSavePayload, hydrateAppFromDecodedFmSave } from './fmSaveHydrator';
import { normalizeJobVacancy } from './jobVacancies';
import { StaffRecord } from '../types/fm27';

const rawVacancy = {
  team_id: 45759,
  club_uid: 673,
  club_name: 'Leicester City',
  team_slot: 2,
  advertised_date: '2026-07-13',
  competition_id: 5461,
  competition_name: 'Sky Bet Championship',
  league_position: 14,
  unknown: "{'role': 20, 'advertised_slot': 13, 'date_12': 132782797, 'u20': 28, 'b24': 0}",
};

test('normalizeJobVacancy reads fmsave role codes and club_name', () => {
  const vacancy = normalizeJobVacancy(rawVacancy as never);

  assert.equal(vacancy.role, 'Assistant Manager');
  assert.equal(vacancy.club, 'Leicester City');
  assert.equal(vacancy.league, 'Sky Bet Championship');
  assert.equal(vacancy.advertisedDate, '2026-07-13');
  assert.equal(vacancy.leaguePosition, 14);
  assert.equal(vacancy.roleCode, 20);
});

test('normalizeJobVacancy handles object role maps and unknown codes honestly', () => {
  assert.equal(
    normalizeJobVacancy({ club_name: 'Ajax', unknown: { role: 2 } } as never).role,
    'Coach',
  );
  assert.equal(
    normalizeJobVacancy({ club_name: 'Ajax', unknown: "{'role': 999}" } as never).role,
    'Staff',
  );
  assert.equal(normalizeJobVacancy({} as never).club, 'Unknown');
});

test('hydrateAppFromDecodedFmSave normalizes decoded job vacancies', () => {
  const payload = {
    meta: {
      game: 'FM27',
      build: '27.1.0',
      knownBuild: true,
      saveName: 'vacancies.fm',
      gameDateIso: '2027-09-19',
      gameDateDmy: '19/09/2027',
      clubUid: 18104898,
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      balance: 0,
      fmsaveVersion: '0.18.5',
    },
    players: [],
    playedMatches: [],
    upcomingFixtures: [],
    leagueStanding: null,
    finances: null,
    activeInjuries: [],
    tactics: [],
    mentoring: [],
    jobVacancies: [rawVacancy],
  } as unknown as DecodedFmSavePayload;

  const hydrated = hydrateAppFromDecodedFmSave(payload, [], []);

  assert.equal(hydrated.decodedPayload?.jobVacancies?.[0].role, 'Assistant Manager');
  assert.equal(hydrated.decodedPayload?.jobVacancies?.[0].club, 'Leicester City');
});

test('StaffDirectory renders a real decoded vacancy instead of filtering it out', () => {
  const staff: StaffRecord = {
    id: 'm',
    name: 'Alex Manager',
    role: 'Manager',
    age: 42,
    nation: 'BEL',
    club: 'KVV Zelzate',
    wagePw: 450,
    expires: '30/06/2028',
    attributes: {
      attacking: 17,
      defending: 11,
      fitness: 9,
      goalkeeping: 4,
      mental: 14,
      possession: 15,
      set_pieces: 12,
      tactical: 16,
      technical: 16,
      working_with_youngsters: 15,
      adaptability: 12,
      authority: 15,
      determination: 16,
      judging_player_ability: 14,
      judging_player_potential: 14,
      judging_staff_ability: 12,
      man_management: 15,
      motivating: 16,
      negotiating: 10,
      physiotherapy: 3,
      sports_science: 5,
      tactical_knowledge: 16,
      analysing_data: 14,
    },
  };

  const html = renderToStaticMarkup(
    React.createElement(StaffDirectory, {
      staff: [staff],
      saveDate: '15/09/2027',
      clubName: 'KVV Zelzate',
      jobVacancies: [rawVacancy as never],
      onSelectStaff: () => {},
    }),
  );

  assert.ok(html.includes('Open Market Vacancies (1)'));
  assert.ok(html.includes('Assistant Manager'));
  assert.ok(html.includes('Leicester City'));
});

test('normalizeJobVacancy treats <= 0 reputations and visibleSquadStrength as unknown null', () => {
  const unemployed = normalizeJobVacancy(
    {
      club_name: 'FC Example',
      role_code: 16,
      team_slot: 0,
      club_reputation: 4500,
      visible_squad_strength: 0,
      verified_open_manager: true,
    } as never,
    0,
    0,
  );
  assert.equal(unemployed.clubReputation, 4500);
  assert.equal(unemployed.reputationDelta, null);
  assert.equal(unemployed.isStepUp, null);
  assert.equal(unemployed.realismTier, null);
  assert.equal(unemployed.visibleSquadStrength, null);

  const nullCurrentRep = normalizeJobVacancy(
    {
      club_name: 'FC Example',
      role_code: 16,
      team_slot: 0,
      club_reputation: 4500,
      visible_squad_strength: -2,
    } as never,
    0,
    null,
  );
  assert.equal(nullCurrentRep.reputationDelta, null);
  assert.equal(nullCurrentRep.isStepUp, null);
  assert.equal(nullCurrentRep.realismTier, null);
  assert.equal(nullCurrentRep.visibleSquadStrength, null);

  const zeroTargetRep = normalizeJobVacancy(
    {
      club_name: 'Unknown Rep FC',
      role_code: 16,
      team_slot: 0,
      club_reputation: 0,
      visible_squad_strength: 24,
    } as never,
    0,
    7500,
  );
  assert.equal(zeroTargetRep.clubReputation, null);
  assert.equal(zeroTargetRep.reputationDelta, null);
  assert.equal(zeroTargetRep.isStepUp, null);
  assert.equal(zeroTargetRep.realismTier, null);
  assert.equal(zeroTargetRep.visibleSquadStrength, 20);

  const positiveSmallStrength = normalizeJobVacancy(
    {
      club_name: 'Min Clamp FC',
      club_reputation: 5000,
      visible_squad_strength: 0.4,
    } as never,
    0,
    5000,
  );
  assert.equal(positiveSmallStrength.visibleSquadStrength, 1);
});

test('hydrateAppFromDecodedFmSave omits vacancy realism when meta.clubReputation is 0', () => {
  const payload = {
    meta: {
      game: 'FM27',
      build: '27.2.1',
      knownBuild: true,
      saveName: 'unemployed.fm',
      gameDateIso: '2027-09-19',
      gameDateDmy: '19/09/2027',
      clubUid: 0,
      clubName: 'Unemployed',
      clubReputation: 0,
      managerName: 'Bobby Dean',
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
    jobVacancies: [
      {
        club_name: 'FC Brugge',
        role_code: 16,
        team_slot: 0,
        club_reputation: 4500,
        visible_squad_strength: 0,
        verified_open_manager: true,
      },
    ],
  } as unknown as DecodedFmSavePayload;

  const hydrated = hydrateAppFromDecodedFmSave(payload, [], []);
  const vacancy = hydrated.decodedPayload?.jobVacancies?.[0];
  assert.equal(hydrated.clubReputation, null);
  assert.equal(vacancy?.reputationDelta, null);
  assert.equal(vacancy?.isStepUp, null);
  assert.equal(vacancy?.realismTier, null);
  assert.equal(vacancy?.visibleSquadStrength, null);
});

test('normalizeJobVacancy rejects <= 0 league positions and negative budget sentinels without shadowing fallbacks', () => {
  const sentinelVacancy = normalizeJobVacancy({
    club_name: 'Sentinel FC',
    role_code: 16,
    team_slot: 0,
    league_position: 0,
    balance: -1_250_000,
    transfer_budget_remaining: -1,
    transfer_budget: -1,
    wage_budget_weekly: -1,
    wage_budget: -500,
  } as never);

  assert.equal(sentinelVacancy.leaguePosition, null);
  assert.equal(sentinelVacancy.balance, -1_250_000);
  assert.equal(sentinelVacancy.transferBudget, null);
  assert.equal(sentinelVacancy.wageBudgetWeekly, null);

  const nonIntPosition = normalizeJobVacancy({
    club_name: 'Float Pos FC',
    leaguePosition: 2.5,
    league_position: -4,
  } as never);
  assert.equal(nonIntPosition.leaguePosition, null);

  const fallbackVacancy = normalizeJobVacancy({
    club_name: 'Fallback FC',
    leaguePosition: 0,
    league_position: 7,
    transfer_budget_remaining: -1,
    transfer_budget: 2_500_000,
    wage_budget_weekly: -1,
    wage_budget: 180_000,
  } as never);

  assert.equal(fallbackVacancy.leaguePosition, 7);
  assert.equal(fallbackVacancy.transferBudget, 2_500_000);
  assert.equal(fallbackVacancy.wageBudgetWeekly, 180_000);

  const zeroBudgetVacancy = normalizeJobVacancy({
    club_name: 'Zero Budget FC',
    league_position: 1,
    transfer_budget: 0,
    wage_budget: 0,
  } as never);

  assert.equal(zeroBudgetVacancy.leaguePosition, 1);
  assert.equal(zeroBudgetVacancy.transferBudget, 0);
  assert.equal(zeroBudgetVacancy.wageBudgetWeekly, 0);
});
