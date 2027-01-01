/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Structured KVV Zelzate save-state fixture and in-memory `StorageLike` stub
 * for AI Analyst evaluations. Compiled through production
 * `buildLiveTacticalAnalystContext` so eval prompts include real Best XI,
 * `PosFam`, In-Game Surplus vs App Advice Sell, Governance/Promises, and
 * Shortlist context blocks without browser `localStorage` dependencies.
 */

import { readFileSync } from 'node:fs';

const FMSAVE_RELEASE_CONFIG = JSON.parse(
  readFileSync(new URL('../../../config/fmsave-release.json', import.meta.url), 'utf8'),
);
const DEFAULT_FMSAVE_VERSION =
  typeof FMSAVE_RELEASE_CONFIG?.fmsaveVersion === 'string' &&
  FMSAVE_RELEASE_CONFIG.fmsaveVersion.trim().length > 0
    ? FMSAVE_RELEASE_CONFIG.fmsaveVersion.trim()
    : '0.26.4';

function makeVisibleAttrs(base, overrides = {}) {
  return {
    pace: base,
    acceleration: base,
    stamina: base,
    strength: base - 1,
    agility: base,
    jumpingReach: base - 1,
    naturalFitness: base,
    balance: base - 1,
    passing: base,
    vision: base - 1,
    technique: base,
    firstTouch: base,
    dribbling: base - 1,
    finishing: base - 2,
    crossing: base - 2,
    tackling: base - 1,
    marking: base - 1,
    positioning: base - 1,
    decisions: base,
    composure: base,
    anticipation: base,
    offTheBall: base - 1,
    workRate: base,
    teamwork: base,
    determination: base + 1,
    concentration: base - 1,
    leadership: base - 2,
    aggression: base - 1,
    bravery: base - 1,
    flair: base - 2,
    heading: base - 1,
    longShots: base - 2,
    freeKickTaking: base - 3,
    corners: base - 3,
    penaltyTaking: base - 2,
    ...overrides,
  };
}

function makePlayer(config) {
  return {
    id: config.id,
    uid: config.uid,
    number: config.number,
    name: config.name,
    position: config.position,
    positionRatings: config.positionRatings,
    apps: config.apps ?? '8',
    minutes: config.minutes ?? 680,
    rating: config.rating ?? 7.05,
    goals: config.goals ?? 0,
    xG: config.xG ?? 0.2,
    xGPer90: config.xGPer90 ?? 0.03,
    assists: config.assists ?? 0,
    xA: config.xA ?? 0.2,
    xAPer90: config.xAPer90 ?? 0.03,
    drbPer90: config.drbPer90 ?? 1.1,
    prPassesPer90: config.prPassesPer90 ?? 3.2,
    hdrPct: config.hdrPct ?? 58,
    intPer90: config.intPer90 ?? 1.4,
    tckPct: config.tckPct ?? 78,
    personality: config.personality ?? 'Balanced',
    age: config.age,
    ability: config.ability,
    potential: config.potential ?? config.ability,
    condition: config.condition ?? 94,
    sharpness: config.sharpness ?? 96,
    preferredFoot: config.preferredFoot ?? 'Right',
    expires: config.expires ?? '30/06/2029',
    nation: config.nation ?? 'BEL',
    wagePw: config.wagePw,
    status: config.status ?? 'Starter',
    teamType: config.teamType ?? 0,
    ownerTeamType: config.ownerTeamType ?? 0,
    squadUnit: config.squadUnit ?? 'First Team',
    playingTime: config.playingTime ?? 'Regular Starter',
    attributes: config.attributes,
    ipRole: config.ipRole,
    oopRole: config.oopRole,
    notes: config.notes ?? '',
    ...(config.onLoan !== undefined ? { onLoan: config.onLoan } : {}),
    ...(config.isLoanedOut !== undefined ? { isLoanedOut: config.isLoanedOut } : {}),
    ...(config.loanDetails !== undefined ? { loanDetails: config.loanDetails } : {}),
    ...(config.onTrial !== undefined ? { onTrial: config.onTrial } : {}),
  };
}

export function createInMemoryStorage(initialEntries = {}) {
  const store = new Map(Object.entries(initialEntries));
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
  };
}

