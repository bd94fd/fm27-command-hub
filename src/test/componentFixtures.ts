/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared deterministic test fixtures for React component tests (R312).
 */

import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import { createSaveHistoryPoint, type SaveHistoryPoint } from '../services/saveCache';

export function makeComponentPlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    uid: 1001,
    number: 9,
    name: 'Sam Peeters',
    age: 22,
    position: 'ST (C)',
    ability: 3.5,
    potential: 4.5,
    wagePw: 1200,
    expires: '30/06/2028',
    marketValue: 450_000,
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    ipRole: 'Channel Forward',
    oopRole: 'Pressing Centre Forward',
    condition: 96,
    morale: 'Superb',
    apps: '14',
    minutes: 1180,
    goals: 9,
    xG: 7.4,
    xGPer90: 0.56,
    assists: 4,
    xA: 3.1,
    xAPer90: 0.24,
    drbPer90: 2.1,
    prPassesPer90: 2.6,
    hdrPct: 52,
    intPer90: 0.5,
    tckPct: 58,
    rating: 7.45,
    notes: '',
    attributes: {
      pace: 16,
      acceleration: 15,
      stamina: 14,
      strength: 13,
      agility: 14,
      jumpingReach: 13,
      naturalFitness: 15,
      balance: 14,
      passing: 13,
      vision: 13,
      technique: 14,
      firstTouch: 14,
      dribbling: 14,
      finishing: 15,
      crossing: 11,
      tackling: 8,
      marking: 8,
      positioning: 11,
      decisions: 14,
      composure: 14,
      anticipation: 14,
      offTheBall: 15,
      workRate: 15,
      teamwork: 14,
      determination: 16,
      concentration: 13,
      leadership: 11,
      aggression: 12,
      bravery: 13,
      flair: 13,
      heading: 13,
      longShots: 12,
    },
    ...overrides,
  };
}

export function makeComponentSquad(): PlayerRecord[] {
  const templates: Array<{
    id: string;
    uid: number;
    number: number;
    name: string;
    position: string;
    ability: number;
    rating: number;
    goals: number;
    assists: number;
  }> = [
    {
      id: 'gk-1',
      uid: 2001,
      number: 1,
      name: 'Lukas De Vries',
      position: 'GK',
      ability: 3.5,
      rating: 7.1,
      goals: 0,
      assists: 0,
    },
    {
      id: 'dr-1',
      uid: 2002,
      number: 2,
      name: 'Jonas Janssens',
      position: 'D (R)',
      ability: 3.5,
      rating: 7.2,
      goals: 1,
      assists: 3,
    },
    {
      id: 'dc-1',
      uid: 2003,
      number: 4,
      name: 'Bram Maes',
      position: 'D (C)',
      ability: 4.0,
      rating: 7.35,
      goals: 2,
      assists: 0,
    },
    {
      id: 'dc-2',
      uid: 2004,
      number: 5,
      name: 'Dries Mertensson',
      position: 'D (C)',
      ability: 3.5,
      rating: 7.18,
      goals: 1,
      assists: 0,
    },
    {
      id: 'dl-1',
      uid: 2005,
      number: 3,
      name: 'Niels Peeters',
      position: 'D (L)',
      ability: 3.5,
      rating: 7.12,
      goals: 0,
      assists: 4,
    },
    {
      id: 'dm-1',
      uid: 2006,
      number: 6,
      name: 'Seppe Claes',
      position: 'DM',
      ability: 4.0,
      rating: 7.4,
      goals: 2,
      assists: 2,
    },
    {
      id: 'mc-1',
      uid: 2007,
      number: 8,
      name: 'Milo Vermeulen',
      position: 'M (C)',
      ability: 3.5,
      rating: 7.28,
      goals: 3,
      assists: 5,
    },
    {
      id: 'mc-2',
      uid: 2008,
      number: 10,
      name: 'Kobe Wouters',
      position: 'M (C), AM (C)',
      ability: 4.0,
      rating: 7.52,
      goals: 5,
      assists: 7,
    },
    {
      id: 'amr-1',
      uid: 2009,
      number: 7,
      name: 'Yannick Bogaert',
      position: 'AM (R)',
      ability: 3.5,
      rating: 7.31,
      goals: 6,
      assists: 4,
    },
    {
      id: 'aml-1',
      uid: 2010,
      number: 11,
      name: 'Sander Jacobs',
      position: 'AM (L)',
      ability: 3.5,
      rating: 7.24,
      goals: 4,
      assists: 6,
    },
    {
      id: 'st-1',
      uid: 2011,
      number: 9,
      name: 'Sam Peeters',
      position: 'ST (C)',
      ability: 4.0,
      rating: 7.65,
      goals: 11,
      assists: 3,
    },
  ];

  return templates.map((t) =>
    makeComponentPlayer({
      ...t,
      attributes:
        t.position === 'GK'
          ? {
              ...makeComponentPlayer().attributes,
              reflexes: 15,
              handling: 15,
              oneOnOnes: 14,
              kicking: 14,
              aerialReach: 14,
            }
          : makeComponentPlayer().attributes,
    }),
  );
}