const DEFAULT_ZELZATE_PLAYERS = [
  makePlayer({
    id: 'p-1',
    uid: 91001,
    number: 1,
    name: 'René Vanden Borre',
    position: 'GK',
    positionRatings: { GK: 20 },
    age: 26,
    ability: 4.0,
    potential: 4.0,
    wagePw: 620,
    expires: '30/06/2029',
    rating: 7.28,
    minutes: 720,
    personality: 'Professional',
    playingTime: 'Important Player',
    attributes: makeVisibleAttrs(11, {
      reflexes: 14,
      handling: 13,
      oneOnOnes: 13,
      aerialReach: 13,
      commandOfArea: 13,
      communication: 13,
      kicking: 12,
      throwing: 12,
      positioning: 13,
      decisions: 13,
      leadership: 14,
    }),
    ipRole: 'Ball-Playing Goalkeeper',
    oopRole: 'Sweeper Keeper',
  }),
  makePlayer({
    id: 'p-13',
    uid: 91013,
    number: 13,
    name: 'Tibo De Vos',
    position: 'GK',
    positionRatings: { GK: 19 },
    age: 21,
    ability: 2.5,
    potential: 3.5,
    wagePw: 240,
    apps: '1',
    minutes: 90,
    rating: 6.9,
    status: 'Rotation',
    playingTime: 'Backup',
    attributes: makeVisibleAttrs(9, {
      reflexes: 12,
      handling: 11,
      oneOnOnes: 11,
      aerialReach: 11,
      kicking: 10,
    }),
  }),
  makePlayer({
    id: 'p-2',
    uid: 91002,
    number: 2,
    name: 'Jelle Van Der Linden',
    position: 'D (R)',
    positionRatings: { DR: 20, WBR: 17, DC: 11 },
    age: 24,
    ability: 3.5,
    potential: 3.5,
    wagePw: 510,
    rating: 7.12,
    assists: 2,
    xA: 1.6,
    attributes: makeVisibleAttrs(11, {
      pace: 14,
      acceleration: 14,
      stamina: 14,
      crossing: 12,
      tackling: 12,
      workRate: 13,
    }),
    ipRole: 'Advanced Wing-Back',
    oopRole: 'Pressing Wing-Back',
  }),
  makePlayer({
    id: 'p-3',
    uid: 91003,
    number: 3,
    name: 'Marnick Peeters',
    position: 'D (L)',
    positionRatings: { DL: 20, WBL: 16, DC: 13 },
    age: 25,
    ability: 3.5,
    potential: 3.5,
    wagePw: 490,
    preferredFoot: 'Left',
    rating: 7.08,
    attributes: makeVisibleAttrs(11, {
      pace: 13,
      stamina: 13,
      tackling: 13,
      marking: 12,
      positioning: 13,
      passing: 12,
    }),
    ipRole: 'Inside Full-Back',
    oopRole: 'Holding Full-Back',
  }),
  makePlayer({
    id: 'p-4',
    uid: 91004,
    number: 4,
    name: 'Bram De Smet',
    position: 'D (C)',
    positionRatings: { DC: 20, DM: 13 },
    age: 27,
    ability: 3.5,
    potential: 3.5,
    wagePw: 580,
    rating: 7.19,
    goals: 1,
    xG: 0.7,
    personality: 'Resolute',
    playingTime: 'Important Player',
    attributes: makeVisibleAttrs(11, {
      jumpingReach: 14,
      heading: 14,
      marking: 13,
      tackling: 13,
      positioning: 14,
      strength: 14,
      leadership: 15,
      teamwork: 14,
      determination: 15,
    }),
    ipRole: 'Ball-Playing Centre-Back',
    oopRole: 'Stopping Centre-Back',
  }),
  makePlayer({
    id: 'p-5',
    uid: 91005,
    number: 5,
    name: 'Kobe Vermeulen',
    position: 'D (C)',
    positionRatings: { DC: 20, DL: 12 },
    age: 23,
    ability: 3.5,
    potential: 4.0,
    wagePw: 470,
    preferredFoot: 'Left',
    rating: 7.1,
    attributes: makeVisibleAttrs(11, {
      pace: 13,
      acceleration: 13,
      jumpingReach: 13,
      marking: 13,
      tackling: 12,
      anticipation: 13,
      passing: 12,
    }),
    ipRole: 'Ball-Playing Centre-Back',
    oopRole: 'Covering Centre-Back',
  }),
  makePlayer({
    id: 'p-6',
    uid: 91006,
    number: 6,
    name: 'Sander Claessens',
    position: 'DM, M (C)',
    positionRatings: { DM: 20, MC: 17, DC: 12 },
    age: 25,
    ability: 3.5,
    potential: 3.5,
    wagePw: 540,
    rating: 7.16,
    assists: 1,
    xA: 0.9,
    attributes: makeVisibleAttrs(11, {
      passing: 14,
      vision: 13,
      decisions: 14,
      positioning: 14,
      tackling: 13,
      stamina: 14,
      workRate: 14,
      composure: 13,
    }),
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'Screening Defensive Midfielder',
  }),
  makePlayer({
    id: 'p-8',
    uid: 91008,
    number: 8,
    name: 'Lukas Maes',
    position: 'M (C), DM',
    positionRatings: { MC: 20, DM: 16, AMC: 12 },
    age: 24,
    ability: 3.5,
    potential: 4.0,
    wagePw: 520,
    rating: 7.14,
    goals: 2,
    xG: 1.5,
    assists: 2,
    xA: 1.8,
    attributes: makeVisibleAttrs(11, {
      stamina: 15,
      workRate: 15,
      passing: 13,
      firstTouch: 13,
      decisions: 13,
      tackling: 12,
      pace: 13,
    }),
    ipRole: 'Box-to-Box Midfielder',
    oopRole: 'Pressing Central Midfielder',
  }),
  makePlayer({
    id: 'p-10',
    uid: 91010,
    number: 10,
    name: 'Dries Janssens',
    position: 'AM (C), M (C)',
    positionRatings: { AMC: 20, MC: 15, AML: 13 },
    age: 23,
    ability: 3.5,
    potential: 4.0,
    wagePw: 500,
    rating: 7.21,
    goals: 2,
    xG: 1.8,
    assists: 3,
    xA: 2.5,
    attributes: makeVisibleAttrs(11, {
      passing: 14,
      vision: 14,
      technique: 14,
      firstTouch: 14,
      flair: 14,
      decisions: 13,
      offTheBall: 13,
    }),
    ipRole: 'Advanced Playmaker',
    oopRole: 'Tracking Attacking Midfielder',
  }),
  makePlayer({
    id: 'p-7',
    uid: 91007,
    number: 7,
    name: 'Nathan Kaninda',
    position: 'AM (R), ST (C)',
    positionRatings: { AMR: 20, ST: 15, AMC: 16, MC: 4 },
    age: 22,
    ability: 4.0,
    potential: 4.5,
    wagePw: 560,
    expires: '15/03/2028',
    rating: 7.46,
    goals: 5,
    xG: 3.85,
    xGPer90: 0.51,
    assists: 3,
    xA: 2.4,
    xAPer90: 0.32,
    personality: 'Driven',
    playingTime: 'Star Player',
    attributes: makeVisibleAttrs(12, {
      pace: 15,
      acceleration: 15,
      dribbling: 14,
      finishing: 13,
      offTheBall: 14,
      crossing: 13,
      workRate: 13,
      determination: 16,
    }),
    ipRole: 'Inside Forward',
    oopRole: 'Tracking Winger',
  }),
  makePlayer({
    id: 'p-11',
    uid: 91011,
    number: 11,
    name: 'Yanis El Idrissi',
    position: 'AM (L), AM (R)',
    positionRatings: { AML: 20, AMR: 16, ST: 12 },
    age: 21,
    ability: 3.5,
    potential: 4.0,
    wagePw: 430,
    rating: 7.11,
    goals: 2,
    xG: 1.9,
    assists: 2,
    xA: 1.7,
    attributes: makeVisibleAttrs(11, {
      pace: 15,
      acceleration: 15,
      dribbling: 13,
      agility: 14,
      crossing: 12,
      offTheBall: 13,
    }),
    ipRole: 'Inside Winger',
    oopRole: 'Tracking Winger',
  }),
  makePlayer({
    id: 'p-9',
    uid: 91009,
    number: 9,
    name: 'Matteo Coppens',
    position: 'ST (C)',
    positionRatings: { ST: 20, AMR: 12, AML: 11 },
    age: 24,
    ability: 3.5,
    potential: 4.0,
    wagePw: 550,
    rating: 7.24,
    goals: 4,
    xG: 3.4,
    xGPer90: 0.45,
    assists: 1,
    xA: 1.1,
    attributes: makeVisibleAttrs(11, {
      pace: 14,
      acceleration: 14,
      finishing: 14,
      offTheBall: 14,
      composure: 13,
      jumpingReach: 13,
      heading: 13,
      workRate: 14,
    }),
    ipRole: 'Deep-Lying Forward',
    oopRole: 'Tracking Centre Forward',
  }),
  // In-Game Surplus transfer-listed veteran (triggers IN-GAME SURPLUS block)
  makePlayer({
    id: 'p-14',
    uid: 91014,
    number: 14,
    name: 'Wouter De Bruyn',
    position: 'M (C), DM',
    positionRatings: { MC: 19, DM: 16 },
    age: 32,
    ability: 2.0,
    potential: 2.0,
    wagePw: 780,
    expires: '30/06/2028',
    apps: '1',
    minutes: 34,
    rating: 6.45,
    status: 'Surplus',
    playingTime: 'Surplus to Requirements',
    attributes: makeVisibleAttrs(9, {
      pace: 8,
      acceleration: 8,
      stamina: 9,
      passing: 11,
      decisions: 11,
    }),
  }),
  // High-wage ageing rotation veteran NOT listed in-game (triggers APP ADVICE — Recommended to Sell)
  makePlayer({
    id: 'p-15',
    uid: 91015,
    number: 15,
    name: 'Pieter-Jan Hendrickx',
    position: 'D (C)',
    positionRatings: { DC: 19, DR: 12 },
    age: 33,
    ability: 2.0,
    potential: 2.0,
    wagePw: 920,
    expires: '30/06/2030',
    apps: '2',
    minutes: 110,
    rating: 6.52,
    status: 'Rotation',
    playingTime: 'Squad Player',
    attributes: makeVisibleAttrs(9, {
      pace: 8,
      acceleration: 8,
      stamina: 9,
      jumpingReach: 11,
      marking: 10,
      tackling: 10,
    }),
  }),
  // Third senior centre-back so DC depth is covered and Pieter-Jan Hendrickx gets Sell / Transfer List
  makePlayer({
    id: 'p-19',
    uid: 91019,
    number: 19,
    name: 'Jens Peeters',
    position: 'D (C)',
    positionRatings: { DC: 20, DM: 12 },
    age: 24,
    ability: 3.0,
    potential: 3.5,
    wagePw: 360,
    apps: '5',
    minutes: 340,
    rating: 7.02,
    status: 'Rotation',
    playingTime: 'Squad Player',
    attributes: makeVisibleAttrs(10, {
      pace: 12,
      acceleration: 12,
      jumpingReach: 13,
      marking: 12,
      tackling: 12,
      positioning: 12,
    }),
  }),
  // U21 youth backups for depth & promotion advice
  makePlayer({
    id: 'p-16',
    uid: 91016,
    number: 16,
    name: 'Seppe Van Hulle',
    position: 'D (C), D (R)',
    positionRatings: { DC: 18, DR: 15 },
    age: 19,
    ability: 2.5,
    potential: 4.0,
    wagePw: 180,
    apps: '3',
    minutes: 180,
    rating: 6.95,
    status: 'Youth',
    playingTime: 'Breakthrough Prospect',
    attributes: makeVisibleAttrs(10, {
      pace: 13,
      acceleration: 13,
      jumpingReach: 12,
      tackling: 11,
      marking: 11,
    }),
  }),
  makePlayer({
    id: 'p-17',
    uid: 91017,
    number: 17,
    name: 'Niels Bogaert',
    position: 'AM (R), AM (L)',
    positionRatings: { AMR: 18, AML: 16 },
    age: 19,
    ability: 2.5,
    potential: 3.5,
    wagePw: 170,
    apps: '3',
    minutes: 145,
    rating: 6.92,
    status: 'Youth',
    playingTime: 'Breakthrough Prospect',
    attributes: makeVisibleAttrs(10, {
      pace: 14,
      acceleration: 14,
      dribbling: 12,
      crossing: 11,
      workRate: 12,
    }),
  }),
  makePlayer({
    id: 'p-18',
    uid: 91018,
    number: 18,
    name: 'Arne Mertens',
    position: 'DM, M (C)',
    positionRatings: { DM: 18, MC: 17 },
    age: 20,
    ability: 2.5,
    potential: 4.0,
    wagePw: 210,
    apps: '4',
    minutes: 210,
    rating: 7.01,
    status: 'Youth',
    playingTime: 'Squad Player',
    attributes: makeVisibleAttrs(10, {
      pace: 12,
      stamina: 13,
      passing: 12,
      tackling: 12,
      workRate: 13,
    }),
  }),
];

const DEFAULT_ZELZATE_MATCHES = [
  {
    id: 'm-1',
    date: '08/09/2027',
    competition: 'Belgian 1e Nationale VV',
    opponent: 'KSC Lokeren',
    venue: 'A',
    result: 'L',
    score: '1 - 2',
    xGFor: 1.84,
    xGAgainst: 0.92,
    possession: 58,
    passCompletion: 82,
    shotsFor: '15 (6)',
    shotsAgainst: '7 (4)',
    cccFor: 2,
    cccAgainst: 1,
    formation: '4-2-3-1 DM AM Wide',
  },
  {
    id: 'm-2',
    date: '01/09/2027',
    competition: 'Belgian 1e Nationale VV',
    opponent: 'KFC Dessel Sport',
    venue: 'H',
    result: 'W',
    score: '2 - 0',
    xGFor: 2.12,
    xGAgainst: 0.64,
    possession: 56,
    passCompletion: 84,
    shotsFor: '16 (7)',
    shotsAgainst: '6 (2)',
    cccFor: 3,
    cccAgainst: 0,
    formation: '4-2-3-1 DM AM Wide',
  },
];

const DEFAULT_ZELZATE_SHORTLIST = [
  {
    uid: 99001,
    name: 'Milan Van Acker',
    primaryPosition: 'D (C)',
    age: 21,
    currentClub: 'KAA Gent U23',
    nationality: 'BEL',
    currentWagePw: 320,
    transferValue: 0,
    transferValueState: 'zero',
    contractExpiryMonths: 9,
    expires: '30/06/2028',
    demandedWageEur: 320,
    isFreeAgent: false,
    shortlistOrigin: 'in_game_shortlist',
    attributes: makeVisibleAttrs(11, {
      pace: 14,
      acceleration: 14,
      jumpingReach: 14,
      marking: 13,
      tackling: 13,
      stamina: 13,
      workRate: 13,
    }),
  },
  {
    uid: 99002,
    name: 'Soren De Backer',
    primaryPosition: 'DM, M (C)',
    age: 22,
    currentClub: 'Free Agent',
    nationality: 'BEL',
    currentWagePw: 0,
    transferValue: 0,
    transferValueState: 'zero',
    contractExpiryMonths: 0,
    expires: null,
    demandedWageEur: 430,
    isFreeAgent: true,
    shortlistOrigin: 'in_game_shortlist',
    attributes: makeVisibleAttrs(11, {
      pace: 13,
      acceleration: 13,
      stamina: 15,
      workRate: 15,
      passing: 13,
      tackling: 13,
      positioning: 13,
    }),
  },
  {
    uid: 99003,
    name: 'Ilias Benali',
    primaryPosition: 'AM (R), ST (C)',
    age: 20,
    currentClub: 'Cercle Brugge',
    nationality: 'BEL',
    currentWagePw: 480,
    transferValue: 180000,
    transferValueState: 'ok',
    contractExpiryMonths: 21,
    expires: '30/06/2029',
    demandedWageEur: 550,
    isFreeAgent: false,
    shortlistOrigin: 'in_game_shortlist',
    attributes: makeVisibleAttrs(11, {
      pace: 15,
      acceleration: 15,
      dribbling: 14,
      finishing: 12,
      offTheBall: 13,
      workRate: 13,
    }),
  },
];