export function makeComponentMatch(overrides: Partial<MatchLogEntry> = {}): MatchLogEntry {
  return {
    id: 'm-1',
    eventNumber: 1,
    date: '14/03/2027',
    opponent: 'RWDM',
    venue: 'H',
    competition: 'Challenger Pro League',
    score: '2-1',
    result: 'W',
    xGFor: 2.1,
    xGAgainst: 0.7,
    possession: 56,
    shotsFor: '15 (7)',
    shotsAgainst: '6 (2)',
    cccFor: 3,
    cccAgainst: 1,
    passCompletion: 84,
    goalTimeline: "18' Peeters, 64' Wouters",
    potm: 'Sam Peeters',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

export function makeComponentStaff(overrides: Partial<StaffRecord> = {}): StaffRecord {
  return {
    id: 'stf-1',
    name: 'Pieter Van Dam',
    role: 'Assistant Manager',
    age: 42,
    nation: 'Belgium',
    club: 'KVV Zelzate',
    wagePw: 600,
    expires: '30/06/2028',
    attributes: {
      attacking: 13,
      defending: 14,
      fitness: 12,
      goalkeeping: 5,
      mental: 14,
      possession: 13,
      set_pieces: 12,
      tactical: 15,
      technical: 13,
      working_with_youngsters: 13,
      adaptability: 14,
      authority: 14,
      determination: 15,
      judging_player_ability: 14,
      judging_player_potential: 14,
      judging_staff_ability: 13,
      man_management: 15,
      motivating: 14,
      negotiating: 11,
      physiotherapy: 6,
      sports_science: 8,
      tactical_knowledge: 15,
      analysing_data: 14,
    },
    ...overrides,
  };
}

export function makeComponentHydratedSave(
  overrides: Partial<HydratedSaveState> = {},
): HydratedSaveState {
  const squad = overrides.updatedSquad ?? makeComponentSquad();
  const matches = overrides.updatedMatches ?? [makeComponentMatch()];
  const staff = overrides.updatedStaff ?? [makeComponentStaff()];

  return {
    updatedSquad: squad,
    updatedStaff: staff,
    updatedMatches: matches,
    removedPlayers: [],
    newMatchesCount: 0,
    changedPlayers: [],
    saveDateLabel: '14/03/2027',
    nextFixtureLabel: 'vs Lommel SK (H)',
    leagueRecordLabel: '2nd · 48 pts',
    leagueStandingLabel: 'Challenger Pro League · 15W-3D-4L',
    squadOutputLabel: '2.1 xG/90',
    squadOutputSubLabel: '15W-3D-4L',
    tacticHeadlineLabel: '4-3-3 DM Wide',
    tacticSubLabel: 'Positive · High Press',
    wageComplianceLabel: '£18.5K/wk (£22K budget)',
    balanceLabel: '£2.4M',
    canonicalBalanceNum: 2_400_000,
    financialRunway: null,
    recruitmentTargets: [],
    activeSuspensions: [],
    competitionRules: null,
    divisionBenchmarks: null,
    extractionWarnings: [],
    fastSync: false,
    stepTimingsMs: {},
    analystPromptContext: 'Club: KVV Zelzate | Date: 14/03/2027',
    decodedPayload: {
      meta: {
        game: 'FM27',
        build: '27.2.1',
        knownBuild: true,
        saveName: 'zelzate.fm',
        gameDateIso: '2027-03-14',
        gameDateDmy: '14/03/2027',
        clubUid: 777,
        clubName: 'KVV Zelzate',
        managerName: 'Coach Test',
        balance: 2_400_000,
        fmsaveVersion: '0.18.0',
        fileName: 'zelzate.fm',
      },
      players: [],
      playedMatches: [],
      upcomingFixtures: [
        {
          dateIso: '2027-03-21',
          dateDmy: '21/03/2027',
          opponent: 'Lommel SK',
          venue: 'H',
          competition: 'Challenger Pro League',
        },
      ],
      leagueStanding: null,
      leagueTable: [
        {
          position: 2,
          teamName: 'KVV Zelzate',
          played: 22,
          won: 15,
          drawn: 3,
          lost: 4,
          goalsFor: 42,
          goalsAgainst: 19,
          goalDiff: 23,
          points: 48,
        },
        {
          position: 5,
          teamName: 'Lommel SK',
          played: 22,
          won: 11,
          drawn: 5,
          lost: 6,
          goalsFor: 31,
          goalsAgainst: 24,
          goalDiff: 7,
          points: 38,
        },
      ],
    },
    ...overrides,
  } as HydratedSaveState;
}

export function makeComponentSaveHistoryPoints(): [SaveHistoryPoint, SaveHistoryPoint] {
  const olderPlayer = makeComponentPlayer({
    id: 'p-1',
    uid: 1001,
    name: 'Sam Peeters',
    ability: 3.0,
    goals: 4,
    rating: 7.0,
    wagePw: 1000,
    expires: '30/06/2027',
  });
  const newerPlayer = makeComponentPlayer({
    id: 'p-1',
    uid: 1001,
    name: 'Sam Peeters',
    ability: 3.5,
    goals: 10,
    rating: 7.55,
    wagePw: 1400,
    expires: '30/06/2029',
  });
  const arrivalPlayer = makeComponentPlayer({
    id: 'p-2',
    uid: 1002,
    name: 'Tom De Smet',
    position: 'M (C)',
    ability: 3.5,
    goals: 2,
    rating: 7.3,
    wagePw: 900,
  });

  const older = createSaveHistoryPoint({
    saveName: 'zelzate.fm',
    inGameDate: '01/10/2026',
    clubName: 'KVV Zelzate',
    balance: '£1.2M',
    balanceNum: 1_200_000,
    leaguePosition: 6,
    points: 18,
    players: [olderPlayer],
    matches: [makeComponentMatch({ id: 'm-1', date: '25/09/2026', result: 'D', score: '1-1' })],
  });
  older.capturedAt = '2026-10-01T10:00:00.000Z';

  const newer = createSaveHistoryPoint({
    saveName: 'zelzate.fm',
    inGameDate: '14/03/2027',
    clubName: 'KVV Zelzate',
    balance: '£2.4M',
    balanceNum: 2_400_000,
    leaguePosition: 2,
    points: 48,
    players: [newerPlayer, arrivalPlayer],
    matches: [
      makeComponentMatch({ id: 'm-1', date: '25/09/2026', result: 'D', score: '1-1' }),
      makeComponentMatch({ id: 'm-2', date: '14/03/2027', result: 'W', score: '3-0' }),
    ],
  });
  newer.capturedAt = '2027-03-14T10:00:00.000Z';

  return [older, newer];
}