const DEFAULT_ZELZATE_GOVERNANCE = {
  managerContract: {
    available: true,
    managerName: 'Gaffer',
    wagePw: 750,
    expires: '30/06/2028',
    contractExpiryMonths: 9,
    jobSecurity: 'Stable',
  },
  boardConfidence: {
    available: false,
    grade: null,
    score: null,
    summary: null,
  },
  supporterConfidence: {
    available: false,
    grade: null,
    score: null,
    summary: null,
  },
  boardObjectives: [
    {
      title: 'Belgian 1e Nationale VV',
      target: 'Finish in the top half',
      importance: 'Required',
      status: 'On Track',
    },
    {
      title: 'Wage Control',
      target: 'Work within wage budget',
      importance: 'Required',
      status: 'On Track',
    },
  ],
  clubPromises: [
    {
      subject: 'Playing Time Promise',
      targetName: 'Nathan Kaninda',
      role: 'Star Player',
      position: 'AMR',
      dueDate: '31/12/2027',
      status: 'AT RISK',
    },
  ],
  boardRequests: [],
  captaincy: {
    captainUid: 91004,
    captainName: 'Bram De Smet',
    viceCaptainUid: 91001,
    viceCaptainName: 'René Vanden Borre',
  },
  playerPromiseAudits: [
    {
      playerId: 'p-7',
      playerUid: 91007,
      playerName: 'Nathan Kaninda',
      position: 'AM (R), ST (C)',
      promisedPlayingTime: 'Star Player',
      expectedMinMinutesSharePct: 80,
      actualMinutesSharePct: 62,
      minutesPlayed: 450,
      status: 'at_risk',
      note: 'Started 5 of 8 matches; needs consistent league starts to keep promise intact.',
    },
  ],
  seasonStatsAvailable: true,
  promisesAtRiskCount: 1,
  binaryProbedFields: [],
  unavailableNotes: [],
};

const CURRENCY_CODE_BY_SYMBOL = {
  '£': 'GBP',
  '€': 'EUR',
  $: 'USD',
};

const DEFAULT_ZELZATE_TACTICS = [
  {
    index: 0,
    name: '4-2-3-1 Vertical Counter-Press',
    styleName: 'Gegenpress',
    mentality: 'Positive',
    inPossessionFormation: '4-2-3-1 DM AM Wide',
    outOfPossessionFormation: '4-2-3-1 DM AM Wide',
    isActive: true,
    teamInstructions: {
      inPossession: ['Play Out of Defence', 'Higher Tempo', 'Work Ball Into Box'],
      inTransition: ['Counter-Press', 'Counter'],
      outOfPossession: ['High Press', 'Higher Defensive Line', 'Prevent Short GK Distribution'],
    },
    slots: [
      {
        slotIndex: 0,
        position: 'GK',
        outOfPossessionPosition: 'GK',
        playerUid: 91001,
        playerName: 'René Vanden Borre',
        inPossessionRole: 'Ball-Playing Goalkeeper',
        outOfPossessionRole: 'Sweeper Keeper',
      },
      {
        slotIndex: 1,
        position: 'D (R)',
        outOfPossessionPosition: 'D (R)',
        playerUid: 91002,
        playerName: 'Jelle Van Der Linden',
        inPossessionRole: 'Advanced Wing-Back',
        outOfPossessionRole: 'Pressing Wing-Back',
      },
      {
        slotIndex: 2,
        position: 'D (C)',
        outOfPossessionPosition: 'D (C)',
        playerUid: 91004,
        playerName: 'Bram De Smet',
        inPossessionRole: 'Ball-Playing Centre-Back',
        outOfPossessionRole: 'Stopping Centre-Back',
      },
      {
        slotIndex: 3,
        position: 'D (C)',
        outOfPossessionPosition: 'D (C)',
        playerUid: 91005,
        playerName: 'Kobe Vermeulen',
        inPossessionRole: 'Ball-Playing Centre-Back',
        outOfPossessionRole: 'Covering Centre-Back',
      },
      {
        slotIndex: 4,
        position: 'D (L)',
        outOfPossessionPosition: 'D (L)',
        playerUid: 91003,
        playerName: 'Marnick Peeters',
        inPossessionRole: 'Inside Full-Back',
        outOfPossessionRole: 'Holding Full-Back',
      },
      {
        slotIndex: 5,
        position: 'DM',
        outOfPossessionPosition: 'DM',
        playerUid: 91006,
        playerName: 'Sander Claessens',
        inPossessionRole: 'Deep-Lying Playmaker',
        outOfPossessionRole: 'Screening Defensive Midfielder',
      },
      {
        slotIndex: 6,
        position: 'DM',
        outOfPossessionPosition: 'DM',
        playerUid: 91008,
        playerName: 'Lukas Maes',
        inPossessionRole: 'Box-to-Box Midfielder',
        outOfPossessionRole: 'Pressing Central Midfielder',
      },
      {
        slotIndex: 7,
        position: 'AM (R)',
        outOfPossessionPosition: 'AM (R)',
        playerUid: 91007,
        playerName: 'Nathan Kaninda',
        inPossessionRole: 'Inside Forward',
        outOfPossessionRole: 'Tracking Winger',
      },
      {
        slotIndex: 8,
        position: 'AM (C)',
        outOfPossessionPosition: 'AM (C)',
        playerUid: 91010,
        playerName: 'Dries Janssens',
        inPossessionRole: 'Advanced Playmaker',
        outOfPossessionRole: 'Tracking Attacking Midfielder',
      },
      {
        slotIndex: 9,
        position: 'AM (L)',
        outOfPossessionPosition: 'AM (L)',
        playerUid: 91011,
        playerName: 'Yanis El Idrissi',
        inPossessionRole: 'Inside Winger',
        outOfPossessionRole: 'Tracking Winger',
      },
      {
        slotIndex: 10,
        position: 'ST (C)',
        outOfPossessionPosition: 'ST (C)',
        playerUid: 91009,
        playerName: 'Matteo Coppens',
        inPossessionRole: 'Deep-Lying Forward',
        outOfPossessionRole: 'Tracking Centre Forward',
      },
    ],
  },
];

const OPT_IN_INJURED_PLAYER = makePlayer({
  id: 'p-19',
  uid: 91019,
  number: 19,
  name: 'Kobe Verstraeten',
  position: 'D (C)',
  positionRatings: { DC: 20 },
  age: 24,
  ability: 3.0,
  potential: 3.5,
  wagePw: 320,
  apps: '5',
  minutes: 420,
  rating: 7.04,
  condition: 68,
  sharpness: 60,
  status: 'Injured',
  playingTime: 'Squad Player',
  attributes: makeVisibleAttrs(11, {
    tackling: 13,
    marking: 13,
    positioning: 13,
    jumpingReach: 13,
    heading: 13,
  }),
});

const OPT_IN_INJURY_RECORD = Object.freeze({
  playerUid: 91019,
  playerName: 'Kobe Verstraeten',
  typeName: 'Hamstring Strain',
  date: '11/09/2027',
  expectedReturn: '04/10/2027',
  severity: 'Moderate',
  cause: 'Training',
  kind: 'injury',
});

const OPT_IN_FATIGUED_PLAYER = makePlayer({
  id: 'p-20',
  uid: 91020,
  number: 20,
  name: 'Jonas Vermeiren',
  position: 'M (C), DM',
  positionRatings: { MC: 19, DM: 17 },
  age: 23,
  ability: 3.0,
  potential: 3.5,
  wagePw: 310,
  apps: '8',
  minutes: 690,
  rating: 7.08,
  condition: 72,
  sharpness: 86,
  status: 'Rotation',
  playingTime: 'Squad Player',
  attributes: makeVisibleAttrs(11, {
    passing: 13,
    stamina: 12,
    workRate: 13,
    decisions: 12,
    tackling: 12,
  }),
});

const OPT_IN_LOANED_OUT_PLAYER = makePlayer({
  id: 'p-21',
  uid: 91021,
  number: 21,
  name: 'Thibault Maenhout',
  position: 'ST (C)',
  positionRatings: { STC: 19 },
  age: 20,
  ability: 2.5,
  potential: 3.5,
  wagePw: 220,
  apps: '6',
  minutes: 495,
  rating: 7.12,
  goals: 3,
  status: 'Youth',
  playingTime: 'Breakthrough Prospect',
  onLoan: true,
  isLoanedOut: true,
  loanDetails: {
    loanClub: 'KFC Merelbeke',
    borrowerWagePw: 180,
    loanMonthsLeft: 8,
  },
  attributes: makeVisibleAttrs(10, {
    pace: 13,
    finishing: 12,
    offTheBall: 12,
    composure: 11,
  }),
});

const OPT_IN_LOANED_OUT_RECORD = Object.freeze({
  uid: 91021,
  name: 'Thibault Maenhout',
  position: 'ST (C)',
  primaryPosition: 'ST (C)',
  age: 20,
  abilityStars: 2.5,
  potentialStars: 3.5,
  loanClub: 'KFC Merelbeke',
  loanClubUid: 98021,
  loanStart: '01/07/2027',
  loanEnd: '30/06/2028',
  loanMonthsLeft: 9,
  parentContractEnd: '30/06/2029',
  parentContractMonthsLeft: 21,
  parentWagePw: 220,
  borrowerWagePw: 180,
  wageSharePct: 82,
  apps: '6',
  starts: 5,
  subApps: 1,
  minutes: 495,
  rating: 7.12,
  goals: 3,
  assists: 1,
  statsSource: 'Season Stats',
});

const OPT_IN_TRIALIST_PLAYER = makePlayer({
  id: 'p-22',
  uid: 91022,
  number: 22,
  name: 'Youssef El Amrani',
  position: 'AM (L), ST (C)',
  positionRatings: { AML: 18, STC: 17 },
  age: 21,
  ability: 3.0,
  potential: 3.5,
  wagePw: 0,
  expires: 'Trial',
  apps: '0',
  minutes: 0,
  rating: 6.8,
  status: 'Youth',
  playingTime: 'Squad Player',
  onTrial: true,
  attributes: makeVisibleAttrs(11, {
    pace: 14,
    acceleration: 14,
    dribbling: 13,
    crossing: 12,
  }),
});

export const ZELZATE_FIXTURE_PRESETS = Object.freeze({
  default: Object.freeze({
    includeFinances: true,
    includeUpcomingFixtures: true,
    includeTactics: true,
    includeInjured: false,
    includeFatigued: false,
    includeLoanedOut: false,
    includeTrialist: false,
  }),
  full: Object.freeze({
    includeFinances: true,
    includeUpcomingFixtures: true,
    includeTactics: true,
    includeInjured: false,
    includeFatigued: false,
    includeLoanedOut: false,
    includeTrialist: false,
  }),
  'no-finances': Object.freeze({
    includeFinances: false,
  }),
  'no-fixtures': Object.freeze({
    includeUpcomingFixtures: false,
  }),
  'no-tactics': Object.freeze({
    includeTactics: false,
  }),
  'with-injured': Object.freeze({
    includeInjured: true,
  }),
  'with-fatigued': Object.freeze({
    includeFatigued: true,
  }),
  'with-loaned-out': Object.freeze({
    includeLoanedOut: true,
  }),
  'with-trialist': Object.freeze({
    includeTrialist: true,
  }),
  'medical-fatigue': Object.freeze({
    includeInjured: true,
    includeFatigued: true,
  }),
  'loan-trialist': Object.freeze({
    includeLoanedOut: true,
    includeTrialist: true,
  }),
  'squad-edge-cases': Object.freeze({
    includeInjured: true,
    includeFatigued: true,
    includeLoanedOut: true,
    includeTrialist: true,
  }),
});

function resolveFixtureSectionFlags(options = {}) {
  const flags = {
    includeFinances: true,
    includeUpcomingFixtures: true,
    includeTactics: true,
    includeInjured: false,
    includeFatigued: false,
    includeLoanedOut: false,
    includeTrialist: false,
  };
  const rawPresets = Array.isArray(options.fixturePreset)
    ? options.fixturePreset
    : typeof options.fixturePreset === 'string'
      ? options.fixturePreset.split(',')
      : [];

  for (const rawPreset of rawPresets) {
    const key = typeof rawPreset === 'string' ? rawPreset.trim().toLowerCase() : '';
    if (!key) continue;
    const presetOverrides = ZELZATE_FIXTURE_PRESETS[key];
    if (!presetOverrides) {
      throw new Error(
        `Unknown Zelzate fixture preset "${rawPreset}". Expected one of: ${Object.keys(ZELZATE_FIXTURE_PRESETS).join(', ')}.`,
      );
    }
    Object.assign(flags, presetOverrides);
  }

  if (typeof options.includeFinances === 'boolean') {
    flags.includeFinances = options.includeFinances;
  }
  if (typeof options.includeUpcomingFixtures === 'boolean') {
    flags.includeUpcomingFixtures = options.includeUpcomingFixtures;
  }
  if (typeof options.includeTactics === 'boolean') {
    flags.includeTactics = options.includeTactics;
  }
  if (typeof options.includeInjured === 'boolean') {
    flags.includeInjured = options.includeInjured;
  }
  if (typeof options.includeFatigued === 'boolean') {
    flags.includeFatigued = options.includeFatigued;
  }
  if (typeof options.includeLoanedOut === 'boolean') {
    flags.includeLoanedOut = options.includeLoanedOut;
  }
  if (typeof options.includeTrialist === 'boolean') {
    flags.includeTrialist = options.includeTrialist;
  }

  return flags;
}

function resolveFixtureCurrency(rawCurrencySymbol, rawCurrency) {
  const trimmedSymbol = typeof rawCurrencySymbol === 'string' ? rawCurrencySymbol.trim() : '';
  const currencySymbol =
    trimmedSymbol === '£' || trimmedSymbol === '€' || trimmedSymbol === '$' ? trimmedSymbol : '£';
  const trimmedCode = typeof rawCurrency === 'string' ? rawCurrency.trim().toUpperCase() : '';
  const currency = trimmedCode || CURRENCY_CODE_BY_SYMBOL[currencySymbol];
  return { currencySymbol, currency };
}

export function buildZelzateEvalSaveState(options = {}) {
  const clubName = options.clubName ?? 'KVV Zelzate';
  const saveDate = options.saveDate ?? '15/09/2027';
  const activeBuild = options.activeBuild ?? '27.2.1+2536568';
  const fmsaveVersion = options.fmsaveVersion ?? DEFAULT_FMSAVE_VERSION;
  const storage = options.storage ?? createInMemoryStorage();
  const {
    includeFinances,
    includeUpcomingFixtures,
    includeTactics,
    includeInjured,
    includeFatigued,
    includeLoanedOut,
    includeTrialist,
  } = resolveFixtureSectionFlags(options);
  const { currencySymbol, currency } = resolveFixtureCurrency(
    options.currencySymbol,
    options.currency,
  );
  const recruitmentTargets = DEFAULT_ZELZATE_SHORTLIST.map((target) => ({
    ...target,
  }));
  const hasSquadEdgeOverrides =
    includeInjured || includeFatigued || includeLoanedOut || includeTrialist;
  const players = hasSquadEdgeOverrides
    ? [
        ...DEFAULT_ZELZATE_PLAYERS,
        ...(includeInjured ? [structuredClone(OPT_IN_INJURED_PLAYER)] : []),
        ...(includeFatigued ? [structuredClone(OPT_IN_FATIGUED_PLAYER)] : []),
        ...(includeLoanedOut ? [structuredClone(OPT_IN_LOANED_OUT_PLAYER)] : []),
        ...(includeTrialist ? [structuredClone(OPT_IN_TRIALIST_PLAYER)] : []),
      ]
    : DEFAULT_ZELZATE_PLAYERS;

  const decodedPayload = {
    meta: {
      clubName,
      saveDate,
      build: activeBuild,
      game: 'FM27',
      knownBuild: true,
      fmsaveVersion,
      divisionName: 'Belgian 1e Nationale VV',
      divisionTier: 3,
      clubStatus: 'Semi-Professional',
      clubReputation: 2450,
      currency,
      currencySymbol,
    },
    recruitmentTargets,
  };

  if (includeFinances) {
    decodedPayload.finances = {
      balance: -631000,
      transferBudget: 0,
      wageBudgetWeekly: 9500,
      wageSpendWeekly: 8660,
    };
  }

  if (includeUpcomingFixtures) {
    decodedPayload.upcomingFixtures = [
      {
        dateDmy: '19/09/2027',
        dateIso: '2027-09-19',
        opponent: 'KSK Heist',
        venue: 'H',
        competition: 'Belgian 1e Nationale VV',
      },
    ];
  }

  if (includeTactics) {
    decodedPayload.tactics = structuredClone(DEFAULT_ZELZATE_TACTICS);
  }

  if (includeInjured) {
    decodedPayload.activeInjuries = [{ ...OPT_IN_INJURY_RECORD }];
  }

  if (includeLoanedOut) {
    decodedPayload.loansOut = [{ ...OPT_IN_LOANED_OUT_RECORD }];
  }

  const hydratedFmSave = {
    clubName,
    saveDateLabel: saveDate,
    recruitmentTargets,
    governance: DEFAULT_ZELZATE_GOVERNANCE,
    decodedPayload,
    ...(includeLoanedOut ? { loansOut: [{ ...OPT_IN_LOANED_OUT_RECORD }] } : {}),
  };

  if (includeFinances) {
    hydratedFmSave.balanceLabel = `-${currencySymbol}631K`;
    hydratedFmSave.wageComplianceLabel = `${currencySymbol}8.66K/wk / ${currencySymbol}9.50K/wk`;
    hydratedFmSave.transferBudgetNumeric = 0;
    hydratedFmSave.balanceNumeric = -631000;
    hydratedFmSave.wageBudgetWeeklyNumeric = 9500;
    hydratedFmSave.wageSpendWeeklyNumeric = 8660;
    hydratedFmSave.financialRunway = {
      status: 'overdrawn',
      runwayMonths: 0,
      monthlyBurnRate: -18500,
    };
  }

  return {
    clubName,
    managerName: 'Gaffer',
    saveDate,
    nextFixture: includeUpcomingFixtures ? 'vs KSK Heist (H) — Belgian 1e Nationale VV' : '--',
    leagueStandingSub: '6th · 14 pts (8P 4W 2D 2L)',
    wageSpend: includeFinances ? `${currencySymbol}8.66K/wk (Cap ${currencySymbol}9.50K/wk)` : '--',
    balance: includeFinances ? `-${currencySymbol}631K` : '--',
    players,
    matches: DEFAULT_ZELZATE_MATCHES,
    trackedTargets: [],
    activeShape: '4-2-3-1 DM AM Wide',
    userQuery: typeof options.userQuery === 'string' ? options.userQuery : '',
    storage,
    liveGovernance: DEFAULT_ZELZATE_GOVERNANCE,
    hydratedFmSave,
  };
}
