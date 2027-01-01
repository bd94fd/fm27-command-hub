import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAnalystPlayerUpdates,
  assemblePriorityBudgetedContext,
  buildConversationTranscript,
  buildLiveTacticalAnalystContext,
  buildLiveTacticalAnalystContextAsync,
  formatCompactPositionRatings,
  incrementPlayerApps,
  isCaptaincyQuery,
  isMentoringQuery,
  isPlayVsInstructionsQuery,
  isPressingLeadersQuery,
  isThreeTierDepthQuery,
  LIVE_ANALYST_SOFT_MAX_CHARS,
  MAX_LIVE_ANALYST_CONTEXT_CHARS,
  type LiveAnalystStateInput,
  type PriorityContextBlock,
} from './tacticalAnalystContext';
import { buildSeasonRecapReport, isSeasonRecapQuery } from './seasonRecapAwards';
import { PERSONAL_PLAYBOOK_STORAGE_KEY } from './personalPlaybook';
import { SHORTLIST_AGENT_QUOTES_KEY } from './shortlistAgentQuotes';
import { PlayerRecord, MatchLogEntry } from '../types/fm27';
import { analyzePlayerCard } from './playerCardAnalysis';
import { MISSING_VALUE } from './displayValue';
import { countSquadPool } from './squadViewHelpers';
import { PREFERRED_JOB_AFFINITY_CAPTION } from './staffRatings';

const samplePlayers: PlayerRecord[] = [
  {
    id: 'p-1',
    number: 1,
    name: 'Lukas Vandenberghe',
    position: 'GK',
    apps: '5',
    minutes: 450,
    rating: 7.12,
    goals: 0,
    xG: 0,
    xGPer90: 0,
    assists: 0,
    xA: 0,
    xAPer90: 0,
    drbPer90: 0,
    prPassesPer90: 2.1,
    hdrPct: 80,
    intPer90: 0.4,
    tckPct: 100,
    personality: 'Professional',
    age: 26,
    ability: 3.5,
    potential: 4.0,
    condition: 98,
    sharpness: 100,
    preferredFoot: 'Right',
    expires: '30/6/2028',
    nation: 'BEL',
    wagePw: 420,
    status: 'Starter',
    attributes: {
      pace: 11,
      acceleration: 11,
      stamina: 13,
      jumpingReach: 15,
      determination: 15,
      passing: 12,
      finishing: 4,
      tackling: 6,
      firstTouch: 11,
      decisions: 14,
      workRate: 12,
      offTheBall: 5,
      heading: 10,
      corners: 5,
      crossing: 5,
      technique: 11,
    },
    ipRole: 'No-Nonsense GK (NGK)',
    oopRole: 'Goalkeeper (GK)',
    notes: 'First-choice keeper',
  },
  {
    id: 'p-12',
    number: 12,
    name: 'Nathan Karinda',
    position: 'AM (R), ST (C)',
    apps: '5',
    minutes: 390,
    rating: 7.28,
    goals: 3,
    xG: 2.45,
    xGPer90: 0.56,
    assists: 2,
    xA: 1.62,
    xAPer90: 0.37,
    drbPer90: 3.4,
    prPassesPer90: 4.1,
    hdrPct: 45,
    intPer90: 1.1,
    tckPct: 74,
    personality: 'Determined',
    age: 23,
    ability: 4.0,
    potential: 4.5,
    condition: 91,
    sharpness: 97,
    preferredFoot: 'Right',
    expires: '30/6/2028',
    nation: 'BEL',
    wagePw: 510,
    status: 'Starter',
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 11,
      jumpingReach: 9,
      determination: 16,
      passing: 12,
      finishing: 13,
      tackling: 10,
      firstTouch: 13,
      decisions: 12,
      workRate: 14,
      offTheBall: 14,
      heading: 9,
      corners: 13,
      crossing: 14,
      technique: 13,
    },
    ipRole: 'Winger (W)',
    oopRole: 'Tracking Winger (TW)',
    notes: 'Primary right-flank threat',
  },
];

const sampleMatches: MatchLogEntry[] = [
  {
    id: 'm-1',
    eventNumber: 1,
    date: '15/09/2027',
    competition: '1e Nationale VV',
    opponent: 'Royal Knokke FC',
    venue: 'A',
    result: 'W',
    score: '2 - 1',
    xGFor: 1.78,
    xGAgainst: 0.92,
    possession: 54,
    passCompletion: 86,
    shotsFor: '14 (7)',
    shotsAgainst: '8 (3)',
    cccFor: 3,
    cccAgainst: 1,
    goalTimeline: "34' Karinda, 71' Karinda",
    potm: 'Nathan Karinda (8.1)',
    defensiveWatchpoints: 'Locked flanks after switching to Tracking Winger OOP',
    tacticalAudit: 'Tracking Winger OOP neutralized Knokke full-back overlaps',
    source: 'FM_SAVE',
  },
];

test('buildLiveTacticalAnalystContext uses build-invariant FM27 structural core rules and awaiting-save guidance when empty', () => {
  const ctx = buildLiveTacticalAnalystContext({
    clubName: '--',
    managerName: '--',
    saveDate: '--',
    nextFixture: '--',
    leagueStandingSub: 'Awaiting .fm save import',
    wageSpend: '--',
    balance: '--',
    players: [],
    matches: [],
    hydratedFmSave: null,
  });

  assert.ok(ctx.includes('FM27 DUAL-PHASE STRUCTURAL & DATA-TRUTH CORE RULES'));
  assert.ok(ctx.includes('Dual-Phase IP/OOP ONLY'));
  assert.ok(ctx.includes('ZERO raw CA/PA'));
  assert.ok(ctx.includes('AWAITING .FM SAVE OR EXPORT IMPORT'));
  assert.equal(ctx.includes('FM27 PATCH 27.1.0 & PLAYBOOK v2.0 CORE RULES'), false);
});

test('R224: buildLiveTacticalAnalystContext wires hasFixtureCongestion and save build into verified knowledge grounding', async () => {
  const { hasUpcomingFixtureCongestion } = await import('./tacticalAnalystContext');
  assert.equal(
    hasUpcomingFixtureCongestion([{ dateIso: '2028-02-15' }, { dateIso: '2028-02-18' }]),
    true,
  );
  assert.equal(
    hasUpcomingFixtureCongestion([{ dateIso: '2028-02-15' }, { dateIso: '2028-02-22' }]),
    false,
  );
  assert.equal(
    hasUpcomingFixtureCongestion([{ dateIso: 'not-a-date' }, { dateIso: '' }, { dateIso: null }]),
    false,
  );

  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/02/2028',
    nextFixture: '18/02/2028 vs Opponent (H)',
    leagueStandingSub: '#3 of 16 (23 Pts)',
    wageSpend: '£10,257 / £10,203 p/w',
    balance: '£250K',
    players: [],
    matches: [],
    hydratedFmSave: {
      decodedPayload: {
        meta: {
          build: '27.1.1+2511875',
          game: 'FM27',
          fmsaveVersion: '0.18.5',
          knownBuild: true,
        },
        upcomingFixtures: [
          {
            dateIso: '2028-02-15',
            dateDmy: '15/02/2028',
            opponent: 'Club A',
            venue: 'H',
            competition: 'League',
          },
          {
            dateIso: '2028-02-18',
            dateDmy: '18/02/2028',
            opponent: 'Club B',
            venue: 'A',
            competition: 'Cup',
          },
        ],
      },
    } as never,
  });

  assert.match(ctx, /VERIFIED FM27 KNOWLEDGE BASE \(LIVE GROUNDING · build 27\.1\.1\+2511875\)/);
  assert.match(ctx, /Fixture Congestion Load, Recovery & Concussion Protocol/);
});

test('buildLiveTacticalAnalystContext includes decoded job vacancies with real roles', () => {
  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    players: [],
    matches: [],
    hydratedFmSave: {
      decodedPayload: {
        jobVacancies: [
          {
            club_name: 'Leicester City',
            unknown: "{'role': 20, 'advertised_slot': 13}",
          },
        ],
      },
    } as never,
  });

  assert.ok(
    ctx.includes('Job Centre: 1 roles (Assistant Manager @ Leicester City; may include filled)'),
  );
  assert.ok(!ctx.includes('Staff at Unknown'));
});

test('buildLiveTacticalAnalystContext quotes the same sponsorship rows as the Hub panel', () => {
  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    players: [],
    matches: [],
    hydratedFmSave: {
      decodedPayload: {
        sponsorships: [
          {
            club_name: 'KVV Zelzate',
            annual_value: 227145,
            end: '2030-05-23',
            dates_reordered: false,
          },
          {
            club_name: 'KVV Zelzate',
            annual_value: 2248,
            end: '2032-08-31',
            dates_reordered: true,
          },
        ],
      },
    } as never,
  });

  assert.ok(
    ctx.includes('Sponsors: £227K/yr (to 2030-05-23), £2K/yr (to 2032-08-31) (dates reordered)'),
  );
});

test('buildLiveTacticalAnalystContext compiles full squad, War Room XI, set-piece rankings, and match log when populated', () => {
  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs Jong Cercle (Away)',
    leagueStandingSub: '#3 of 16 (6 Pts)',
    wageSpend: '£4,200 / £4,800 p/w',
    balance: '£210K',
    players: samplePlayers,
    matches: sampleMatches,
    hydratedFmSave: null,
  });

  assert.ok(ctx.includes('KVV Zelzate'));
  assert.ok(ctx.includes('Nathan Karinda'));
  assert.ok(ctx.includes('Royal Knokke FC'));
  assert.ok(ctx.includes('WAR ROOM COMPUTED DUAL-PHASE 4-3-3 STARTING XI'));
  assert.ok(ctx.includes('CORNERS & SET-PIECE SPECIALIST RANKINGS'));
});

test('buildConversationTranscript preserves multi-turn user and assistant tactical context', () => {
  const transcript = buildConversationTranscript([
    {
      id: 'u1',
      role: 'user',
      userText: 'Why did we concede down our right flank at Knokke?',
      imageNames: ['knokke_pass_map.png'],
    },
    {
      id: 'a1',
      role: 'assistant',
      screenDetected: 'Data Hub Pass Map',
      inGameDate: '15/09/2027',
      analysisMarkdown:
        'Because AMR Nathan Karinda was set to Wide Outlet Winger OOP instead of Tracking Winger OOP.',
      immediateClicks: ['Switch AMR Nathan Karinda OOP role to Tracking Winger (TW).'],
      playerUpdatesApplied: ['Nathan Karinda'],
    },
  ]);

  assert.equal(transcript.length, 2);
  assert.ok(transcript[0].text.includes('knokke_pass_map.png'));
  assert.ok(transcript[1].text.includes('Tracking Winger (TW)'));
  assert.ok(transcript[1].text.includes('Squad DB Updated: Nathan Karinda'));
});

test('applyAnalystPlayerUpdates updates player IP/OOP roles, status, stats, and notes from chat', () => {
  const { updatedPlayers, matchedNames } = applyAnalystPlayerUpdates(samplePlayers, [
    {
      name: 'Karinda',
      ipRole: 'Inside Forward (IF)',
      oopRole: 'Tracking Winger (TW)',
      status: 'Starter',
      goalsAdded: 1,
      rating: 7.45,
      notes: 'Switched to Inside Forward IP + Tracking Winger OOP via Analyst Chat',
    },
  ]);

  assert.deepEqual(matchedNames, ['Nathan Karinda']);
  const karinda = updatedPlayers.find((p) => p.name === 'Nathan Karinda')!;
  assert.equal(karinda.ipRole, 'Inside Forward (IF)');
  assert.equal(karinda.oopRole, 'Tracking Winger (TW)');
  assert.equal(karinda.goals, 4);
  assert.equal(karinda.rating, 7.45);
  assert.ok(karinda.notes.includes('Switched to Inside Forward IP'));
});

test('buildLiveTacticalAnalystContext aligns with War Room XI, 100%-Fit XI, Transfers Depth Chart, PosFam, and Cup-only bans', () => {
  const shala: PlayerRecord = {
    ...samplePlayers[1],
    id: 'p-shala',
    uid: 501,
    name: 'Visar Shala',
    position: 'AM (RC), ST (C)',
    ability: 3.5,
    potential: 4.5,
    positionRatings: { AMC: 20, AMR: 18, ST: 15, MC: 2 },
  };
  const coens: PlayerRecord = {
    ...samplePlayers[1],
    id: 'p-coens',
    uid: 502,
    name: 'Søren Coens',
    position: 'M (C)',
    ability: 3.5,
    potential: 4.0,
    positionRatings: { MC: 20, DM: 15 },
    activeSuspensions: [
      {
        playerUid: 502,
        playerName: 'Søren Coens',
        matchesRemaining: 1,
        competitionName: 'Croky Cup',
        scope: 'cup',
        reason: 'Red Card',
      },
    ],
  };

  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs KSV Cercle Brugge U23 (A)',
    leagueStandingSub: '#6 of 16',
    wageSpend: '£5,000 / £5,500 p/w',
    balance: '£200K',
    players: [...samplePlayers, shala, coens],
    matches: sampleMatches,
    hydratedFmSave: {
      decodedPayload: {
        meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean' },
        upcomingFixtures: [
          {
            dateIso: '2027-09-18',
            dateDmy: '18/09/2027',
            competition: 'Eerste Nationale VV',
            opponent: 'KSV Cercle Brugge U23',
            venue: 'A',
          },
        ],
      },
      activeSuspensions: coens.activeSuspensions,
    } as never,
  });

  assert.ok(ctx.includes('100%-FIT FULL-STRENGTH BEST XI'));
  assert.ok(ctx.includes('TRANSFERS & SQUAD ADVICE POSITIONAL DEPTH CHART'));
  assert.ok(ctx.includes('PosFam[AMC:20,AMR:18,ST:15,MC:2]'));
  assert.ok(ctx.includes('OTHER-COMPETITION BANS ONLY'));
  assert.ok(ctx.includes('ELIGIBLE for Eerste Nationale VV'));
  assert.equal(ctx.includes('DO NOT SELECT AS STARTER'), false);
});

test('buildLiveTacticalAnalystContext exposes full season stats (G/xG/A/xA/mins), SURPLUS status, Transfers Action Plan, and deprioritizes Surplus players on B-Team', () => {
  const epolo: PlayerRecord = {
    ...samplePlayers[1],
    id: 'p-epolo',
    name: 'Mbey Epolo',
    position: 'ST (C)',
    apps: '6',
    minutes: 510,
    goals: 4,
    xG: 3.1,
    assists: 1,
    xA: 0.9,
    rating: 7.2,
    ability: 4.0,
    potential: 4.5,
    wagePw: 420,
    expires: '30/06/2029',
    status: 'Starter',
    positionRatings: { ST: 20 },
  };
  const wolf: PlayerRecord = {
    ...samplePlayers[1],
    id: 'p-wolf',
    name: 'Wolf Ackx',
    position: 'ST (C), AM (L)',
    apps: '8 (3)',
    minutes: 730,
    goals: 0,
    xG: 1.42,
    assists: 1,
    xA: 1.8,
    rating: 6.63,
    ability: 3.5,
    potential: 5.0,
    wagePw: 541,
    expires: '30/06/2029',
    status: 'Surplus',
    contractDetails: {
      promisedPlayingTime: 'Surplus To Requirements',
      optionalExtensionYears: 0,
      releaseClauses: [],
      bonuses: {},
      loanWageContributionPct: null,
    },
    positionRatings: { ST: 20, AML: 19 },
  };
  const ndefe: PlayerRecord = {
    ...samplePlayers[1],
    id: 'p-ndefe',
    name: 'Mauricio Jr Ndefe',
    position: 'ST (C), AM (L)',
    apps: '2',
    minutes: 90,
    goals: 1,
    xG: 0.65,
    assists: 0,
    xA: 0.2,
    rating: 6.9,
    age: 19,
    ability: 3.5,
    potential: 4.5,
    wagePw: 0,
    expires: '30/06/2029',
    status: 'Youth',
    positionRatings: { ST: 20, AML: 18 },
  };

  const fillerStarters: PlayerRecord[] = [
    {
      ...samplePlayers[0],
      id: 'f-gk2',
      name: 'Jasper Baeyens',
      position: 'GK',
      ability: 3.0,
      positionRatings: { GK: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-rb',
      name: 'Arthur Devos',
      position: 'D (R)',
      positionRatings: { DR: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-rb2',
      name: 'Backup RB',
      position: 'D (R)',
      ability: 3.0,
      positionRatings: { DR: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-cb1',
      name: 'Brend Leeflang',
      position: 'D (C)',
      positionRatings: { DC: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-cb2',
      name: 'Brendan Schoonbaert',
      position: 'D (C)',
      positionRatings: { DC: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-cb3',
      name: 'Tijs Temmerman',
      position: 'D (C)',
      ability: 3.0,
      positionRatings: { DC: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-cb4',
      name: 'Bjerre Verlinden',
      position: 'D (C)',
      ability: 3.0,
      positionRatings: { DC: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-lb',
      name: 'Lazarus Nkemdirim',
      position: 'D (L)',
      positionRatings: { DL: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-lb2',
      name: 'Backup LB',
      position: 'D (L)',
      ability: 3.0,
      positionRatings: { DL: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-dm',
      name: 'Benjamin Melkebeke',
      position: 'DM',
      positionRatings: { DM: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-dm2',
      name: 'Backup DM',
      position: 'DM',
      ability: 3.0,
      positionRatings: { DM: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-cm1',
      name: 'Soren Coens',
      position: 'M (C)',
      positionRatings: { MC: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-cm2',
      name: 'Sander Dieltjens',
      position: 'M (C)',
      positionRatings: { MC: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-cm3',
      name: 'Backup CM1',
      position: 'M (C)',
      ability: 3.0,
      positionRatings: { MC: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-cm4',
      name: 'Backup CM2',
      position: 'M (C)',
      ability: 3.0,
      positionRatings: { MC: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-lw',
      name: 'Matteo Polizzi',
      position: 'AM (L)',
      positionRatings: { AML: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-rw2',
      name: 'Jerayson Hoepel',
      position: 'AM (R)',
      ability: 3.5,
      positionRatings: { AMR: 20 },
    },
    {
      ...samplePlayers[1],
      id: 'f-lw2',
      name: 'Quinten Boudry',
      position: 'AM (L)',
      ability: 3.5,
      positionRatings: { AML: 20 },
    },
  ];

  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs KSV Cercle Brugge U23 (A)',
    leagueStandingSub: '#6 of 16',
    wageSpend: '£10,257 / £10,203 p/w',
    balance: '-£749K',
    players: [...samplePlayers, ...fillerStarters, epolo, wolf, ndefe],
    matches: sampleMatches,
    hydratedFmSave: null,
  });

  // Authoritative Transfers Action Plan block present with explicit positions (BUG-007)
  assert.ok(ctx.includes('TRANSFERS & SQUAD ADVICE ACTION PLAN (MUST MATCH TRANSFERS TAB)'));
  assert.ok(ctx.includes('SURPLUS TO REQUIREMENTS (Active Sale Targets'));
  assert.ok(ctx.includes('Wolf Ackx(ST (C), AM (L),£541/wk,730m,0G/1.42xG,1A)'));
  assert.ok(
    ctx.includes(
      'Wolf Ackx(ST (C), AM (L),£541/wk,IN-GAME SURPLUS, promote Mauricio Jr Ndefe [ST (C), AM (L)])',
    ),
  );
  assert.ok(ctx.includes('Promote to Backup (DO NOT LOAN OUT)'));
  assert.ok(ctx.includes('Mauricio Jr Ndefe(ST (C), AM (L),'));
  assert.ok(ctx.includes('WageRelief50-100%[Wolf Ackx(ST (C), AM (L),£541/wk)'));

  // Full season stats & standing exposed on player profile lines
  assert.ok(ctx.includes('8 (3)/730m 0G(1.42xG) 1A(1.80xA) 6.63rt'));
  assert.ok(ctx.includes('|SURPLUS|£541/wk|'));

  // Non-surplus backup Ndefe beats Surplus Wolf Ackx for the B-Team ST slot
  const bTeamLine = ctx.split('\n').find((l) => l.startsWith('B-Team:')) || '';
  assert.ok(
    bTeamLine.includes('ST:Mauricio Jr Ndefe'),
    `Expected Ndefe as B-Team ST, got: ${bTeamLine}`,
  );
});

test('BUG-007: transfers_action_plan and WageRelief include exact player and successor positions so forwards are never conflated with CM', () => {
  const wolfForward: PlayerRecord = {
    ...samplePlayers[1],
    id: 'p-wolf-bug007',
    name: 'Wolf Ackx',
    position: 'STC, AML',
    ability: 3.5,
    potential: 5.0,
    wagePw: 541,
    expires: '30/06/2029',
    status: 'Surplus',
    contractDetails: {
      promisedPlayingTime: 'Surplus To Requirements',
      optionalExtensionYears: 0,
      releaseClauses: [],
      bonuses: {},
      loanWageContributionPct: null,
    },
    positionRatings: { ST: 20, AML: 19, AMR: 15, MC: 1 },
  };
  const dubrovnyi: PlayerRecord = {
    ...samplePlayers[1],
    id: 'p-dubrovnyi-bug007',
    name: 'Mykhailo Dubrovnyi',
    position: 'STC',
    age: 22,
    ability: 3.5,
    potential: 4.0,
    wagePw: 383,
    expires: '30/06/2030',
    status: 'Starter',
    positionRatings: { ST: 20, MC: 1 },
  };
  const epolo: PlayerRecord = {
    ...samplePlayers[1],
    id: 'p-epolo-bug007',
    name: 'Mbey Epolo',
    position: 'STC',
    age: 26,
    ability: 4.0,
    potential: 4.0,
    wagePw: 413,
    expires: '30/06/2029',
    status: 'Starter',
    positionRatings: { ST: 20, MC: 1 },
  };

  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs KSV Cercle Brugge U23 (A)',
    leagueStandingSub: '#6 of 16',
    wageSpend: '£10,257 / £10,203 p/w',
    balance: '-£749K',
    players: [...samplePlayers, epolo, wolfForward, dubrovnyi],
    matches: sampleMatches,
    hydratedFmSave: null,
  });

  const wolfActionAndProfileLines = ctx
    .split('\n')
    .filter(
      (line) =>
        line.includes('Wolf Ackx') &&
        !line.startsWith('GK:') &&
        !line.startsWith('GK (') &&
        !line.startsWith('XI:') &&
        !line.startsWith('B-Team:'),
    );
  assert.ok(
    wolfActionAndProfileLines.length >= 4,
    'Expected Wolf Ackx in Loans, Surplus, Sell, Promote, and Squad Profiles',
  );
  for (const line of wolfActionAndProfileLines) {
    assert.ok(
      line.includes('STC, AML') || line.includes('Promote to Backup (Wolf Ackx)'),
      `Every Wolf Ackx action/profile line must carry his decoded position (STC, AML), got: ${line}`,
    );
  }
  const depthLine = ctx.split('\n').find((line) => line.startsWith('GK (')) || '';
  const stDepthSegment = depthLine.split('|').find((seg) => seg.trim().startsWith('ST (')) || '';
  assert.ok(
    stDepthSegment.includes('Wolf Ackx'),
    `Expected Wolf Ackx under ST (...) depth bucket, got: ${stDepthSegment}`,
  );
  assert.ok(
    ctx.includes('WageRelief50-100%[Wolf Ackx(STC, AML,£541/wk)'),
    'WageRelief50-100% must show Wolf Ackx position (STC, AML)',
  );
  assert.ok(
    ctx.includes('Wolf Ackx(STC, AML,£541/wk,IN-GAME SURPLUS, promote Mykhailo Dubrovnyi [STC])'),
    'Sell / Transfer List must show both Wolf Ackx (STC, AML) and promoted successor Mykhailo Dubrovnyi [STC]',
  );
  assert.ok(
    ctx.includes('Mykhailo Dubrovnyi(STC,3.5★/4.0★,£383/wk,Promote to Backup (Wolf Ackx))'),
    'Promote to Backup line must show successor position (STC)',
  );
});

test('accuracy audit: userQuery surfaces player #35, dynamic staff expiry works in 2030, negative journey deltas are signed, and server MAX_CONTEXT_CHARS never truncates liveAppContext', async () => {
  const { MAX_CONTEXT_CHARS } = await import('../../server/config.ts');
  const { MAX_LIVE_ANALYST_CONTEXT_CHARS } = await import('./tacticalAnalystContext.ts');
  assert.ok(
    MAX_CONTEXT_CHARS >= MAX_LIVE_ANALYST_CONTEXT_CHARS,
    `Server MAX_CONTEXT_CHARS (${MAX_CONTEXT_CHARS}) must be >= MAX_LIVE_ANALYST_CONTEXT_CHARS (${MAX_LIVE_ANALYST_CONTEXT_CHARS}) so SQUAD PROFILES and Journey Report are never clipped`,
  );

  // Create 36 players so player #35 would normally be dropped by the top-26 cap
  const manyPlayers: PlayerRecord[] = Array.from({ length: 36 }, (_, idx) => ({
    ...samplePlayers[1],
    id: `p-${idx}`,
    name: idx === 34 ? 'Kobe Vermeulen' : `Squad Player ${idx + 1}`,
    position: 'M (C)',
    ability: idx === 34 ? 1.5 : 4.0 - idx * 0.05,
    potential: 3.5,
    minutes: idx === 34 ? 12 : 900 - idx * 10,
    teamSlot: idx === 34 ? 2 : 0,
    squadUnit: idx === 34 ? 'U21' : 'First Team',
  }));

  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2030',
    nextFixture: '18/09/2030 vs KVK Ninove (H)',
    leagueStandingSub: '#2 of 16',
    wageSpend: '£9,000 / £12,000 p/w',
    balance: '+£420K',
    players: manyPlayers,
    matches: sampleMatches,
    hydratedFmSave: null,
    staff: [
      {
        id: 'st-exp',
        name: 'Pieter Coach',
        role: 'Assistant Manager',
        age: 42,
        nation: 'BEL',
        club: 'KVV Zelzate',
        wagePw: 400,
        expires: '31/12/2030',
        secondaryJob: 'Set Piece Coach',
        attributes: {} as never,
      },
      {
        id: 'st-next-year',
        name: 'Wouter Analyst',
        role: 'Data Analyst',
        age: 34,
        nation: 'BEL',
        club: 'KVV Zelzate',
        wagePw: 250,
        expires: '30/06/2031',
        attributes: {} as never,
      },
      {
        id: 'st-far',
        name: 'Lukas Scout',
        role: 'Chief Scout',
        age: 39,
        nation: 'BEL',
        club: 'KVV Zelzate',
        wagePw: 300,
        expires: '30/06/2033',
        attributes: {} as never,
      },
    ],
    latestJourneyReport: {
      fromDate: '01/05/2030',
      toDate: '15/09/2030',
      fromSeason: '2029/30',
      toSeason: '2030/31',
      sameSeason: false,
      clubName: 'KVV Zelzate',
      baseDiff: {
        fromDate: '01/05/2030',
        toDate: '15/09/2030',
        totalTracked: 36,
        risers: [],
        fallers: [],
        newgens: [],
        departed: [],
        contractChanges: [],
        kpiDeltas: {
          fromSquadCount: 35,
          toSquadCount: 36,
          squadCountDelta: 1,
          fromAvgAbility: 3.1,
          toAvgAbility: 3.2,
          avgAbilityDelta: 0.1,
          fromTotalWagePw: 8800,
          toTotalWagePw: 9000,
          totalWageDeltaPw: 200,
          fromBalance: '+£300K',
          toBalance: '+£420K',
        },
      },
      improved: [],
      worsened: [],
      thingsToNote: [],
      playerStatDeltas: [
        {
          uid: 1001,
          name: 'Squad Player 1',
          position: 'M (C)',
          goalsDelta: -3,
          assistsDelta: -1,
          minutesDelta: -450,
          ratingFrom: 7.2,
          ratingTo: 6.95,
          ratingDelta: -0.25,
        },
      ],
      timeline: [],
    } as never,
    userQuery: 'Should we give Vermeulen cup minutes this week?',
  });

  // 1. Player #35 ("Kobe Vermeulen") surfaced into SQUAD PROFILES via userQuery
  assert.ok(
    ctx.includes('Kobe Vermeulen[U21]'),
    'Expected queried U21 player #35 to be surfaced into SQUAD PROFILES',
  );

  // 2. Staff expiry uses the shared 190-day window relative to the save date: 31/12/2030
  //    (107 days out) is flagged, 30/06/2031 (288 days) and 30/06/2033 are not.
  assert.ok(ctx.includes('Pieter Coach(Assistant Manager,exp 2030-12-31)'));
  assert.ok(!ctx.includes('Wouter Analyst(Data Analyst,exp 2031-06-30)'));
  assert.ok(!ctx.includes('Lukas Scout(Chief Scout,exp 2033-06-30)'));
  // ...and the Analyst quotes the same payroll total and secondary jobs as the Staff tab.
  assert.ok(ctx.includes('Weekly Staff Payroll: £950/wk'));
  assert.ok(ctx.includes('Secondary Jobs: Pieter Coach:Set Piece Coach'));

  // 3. Negative cross-season deltas are cleanly signed (-3G/-1A/-450m, never +-3G)
  assert.ok(ctx.includes('Squad Player 1 (-3G/-1A/-450m, 6.95rt)'));
  assert.ok(!ctx.includes('+-3G'));
});

test('accuracy audit: applyAnalystPlayerUpdates avoids shared-surname collisions', () => {
  const twins: PlayerRecord[] = [
    {
      ...samplePlayers[0],
      id: 'dv-1',
      name: 'Tom De Vries',
      status: 'Starter',
      ipRole: 'Channel Forward',
    },
    {
      ...samplePlayers[1],
      id: 'dv-2',
      name: 'Jan De Vries',
      status: 'Rotation',
      ipRole: 'Central Midfielder',
    },
    {
      ...samplePlayers[1],
      id: 'u-1',
      name: 'Bram Peeters',
      status: 'Rotation',
      ipRole: 'Central Midfielder',
    },
  ];

  // Exact name targets ONLY Tom De Vries
  const exactRes = applyAnalystPlayerUpdates(twins, [
    { name: 'Tom De Vries', status: 'Rotation', notes: 'Rested' },
  ]);
  assert.deepEqual(exactRes.matchedNames, ['Tom De Vries']);
  assert.equal(exactRes.updatedPlayers[0].status, 'Rotation');
  assert.equal(exactRes.updatedPlayers[1].status, 'Rotation');
  assert.equal(exactRes.updatedPlayers[1].notes, twins[1].notes);

  // Ambiguous shared surname matches NEITHER twin, while unique surname "Peeters" still matches Bram Peeters
  const ambigRes = applyAnalystPlayerUpdates(twins, [
    { name: 'De Vries', status: 'Injured', notes: 'Should not collide' },
    { name: 'Peeters', ipRole: 'Deep-Lying Playmaker', notes: 'Unique surname OK' },
  ]);
  assert.deepEqual(ambigRes.matchedNames, ['Bram Peeters']);
  assert.equal(ambigRes.updatedPlayers[0].status, 'Starter');
  assert.equal(ambigRes.updatedPlayers[1].status, 'Rotation');
  assert.equal(ambigRes.updatedPlayers[2].ipRole, 'Deep-Lying Playmaker');
});

test('accuracy audit: findLastMatchStat never fabricates stale ratings and computeCompetitiveSummary isolates seasons & European cups', async () => {
  const { buildLastMatchTacticBlueprint } = await import('./clubGovernanceAndTactics.ts');
  const { computeCompetitiveSummary } = await import('./fmSyncEngine.ts');

  const dcPlayer: PlayerRecord = {
    ...samplePlayers[1],
    id: 'dc-1',
    uid: 777,
    name: 'Brendan Schoonbaert',
    position: 'D (C)',
    positionRatings: { DC: 20 },
  };
  const absentPlayer: PlayerRecord = {
    ...samplePlayers[1],
    id: 'st-2',
    uid: 888,
    name: 'Absent Striker',
    position: 'ST (C)',
    positionRatings: { ST: 20 },
  };

  const bp = buildLastMatchTacticBlueprint(
    {
      meta: {
        clubName: 'KVV Zelzate',
        managerName: 'Bobby Dean',
        gameDateIso: '2027-09-15',
        gameDateDmy: '15/09/2027',
        saveName: 'test.fm',
      },
      players: [],
      staff: [],
      playedMatches: [
        {
          dateIso: '2027-09-12',
          dateDmy: '12/09/2027',
          competition: 'Eerste Nationale VV',
          opponent: 'KVK Ninove',
          venue: 'H',
          result: 'W',
          score: '2 - 0',
        },
      ],
      upcomingFixtures: [],
      playerMatchStats: {
        // Chronological: oldest first, newest last
        '777': [
          { date: '15/08/2027', opponent: 'Old FC', rating: 6.1, goals: 0, assists: 0 },
          { date: '12/09/2027', opponent: 'KVK Ninove', rating: 7.8, goals: 1, assists: 0 },
        ],
        // Absent player only played 4 weeks earlier — must NOT appear as last-match rating vs Ninove
        '888': [{ date: '15/08/2027', opponent: 'Old FC', rating: 8.4, goals: 2, assists: 0 }],
      },
      tactics: [
        {
          name: '4-3-3 Press',
          mentality: 'Positive',
          inPossessionFormation: '4-3-3 DM Wide',
          outOfPossessionFormation: '4-3-3 DM Wide',
          slots: [
            {
              slotIndex: 0,
              position: 'DCR',
              playerUid: 777,
              playerName: 'Brendan Schoonbaert',
              inPossessionRole: 'Ball-Playing Centre-Back',
              outOfPossessionRole: 'Stopping Centre-Back',
            },
            {
              slotIndex: 1,
              position: 'STCR',
              playerUid: 888,
              playerName: 'Absent Striker',
              inPossessionRole: 'Channel Forward',
              outOfPossessionRole: 'Centre Forward',
            },
          ],
        },
      ],
    } as never,
    [dcPlayer, absentPlayer],
  );

  assert.ok(bp);
  assert.equal(
    bp!.starters[0].lastMatchRating,
    7.8,
    'Should match DD/MM/YYYY against ISO dateIso and pick newest match',
  );
  assert.equal(
    bp!.starters[1].lastMatchRating,
    null,
    'Should return null rather than attributing a month-old rating when player missed last match',
  );
  assert.ok(
    bp!.tacticalEffectivenessScore >= 75,
    `Expected natural DC:20 & ST:20 in DCR/STCR slots to score high, got ${bp!.tacticalEffectivenessScore}`,
  );

  // Season isolation & Europa League exclusion from domestic league summary
  const mixedMatches: MatchLogEntry[] = [
    {
      ...sampleMatches[0],
      id: 'old-1',
      date: '10/04/2027',
      competition: 'Eerste Nationale VV',
      result: 'L',
    },
    {
      ...sampleMatches[0],
      id: 'cur-lge',
      date: '12/09/2027',
      competition: 'Eerste Nationale VV',
      result: 'W',
    },
    {
      ...sampleMatches[0],
      id: 'cur-uel',
      date: '16/09/2027',
      competition: 'UEFA Europa League',
      result: 'L',
    },
    {
      ...sampleMatches[0],
      id: 'cur-pre',
      date: '20/07/2027',
      competition: 'Pre-Season Friendly',
      result: 'W',
    },
  ];
  const curSummary = computeCompetitiveSummary(mixedMatches, '18/09/2027');
  assert.equal(
    curSummary.played,
    1,
    'Should only count 2027/28 domestic league match (excluding 2026/27, Europa League cup, and Pre-Season)',
  );
  assert.equal(curSummary.wins, 1);
});

test('diagnoseTacticalAnalystPayload & logTacticalAnalystPayloadDiagnostics verify char limits and decoded .fm save mappings', async () => {
  const { MAX_CONTEXT_CHARS } = await import('../../server/config.ts');
  const {
    SERVER_MAX_CONTEXT_CHARS,
    diagnoseTacticalAnalystPayload,
    logTacticalAnalystPayloadDiagnostics,
  } = await import('./analystPayload.ts');

  assert.equal(
    SERVER_MAX_CONTEXT_CHARS,
    MAX_CONTEXT_CHARS,
    'Client diagnostic SERVER_MAX_CONTEXT_CHARS must stay synchronized with server/config.ts MAX_CONTEXT_CHARS',
  );

  const mkContract = (promisedPlayingTime: string) => ({
    promisedPlayingTime,
    releaseClauses: [],
    optionalExtensionYears: 0,
    bonuses: {} as never,
    loanWageContributionPct: null,
  });

  const squad11: PlayerRecord[] = [
    {
      ...samplePlayers[1],
      id: 'd-gk',
      uid: 1,
      name: 'Rene GK',
      position: 'GK',
      positionRatings: { GK: 20 },
      contractDetails: mkContract('Star Player'),
      minutes: 180,
    },
    {
      ...samplePlayers[1],
      id: 'd-rb',
      uid: 2,
      name: 'Arthur RB',
      position: 'D (R)',
      positionRatings: { DR: 20 },
      contractDetails: mkContract('Regular Starter'),
      minutes: 450,
    },
    {
      ...samplePlayers[1],
      id: 'd-cb1',
      uid: 3,
      name: 'Brendan CB1',
      position: 'D (C)',
      positionRatings: { DC: 20 },
      contractDetails: mkContract('Important Player'),
      minutes: 450,
    },
    {
      ...samplePlayers[1],
      id: 'd-cb2',
      uid: 4,
      name: 'Brend CB2',
      position: 'D (C)',
      positionRatings: { DC: 20 },
      contractDetails: mkContract('Regular Starter'),
      minutes: 450,
    },
    {
      ...samplePlayers[1],
      id: 'd-lb',
      uid: 5,
      name: 'Lazarus LB',
      position: 'D (L)',
      positionRatings: { DL: 20 },
      contractDetails: mkContract('Regular Starter'),
      minutes: 450,
    },
    {
      ...samplePlayers[1],
      id: 'd-dm',
      uid: 6,
      name: 'Benjamin DM',
      position: 'DM',
      positionRatings: { DM: 20 },
      contractDetails: mkContract('Important Player'),
      minutes: 450,
    },
    {
      ...samplePlayers[1],
      id: 'd-cm1',
      uid: 7,
      name: 'Soren CM1',
      position: 'M (C)',
      positionRatings: { MC: 20 },
      contractDetails: mkContract('Regular Starter'),
      minutes: 450,
    },
    {
      ...samplePlayers[1],
      id: 'd-cm2',
      uid: 8,
      name: 'Sander CM2',
      position: 'M (C)',
      positionRatings: { MC: 20 },
      contractDetails: mkContract('Regular Starter'),
      minutes: 450,
    },
    {
      ...samplePlayers[1],
      id: 'd-rw',
      uid: 9,
      name: 'Jerayson RW',
      position: 'AM (R)',
      positionRatings: { AMR: 20 },
      contractDetails: mkContract('Regular Starter'),
      minutes: 450,
    },
    {
      ...samplePlayers[1],
      id: 'd-lw',
      uid: 10,
      name: 'Matteo LW',
      position: 'AM (L)',
      positionRatings: { AML: 20 },
      contractDetails: mkContract('Regular Starter'),
      minutes: 450,
    },
    {
      ...samplePlayers[0],
      id: 'd-st',
      uid: 11,
      name: 'Lennert ST',
      position: 'ST (C)',
      positionRatings: { ST: 20 },
      contractDetails: mkContract('Star Player'),
      minutes: 450,
    },
  ];

  const hydratedMock = {
    leagueRecordLabel: '#3 · 12 pts (5 GP)',
    decodedPayload: {
      meta: {
        clubName: 'KVV Zelzate',
        managerName: 'Bobby Dean',
        gameDateIso: '2027-09-15',
        gameDateDmy: '15/09/2027',
        saveName: 'zelzate.fm',
      },
      players: [],
      staff: [],
      playedMatches: [
        {
          dateIso: '2027-09-12',
          dateDmy: '12/09/2027',
          competition: 'Eerste Nationale VV',
          opponent: 'KVK Ninove',
          venue: 'H',
          result: 'W',
          score: '2 - 0',
        },
        {
          dateIso: '2027-09-05',
          dateDmy: '05/09/2027',
          competition: 'Eerste Nationale VV',
          opponent: 'RAEC Mons',
          venue: 'A',
          result: 'W',
          score: '1 - 0',
        },
        {
          dateIso: '2027-08-29',
          dateDmy: '29/08/2027',
          competition: 'Eerste Nationale VV',
          opponent: 'KSC Lokeren',
          venue: 'H',
          result: 'W',
          score: '2 - 1',
        },
        {
          dateIso: '2027-08-22',
          dateDmy: '22/08/2027',
          competition: 'Eerste Nationale VV',
          opponent: 'Knokke',
          venue: 'A',
          result: 'W',
          score: '3 - 1',
        },
        {
          dateIso: '2027-08-15',
          dateDmy: '15/08/2027',
          competition: 'Eerste Nationale VV',
          opponent: 'Tienen',
          venue: 'H',
          result: 'L',
          score: '0 - 1',
        },
      ],
      upcomingFixtures: [
        {
          dateDmy: '18/09/2027',
          competition: 'Eerste Nationale VV',
          opponent: 'Jong Cercle',
          venue: 'A',
        },
      ],
      leagueStanding: {
        position: 3,
        played: 5,
        won: 4,
        drawn: 0,
        lost: 1,
        goalsFor: 8,
        goalsAgainst: 3,
        goalDiff: 5,
        points: 12,
        teamCount: 16,
      },
      governance: {
        managerContract: {
          available: true,
          managerName: 'Bobby Dean',
          wagePw: 650,
          expires: '30/06/2029',
          contractExpiryMonths: 21,
        },
        boardObjectives: [
          { id: 'obj-1', title: 'Finish in Top Half', importance: 'Required', status: 'On Track' },
        ],
        clubPromises: [
          {
            id: 'prm-1',
            subject: 'Give Rene GK more starts',
            targetName: 'Rene GK',
            status: 'At Risk',
          },
        ],
      },
      tactics: [
        {
          name: '4-3-3 Counter Press',
          mentality: 'Positive',
          inPossessionFormation: '4-3-3 DM Wide',
          outOfPossessionFormation: '4-3-3 DM Wide',
          slots: [
            {
              slotIndex: 0,
              position: 'GK',
              playerUid: 1,
              playerName: 'Rene GK',
              inPossessionRole: 'No-Nonsense Goalkeeper',
              outOfPossessionRole: 'Line-Holding Keeper',
            },
            {
              slotIndex: 1,
              position: 'ST',
              playerUid: 11,
              playerName: 'Lennert ST',
              inPossessionRole: 'Channel Forward',
              outOfPossessionRole: 'Centre Forward',
            },
          ],
        },
      ],
    },
  } as never;

  const stateInput = {
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs Jong Cercle (A)',
    leagueStandingSub: '#3 of 16',
    wageSpend: '£8,200 / £10,000 p/w',
    balance: '-£420K',
    players: squad11,
    matches: sampleMatches,
    hydratedFmSave: hydratedMock,
    userQuery: 'Audit my lineup and promises for Jong Cercle',
  };

  const logCalls: string[] = [];
  const report = logTacticalAnalystPayloadDiagnostics(
    stateInput,
    {
      message: stateInput.userQuery,
      history: [{ role: 'user', text: 'Previous turn question' }],
      reasoningMode: 'deep_high',
      nextEventNumber: 12,
    },
    {
      groupCollapsed: (t) => logCalls.push(`GROUP:${String(t)}`),
      table: () => logCalls.push('TABLE'),
      log: () => logCalls.push('LOG'),
      warn: (w) => logCalls.push(`WARN:${String(w)}`),
      groupEnd: () => logCalls.push('END'),
    },
  );

  assert.equal(
    report.passed,
    true,
    `Expected clean diagnostics pass, got warnings: ${report.warnings.join('; ')}`,
  );
  assert.equal(report.limits.withinLiveLimit, true);
  assert.equal(report.limits.withinServerLimit, true);
  assert.equal(report.limits.wasTrimmed, false);
  assert.equal(report.requiredData.clubStanding.ok, true);
  assert.equal(report.requiredData.clubStanding.source, 'decoded_fm_save');
  assert.equal(report.requiredData.nextOpponent.ok, true);
  assert.equal(report.requiredData.nextOpponent.decodedExpected, 'Jong Cercle');
  assert.equal(report.requiredData.squadRoleFits.ok, true);
  assert.equal(report.requiredData.squadRoleFits.warRoomFilledSlots, 11);
  assert.equal(report.requiredData.squadRoleFits.decodedIpRoles, 2);
  assert.equal(report.requiredData.squadRoleFits.decodedOopRoles, 2);
  assert.equal(report.requiredData.boardPromises.ok, true);
  assert.equal(report.requiredData.boardPromises.boardObjectivesCount, 1);
  assert.equal(report.requiredData.boardPromises.clubPromisesCount, 1);
  assert.ok(report.requiredData.boardPromises.playerPromiseAuditsCount >= 1);
  assert.equal(report.privacyAudit.zeroRawCaPa, true);
  assert.ok(report.sections.length >= 6);
  assert.ok(logCalls.some((c) => c.startsWith('GROUP:[FM27 Analyst Payload Diagnostics] PASS')));
  assert.equal(logCalls.filter((c) => c === 'TABLE').length, 3);
  assert.equal(logCalls[logCalls.length - 1], 'END');

  // Verify warnings fire when context exceeds limits, drops opponent, or leaks raw CA
  const badReport = diagnoseTacticalAnalystPayload(stateInput, {
    liveAppContextOverride: `${'X'.repeat(SERVER_MAX_CONTEXT_CHARS + 50)}\nCA: 135\n[Context trimmed]`,
    importedFileContext: 'Y'.repeat(SERVER_MAX_CONTEXT_CHARS + 10),
  });
  assert.equal(badReport.passed, false);
  assert.equal(badReport.limits.withinServerLimit, false);
  assert.equal(badReport.limits.importedWithinServerLimit, false);
  assert.equal(badReport.privacyAudit.zeroRawCaPa, false);
  assert.equal(badReport.requiredData.nextOpponent.ok, false);
  assert.ok(badReport.warnings.length >= 4);
});

test('validatePreFlightAnalystPayload flags missing or null required fields and advises re-import', async () => {
  const { validatePreFlightAnalystPayload, runPreFlightAnalystValidation } =
    await import('./analystPayload.ts');

  // 1. Direct payload with all 4 required fields present passes cleanly
  const okResult = validatePreFlightAnalystPayload({
    clubStanding: '#3 · 12 pts (5 GP)',
    nextOpponent: { opponent: 'Jong Cercle', competition: 'Eerste Nationale VV' },
    squadRoleFits: { warRoomFilledSlots: 11, warRoomAvgFitPct: 91 },
    boardPromises: { boardObjectivesCount: 2, clubPromisesCount: 1, playerPromiseAuditsCount: 11 },
  });
  assert.equal(okResult.valid, true);
  assert.equal(okResult.needsReimport, false);
  assert.deepEqual(okResult.missingFields, []);
  assert.equal(okResult.warningMessage, null);

  // 2. Direct payload with null / undefined / placeholder fields fails with exact missingFields & re-import warning
  const partialResult = validatePreFlightAnalystPayload({
    clubStanding: null,
    nextOpponent: 'Awaiting .fm save import',
    squadRoleFits: { warRoomFilledSlots: 11, warRoomAvgFitPct: 88 },
    boardPromises: undefined,
  });
  assert.equal(partialResult.valid, false);
  assert.equal(partialResult.needsReimport, true);
  assert.deepEqual(partialResult.missingFields, ['clubStanding', 'nextOpponent']);
  assert.equal(partialResult.fields.squadRoleFits.present, true);
  assert.equal(partialResult.fields.clubStanding.present, false);
  assert.equal(partialResult.fields.nextOpponent.present, false);
  assert.equal(partialResult.fields.boardPromises.present, false);
  assert.equal(partialResult.fields.boardPromises.informational, true);
  assert.match(partialResult.fields.boardPromises.detail, /None active|not exposed/i);
  assert.ok(partialResult.warningMessage?.includes('Club Standing'));
  assert.ok(partialResult.warningMessage?.includes('Next Opponent'));
  assert.ok(!partialResult.warningMessage?.includes('Board Promises'));
  assert.ok(partialResult.warningMessage?.toLowerCase().includes('re-import'));

  // 2b. Missing/empty boardPromises alone must NEVER trigger the amber re-import banner
  const boardOnlyResult = validatePreFlightAnalystPayload({
    clubStanding: '#3 · 12 pts (5 GP)',
    nextOpponent: { opponent: 'Jong Cercle', competition: 'Eerste Nationale VV' },
    squadRoleFits: { warRoomFilledSlots: 11, warRoomAvgFitPct: 91 },
    boardPromises: null,
  });
  assert.equal(boardOnlyResult.valid, true);
  assert.equal(boardOnlyResult.needsReimport, false);
  assert.deepEqual(boardOnlyResult.missingFields, []);
  assert.equal(boardOnlyResult.warningTitle, null);
  assert.equal(boardOnlyResult.warningMessage, null);
  assert.equal(boardOnlyResult.fields.boardPromises.present, false);
  assert.equal(boardOnlyResult.fields.boardPromises.informational, true);
  assert.match(boardOnlyResult.fields.boardPromises.detail, /None active|not exposed/i);

  // 3. End-to-end runPreFlightAnalystValidation distinguishes valid off-season empty fixtures
  // from real mapping failures when upcomingFixtures is non-empty but fails to map
  const offSeasonState = {
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '--',
    leagueStandingSub: '#6 of 16 (9 Pts)',
    wageSpend: '£8,200 / £10,000 p/w',
    balance: '-£420K',
    players: samplePlayers,
    matches: sampleMatches,
    hydratedFmSave: {
      leagueRecordLabel: '#6 · 9 pts (5 GP)',
      decodedPayload: {
        meta: {
          clubName: 'KVV Zelzate',
          managerName: 'Bobby Dean',
          gameDateIso: '2027-09-15',
          gameDateDmy: '15/09/2027',
          saveName: 'offseason.fm',
        },
        players: [],
        staff: [],
        playedMatches: [],
        upcomingFixtures: [],
        leagueStanding: {
          position: 6,
          played: 5,
          won: 3,
          drawn: 0,
          lost: 2,
          goalsFor: 7,
          goalsAgainst: 5,
          goalDiff: 2,
          points: 9,
          teamCount: 16,
        },
      },
    } as never,
  };

  const offSeasonRun = runPreFlightAnalystValidation(offSeasonState);
  assert.ok(offSeasonRun.payload.clubStanding !== null, 'clubStanding should be extracted');
  assert.ok(offSeasonRun.payload.squadRoleFits !== null, 'squadRoleFits should be extracted');
  assert.equal(offSeasonRun.validation.valid, true);
  assert.equal(offSeasonRun.validation.needsReimport, false);
  assert.deepEqual(offSeasonRun.validation.missingFields, []);
  assert.equal(offSeasonRun.validation.fields.nextOpponent.present, false);
  assert.equal(offSeasonRun.validation.fields.nextOpponent.informational, true);
  assert.match(offSeasonRun.validation.fields.nextOpponent.detail, /off-season|No upcoming/i);
  assert.equal(offSeasonRun.validation.fields.boardPromises.present, false);
  assert.equal(offSeasonRun.validation.fields.boardPromises.informational, true);
  assert.match(offSeasonRun.validation.fields.boardPromises.detail, /None active|not exposed/i);

  // 3b. Non-empty decoded upcomingFixtures that fails to map into liveAppContext MUST fail
  const partialState = {
    ...offSeasonState,
    hydratedFmSave: {
      leagueRecordLabel: '#6 · 9 pts (5 GP)',
      decodedPayload: {
        ...(offSeasonState.hydratedFmSave as unknown as { decodedPayload: Record<string, unknown> })
          .decodedPayload,
        upcomingFixtures: [
          {
            dateIso: '2027-09-18',
            dateDmy: '18/09/2027',
            opponent: 'KAA Gent',
            venue: 'A',
            competition: 'Eerste Nationale VV',
          },
        ],
      },
    } as never,
  };

  const { payload, validation } = runPreFlightAnalystValidation(partialState);
  assert.ok(payload.clubStanding !== null, 'clubStanding should be extracted');
  assert.ok(payload.squadRoleFits !== null, 'squadRoleFits should be extracted');
  assert.equal(
    payload.nextOpponent,
    null,
    'nextOpponent should be null when non-empty upcomingFixtures failed to map',
  );
  assert.equal(
    payload.boardPromises,
    null,
    'boardPromises should be null when governance/promises are not exposed',
  );
  assert.equal(validation.valid, false);
  assert.equal(validation.needsReimport, true);
  assert.deepEqual(validation.missingFields, ['nextOpponent']);
  assert.equal(validation.fields.boardPromises.present, false);
  assert.equal(validation.fields.boardPromises.informational, true);
  assert.match(validation.fields.boardPromises.detail, /None active|not exposed/i);
  assert.ok(!validation.warningMessage?.includes('Board Promises'));
});

test('squad profile block is the single squad source: Best Fit % and pool counts match the UI', () => {
  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs Jong Cercle (Away)',
    leagueStandingSub: '#3 of 16 (6 Pts)',
    wageSpend: '£4,200 / £4,800 p/w',
    balance: '£210K',
    players: samplePlayers,
    matches: sampleMatches,
    hydratedFmSave: null,
  });

  const counts = countSquadPool(samplePlayers);
  assert.ok(
    ctx.includes(`OF ${counts.fullPool} FULL POOL`),
    'squad header must carry the Full Pool count the Squad tab shows',
  );
  assert.ok(
    ctx.includes(`${counts.firstTeam} FIRST TEAM`),
    'squad header must carry the First Team count the Squad tab shows',
  );

  // Every profiled player's BF% must equal the exact number PlayerDetailModal renders.
  for (const player of samplePlayers) {
    const best = analyzePlayerCard(player, samplePlayers).bestIpRole;
    const expected = best ? `|BF${best.fitPct}%|` : `|BF${MISSING_VALUE}|`;
    const line = ctx.split('\n').find((l) => l.startsWith(`${player.name}`));
    assert.ok(line, `squad line missing for ${player.name}`);
    assert.ok(
      line.includes(expected),
      `${player.name} BF mismatch: expected ${expected} in ${line}`,
    );
  }
});

test('a player with no recorded minutes gets the shared placeholder, never a fake zero stat line', () => {
  const unplayed: PlayerRecord = {
    ...samplePlayers[0],
    id: 'p-unplayed',
    name: 'Unplayed Youth',
    apps: '0',
    minutes: 0,
    rating: null,
    goals: 0,
    assists: 0,
  };
  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs Jong Cercle (Away)',
    leagueStandingSub: '#3 of 16 (6 Pts)',
    wageSpend: '£4,200 / £4,800 p/w',
    balance: '£210K',
    players: [unplayed],
    matches: [],
    hydratedFmSave: null,
  });

  const line = ctx.split('\n').find((l) => l.startsWith('Unplayed Youth'));
  assert.ok(line, 'unplayed player must still be profiled');
  assert.ok(line.includes(`STATS ${MISSING_VALUE}`), `expected shared placeholder, got ${line}`);
  assert.ok(!/\b0m\b/.test(line), 'must not print a zeroed stat line for an unplayed player');
});

test('staff Preferred Jobs carry the specialist-only guardrail so a 1/20 scout is not read as a bad coach', () => {
  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs Jong Cercle (Away)',
    leagueStandingSub: '#3 of 16 (6 Pts)',
    wageSpend: '£4,200 / £4,800 p/w',
    balance: '£210K',
    players: samplePlayers,
    matches: [],
    hydratedFmSave: null,
    staff: [
      {
        id: 'st-scout',
        name: 'Bram Scout',
        role: 'Scout',
        age: 45,
        nation: 'BEL',
        club: 'KVV Zelzate',
        wagePw: 300,
        expires: '30/06/2028',
        attributes: {} as never,
        jobRatings: {
          fitness_coach: 1,
          goalkeeping_coach: 2,
          set_piece_coach: 1,
          loan_manager: 3,
          physio: 1,
          sports_scientist: 2,
        },
      },
    ],
  });

  assert.ok(
    ctx.includes(PREFERRED_JOB_AFFINITY_CAPTION),
    'staff block must use the shared Preferred Job Affinity caption',
  );
  assert.ok(ctx.includes('Bram Scout(Fit 1/GK 2/Set 1/Loan 3/Phy 1/Sci 2)'), 'job ratings missing');
});

test('dense live contexts keep the staff payroll, department leads, and Preferred Job guardrail', () => {
  const manyPlayers: PlayerRecord[] = Array.from({ length: 32 }, (_, index) => ({
    ...samplePlayers[0],
    id: `dense-${index}`,
    number: index + 1,
    name: `Dense Player ${index}`,
  }));

  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs Jong Cercle (Away)',
    leagueStandingSub: '#3 of 16 (6 Pts)',
    wageSpend: '£10,257 / £10,203 p/w',
    balance: '-£749K',
    players: manyPlayers,
    matches: sampleMatches,
    hydratedFmSave: null,
    staff: [
      {
        id: 'st-manager',
        name: 'Bobby Dean',
        role: 'Manager',
        age: 45,
        nation: 'BEL',
        club: 'KVV Zelzate',
        wagePw: 313,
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
        jobRatings: {
          fitness_coach: 1,
          goalkeeping_coach: 2,
          set_piece_coach: 1,
          loan_manager: 3,
          physio: 1,
          sports_scientist: 2,
        },
      },
    ],
  });

  assert.ok(ctx.includes('BACKROOM STAFF'), 'staff block was dropped under budget');
  assert.ok(ctx.includes('Weekly Staff Payroll: £313/wk'), 'staff payroll missing');
  assert.ok(ctx.includes('Department Leads:'), 'department leads missing');
  assert.ok(
    ctx.includes(PREFERRED_JOB_AFFINITY_CAPTION),
    'Preferred Job Affinity guardrail missing',
  );
});

test('Analyst staff ratings match the Staff tab department-first headline', () => {
  const attributes = {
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
    adaptability: 18,
    authority: 15,
    determination: 16,
    judging_player_ability: 19,
    judging_player_potential: 19,
    judging_staff_ability: 12,
    man_management: 15,
    motivating: 16,
    negotiating: 10,
    physiotherapy: 3,
    sports_science: 5,
    tactical_knowledge: 16,
    analysing_data: 14,
  };

  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs Jong Cercle (Away)',
    leagueStandingSub: '#3 of 16 (6 Pts)',
    wageSpend: '£4,200 / £4,800 p/w',
    balance: '£210K',
    players: samplePlayers,
    matches: [],
    hydratedFmSave: null,
    staff: [
      {
        id: 'st-scout-rated',
        name: 'Sam Scout',
        role: 'Chief Scout',
        age: 45,
        nation: 'BEL',
        club: 'KVV Zelzate',
        wagePw: 300,
        expires: '30/06/2031',
        attributes,
        jobRatings: null,
      },
    ],
  });

  assert.ok(
    ctx.includes(
      'Department Ratings (shared with Staff tab): Sam Scout(scouting — Player Scouting & Recruitment 4.5★)',
    ),
    'Analyst must quote the same department-first headline as the Staff card',
  );
  assert.ok(ctx.includes('Department Leads:'), 'Analyst must see the unified matrix leads');
  assert.ok(
    ctx.includes('Scouting & Recruitment: Sam Scout (4.5★)'),
    'Chief Scout must lead the scouting unit',
  );
  assert.ok(
    !ctx.includes('Attacking Coaching: Sam Scout'),
    'a Chief Scout must never lead Attacking training',
  );
});

test('board/executive staff never lead training and partial staff payroll is labelled', () => {
  const attributes = {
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
  };

  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs Jong Cercle (Away)',
    leagueStandingSub: '#3 of 16 (6 Pts)',
    wageSpend: '£4,200 / £4,800 p/w',
    balance: '£210K',
    players: samplePlayers,
    matches: [],
    hydratedFmSave: null,
    staff: [
      {
        id: 'st-manager',
        name: 'Real Manager',
        role: 'Manager',
        age: 42,
        nation: 'BEL',
        club: 'KVV Zelzate',
        wagePw: 450,
        expires: '30/06/2029',
        attributes: {
          ...attributes,
          attacking: 18,
          technical: 18,
          tactical: 18,
          determination: 18,
          authority: 18,
          motivating: 18,
        },
      },
      {
        id: 'st-chair',
        name: 'Elite Chair',
        role: 'Chairperson',
        age: 60,
        nation: 'BEL',
        club: 'KVV Zelzate',
        wagePw: null,
        expires: '30/06/2032',
        attributes: {
          ...attributes,
          attacking: 20,
          technical: 20,
          tactical: 20,
          possession: 20,
          defending: 20,
          set_pieces: 20,
          fitness: 20,
          goalkeeping: 20,
        },
      },
      {
        id: 'st-physio',
        name: 'Pat Physio',
        role: 'Head Physio',
        age: 38,
        nation: 'BEL',
        club: 'KVV Zelzate',
        wagePw: null,
        expires: '30/06/2030',
        attributes: {
          ...attributes,
          physiotherapy: 19,
          sports_science: 18,
        },
      },
    ],
  });

  // Chairperson is unpaid/non-contract, so the denominator is the 2 salaried staff.
  assert.ok(
    ctx.includes('Weekly Staff Payroll: £450/wk known (1 of 2 without wage)'),
    'partial payroll must show the known sum instead of hiding it behind --',
  );
  assert.ok(
    ctx.includes('Elite Chair(board — Board / Executive (no coaching rating))'),
    'a Chairperson must be labelled board, never shown a coaching rating',
  );
  const leads = ctx.split('\n').find((line) => line.startsWith('Department Leads:'));
  assert.ok(leads?.includes('Attacking — Technical: Real Manager'));
  assert.match(
    leads ?? '',
    /Real Manager \([^)]*units overloaded\)/,
    'the Analyst must see the same single-lead overload as the Staff matrix',
  );
  assert.ok(!leads?.includes('Elite Chair'), 'board staff must never lead a training unit');
});

test('R256: computeCompetitiveSummary returns zero for an empty target season and ignores non-finite xG/possession', async () => {
  const { computeCompetitiveSummary } = await import('./competitiveSummary.ts');

  const priorSeasonMatches: MatchLogEntry[] = [
    {
      ...sampleMatches[0],
      id: 'prev-1',
      date: '14/03/2027',
      competition: '1e Nationale VV',
      result: 'W',
      xGFor: 2.1,
      xGAgainst: 0.8,
      possession: 58,
    },
    {
      ...sampleMatches[0],
      id: 'prev-2',
      date: '21/03/2027',
      competition: '1e Nationale VV',
      result: 'D',
      xGFor: 1.4,
      xGAgainst: 1.2,
      possession: 50,
    },
  ];

  // Explicit new season label with zero fixtures must not fall back to 2026/27
  const newSeasonByLabel = computeCompetitiveSummary(priorSeasonMatches, '2027/28');
  assert.equal(newSeasonByLabel.played, 0);
  assert.equal(newSeasonByLabel.points, 0);
  assert.equal(newSeasonByLabel.totalXgFor, 0);
  assert.equal(newSeasonByLabel.totalXgAgainst, 0);
  assert.equal(newSeasonByLabel.xgDiff, 0);
  assert.equal(newSeasonByLabel.avgPossession, 0);

  // Save date inside 2027/28 must also return zero played matches
  const newSeasonByDate = computeCompetitiveSummary(priorSeasonMatches, '15/08/2027');
  assert.equal(newSeasonByDate.played, 0);
  assert.equal(newSeasonByDate.points, 0);
  assert.equal(newSeasonByDate.totalXgFor, 0);

  // 'ALL', '--', and omitted seasonOrSaveDate still aggregate all matches
  assert.equal(computeCompetitiveSummary(priorSeasonMatches, 'ALL').played, 2);
  assert.equal(computeCompetitiveSummary(priorSeasonMatches, '--').played, 2);
  assert.equal(computeCompetitiveSummary(priorSeasonMatches).played, 2);

  // Non-finite xG and possession values are excluded instead of poisoning totals to NaN
  const withNonFinite: MatchLogEntry[] = [
    {
      ...sampleMatches[0],
      id: 'nf-ok',
      date: '15/09/2027',
      competition: '1e Nationale VV',
      result: 'W',
      xGFor: 1.75,
      xGAgainst: 0.65,
      possession: 56,
    },
    {
      ...sampleMatches[0],
      id: 'nf-bad-xg',
      date: '22/09/2027',
      competition: '1e Nationale VV',
      result: 'L',
      xGFor: Number.NaN,
      xGAgainst: 1.4,
      possession: Number.NaN,
    },
    {
      ...sampleMatches[0],
      id: 'nf-inf',
      date: '29/09/2027',
      competition: '1e Nationale VV',
      result: 'D',
      xGFor: 1.1,
      xGAgainst: Number.POSITIVE_INFINITY,
      possession: Number.NEGATIVE_INFINITY,
    },
  ];
  const guarded = computeCompetitiveSummary(withNonFinite, '2027/28');
  assert.equal(guarded.played, 3);
  assert.equal(guarded.xgMatchesCount, 1);
  assert.equal(guarded.totalXgFor, 1.75);
  assert.equal(guarded.totalXgAgainst, 0.65);
  assert.equal(guarded.xgDiff, 1.1);
  assert.equal(guarded.avgPossession, 56);
});

test('R279: applyAnalystPlayerUpdates preserves existing IP/OOP roles when retired FM24 roles arrive', () => {
  const baseline = samplePlayers.find((p) => p.name === 'Nathan Karinda')!;
  const { updatedPlayers, matchedNames } = applyAnalystPlayerUpdates(samplePlayers, [
    {
      name: 'Nathan Karinda',
      ipRole: 'Mezzala (Attack)',
      oopRole: 'segundo volante',
      condition: 87,
      rating: 7.3,
      notes: 'Keep current FM27 dual-phase roles intact',
    },
  ]);

  assert.deepEqual(matchedNames, ['Nathan Karinda']);
  const updated = updatedPlayers.find((p) => p.name === 'Nathan Karinda')!;
  assert.equal(updated.ipRole, baseline.ipRole);
  assert.equal(updated.oopRole, baseline.oopRole);
  assert.equal(updated.condition, 87);
  assert.equal(updated.rating, 7.3);
  assert.equal(updated.notes, 'Keep current FM27 dual-phase roles intact');
});

test('R283: empty-save tactical queries inject VERIFIED FM27 KNOWLEDGE BASE while empty queries stay ungrounded', async () => {
  const { LIVE_ANALYST_SOFT_MAX_CHARS } = await import('./tacticalAnalystContext');
  const { VERIFIED_FMSAVE_BASELINE } = await import('./fm27SaveCompatibility');

  const groundedEmptyCtx = buildLiveTacticalAnalystContext({
    clubName: '--',
    managerName: '--',
    saveDate: '--',
    nextFixture: '--',
    leagueStandingSub: 'Awaiting .fm save import',
    wageSpend: '--',
    balance: '--',
    players: [],
    matches: [],
    hydratedFmSave: null,
    userQuery: 'How does pressing and Tracking Winger work in FM27?',
  });

  assert.ok(groundedEmptyCtx.includes('AWAITING .FM SAVE OR EXPORT IMPORT'));
  assert.ok(
    groundedEmptyCtx.includes('=== VERIFIED FM27 KNOWLEDGE BASE'),
    'Empty-save tactical query should include VERIFIED FM27 KNOWLEDGE BASE block',
  );
  assert.ok(
    groundedEmptyCtx.length < LIVE_ANALYST_SOFT_MAX_CHARS,
    `Empty-save context (${groundedEmptyCtx.length} chars) must stay well below ${LIVE_ANALYST_SOFT_MAX_CHARS}`,
  );
  assert.doesNotMatch(groundedEmptyCtx, /\bCA\s*\d+|\bPA\s*\d+/i);

  const blankQueryEmptyCtx = buildLiveTacticalAnalystContext({
    clubName: '--',
    managerName: '--',
    saveDate: '--',
    nextFixture: '--',
    leagueStandingSub: 'Awaiting .fm save import',
    wageSpend: '--',
    balance: '--',
    players: [],
    matches: [],
    hydratedFmSave: null,
    userQuery: '   ',
  });
  assert.ok(blankQueryEmptyCtx.includes('AWAITING .FM SAVE OR EXPORT IMPORT'));
  assert.equal(
    blankQueryEmptyCtx.includes('VERIFIED FM27 KNOWLEDGE BASE'),
    false,
    'Empty userQuery must not inject a KB block when no save is loaded',
  );

  // Squad loaded without a decoded save falls back to VERIFIED_FMSAVE_BASELINE instead of 0.18.0.
  const squadWithoutSaveCtx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs Knokke (H)',
    leagueStandingSub: '#4 of 16',
    wageSpend: '£8,500 / £10,000 p/w',
    balance: '£200K',
    players: samplePlayers,
    matches: sampleMatches,
    hydratedFmSave: null,
  });
  assert.ok(
    squadWithoutSaveCtx.includes(`Scope (fmsave ${VERIFIED_FMSAVE_BASELINE}):`),
    `Expected fallback Scope (fmsave ${VERIFIED_FMSAVE_BASELINE}):`,
  );
  assert.doesNotMatch(squadWithoutSaveCtx, /Scope \(fmsave 0\.18\.0\):/);
});

test('R285: buildLiveTacticalAnalystContext attaches verified KB grounding for explicit queries before a save is loaded', () => {
  const ctxWithQuery = buildLiveTacticalAnalystContext({
    clubName: '--',
    managerName: '--',
    saveDate: '--',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    players: [],
    matches: [],
    hydratedFmSave: null,
    userQuery: 'How does Dual-Phase IP/OOP pressing work in FM27?',
  });

  assert.match(ctxWithQuery, /AWAITING \.FM SAVE/);
  assert.match(ctxWithQuery, /=== VERIFIED FM27 KNOWLEDGE BASE \(LIVE GROUNDING\) ===/);
  assert.match(ctxWithQuery, /Dual-Phase/i);
  assert.doesNotMatch(ctxWithQuery, /personal-heuristic/);

  const ctxWithoutQuery = buildLiveTacticalAnalystContext({
    clubName: '--',
    managerName: '--',
    saveDate: '--',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    players: [],
    matches: [],
    hydratedFmSave: null,
  });
  assert.doesNotMatch(ctxWithoutQuery, /=== VERIFIED FM27 KNOWLEDGE BASE/);
});

test('R285: fixture congestion emits FM27_GUIDANCE_REGISTRY.doubleGameweekRotation in a separate coaching guidelines block outside fm27_knowledge_grounding', () => {
  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '16/09/2027 vs KVK Ninove (H)',
    leagueStandingSub: '#6',
    wageSpend: '€9,000/wk',
    balance: '€200K',
    players: samplePlayers,
    matches: sampleMatches,
    userQuery: 'How should I handle fixture congestion and fatigue?',
    hydratedFmSave: {
      decodedPayload: {
        meta: {
          clubName: 'KVV Zelzate',
          managerName: 'Bobby Dean',
          gameDateDmy: '15/09/2027',
          gameDateIso: '2027-09-15',
          saveName: 'congested.fm',
          build: '27.2.1+2536568',
        },
        players: [],
        staff: [],
        playedMatches: [],
        upcomingFixtures: [
          {
            dateDmy: '16/09/2027',
            dateIso: '2027-09-16',
            competition: 'Eerste Nationale VV',
            opponent: 'KVK Ninove',
            venue: 'H',
          },
          {
            dateDmy: '19/09/2027',
            dateIso: '2027-09-19',
            competition: 'Eerste Nationale VV',
            opponent: 'Jong Cercle',
            venue: 'A',
          },
        ],
      },
    } as never,
  });

  const kbIdx = ctx.indexOf('=== VERIFIED FM27 KNOWLEDGE BASE');
  const guidelineIdx = ctx.indexOf('=== FM27 COACHING GUIDELINES (QUALITATIVE BEST PRACTICE) ===');
  assert.ok(kbIdx !== -1, 'Expected verified KB grounding block');
  assert.ok(guidelineIdx !== -1, 'Expected separate FM27 coaching guidelines block');
  assert.ok(guidelineIdx > kbIdx, 'Expected coaching guidelines block after KB grounding block');

  const kbSection = ctx.slice(kbIdx, guidelineIdx);
  assert.doesNotMatch(
    kbSection,
    /\[Coaching Guideline\]/,
    'Verified KB grounding block must not mix coaching guideline directives',
  );
  assert.match(ctx.slice(guidelineIdx), /Double-Gameweek Rotation & Post-Match Rest Guideline/);
});

test('R286: assemblePriorityBudgetedContext applies graduated P3 soft-cap trimming before dropping and trims ai_research ahead of play_vs_instructions', () => {
  // Case 1: ai_research is trimmed via renderToFit under softMaxChars while play_vs_instructions stays full.
  const p0Text = 'P0 '.repeat(300).trim(); // ~899 chars
  const p1Text = '[ACTIVE MANAGER PLAYBOOK: Pragmatic Low-Block Counter (Template)]';
  const playVsFull = `=== PLAY VS INSTRUCTIONS: ${'alignment detail '.repeat(12).trim()}`;
  const playVsCompact = 'Play vs Instructions: Aligned';
  const researchFull = `=== AI RESEARCH: ${'meta benchmark '.repeat(40).trim()}`;

  const blocksFitResearch: PriorityContextBlock[] = [
    { id: 'club_snapshot', tier: 'P0', fullText: p0Text },
    { id: 'personal_playbook', tier: 'P1', fullText: p1Text, compactText: 'Playbook compact' },
    {
      id: 'play_vs_instructions',
      tier: 'P3',
      fullText: playVsFull,
      compactText: playVsCompact,
    },
    {
      id: 'ai_research',
      tier: 'P3',
      fullText: researchFull,
      renderToFit: (avail) => (avail > 180 ? researchFull.slice(0, avail).trimEnd() : ''),
    },
  ];

  // softMaxChars allows P0 + P1 + full play_vs_instructions + ~250 chars of ai_research.
  const softCap1 = p0Text.length + 2 + p1Text.length + 2 + playVsFull.length + 2 + 250;
  const out1 = assemblePriorityBudgetedContext(blocksFitResearch, 15500, softCap1);
  assert.ok(out1.length <= softCap1, `Expected <= ${softCap1}, got ${out1.length}`);
  assert.ok(out1.includes(p1Text), 'P1 personal_playbook must survive soft cap untouched');
  assert.ok(
    out1.includes(playVsFull),
    'play_vs_instructions must remain full when trimming ai_research satisfies softMaxChars',
  );
  assert.ok(out1.includes('=== AI RESEARCH:'), 'ai_research should shrink via renderToFit');
  assert.ok(!out1.includes(researchFull), 'ai_research should be shorter than fullText');

  // Case 2: Dropping ai_research is not enough, so P3 diagnostics compact instead of all being wiped.
  const pressingFull = `=== PRESSING LEADERS: ${'pressing detail '.repeat(12).trim()}`;
  const pressingCompact = 'Pressing: High intensity';
  const blocksCompactP3: PriorityContextBlock[] = [
    { id: 'club_snapshot', tier: 'P0', fullText: p0Text },
    { id: 'personal_playbook', tier: 'P1', fullText: p1Text, compactText: 'Playbook compact' },
    {
      id: 'play_vs_instructions',
      tier: 'P3',
      fullText: playVsFull,
      compactText: playVsCompact,
    },
    {
      id: 'pressing_leaders',
      tier: 'P3',
      fullText: pressingFull,
      compactText: pressingCompact,
    },
    {
      id: 'ai_research',
      tier: 'P3',
      fullText: researchFull,
      renderToFit: (avail) => (avail > 180 ? researchFull.slice(0, avail).trimEnd() : ''),
    },
  ];
  const softCap2 =
    p0Text.length + 2 + p1Text.length + 2 + playVsCompact.length + 2 + pressingCompact.length + 10;
  const out2 = assemblePriorityBudgetedContext(blocksCompactP3, 15500, softCap2);
  assert.ok(out2.length <= softCap2, `Expected <= ${softCap2}, got ${out2.length}`);
  assert.ok(!out2.includes('=== AI RESEARCH:'), 'ai_research should drop before diagnostics drop');
  assert.ok(
    out2.includes(playVsCompact),
    'play_vs_instructions should compact rather than drop when compact form fits softMaxChars',
  );
  assert.ok(
    out2.includes(pressingCompact),
    'pressing_leaders should compact rather than drop when compact form fits softMaxChars',
  );

  // Case 3: Only when compacted P3 blocks still exceed softMaxChars are P3 blocks dropped in reverse order,
  // and P0/P1 blocks are never dropped for softMaxChars.
  const softCap3 = p0Text.length + 2 + p1Text.length + 2 + playVsCompact.length + 2;
  const out3 = assemblePriorityBudgetedContext(blocksCompactP3, 15500, softCap3);
  assert.ok(out3.length <= softCap3, `Expected <= ${softCap3}, got ${out3.length}`);
  assert.ok(out3.includes(p0Text), 'P0 block must never drop under softMaxChars');
  assert.ok(out3.includes(p1Text), 'P1 block must never drop under softMaxChars');
  assert.ok(
    out3.includes(playVsCompact),
    'Earlier P3 diagnostic survives when dropping later P3 fits',
  );
  assert.ok(
    !out3.includes(pressingCompact),
    'Later P3 diagnostic drops first when still over softMaxChars',
  );
});

test('R286: buildLiveTacticalAnalystContext includes personal_playbook in empty-save branch and retains personal_playbook + shortlist_agent_quotes across 2-35 player squads', () => {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    removeItem: (k: string) => {
      store.delete(k);
    },
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };

  const prevGlobalDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const winObj = (globalThis as { window?: { localStorage?: Storage } }).window;
  const prevWindowDesc = winObj
    ? Object.getOwnPropertyDescriptor(winObj, 'localStorage')
    : undefined;

  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  if (winObj) {
    Object.defineProperty(winObj, 'localStorage', {
      value: mockStorage,
      configurable: true,
      writable: true,
    });
  }

  try {
    // Select non-default Pragmatic Low-Block Counter (4-4-2) playbook and log an FM27 agent quote.
    mockStorage.setItem(
      PERSONAL_PLAYBOOK_STORAGE_KEY,
      JSON.stringify({ activePlaybookId: 'pragmatic-counter', customPlaybooks: [] }),
    );
    mockStorage.setItem(
      SHORTLIST_AGENT_QUOTES_KEY,
      JSON.stringify({
        '90001': {
          targetUid: 90001,
          interest: 'interested',
          dealType: 'free',
          quotedWagePw: 650,
          quotedFee: 0,
          notes: 'Keen to join on Bosman',
          updatedAt: '2027-09-15',
        },
      }),
    );

    // 1. Empty-save branch (0 players, no hydratedFmSave) still includes active personal_playbook.
    const emptyCtx = buildLiveTacticalAnalystContext({
      clubName: '--',
      managerName: '--',
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      players: [],
      matches: [],
      hydratedFmSave: null,
      userQuery: 'How should I set up my 4-4-2 mid-block?',
    });
    assert.ok(emptyCtx.includes('AWAITING .FM SAVE OR EXPORT IMPORT'));
    assert.ok(
      emptyCtx.includes('[ACTIVE MANAGER PLAYBOOK: Pragmatic Low-Block Counter'),
      'Empty-save branch must include active personal_playbook',
    );
    assert.ok(emptyCtx.includes('Preferred Shape: 4-4-2'));
    assert.ok(emptyCtx.length <= MAX_LIVE_ANALYST_CONTEXT_CHARS);

    // 2. Squad-size sweep: 2, 5, 8, 11, 18, 26, and 35 players (minimal & hydrated).
    const positions = [
      'GK',
      'D (R)',
      'D (C)',
      'D (L)',
      'DM',
      'M (C)',
      'AM (R)',
      'AM (L)',
      'ST (C)',
    ];
    const buildSquad = (count: number): PlayerRecord[] =>
      Array.from({ length: count }, (_, idx) => {
        const base = samplePlayers[idx % samplePlayers.length];
        return {
          ...base,
          id: `sweep-p-${idx + 1}`,
          number: idx + 1,
          name: `Squad Player ${idx + 1}`,
          position: idx === 0 ? 'GK' : positions[(idx % (positions.length - 1)) + 1],
          age: 19 + (idx % 12),
          wagePw: 350 + idx * 25,
          status: idx < 11 ? 'Starter' : idx < 22 ? 'Rotation' : 'Youth',
        };
      });

    const shortlistTarget = {
      uid: 90001,
      name: 'Joren De Vos',
      primaryPosition: 'ST (C)',
      age: 22,
      club: 'KSC Lokeren',
      wagePw: 400,
      transferValue: 'Free',
      ability: 3.5,
      potential: 4.5,
      attributes: {
        pace: 15,
        acceleration: 14,
        stamina: 14,
        jumpingReach: 13,
        finishing: 14,
        workRate: 14,
      },
    };

    const squadSizes = [2, 5, 8, 11, 18, 26, 35];
    for (const size of squadSizes) {
      const squad = buildSquad(size);

      // Minimal (no hydratedFmSave)
      const minimalCtx = buildLiveTacticalAnalystContext({
        clubName: 'KVV Zelzate',
        managerName: 'Alex Manager',
        saveDate: '15/09/2027',
        nextFixture: '18/09/2027 vs Knokke (H)',
        leagueStandingSub: '#4 of 16',
        wageSpend: '£8,500 / £10,000 p/w',
        balance: '£200K',
        players: squad,
        matches: sampleMatches,
        hydratedFmSave: null,
        activeShape: '4-4-2',
      });
      assert.ok(
        minimalCtx.length <= MAX_LIVE_ANALYST_CONTEXT_CHARS,
        `Minimal ${size}-player context exceeded ${MAX_LIVE_ANALYST_CONTEXT_CHARS} chars (${minimalCtx.length})`,
      );
      assert.ok(
        minimalCtx.includes('[ACTIVE MANAGER PLAYBOOK: Pragmatic Low-Block Counter'),
        `Minimal ${size}-player context dropped personal_playbook`,
      );

      // Hydrated (with shortlist + logged agent quote + save metadata)
      const hydratedCtx = buildLiveTacticalAnalystContext({
        clubName: 'KVV Zelzate',
        managerName: 'Alex Manager',
        saveDate: '15/09/2027',
        nextFixture: '18/09/2027 vs Knokke (H)',
        leagueStandingSub: '#4 of 16',
        wageSpend: '£8,500 / £10,000 p/w',
        balance: '£200K',
        players: squad,
        matches: sampleMatches,
        activeShape: '4-4-2',
        hydratedFmSave: {
          saveDateLabel: '15/09/2027',
          balanceLabel: '£200K',
          wageComplianceLabel: '£8,500 / £10,000 p/w',
          decodedPayload: {
            meta: {
              clubName: 'KVV Zelzate',
              managerName: 'Alex Manager',
              gameDateDmy: '15/09/2027',
              gameDateIso: '2027-09-15',
              saveName: `sweep-${size}.fm`,
              build: '27.2.1+2536568',
            },
            players: [],
            staff: [],
            playedMatches: [],
            upcomingFixtures: [],
            recruitmentTargets: [shortlistTarget],
          },
        } as never,
      });
      assert.ok(
        hydratedCtx.length <= MAX_LIVE_ANALYST_CONTEXT_CHARS,
        `Hydrated ${size}-player context exceeded ${MAX_LIVE_ANALYST_CONTEXT_CHARS} chars (${hydratedCtx.length})`,
      );
      assert.ok(
        hydratedCtx.includes('[ACTIVE MANAGER PLAYBOOK: Pragmatic Low-Block Counter'),
        `Hydrated ${size}-player context dropped personal_playbook`,
      );
      assert.ok(
        hydratedCtx.includes('[VERIFIED FM27 AGENT QUOTES LOGGED BY MANAGER]'),
        `Hydrated ${size}-player context dropped shortlist_agent_quotes`,
      );
    }
  } finally {
    if (prevGlobalDesc) {
      Object.defineProperty(globalThis, 'localStorage', prevGlobalDesc);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
    if (winObj) {
      if (prevWindowDesc) {
        Object.defineProperty(winObj, 'localStorage', prevWindowDesc);
      } else {
        delete winObj.localStorage;
      }
    }
  }
});

test('R332: buildLiveTacticalAnalystContext handles omitted match xG, missing surplus player xG, and undefined decodedPayload without throwing', () => {
  const surplusWithoutXg = {
    ...samplePlayers[1],
    id: 'p-surplus-no-xg',
    name: 'Surplus Missing XG',
    status: 'Surplus' as const,
  } as Record<string, unknown>;
  delete surplusWithoutXg.xG;

  const matchWithoutXg = {
    id: 'm-no-xg',
    eventNumber: 1,
    date: '2027-09-12',
    competition: 'Challenger Pro League',
    opponent: 'Lommel SK',
    venue: 'H' as const,
    result: 'W' as const,
    score: '3-1',
    possession: 58,
    shotsFor: 15 as unknown as string,
    shotsAgainst: 6 as unknown as string,
    cccFor: 2,
    cccAgainst: 0,
    passCompletion: 85,
    goalTimeline: '',
    potm: 'Nathan Karinda',
    defensiveWatchpoints: '',
    tacticalAudit: '',
  } as unknown as MatchLogEntry;

  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Alex Manager',
    saveDate: '15/09/2027',
    nextFixture: 'vs KAA Gent (H)',
    leagueStandingSub: '3rd',
    wageSpend: '£8,500 p/w',
    balance: '£200K',
    players: [samplePlayers[0], surplusWithoutXg as unknown as PlayerRecord],
    matches: [matchWithoutXg],
    hydratedFmSave: {
      saveDateLabel: '15/09/2027',
      updatedSquad: [],
      updatedMatches: [],
      decodedPayload: undefined,
    } as never,
    userQuery: 'Give me a Next Match Plan and Squad & Wage Audit',
  });

  assert.ok(ctx.includes('Surplus Missing XG'));
  assert.ok(ctx.includes('0.00xG'));
  assert.ok(ctx.includes('Lommel SK(H) W 3-1'));
  assert.ok(!ctx.includes('xG undefined'));
});

test('R386: buildLiveTacticalAnalystContext injects selected saved tactic slot 2 and slot 3 with slot header in both fallback and live paths and clamps out-of-range indices', () => {
  const makeSavedTactic = (
    index: number,
    name: string,
    ip: string,
    oop: string,
    mentality: string,
    starterName: string,
    ipInstruction: string,
  ) => ({
    index,
    name,
    inPossessionFormation: ip,
    outOfPossessionFormation: oop,
    mentality,
    styleName: 'Custom',
    teamInstructions: {
      inPossession: [ipInstruction],
      inTransition: [],
      outOfPossession: [],
    },
    slots: [
      {
        slotIndex: 0,
        position: 'ST',
        playerName: starterName,
        inPossessionRole: 'Channel Forward',
        outOfPossessionRole: 'Central Outlet Centre Forward',
      },
    ],
  });

  const hydratedMulti = {
    saveDateLabel: '15/09/2027',
    updatedSquad: samplePlayers,
    updatedMatches: sampleMatches,
    lastMatchTactic: {
      tacticName: 'Slot 1 Home Press',
      inPossessionFormation: '4-3-3 DM Wide',
      outOfPossessionFormation: '4-4-2',
      mentality: 'Positive',
      styleName: 'Gegenpress',
      tacticalEffectivenessScore: 81,
      starters: [],
      substitutes: [],
      teamInstructions: {
        inPossession: ['Play Out of Defence'],
        inTransition: [],
        outOfPossession: [],
      },
      tacticalEffectivenessNotes: [],
    },
    decodedPayload: {
      meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/09/2027' },
      tactics: [
        makeSavedTactic(
          0,
          'Slot 1 Home Press',
          '4-3-3 DM Wide',
          '4-4-2',
          'Positive',
          'Starter One',
          'Play Out of Defence',
        ),
        makeSavedTactic(
          1,
          'Slot 2 Away Counter',
          '4-2-3-1 DM AM Wide',
          '4-4-1-1',
          'Balanced',
          'Starter Two',
          'Pass Into Space',
        ),
        makeSavedTactic(
          2,
          'Slot 3 Hold Lead',
          '3-4-2-1 DM',
          '5-4-1',
          'Cautious',
          'Starter Three',
          'Waste Time',
        ),
      ],
    },
  } as never;

  const baseInput = {
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: 'vs KAA Gent (A)',
    leagueStandingSub: '3rd',
    wageSpend: '£8,500 p/w',
    balance: '£200K',
    players: samplePlayers,
    matches: sampleMatches,
    hydratedFmSave: hydratedMulti,
    userQuery: 'Audit my active tactic shape and instructions',
  };

  // Fallback path (no liveLastMatchTactic): slot 2 (index 1)
  const slot2Ctx = buildLiveTacticalAnalystContext({
    ...baseInput,
    selectedSavedTacticIndex: 1,
  });
  assert.ok(
    slot2Ctx.includes('LAST GAME / ACTIVE SAVE TACTIC BLUEPRINT (Slot 2 Away Counter) [Slot 2/3]'),
  );
  assert.ok(slot2Ctx.includes('IP 4-2-3-1 DM AM Wide / OOP 4-4-1-1'));
  assert.ok(slot2Ctx.includes('Pass Into Space'));
  assert.ok(slot2Ctx.includes('Starter Two'));
  assert.ok(!slot2Ctx.includes('Slot 1 Home Press'));

  // Fallback path: slot 3 (index 2)
  const slot3Ctx = buildLiveTacticalAnalystContext({
    ...baseInput,
    selectedSavedTacticIndex: 2,
  });
  assert.ok(
    slot3Ctx.includes('LAST GAME / ACTIVE SAVE TACTIC BLUEPRINT (Slot 3 Hold Lead) [Slot 3/3]'),
  );
  assert.ok(slot3Ctx.includes('IP 3-4-2-1 DM / OOP 5-4-1'));
  assert.ok(slot3Ctx.includes('Waste Time'));
  assert.ok(slot3Ctx.includes('Starter Three'));

  // Live path (liveLastMatchTactic passed alongside selectedSavedTacticIndex)
  const liveSlot2Ctx = buildLiveTacticalAnalystContext({
    ...baseInput,
    selectedSavedTacticIndex: 1,
    liveLastMatchTactic: {
      source: 'active_save_tactic',
      hasDecodedInstructions: true,
      tacticName: 'Slot 2 Live Override',
      inPossessionFormation: '4-2-3-1 DM AM Wide',
      outOfPossessionFormation: '4-4-1-1',
      mentality: 'Balanced',
      styleName: 'Fluid Counter-Attack',
      tacticalEffectivenessScore: 88,
      starters: [],
      substitutes: [],
      teamInstructions: { inPossession: ['Direct Passing'], inTransition: [], outOfPossession: [] },
      tacticalEffectivenessNotes: [],
    },
  });
  assert.ok(
    liveSlot2Ctx.includes(
      'LAST GAME / ACTIVE SAVE TACTIC BLUEPRINT (Slot 2 Live Override) [Slot 2/3]',
    ),
  );
  assert.ok(liveSlot2Ctx.includes('Direct Passing'));

  // Out-of-bounds index clamps safely to the last available slot
  const clampedCtx = buildLiveTacticalAnalystContext({
    ...baseInput,
    selectedSavedTacticIndex: 9,
  });
  assert.ok(
    clampedCtx.includes('LAST GAME / ACTIVE SAVE TACTIC BLUEPRINT (Slot 3 Hold Lead) [Slot 3/3]'),
  );
});

test('assemblePriorityBudgetedContext rejects undefined, empty, whitespace-only, and non-shrinking compactText across P0, P1, and P2 passes (R442)', () => {
  const verifyTierGuards = (tier: 'P0' | 'P1' | 'P2') => {
    const guardedFull = `=== ${tier} GUARDED BLOCK ===\n${'G'.repeat(80)}`;
    const invalidVariants: Array<string | undefined> = [
      undefined,
      '',
      '   \n\t  ',
      'X'.repeat(guardedFull.length), // equal length (non-shrinking)
      'Y'.repeat(guardedFull.length + 25), // longer (non-shrinking)
    ];

    for (const invalidCompact of invalidVariants) {
      const shrinkableFull = `=== ${tier} SHRINKABLE ===\n${'S'.repeat(220)}`;
      const shrinkableCompact = `=== ${tier} SHRINKABLE ===\nshort`;
      const blocks: PriorityContextBlock[] = [
        {
          id: `${tier.toLowerCase()}_guarded`,
          tier,
          fullText: guardedFull,
          compactText: invalidCompact,
        },
        {
          id: `${tier.toLowerCase()}_shrinkable`,
          tier,
          fullText: shrinkableFull,
          compactText: shrinkableCompact,
        },
      ];
      // Budget fits guardedFull + shrinkableCompact, forcing the tier's compaction pass
      const maxChars = guardedFull.length + 2 + shrinkableCompact.length + 10;
      const assembled = assemblePriorityBudgetedContext(blocks, maxChars);
      assert.ok(
        assembled.includes(guardedFull),
        `Expected ${tier} block fullText to remain intact when compactText=${JSON.stringify(invalidCompact)}`,
      );
      assert.ok(
        assembled.includes(shrinkableCompact),
        `Expected sibling ${tier} block with valid shrinking compactText to compact cleanly`,
      );
    }
  };

  verifyTierGuards('P2');
  verifyTierGuards('P1');
  verifyTierGuards('P0');
});

test('buildLiveTacticalAnalystContext includes shortlist_agent_quotes from trackedTargets when decoded.recruitmentTargets is empty (R442)', () => {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };

  const origLocalStorage = globalThis.localStorage;
  const winObj = (globalThis as unknown as { window?: { localStorage?: Storage } }).window;
  const origWinStorage = winObj?.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  if (winObj) {
    Object.defineProperty(winObj, 'localStorage', {
      value: mockStorage,
      configurable: true,
      writable: true,
    });
  }

  try {
    mockStorage.setItem(
      SHORTLIST_AGENT_QUOTES_KEY,
      JSON.stringify({
        '77101': {
          targetUid: 77101,
          interest: 'interested',
          dealType: 'free',
          quotedWagePw: 825,
          quotedFee: 0,
          notes: 'Agent confirmed Bosman availability',
          updatedAt: '2027-09-15',
        },
        '77102': {
          targetUid: 77102,
          interest: 'unsure',
          dealType: 'loan_1yr',
          quotedWagePw: 550,
          quotedFee: 0,
          notes: 'Loan-to-buy option open',
          updatedAt: '2027-09-15',
        },
      }),
    );

    const trackedOnlyTargets = [
      {
        uid: 77101,
        name: 'Joren TrackedQuote',
        age: 22,
        nationality: 'BEL',
        primaryPosition: 'MC',
        currentClub: 'KMSK Deinze',
        shortlistOrigin: 'manual_tracked' as const,
        personality: 'Resolute',
        currentWagePw: 600,
        transferValue: 0,
        isFreeAgent: true,
        contractExpiryMonths: 0,
        expires: null,
        demandedWageEur: 825,
        attributes: { pace: 14, stamina: 16, passing: 14, decisions: 14, workRate: 15 },
      },
      {
        uid: 77102,
        name: 'Tibo LoanOption',
        age: 20,
        nationality: 'BEL',
        primaryPosition: 'ST',
        currentClub: 'Club NXT',
        shortlistOrigin: 'manual_tracked' as const,
        personality: 'Driven',
        currentWagePw: 500,
        transferValue: 120000,
        isFreeAgent: false,
        contractExpiryMonths: 18,
        expires: '30/06/2029',
        demandedWageEur: 550,
        attributes: { pace: 15, stamina: 14, finishing: 15, decisions: 13, workRate: 14 },
      },
    ];

    const partialSave = {
      decodedPayload: {
        meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/09/2027' },
        recruitmentTargets: [],
      },
    } as never;

    const ctx = buildLiveTacticalAnalystContext({
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      saveDate: '15/09/2027',
      nextFixture: 'vs KAA Gent (A)',
      leagueStandingSub: '3rd · 18 pts',
      wageSpend: '£8,500/wk',
      balance: '£200K',
      players: samplePlayers,
      matches: sampleMatches,
      hydratedFmSave: partialSave,
      trackedTargets: trackedOnlyTargets,
    });

    assert.match(ctx, /VERIFIED FM27 AGENT QUOTES/i);
    assert.match(ctx, /Joren TrackedQuote/);
    assert.match(ctx, /£825\/wk/);
    assert.match(ctx, /Tibo LoanOption/);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      value: origLocalStorage,
      configurable: true,
      writable: true,
    });
    if (winObj) {
      Object.defineProperty(winObj, 'localStorage', {
        value: origWinStorage,
        configurable: true,
        writable: true,
      });
    }
  }
});

test('buildLiveTacticalAnalystContext routes selectedSavedTacticIndex > 0 and liveLastMatchTactic into Play vs Instructions (R442)', () => {
  const competitiveMatches: MatchLogEntry[] = [
    {
      ...sampleMatches[0],
      id: 'pvi-1',
      eventNumber: 1,
      date: '01/09/2027',
      possession: 42,
      passCompletion: 74,
    },
    {
      ...sampleMatches[0],
      id: 'pvi-2',
      eventNumber: 2,
      date: '08/09/2027',
      possession: 44,
      passCompletion: 75,
    },
    {
      ...sampleMatches[0],
      id: 'pvi-3',
      eventNumber: 3,
      date: '15/09/2027',
      possession: 43,
      passCompletion: 76,
    },
  ];

  const makeSlot = (index: number, name: string, mentality: string, instruction: string) => ({
    index,
    name,
    inPossessionFormation: '4-3-3 DM Wide',
    outOfPossessionFormation: '4-4-2',
    mentality,
    teamInstructions: {
      inPossession: [instruction],
      inTransition: [],
      outOfPossession: [],
    },
    slots: [
      {
        slotIndex: 0,
        position: 'GK',
        inPossessionRole: 'Goalkeeper',
        outOfPossessionRole: 'Goalkeeper',
        playerName: 'Lukas Vandenberghe',
      },
    ],
  });

  const hydratedMulti = {
    lastMatchTactic: {
      source: 'active_save_tactic' as const,
      hasDecodedInstructions: true,
      tacticName: 'Slot 1 Short Control',
      inPossessionFormation: '4-3-3 DM Wide',
      outOfPossessionFormation: '4-4-2',
      mentality: 'Positive',
      styleName: 'Control Possession',
      tacticalEffectivenessScore: 80,
      starters: [],
      substitutes: [],
      teamInstructions: {
        inPossession: ['Play Out of Defence', 'Shorter Passing'],
        inTransition: [],
        outOfPossession: [],
      },
      tacticalEffectivenessNotes: [],
    },
    decodedPayload: {
      meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/09/2027' },
      tactics: [
        makeSlot(0, 'Slot 1 Short Control', 'Positive', 'Play Out of Defence'),
        makeSlot(1, 'Slot 2 Direct Counter', 'Balanced', 'Pass Into Space'),
      ],
    },
  } as never;

  const baseInput = {
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: 'vs KAA Gent (A)',
    leagueStandingSub: '3rd',
    wageSpend: '£8,500/wk',
    balance: '£200K',
    players: samplePlayers,
    matches: competitiveMatches,
    hydratedFmSave: hydratedMulti,
  };

  // Secondary tactic slot (index 1)
  const slot2Ctx = buildLiveTacticalAnalystContext({
    ...baseInput,
    selectedSavedTacticIndex: 1,
  });
  const slot2PviMatch = slot2Ctx.match(/=== PLAY VS INSTRUCTIONS[\s\S]*?(?=\n\n===|$)/);
  assert.ok(slot2PviMatch, 'Expected PLAY VS INSTRUCTIONS section for secondary tactic slot');
  assert.match(slot2PviMatch[0], /Slot 2 Direct Counter/);
  assert.doesNotMatch(slot2PviMatch[0], /Slot 1 Short Control/);

  // Explicit liveLastMatchTactic override
  const liveOverrideCtx = buildLiveTacticalAnalystContext({
    ...baseInput,
    selectedSavedTacticIndex: 0,
    liveLastMatchTactic: {
      source: 'active_save_tactic',
      hasDecodedInstructions: true,
      tacticName: 'Live Override Press',
      inPossessionFormation: '4-2-3-1 DM AM Wide',
      outOfPossessionFormation: '4-4-1-1',
      mentality: 'Attacking',
      styleName: 'Gegenpress',
      tacticalEffectivenessScore: 86,
      starters: [],
      substitutes: [],
      teamInstructions: {
        inPossession: ['Pass Into Space'],
        inTransition: ['Counter-Press'],
        outOfPossession: ['Trigger Press Much More Often'],
      },
      tacticalEffectivenessNotes: [],
    },
  });
  const livePviMatch = liveOverrideCtx.match(/=== PLAY VS INSTRUCTIONS[\s\S]*?(?=\n\n===|$)/);
  assert.ok(livePviMatch, 'Expected PLAY VS INSTRUCTIONS section for liveLastMatchTactic');
  assert.match(livePviMatch[0], /Live Override Press/);
  assert.doesNotMatch(livePviMatch[0], /Slot 1 Short Control/);
});

test('diagnoseTacticalAnalystPayload reports 11/11 filled War Room XI slots with zero false warnings when a custom preset is active (R442)', async () => {
  const { diagnoseTacticalAnalystPayload } = await import('./analystPayload');

  const squadPositions = [
    'GK',
    'GK',
    'GK',
    'DC',
    'DC',
    'DC',
    'DC',
    'DC',
    'DC',
    'DL',
    'DL',
    'DL',
    'DR',
    'DR',
    'DR',
    'DM',
    'DM',
    'DM',
    'MC',
    'MC',
    'MC',
    'MC',
    'MC',
    'MC',
    'AML',
    'AML',
    'AML',
    'AMR',
    'AMR',
    'AMR',
    'ST',
    'ST',
    'ST',
    'ST',
    'ST',
  ];
  const squad35: PlayerRecord[] = squadPositions.map((pos, idx) => ({
    ...samplePlayers[idx % samplePlayers.length],
    id: `p35-${idx + 1}`,
    uid: 5000 + idx,
    number: idx + 1,
    name: `Squad Player ${idx + 1}`,
    position: pos,
    condition: 94,
    sharpness: 92,
    status: idx < 11 ? 'Starter' : 'Rotation',
  }));

  const customPreset = {
    id: 'preset-home',
    name: 'Home High Press',
    shape: '4-3-3 DM Wide' as const,
    mentality: 'Positive' as const,
    slots: [],
    teamInstructions: {
      inPossession: ['Play Out of Defence', 'Shorter Passing'],
      inTransition: ['Counter-Press'],
      outOfPossession: ['Higher Defensive Line'],
    },
    slotsByShape: {},
  };

  // 1. Computed War Room XI with active custom preset
  const report = diagnoseTacticalAnalystPayload({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: 'vs KAA Gent (A)',
    leagueStandingSub: '3rd · 18 pts',
    wageSpend: '£22,500/wk',
    balance: '£450K',
    players: squad35,
    matches: sampleMatches,
    hydratedFmSave: null,
    activeShape: '4-3-3 DM Wide',
    customTacticPresets: [customPreset],
    activeTacticPresetId: 'preset-home',
  });

  assert.equal(report.requiredData.squadRoleFits.warRoomSectionPresent, true);
  assert.equal(report.requiredData.squadRoleFits.warRoomFilledSlots, 11);
  assert.equal(report.requiredData.squadRoleFits.ok, true);
  assert.ok(
    !report.warnings.some((w) => /War Room XI role-fit slots/i.test(w)),
    `Expected zero false War Room XI slot warnings, got: ${JSON.stringify(report.warnings)}`,
  );

  // 2. Active Pitch Builder lineup override with nested parentheses in role names + custom preset
  const overrideReport = diagnoseTacticalAnalystPayload({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: 'vs KAA Gent (A)',
    leagueStandingSub: '3rd · 18 pts',
    wageSpend: '£22,500/wk',
    balance: '£450K',
    players: squad35,
    matches: sampleMatches,
    hydratedFmSave: null,
    activeShape: '4-3-3 DM Wide',
    customTacticPresets: [customPreset],
    activeTacticPresetId: 'preset-home',
    activeLineupOverride: {
      shape: '4-3-3 DM Wide',
      applyToAnalystOnly: true,
      slots: squad35.slice(0, 11).map((p, idx) => ({
        slotId: `slot-${idx + 1}`,
        playerName: p.name,
        ipRole: idx === 0 ? 'No-Nonsense GK (NGK)' : 'Central Midfielder (CM)',
        oopRole: idx === 0 ? 'Goalkeeper (GK)' : 'Tracking Winger (TW)',
        condition: 94,
      })),
    },
  });

  assert.equal(overrideReport.requiredData.squadRoleFits.warRoomSectionPresent, true);
  assert.equal(overrideReport.requiredData.squadRoleFits.warRoomFilledSlots, 11);
  assert.equal(overrideReport.requiredData.squadRoleFits.ok, true);
  assert.ok(
    !overrideReport.warnings.some((w) => /War Room XI role-fit slots/i.test(w)),
    `Expected zero false War Room XI slot warnings on override, got: ${JSON.stringify(overrideReport.warnings)}`,
  );
});

test('R444: applyAnalystPlayerUpdates guards swapped IP/OOP roles, increments apps cleanly across turns, and omits unmatched names', () => {
  // Direct incrementPlayerApps coverage
  assert.equal(incrementPlayerApps('12'), '13');
  assert.equal(incrementPlayerApps('12 (2)'), '13 (2)');
  assert.equal(incrementPlayerApps('12 (2) (+1)'), '13 (2)');
  assert.equal(incrementPlayerApps('--'), '1');
  assert.equal(incrementPlayerApps(''), '1');
  assert.equal(incrementPlayerApps(undefined), '1');

  const baseKarinda = samplePlayers.find((p) => p.name === 'Nathan Karinda')!;
  const squad: PlayerRecord[] = [
    { ...baseKarinda, apps: '12 (2)', minutes: 900 },
    { ...samplePlayers[0], apps: '--', minutes: 0 },
  ];

  // Turn 1: swapped IP/OOP roles are ignored (existing roles preserved), apps increment cleanly, unmatched player ignored
  const turn1 = applyAnalystPlayerUpdates(squad, [
    {
      name: 'Nathan Karinda',
      ipRole: 'Tracking Winger',
      oopRole: 'Inside Forward',
      minutesAdded: 90,
      notes: 'Played full 90',
    },
    {
      name: 'Lukas Vandenberghe',
      minutesAdded: 90,
      notes: 'Debut appearance',
    },
    {
      name: 'Nonexistent Player',
      minutesAdded: 45,
      notes: 'Should not match',
    },
  ]);

  assert.deepEqual(turn1.matchedNames, ['Nathan Karinda', 'Lukas Vandenberghe']);
  const karinda1 = turn1.updatedPlayers.find((p) => p.name === 'Nathan Karinda')!;
  const lukas1 = turn1.updatedPlayers.find((p) => p.name === 'Lukas Vandenberghe')!;
  assert.equal(karinda1.ipRole, baseKarinda.ipRole);
  assert.equal(karinda1.oopRole, baseKarinda.oopRole);
  assert.equal(karinda1.apps, '13 (2)');
  assert.equal(lukas1.apps, '1');

  // Turn 2: repeated minutesAdded increments numeric count without stacking (+1)
  const turn2 = applyAnalystPlayerUpdates(turn1.updatedPlayers, [
    {
      name: 'Nathan Karinda',
      minutesAdded: 75,
      notes: 'Back-to-back start',
    },
    {
      name: 'Lukas Vandenberghe',
      minutesAdded: 90,
      notes: 'Second start',
    },
  ]);

  const karinda2 = turn2.updatedPlayers.find((p) => p.name === 'Nathan Karinda')!;
  const lukas2 = turn2.updatedPlayers.find((p) => p.name === 'Lukas Vandenberghe')!;
  assert.equal(karinda2.apps, '14 (2)');
  assert.equal(lukas2.apps, '2');
  assert.equal(karinda2.apps.includes('(+1)'), false);
});

test('R445: buildLiveTacticalAnalystContext emits zero £ symbols on EUR and USD saves across all financial sections, shortlist, journey, and agent quotes', () => {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };

  const origLocalStorage = globalThis.localStorage;
  const winObj = (globalThis as unknown as { window?: { localStorage?: Storage } }).window;
  const origWinStorage = winObj?.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  if (winObj) {
    Object.defineProperty(winObj, 'localStorage', {
      value: mockStorage,
      configurable: true,
      writable: true,
    });
  }

  try {
    mockStorage.setItem(
      SHORTLIST_AGENT_QUOTES_KEY,
      JSON.stringify({
        '8801': {
          targetUid: 8801,
          interest: 'interested',
          dealType: 'loan_1yr',
          quotedWagePw: 950,
          quotedFee: 12000,
          updatedAt: '2027-09-15',
        },
      }),
    );

    const shortlistTarget = {
      uid: 8801,
      name: 'Bram Vermeer',
      primaryPosition: 'MC',
      secondaryPositions: ['DM'],
      age: 22,
      currentClub: 'KRC Genk',
      isFreeAgent: false,
      demandedWageEur: 950,
      wagePw: 950,
      ability: 3.5,
      potential: 4.0,
      personality: 'Professional',
      attributes: {
        pace: 14,
        stamina: 16,
        jumpingReach: 12,
        passing: 15,
        finishing: 10,
        tackling: 14,
        decisions: 15,
        workRate: 16,
      },
    };

    for (const sym of ['€', '$'] as const) {
      const hydrated = {
        balanceLabel: `-${sym}631K`,
        canonicalBalanceNum: -631_000,
        wageComplianceLabel: `${sym}8.66K/wk (Cap ${sym}10.0K/wk)`,
        financialRunway: {
          status: 'Watch',
          runwayMonths: 8,
          monthlyBurnRate: -45_000,
        },
        divisionBenchmarks: {
          competitionName: '1e Nationale VV',
          clubCount: 16,
          byPositionGroup: {
            GK: {
              sampleSize: 16,
              medianWeeklyWage: 620,
              medianAttributes: { reflexes: 12, handling: 12, aerialReach: 12, positioning: 12 },
            },
            DEF: {
              sampleSize: 64,
              medianWeeklyWage: 780,
              medianAttributes: { pace: 12, tackling: 12, marking: 12, positioning: 12 },
            },
            MID: {
              sampleSize: 64,
              medianWeeklyWage: 850,
              medianAttributes: { pace: 12, passing: 12, stamina: 13, decisions: 12 },
            },
            FWD: {
              sampleSize: 48,
              medianWeeklyWage: 920,
              medianAttributes: { pace: 13, finishing: 12, offTheBall: 12, composure: 12 },
            },
          },
        },
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/09/2027' },
          finances: {
            balance: -631_000,
            wagePayrollWeekly: 8660,
            wageBudgetWeekly: 10000,
            transferBudgetRemaining: 0,
          },
          sponsorships: [
            {
              name: 'Main Kit Sponsor',
              type: 'Kit',
              annualValue: 180_000,
              start: '01/07/2026',
              expires: '30/06/2029',
            },
          ],
          monthlyFinances: [
            {
              month: '2027-08',
              balance: -631_000,
              netCashflow: -42_000,
              totalIncome: 95_000,
              totalExpenditure: 137_000,
            },
          ],
          recruitmentTargets: [shortlistTarget],
        },
      } as never;

      const latestJourneyReport = {
        clubName: 'KVV Zelzate',
        fromSeason: '2026/27',
        toSeason: '2027/28',
        fromDate: '01/07/2027',
        toDate: '15/09/2027',
        sameSeason: false,
        timeline: [{}, {}],
        improved: [],
        worsened: [],
        thingsToNote: [],
        playerStatDeltas: [],
        baseDiff: {
          kpiDeltas: {
            toSquadCount: samplePlayers.length,
            squadCountDelta: 0,
            toAvgAbility: 3.1,
            avgAbilityDelta: 0.1,
            toTotalWagePw: 8660,
            totalWageDeltaPw: -400,
            toClubWagePayrollWeekly: 8660,
            fromBalance: `-${sym}600K`,
            toBalance: `-${sym}631K`,
          },
        },
      } as never;

      const ctx = buildLiveTacticalAnalystContext({
        clubName: 'KVV Zelzate',
        managerName: 'Bobby Dean',
        saveDate: '15/09/2027',
        nextFixture: 'vs KAA Gent (A)',
        leagueStandingSub: '3rd',
        wageSpend: `${sym}8.66K/wk`,
        balance: `-${sym}631K`,
        players: samplePlayers,
        matches: sampleMatches,
        hydratedFmSave: hydrated,
        latestJourneyReport,
        userQuery: 'Review my shortlist stamina, wages, sponsors, and journey report',
      });

      assert.equal(ctx.includes('£'), false, `Live context leaked £ for ${sym} save:\n${ctx}`);
      assert.ok(ctx.includes(`net -${sym}45,000/mo`), `Expected runway burn in ${sym}`);
      assert.ok(ctx.includes(`GK ${sym}620/wk`), `Expected division benchmark in ${sym}`);
      assert.ok(
        ctx.includes(`Player Wage Bill ${sym}8,660/wk`),
        `Expected journey payroll in ${sym}`,
      );
      assert.ok(ctx.includes(`${sym}180K/yr`), `Expected sponsorship in ${sym}`);
      assert.ok(ctx.includes(`${sym}950/wk`), `Expected shortlist & agent quote wage in ${sym}`);
    }
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      value: origLocalStorage,
      configurable: true,
      writable: true,
    });
    if (winObj) {
      Object.defineProperty(winObj, 'localStorage', {
        value: origWinStorage,
        configurable: true,
        writable: true,
      });
    }
  }
});

test('R470: buildLiveTacticalAnalystContext profiles squad Best Fit % without reading Club DNA localStorage', () => {
  const origLocalStorage = globalThis.localStorage;
  const readKeys: string[] = [];
  const spyStorage = {
    getItem: (key: string) => {
      readKeys.push(key);
      return null;
    },
    setItem: () => {},
    removeItem: () => {},
    clear: () => {},
    key: () => null,
    length: 0,
  } as unknown as Storage;

  Object.defineProperty(globalThis, 'localStorage', {
    value: spyStorage,
    configurable: true,
    writable: true,
  });

  try {
    const ctx = buildLiveTacticalAnalystContext({
      clubName: 'FC Test',
      managerName: 'Coach Test',
      saveDate: '15/09/2027',
      nextFixture: 'vs Rival FC (H)',
      leagueStandingSub: '4th · 12 pts',
      wageSpend: '£10,000 p/w',
      balance: '£1,000,000',
      players: samplePlayers,
      matches: [],
      hydratedFmSave: null,
      staff: [],
      userQuery: 'How is our squad balance?',
    });
    assert.equal(
      readKeys.includes('fm27_club_dna_weights_v3'),
      false,
      `Expected zero Club DNA localStorage reads from squad profiling, got keys: ${readKeys.join(', ')}`,
    );
    for (const p of samplePlayers) {
      const expectedFit = analyzePlayerCard(p, samplePlayers).bestIpRole?.fitPct;
      if (expectedFit !== undefined) {
        assert.ok(
          ctx.includes(`${expectedFit}%`),
          `Expected context to contain Best Fit ${expectedFit}% for ${p.name}`,
        );
      }
    }
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      value: origLocalStorage,
      configurable: true,
      writable: true,
    });
  }
});

test('R491: buildLiveTacticalAnalystContext hydrates shortlist quotes once, filters not_interested/dismissed, applies Club DNA weights, and threads active transfer bid currency', () => {
  const quoteReadKeys: string[] = [];
  const storeMap = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => {
      quoteReadKeys.push(key);
      return storeMap.get(key) ?? null;
    },
    setItem: (key: string, val: string) => {
      storeMap.set(key, val);
    },
    removeItem: (key: string) => {
      storeMap.delete(key);
    },
  };

  // Target 1: expensive transferValue in save (blocked), but logged agent quote as `free` deal with affordable wage -> becomes actionable
  // Target 2: affordable free agent in save, but logged `not_interested` -> excluded from recruitment actionable lists, kept in shortlist_agent_quotes
  // Target 3: affordable free agent in save, but logged `dismissReason` -> excluded from recruitment actionable lists, kept in shortlist_agent_quotes
  // Target 4: affordable free agent in save, but logged `permanent` quote with £2,000,000 fee -> becomes budget-blocked
  const targets = [
    {
      uid: 9101,
      name: 'FreeQuote UpgradeMC',
      age: 23,
      nationality: 'BEL',
      primaryPosition: 'MC',
      currentClub: 'Gent',
      isFreeAgent: false,
      contractExpiryMonths: 18,
      transferValue: 900_000,
      transferValueState: 'ok' as const,
      currentWagePw: 900,
      demandedWageEur: 2500,
      personality: 'Professional',
      attributes: {
        pace: 15,
        stamina: 17,
        jumpingReach: 13,
        passing: 16,
        finishing: 12,
        tackling: 15,
        decisions: 16,
        workRate: 16,
      },
    },
    {
      uid: 9102,
      name: 'NotInterested StarWing',
      age: 22,
      nationality: 'BEL',
      primaryPosition: 'AMR',
      currentClub: 'Club Brugge',
      isFreeAgent: true,
      contractExpiryMonths: 0,
      transferValue: 0,
      transferValueState: 'zero' as const,
      currentWagePw: 500,
      demandedWageEur: 450,
      personality: 'Driven',
      attributes: {
        pace: 17,
        stamina: 16,
        jumpingReach: 12,
        passing: 15,
        finishing: 15,
        tackling: 10,
        decisions: 15,
        workRate: 15,
      },
    },
    {
      uid: 9103,
      name: 'Dismissed Striker',
      age: 23,
      nationality: 'BEL',
      primaryPosition: 'ST',
      currentClub: 'Antwerp',
      isFreeAgent: true,
      contractExpiryMonths: 0,
      transferValue: 0,
      transferValueState: 'zero' as const,
      currentWagePw: 500,
      demandedWageEur: 450,
      personality: 'Resolute',
      attributes: {
        pace: 16,
        stamina: 15,
        jumpingReach: 14,
        passing: 13,
        finishing: 16,
        tackling: 8,
        decisions: 15,
        workRate: 14,
      },
    },
    {
      uid: 9104,
      name: 'PricedOut PermQuote',
      age: 24,
      nationality: 'BEL',
      primaryPosition: 'AML',
      currentClub: 'Standard',
      isFreeAgent: false,
      contractExpiryMonths: 18,
      transferValue: 20_000,
      transferValueState: 'ok' as const,
      currentWagePw: 400,
      demandedWageEur: 400,
      personality: 'Fairly Professional',
      attributes: {
        pace: 15,
        stamina: 15,
        jumpingReach: 11,
        passing: 14,
        finishing: 14,
        tackling: 9,
        decisions: 14,
        workRate: 14,
      },
    },
  ];

  storeMap.set(
    'fm27_shortlist_agent_quotes_v1',
    JSON.stringify({
      '9101': {
        targetUid: 9101,
        interest: 'interested',
        dealType: 'free',
        quotedWagePw: 520,
        quotedFee: 0,
        updatedAt: '2027-09-15',
      },
      '9102': {
        targetUid: 9102,
        interest: 'not_interested',
        dealType: 'free',
        quotedWagePw: 450,
        quotedFee: 0,
        updatedAt: '2027-09-15',
      },
      '9103': {
        targetUid: 9103,
        interest: 'interested',
        dealType: 'free',
        quotedWagePw: 450,
        quotedFee: 0,
        dismissReason: 'too_expensive',
        dismissedAt: '2027-09-15',
        updatedAt: '2027-09-15',
      },
      '9104': {
        targetUid: 9104,
        interest: 'interested',
        dealType: 'permanent',
        quotedWagePw: 400,
        quotedFee: 2_000_000,
        updatedAt: '2027-09-15',
      },
    }),
  );

  // Custom Club DNA weights emphasizing aerial dominance
  storeMap.set(
    'fm27_club_dna_weights_v3',
    JSON.stringify({
      physicalIntensity: 10,
      technicalSecurity: 10,
      tacticalDiscipline: 10,
      aerialDominance: 70,
    }),
  );

  for (const sym of ['€', '$'] as const) {
    quoteReadKeys.length = 0;
    const ctx = buildLiveTacticalAnalystContext({
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      saveDate: '15/09/2027',
      nextFixture: 'vs KAA Gent (A)',
      leagueStandingSub: '3rd',
      wageSpend: `${sym}8.66K/wk`,
      balance: `${sym}250K`,
      players: samplePlayers,
      matches: sampleMatches,
      storage: mockStorage,
      hydratedFmSave: {
        balanceLabel: `${sym}250K`,
        wageComplianceLabel: `${sym}8.66K/wk (under ${sym}15.0K/wk)`,
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/09/2027' },
          finances: {
            balance: 250_000,
            wagePayrollWeekly: 8660,
            wageBudgetWeekly: 15000,
            transferBudgetRemaining: 50_000,
          },
          recruitmentTargets: targets,
          activeTransferOffers: [
            {
              playerName: 'Bid Target',
              clubName: 'KSC Lokeren',
              fee: 120_000,
              status: 'Submitted',
              direction: 'outgoing_bid',
            },
          ],
        },
      } as never,
      userQuery: 'How is our squad balance?',
    });

    // Agent quotes read exactly once, Club DNA read once because shortlist targets exist
    assert.equal(
      quoteReadKeys.filter((k) => k === 'fm27_shortlist_agent_quotes_v1').length,
      1,
      'Expected readShortlistAgentQuotes to read storage exactly once',
    );
    assert.equal(
      quoteReadKeys.filter((k) => k === 'fm27_club_dna_weights_v3').length,
      1,
      'Expected loadPersistedClubDnaWeights to read storage when shortlist targets exist',
    );

    // Zero £ leaks on EUR/USD saves (including Active Transfer Bids)
    assert.equal(ctx.includes('£'), false, `Leaked £ for ${sym} save:\n${ctx}`);
    assert.ok(ctx.includes(`Active Transfer Bids:`), 'Expected Active Transfer Bids line');
    assert.ok(ctx.includes(`${sym}120K`), `Expected Active Transfer Bid fee in ${sym}`);

    // FreeQuote UpgradeMC became budget-ready with quoted wage
    const recruitmentSection = ctx.slice(
      ctx.indexOf("=== MANAGER'S IN-GAME FM27 SHORTLIST"),
      ctx.indexOf('[VERIFIED FM27 AGENT QUOTES LOGGED BY MANAGER]'),
    );
    assert.ok(
      recruitmentSection.includes('FreeQuote UpgradeMC'),
      'Expected free-quoted target to appear in recruitment block',
    );
    assert.ok(
      recruitmentSection.includes(`${sym}520/wk`),
      `Expected quoted wage ${sym}520/wk in recruitment block`,
    );

    // PricedOut PermQuote became budget-blocked due to permanent fee quote
    assert.match(
      recruitmentSection,
      /Shortlist Watch \(Fee\/Wage Blocked Today\):.*PricedOut PermQuote/,
    );

    // NotInterested & Dismissed targets excluded from recruitment actionable lists...
    assert.equal(
      recruitmentSection.includes('NotInterested StarWing'),
      false,
      'Expected not_interested target to be excluded from recruitment block',
    );
    assert.equal(
      recruitmentSection.includes('Dismissed Striker'),
      false,
      'Expected dismissed target to be excluded from recruitment block',
    );
    // ...while still visible in shortlist_agent_quotes
    const quotesSection = ctx.slice(ctx.indexOf('[VERIFIED FM27 AGENT QUOTES LOGGED BY MANAGER]'));
    assert.ok(quotesSection.includes('NotInterested StarWing'));
    assert.ok(quotesSection.includes('Dismissed Striker'));
  }
});

test('R491: buildLiveTacticalAnalystContext emits match_prep_context (full sync, Fast Sync fallback, P0 promotion, CA/PA scrubbing, and 45-player/60-target dense compaction)', () => {
  const upcomingFixtures = [
    {
      dateIso: '2027-10-16',
      dateDmy: '16/10/2027',
      opponent: 'Club Brugge',
      opponentClubUid: 101,
      competition: 'Jupiler Pro League',
      venue: 'A' as const,
    },
    {
      dateIso: '2027-10-19',
      dateDmy: '19/10/2027',
      opponent: 'Anderlecht',
      opponentClubUid: 102,
      competition: 'Jupiler Pro League',
      venue: 'H' as const,
    },
    {
      dateIso: '2027-10-23',
      dateDmy: '23/10/2027',
      opponent: 'Genk',
      opponentClubUid: 103,
      competition: 'Jupiler Pro League',
      venue: 'A' as const,
    },
    {
      dateIso: '2027-10-26',
      dateDmy: '26/10/2027',
      opponent: 'Antwerp',
      opponentClubUid: 104,
      competition: 'Belgian Cup',
      venue: 'H' as const,
    },
    {
      dateIso: '2027-10-30',
      dateDmy: '30/10/2027',
      opponent: 'Gent',
      opponentClubUid: 105,
      competition: 'Jupiler Pro League',
      venue: 'H' as const,
    },
    {
      dateIso: '2027-11-02',
      dateDmy: '02/11/2027',
      opponent: 'Union SG',
      opponentClubUid: 106,
      competition: 'Jupiler Pro League',
      venue: 'A' as const,
    },
    {
      dateIso: '2027-11-06',
      dateDmy: '06/11/2027',
      opponent: 'Standard',
      opponentClubUid: 107,
      competition: 'Jupiler Pro League',
      venue: 'H' as const,
    },
    {
      dateIso: '2027-11-13',
      dateDmy: '13/11/2027',
      opponent: 'Mechelen',
      opponentClubUid: 108,
      competition: 'Jupiler Pro League',
      venue: 'A' as const,
    },
  ];
  const leagueRows = [
    {
      position: 1,
      clubUid: 101,
      clubName: 'Club Brugge',
      played: 10,
      won: 8,
      drawn: 1,
      lost: 1,
      goalsFor: 24,
      goalsAgainst: 8,
      goalDifference: 16,
      points: 25,
    },
    {
      position: 2,
      clubUid: 102,
      clubName: 'Anderlecht',
      played: 10,
      won: 7,
      drawn: 2,
      lost: 1,
      goalsFor: 20,
      goalsAgainst: 9,
      goalDifference: 11,
      points: 23,
    },
    {
      position: 4,
      clubUid: 103,
      clubName: 'Genk',
      played: 10,
      won: 6,
      drawn: 2,
      lost: 2,
      goalsFor: 18,
      goalsAgainst: 10,
      goalDifference: 8,
      points: 20,
    },
    {
      position: 6,
      clubUid: 105,
      clubName: 'Gent',
      played: 10,
      won: 5,
      drawn: 2,
      lost: 3,
      goalsFor: 15,
      goalsAgainst: 11,
      goalDifference: 4,
      points: 17,
    },
    {
      position: 3,
      clubUid: 106,
      clubName: 'Union SG',
      played: 10,
      won: 7,
      drawn: 1,
      lost: 2,
      goalsFor: 19,
      goalsAgainst: 9,
      goalDifference: 10,
      points: 22,
    },
    {
      position: 10,
      clubUid: 107,
      clubName: 'Standard',
      played: 10,
      won: 3,
      drawn: 3,
      lost: 4,
      goalsFor: 11,
      goalsAgainst: 14,
      goalDifference: -3,
      points: 12,
    },
    {
      position: 14,
      clubUid: 108,
      clubName: 'Mechelen',
      played: 10,
      won: 2,
      drawn: 2,
      lost: 6,
      goalsFor: 9,
      goalsAgainst: 18,
      goalDifference: -9,
      points: 8,
    },
  ];
  const nextOpponentScout = {
    clubUid: 101,
    clubName: 'Club Brugge',
    last5Results: [
      {
        dateIso: '2027-10-09',
        dateDmy: '09/10/2027',
        competition: 'Jupiler Pro League',
        opponent: 'Genk',
        venue: 'H' as const,
        result: 'W' as const,
        score: '3-1',
      },
      {
        dateIso: '2027-10-02',
        dateDmy: '02/10/2027',
        competition: 'Jupiler Pro League',
        opponent: 'Gent',
        venue: 'A' as const,
        result: 'D' as const,
        score: '1-1',
      },
      {
        dateIso: '2027-09-25',
        dateDmy: '25/09/2027',
        competition: 'Jupiler Pro League',
        opponent: 'Standard',
        venue: 'H' as const,
        result: 'W' as const,
        score: '2-0',
      },
      {
        dateIso: '2027-09-18',
        dateDmy: '18/09/2027',
        competition: 'Jupiler Pro League',
        opponent: 'Mechelen',
        venue: 'A' as const,
        result: 'W' as const,
        score: '1-0',
      },
      {
        dateIso: '2027-09-11',
        dateDmy: '11/09/2027',
        competition: 'Jupiler Pro League',
        opponent: 'Antwerp',
        venue: 'H' as const,
        result: 'L' as const,
        score: '0-1',
      },
    ],
    absences: [
      {
        playerUid: 501,
        playerName: 'Hans Playmaker',
        position: 'MC',
        kind: 'injured' as const,
        detail: 'Calf Strain CA: 145',
        expectedReturn: '25/10/2027',
      },
      {
        playerUid: 502,
        playerName: 'Brandon Stopper',
        position: 'DC',
        kind: 'suspended' as const,
        detail: '1m league ban',
        expectedReturn: null,
      },
    ],
    outfieldAttributes: {
      pace: 14.6,
      passing: 14.2,
      defending: 13.8,
      aerial: 13.4,
      physical: 14.1,
      mental: 14.5,
      sampleSize: 10,
    },
    source: 'full_sync' as const,
  };

  // 1. Full Sync emits opponent form, absences, 6-group comparison, run-in metrics, and scrubs CA/PA
  const fullCtx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/10/2027',
    nextFixture: 'vs Club Brugge (A)',
    leagueStandingSub: '5th · 18 pts',
    wageSpend: '£8,660/wk',
    balance: '£250K',
    players: samplePlayers,
    matches: sampleMatches,
    hydratedFmSave: {
      decodedPayload: {
        meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/10/2027' },
        upcomingFixtures,
        leagueStanding: { competitionName: 'Jupiler Pro League', totalTeams: 16, rows: leagueRows },
        nextOpponentScout,
      },
    } as never,
    userQuery: 'Prepare our match prep and rotation for the next opponent and fixture congestion',
  });

  assert.match(fullCtx, /=== MATCH PREP: NEXT OPPONENT SCOUT & 8-MATCH RUN-IN ===/);
  assert.match(fullCtx, /Opponent Last 5 \(Club Brugge\): WDWWL \(10\/15 pts\)/);
  assert.match(fullCtx, /Hans Playmaker \[MC, injured\]/);
  assert.match(fullCtx, /Brandon Stopper \[DC, suspended\]/);
  assert.match(fullCtx, /Outfield 6-Group Comparison/);
  assert.match(fullCtx, /Pace .*Passing .*Defending .*Aerial .*Physical .*Mental/);
  assert.match(fullCtx, /Congested \(<=4d rest\): 6/);
  assert.match(fullCtx, /Avg Opp PPG:/);
  assert.equal(fullCtx.includes('CA: 145'), false, 'Expected raw CA token to be scrubbed');

  // 2. Fast Sync fallback when nextOpponentScout is null
  const fastCtx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/10/2027',
    nextFixture: 'vs Club Brugge (A)',
    leagueStandingSub: '5th · 18 pts',
    wageSpend: '£8,660/wk',
    balance: '£250K',
    players: samplePlayers,
    matches: sampleMatches,
    hydratedFmSave: {
      fastSync: true,
      decodedPayload: {
        meta: {
          clubName: 'KVV Zelzate',
          managerName: 'Bobby Dean',
          gameDateDmy: '15/10/2027',
          fastSync: true,
        },
        upcomingFixtures,
        leagueStanding: { competitionName: 'Jupiler Pro League', totalTeams: 16, rows: leagueRows },
        nextOpponentScout: null,
      },
    } as never,
    userQuery: 'Prepare for the next match',
  });
  assert.match(fastCtx, /Unavailable in Fast Sync mode/);

  // 3. Dense 45-player + 60-shortlist-target save stays <= 15,500 chars and preserves P0 squad, bans, and playbook
  const positions = ['GK', 'DR', 'DC', 'DC', 'DL', 'DM', 'MC', 'MC', 'AMR', 'AML', 'ST'];
  const denseSquad = Array.from({ length: 45 }, (_, i) => ({
    ...samplePlayers[i % samplePlayers.length],
    id: `dense-${i + 1}`,
    uid: 4000 + i,
    name: `Dense Squad Player ${i + 1}`,
    position: positions[i % positions.length],
    teamSlot: i < 25 ? 0 : 1,
  }));
  const denseShortlist = Array.from({ length: 60 }, (_, i) => ({
    uid: 8000 + i,
    name: `Dense Shortlist Target ${i + 1}`,
    age: 20 + (i % 8),
    nationality: 'BEL',
    primaryPosition: positions[(i + 1) % positions.length],
    currentClub: `Club ${i + 1}`,
    isFreeAgent: i % 2 === 0,
    contractExpiryMonths: i % 2 === 0 ? 0 : 10,
    transferValue: i % 2 === 0 ? 0 : 120_000,
    transferValueState: i % 2 === 0 ? ('zero' as const) : ('ok' as const),
    currentWagePw: 500 + i * 10,
    demandedWageEur: 450 + i * 10,
    personality: 'Professional',
    attributes: {
      pace: 13 + (i % 4),
      stamina: 14 + (i % 4),
      jumpingReach: 12,
      passing: 13,
      finishing: 12,
      tackling: 12,
      decisions: 13,
      workRate: 14,
    },
  }));

  const denseCtx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/10/2027',
    nextFixture: 'vs Club Brugge (A)',
    leagueStandingSub: '5th · 18 pts',
    wageSpend: '£48,000/wk',
    balance: '£650K',
    players: denseSquad,
    matches: sampleMatches,
    hydratedFmSave: {
      activeSuspensions: [
        {
          playerUid: 4001,
          playerName: 'Dense Squad Player 2',
          competitionName: 'Jupiler Pro League',
          matchesRemaining: 2,
          scope: 'league',
          reason: 'Red card',
        },
      ],
      decodedPayload: {
        meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/10/2027' },
        upcomingFixtures,
        leagueStanding: { competitionName: 'Jupiler Pro League', totalTeams: 16, rows: leagueRows },
        nextOpponentScout,
        recruitmentTargets: denseShortlist,
      },
    } as never,
    userQuery: 'Prepare our match prep and rotation for the next opponent',
  });

  assert.ok(
    denseCtx.length <= MAX_LIVE_ANALYST_CONTEXT_CHARS,
    `Dense context exceeded budget: ${denseCtx.length} > ${MAX_LIVE_ANALYST_CONTEXT_CHARS}`,
  );
  assert.match(denseCtx, /SQUAD PROFILES & SEASON STATS/);
  assert.match(denseCtx, /ACTIVE SUSPENSIONS/);
  assert.match(denseCtx, /Dense Squad Player 2/);
  assert.match(denseCtx, /PERSONAL PLAYBOOK/);
  assert.match(denseCtx, /MATCH PREP:/);
});

test('R550: buildLiveTacticalAnalystContext formats governance renewals and agent discussions in active EUR/USD save currency with zero £ leaks', () => {
  for (const sym of ['€', '$'] as const) {
    const ctx = buildLiveTacticalAnalystContext({
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      saveDate: '15/09/2027',
      nextFixture: 'vs KAA Gent (A)',
      leagueStandingSub: '3rd',
      wageSpend: `${sym}8.66K/wk`,
      balance: `${sym}500K`,
      players: samplePlayers,
      matches: sampleMatches,
      hydratedFmSave: {
        balanceLabel: `${sym}500K`,
        canonicalBalanceNum: 500_000,
        wageComplianceLabel: `${sym}8.66K/wk (Cap ${sym}10.0K/wk)`,
        financialRunway: {
          status: 'Healthy',
          runwayMonths: 999,
          monthlyBurnRate: -45_000,
        },
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/09/2027' },
        },
      } as never,
      liveGovernance: {
        managerContract: {
          available: true,
          managerName: 'Bobby Dean',
          wagePw: 1200,
          expires: '30/06/2029',
          contractExpiryMonths: 21,
          jobSecurity: 'Stable',
        },
        boardConfidence: { available: false, grade: null, score: null, summary: null },
        supporterConfidence: { available: false, grade: null, score: null, summary: null },
        boardObjectives: [],
        clubPromises: [],
        boardRequests: [],
        captaincy: { captain: null, viceCaptain: null },
        pendingContractRenewals: [
          {
            playerUid: 10,
            playerName: 'Jonas Peeters',
            weeklyWage: 1_850,
            proposedEnd: '30/06/2030',
            playingTime: 'Important Player',
          },
        ],
        agentContractDiscussions: [
          {
            playerUid: 11,
            playerName: 'Bram De Smet',
            weeklyWageMin: 2_000,
            weeklyWageMax: 2_500,
            proposedEnd: '30/06/2029',
            playingTime: 'Regular Starter',
          },
        ],
        activeTransferOffers: [],
        playerPromiseAudits: [],
      } as never,
      userQuery: 'Review our contract renewals, agent talks, and financial runway',
    });

    assert.equal(ctx.includes('£'), false, `Governance context leaked £ for ${sym} save:\n${ctx}`);
    assert.ok(ctx.includes(`net -${sym}45,000/mo`), `Expected -${sym}45,000/mo runway burn`);
    assert.ok(
      ctx.includes(`Pending Contract Renewals: Jonas Peeters (${sym}1,850/wk`),
      `Expected pending renewal in ${sym}:\n${ctx}`,
    );
    assert.ok(
      ctx.includes(`Agent Contract Discussions: Bram De Smet (${sym}2,000/wk–${sym}2,500/wk`),
      `Expected agent discussion in ${sym}:\n${ctx}`,
    );
  }
});

test('R553: shared caPaPrivacy detector/scrubber and diagnoseTacticalAnalystPayload audit both liveAppContext and importedFileContext', async () => {
  const { detectRawCaPaTokens, scrubRawCaPaTokens } = await import('./caPaPrivacy.ts');
  const { diagnoseTacticalAnalystPayload } = await import('./analystPayload.ts');

  const sample =
    'Scout: CA: 155, PA=178, CA 145, PA 175, Current Ability: 138, Potential Ability 180, lowercase ca 145 pa 175 kept';
  const detected = detectRawCaPaTokens(sample);
  assert.deepEqual(detected, [
    'Current Ability: 138',
    'Potential Ability 180',
    'CA: 155',
    'PA=178',
    'CA 145',
    'PA 175',
  ]);
  assert.deepEqual(detectRawCaPaTokens(''), []);

  const scrubbed = scrubRawCaPaTokens(sample);
  for (const token of detected) {
    assert.equal(scrubbed.includes(token), false, `Expected "${token}" to be redacted`);
  }
  assert.ok(scrubbed.includes('lowercase ca 145 pa 175 kept'));

  const report = diagnoseTacticalAnalystPayload(
    {
      clubName: 'KVV Zelzate',
      managerName: 'Boss',
      saveDate: '15 Feb 2027',
      nextFixture: 'vs Anderlecht',
      leagueStandingSub: '#4 · 51 pts',
      wageSpend: '£20,000/wk',
      balance: '£1,200,000',
      players: [],
      matches: [],
      hydratedFmSave: null,
    },
    {
      liveAppContextOverride: 'Live line with Current Ability: 172 and CA 172 PA 180',
      importedFileContext: 'Imported line with Potential Ability 180 and PA=178',
    },
  );

  assert.equal(report.privacyAudit.zeroRawCaPa, false);
  assert.deepEqual(report.privacyAudit.flaggedTokens, [
    'Current Ability: 172',
    'CA 172',
    'PA 180',
    'Potential Ability 180',
    'PA=178',
  ]);
  assert.ok(
    report.warnings.some(
      (w) =>
        w.includes('liveAppContext') && w.includes('Current Ability: 172') && w.includes('CA 172'),
    ),
    `Expected liveAppContext privacy warning, got: ${report.warnings.join(' | ')}`,
  );
  assert.ok(
    report.warnings.some(
      (w) =>
        w.includes('importedFileContext') &&
        w.includes('Potential Ability 180') &&
        w.includes('PA=178'),
    ),
    `Expected importedFileContext privacy warning, got: ${report.warnings.join(' | ')}`,
  );
});

test('R553: buildLiveTacticalAnalystContext isolates Demo Mode playbooks in empty-save and loaded-save states and honours storage: null / undefined', async () => {
  const { createMemoryStorage } = await import('./browserStorage.ts');
  const {
    getActivePlaybook,
    PERSONAL_PLAYBOOK_STORAGE_KEY,
    readPersonalPlaybookStore,
    writePersonalPlaybookStore,
  } = await import('./personalPlaybook.ts');
  const defaultPlaybookName = getActivePlaybook(readPersonalPlaybookStore(null)).name;

  const realLocalStorage = createMemoryStorage();
  const demoStorage = createMemoryStorage();

  const realPlaybook = {
    id: 'real-secret-pb',
    name: 'Real User Secret Playbook',
    subtitle: 'Private real-user tactical plan',
    source: 'custom' as const,
    preferredShape: '4-3-3 DM Wide',
    playingStyle: 'High press',
    clubAims: 'Promotion',
    recruitmentPhilosophy: 'Sign under-23 full-backs',
    nonNegotiables: ['Never reveal real playbook in Demo Mode'],
    rules: [],
    updatedAt: '2027-02-10T00:00:00.000Z',
  };
  const demoPlaybook = {
    id: 'demo-isolated-pb',
    name: 'Demo Mode Isolated Playbook',
    subtitle: 'Safe demo tactical plan',
    source: 'custom' as const,
    preferredShape: '4-2-3-1 DM AM Wide',
    playingStyle: 'Balanced press',
    clubAims: 'Top half',
    recruitmentPhilosophy: 'Demo youth pipeline',
    nonNegotiables: ['Demo Mode press trap'],
    rules: [],
    updatedAt: '2027-02-12T00:00:00.000Z',
  };

  writePersonalPlaybookStore(
    { activePlaybookId: realPlaybook.id, customPlaybooks: [realPlaybook] },
    realLocalStorage,
  );
  writePersonalPlaybookStore(
    { activePlaybookId: demoPlaybook.id, customPlaybooks: [demoPlaybook] },
    demoStorage,
  );

  const originalWindow = (globalThis as Record<string, unknown>).window;
  const originalLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  try {
    (globalThis as Record<string, unknown>).window = { localStorage: realLocalStorage };
    (globalThis as Record<string, unknown>).localStorage = realLocalStorage;
    assert.ok(realLocalStorage.getItem(PERSONAL_PLAYBOOK_STORAGE_KEY));

    const emptyBase = {
      clubName: '--',
      managerName: '--',
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      players: [],
      matches: [],
      hydratedFmSave: null,
    };

    // 1. Empty-save Demo Mode -> reads demoStorage, excludes realLocalStorage
    const emptyDemoCtx = buildLiveTacticalAnalystContext({ ...emptyBase, storage: demoStorage });
    assert.ok(emptyDemoCtx.includes('Demo Mode Isolated Playbook'));
    assert.equal(emptyDemoCtx.includes('Real User Secret Playbook'), false);

    // 2. Empty-save storage: null -> falls back to built-in default, never reads global localStorage
    const emptyNullCtx = buildLiveTacticalAnalystContext({ ...emptyBase, storage: null });
    assert.equal(emptyNullCtx.includes('Real User Secret Playbook'), false);
    assert.equal(emptyNullCtx.includes('Demo Mode Isolated Playbook'), false);
    assert.ok(emptyNullCtx.includes(defaultPlaybookName));

    // 3. Empty-save storage: undefined -> continues reading global localStorage
    const emptyDefaultCtx = buildLiveTacticalAnalystContext(emptyBase);
    assert.ok(emptyDefaultCtx.includes('Real User Secret Playbook'));

    // 4. Loaded-save Demo Mode -> reads demoStorage, excludes realLocalStorage
    const loadedBase = {
      clubName: 'FC Northbridge',
      managerName: 'Demo Boss',
      saveDate: '15 Feb 2027',
      nextFixture: 'vs Rival FC',
      leagueStandingSub: '#2 · 45 pts',
      wageSpend: '£25,000/wk',
      balance: '£2,000,000',
      hydratedFmSave: null,
      players: [
        {
          id: 'p-1',
          number: 9,
          name: 'Alex Striker',
          position: 'ST',
          apps: '20',
          minutes: 1800,
          rating: 7.4,
          goals: 14,
          xG: 11.2,
          xGPer90: 0.56,
          assists: 4,
          xA: 3.1,
          xAPer90: 0.16,
          drbPer90: 1.8,
          prPassesPer90: 2.1,
          hdrPct: 58,
          intPer90: 0.6,
          tckPct: 65,
          personality: 'Professional',
          age: 23,
          ability: 4.0,
          potential: 4.5,
          expires: '2029-06-30',
          nation: 'ENG',
          wagePw: 2500,
          status: 'Starter' as const,
          attributes: {
            pace: 15,
            acceleration: 15,
            stamina: 14,
            jumpingReach: 13,
            determination: 15,
            passing: 12,
            finishing: 15,
            tackling: 8,
            firstTouch: 14,
            decisions: 14,
            workRate: 14,
            offTheBall: 15,
          },
          ipRole: 'Channel Forward',
          oopRole: 'Centre Forward',
          notes: '',
        },
      ],
      matches: [],
    };

    const loadedDemoCtx = buildLiveTacticalAnalystContext({ ...loadedBase, storage: demoStorage });
    assert.ok(loadedDemoCtx.includes('Demo Mode Isolated Playbook'));
    assert.equal(loadedDemoCtx.includes('Real User Secret Playbook'), false);

    // 5. Loaded-save storage: null -> built-in default, never global localStorage
    const loadedNullCtx = buildLiveTacticalAnalystContext({ ...loadedBase, storage: null });
    assert.equal(loadedNullCtx.includes('Real User Secret Playbook'), false);
    assert.equal(loadedNullCtx.includes('Demo Mode Isolated Playbook'), false);
    assert.ok(loadedNullCtx.includes(defaultPlaybookName));

    // 6. Loaded-save storage: undefined -> reads global localStorage
    const loadedDefaultCtx = buildLiveTacticalAnalystContext(loadedBase);
    assert.ok(loadedDefaultCtx.includes('Real User Secret Playbook'));
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
    if (originalLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
    }
  }
});

test('R588: assemblePriorityBudgetedContext exercises all six compaction steps and final [Context trimmed] fallback', () => {
  const cases: ReadonlyArray<{
    name: string;
    maxChars: number;
    blocks: PriorityContextBlock[];
    verify: (out: string) => void;
  }> = [
    {
      name: 'Step 1a: P3 renderToFit fits dynamically when avail > 180',
      maxChars: 260,
      blocks: [
        { id: 'p0', tier: 'P0', fullText: 'P0-CORE-BLOCK' },
        {
          id: 'p3-fit',
          tier: 'P3',
          fullText: 'X'.repeat(400),
          renderToFit: (avail) => `FITTED-P3(${avail})`,
        },
      ],
      verify: (out) => {
        assert.ok(out.includes('P0-CORE-BLOCK'));
        assert.match(out, /FITTED-P3\(\d+\)/);
        assert.ok(out.length <= 260);
      },
    },
    {
      name: 'Step 1b: P3 renderToFit returning empty string drops P3 block',
      maxChars: 260,
      blocks: [
        { id: 'p0', tier: 'P0', fullText: 'P0-CORE-BLOCK' },
        {
          id: 'p3-empty',
          tier: 'P3',
          fullText: 'X'.repeat(400),
          renderToFit: () => '',
        },
      ],
      verify: (out) => {
        assert.equal(out, 'P0-CORE-BLOCK');
      },
    },
    {
      name: 'Step 1c: P3 compactText used when avail <= 180 and compact fits',
      maxChars: 120,
      blocks: [
        { id: 'p0', tier: 'P0', fullText: 'P0-CORE-BLOCK' },
        {
          id: 'p3-compact',
          tier: 'P3',
          fullText: 'P3-FULL-' + 'A'.repeat(180),
          compactText: 'P3-COMPACT',
        },
      ],
      verify: (out) => {
        assert.ok(out.includes('P0-CORE-BLOCK'));
        assert.ok(out.includes('P3-COMPACT'));
        assert.ok(!out.includes('P3-FULL-'));
      },
    },
    {
      name: 'Step 1d + Step 2: P3 dropped, P2 compacted when compact fits',
      maxChars: 90,
      blocks: [
        { id: 'p0', tier: 'P0', fullText: 'P0-CORE-BLOCK' },
        {
          id: 'p2-item',
          tier: 'P2',
          fullText: 'P2-FULL-' + 'B'.repeat(120),
          compactText: 'P2-COMPACT',
        },
        {
          id: 'p3-drop',
          tier: 'P3',
          fullText: 'P3-FULL-' + 'C'.repeat(120),
          compactText: 'P3-TOO-LONG-' + 'D'.repeat(100),
        },
      ],
      verify: (out) => {
        assert.ok(out.includes('P0-CORE-BLOCK'));
        assert.ok(out.includes('P2-COMPACT'));
        assert.ok(!out.includes('P3-'));
      },
    },
    {
      name: 'Step 2b + Step 3: P2 dropped and P1 compacted',
      maxChars: 80,
      blocks: [
        { id: 'p0', tier: 'P0', fullText: 'P0-CORE-BLOCK' },
        {
          id: 'p1-item',
          tier: 'P1',
          fullText: 'P1-FULL-' + 'E'.repeat(100),
          compactText: 'P1-COMPACT',
        },
        {
          id: 'p2-drop',
          tier: 'P2',
          fullText: 'P2-FULL-' + 'F'.repeat(100),
        },
      ],
      verify: (out) => {
        assert.ok(out.includes('P0-CORE-BLOCK'));
        assert.ok(out.includes('P1-COMPACT'));
        assert.ok(!out.includes('P2-'));
      },
    },
    {
      name: 'Step 5 + Step 6: P0 renderToFit dynamically resizes before dropping P1 blocks (R831)',
      maxChars: 70,
      blocks: [
        { id: 'p0-static', tier: 'P0', fullText: 'P0-STATIC' },
        {
          id: 'p0-dyn',
          tier: 'P0',
          fullText: 'P0-DYN-' + 'G'.repeat(120),
          renderToFit: (avail) => `P0-FIT(${avail})`,
        },
        { id: 'p1-keep', tier: 'P1', fullText: 'P1-KEEP' },
      ],
      verify: (out) => {
        assert.ok(out.includes('P0-STATIC'));
        assert.match(out, /P0-FIT\(\d+\)/);
        assert.ok(out.includes('P1-KEEP'));
        assert.ok(out.length <= 70);
      },
    },
    {
      name: 'Step 6 fallback: P1 drops if still over budget after P0 renderToFit hits floor (R831)',
      maxChars: 35,
      blocks: [
        { id: 'p0-static', tier: 'P0', fullText: 'P0-STATIC' },
        {
          id: 'p0-dyn',
          tier: 'P0',
          fullText: 'P0-DYN-' + 'G'.repeat(60),
          renderToFit: () => 'P0-MIN-FLOOR-LINE',
        },
        { id: 'p1-drop', tier: 'P1', fullText: 'P1-DROP-WHEN-OVER' },
      ],
      verify: (out) => {
        assert.ok(out.includes('P0-STATIC'));
        assert.ok(out.includes('P0-MIN-FLOOR-LINE'));
        assert.ok(!out.includes('P1-DROP-WHEN-OVER'));
        assert.ok(out.length <= 35);
      },
    },
    {
      name: 'Step 5: P0 compactText applied when still over budget after Step 4',
      maxChars: 65,
      blocks: [
        {
          id: 'p0-comp',
          tier: 'P0',
          fullText: 'P0-VERBOSE-' + 'H'.repeat(90),
          compactText: 'P0-SHORT',
        },
        { id: 'p1-keep', tier: 'P1', fullText: 'P1-KEEP' },
      ],
      verify: (out) => {
        assert.ok(out.includes('P0-SHORT'));
        assert.ok(out.includes('P1-KEEP'));
        assert.ok(!out.includes('P0-VERBOSE-'));
      },
    },
    {
      name: 'Step 6: Last-resort P1 drop when dense P0 still exceeds budget',
      maxChars: 55,
      blocks: [
        { id: 'p0-dense', tier: 'P0', fullText: 'P0-DENSE-' + 'J'.repeat(35) },
        { id: 'p1-drop', tier: 'P1', fullText: 'P1-DROP-' + 'K'.repeat(30) },
      ],
      verify: (out) => {
        assert.ok(out.includes('P0-DENSE-'));
        assert.ok(!out.includes('P1-DROP-'));
        assert.ok(out.length <= 55);
      },
    },
    {
      name: 'Final trim fallback: appends [Context trimmed] when stripped P0 still exceeds maxChars',
      maxChars: 45,
      blocks: [{ id: 'p0-huge', tier: 'P0', fullText: 'P0-HUGE-' + 'Z'.repeat(200) }],
      verify: (out) => {
        assert.ok(out.endsWith('\n[Context trimmed]'));
        assert.ok(out.length <= 45);
      },
    },
  ];

  for (const tc of cases) {
    const result = assemblePriorityBudgetedContext(tc.blocks, tc.maxChars);
    tc.verify(result);
  }
});

test('R588: formats sponsorship edge cases and verified open manager vacancies with rep deltas and budgets', () => {
  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    players: [],
    matches: [],
    hydratedFmSave: {
      decodedPayload: {
        meta: { clubReputation: 3200 },
        sponsorships: [
          {
            club_name: 'KVV Zelzate',
            annual_value: 150000,
            end: '2030-06-30',
            dates_reordered: true,
          },
          {
            club_name: 'KVV Zelzate',
            annual_value: 50000,
            end: '',
            dates_reordered: false,
          },
        ],
        jobVacancies: [
          {
            club_name: 'RSC Anderlecht',
            verified_open_manager: true,
            club_reputation: 6500,
            transfer_budget: 12_500_000,
          },
          {
            club_name: 'KSC Lokeren',
            role_code: 16,
            team_slot: 0,
            club_reputation: 2800,
          },
          {
            club_name: 'Mystery FC',
            verified_open_manager: true,
          },
        ],
      },
    } as never,
  });

  assert.ok(ctx.includes('£150K/yr (to 2030-06-30) (dates reordered)'));
  assert.ok(ctx.includes('£50K/yr'));
  assert.ok(ctx.includes('Open Manager Jobs: 3 verified'));
  assert.ok(ctx.includes('RSC Anderlecht Rep 6500 (+3300) Bud £12.50M'));
  assert.ok(ctx.includes('KSC Lokeren Rep 2800 (-400)'));
  assert.ok(ctx.includes('Mystery FC'));
});

test('R588: handles non-zero saved tactic slot index fallbacks without leaking slot 0 tactic', () => {
  const slot0Fallback = {
    tacticName: 'Slot 1 Fallback Tactic',
    inPossessionFormation: '4-3-3 DM Wide',
    outOfPossessionFormation: '4-5-1',
    mentality: 'Positive',
    styleName: 'Gegenpress',
    tacticalEffectivenessScore: 82,
    teamInstructions: { inPossession: [], inTransition: [], outOfPossession: [] },
    starters: [],
    substitutes: [],
    tacticalEffectivenessNotes: [],
  };

  // 1. selectedSavedTacticIndex: 1 with unbuildable slot 2 must NOT fall back to slot 0 lastMatchTactic
  const slot2NoFallbackCtx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    players: samplePlayers,
    matches: [],
    selectedSavedTacticIndex: 1,
    hydratedFmSave: {
      lastMatchTactic: slot0Fallback,
      decodedPayload: {
        tactics: [{ name: 'Tactic 1' }, { name: 'Tactic 2' }],
      },
    } as never,
  });
  assert.equal(slot2NoFallbackCtx.includes('Slot 1 Fallback Tactic'), false);

  // 2. selectedSavedTacticIndex: 0 with unbuildable slot 1 DOES fall back to hydratedFmSave.lastMatchTactic and prints [Slot 1/2]
  const slot1FallbackCtx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    players: samplePlayers,
    matches: [],
    selectedSavedTacticIndex: 0,
    hydratedFmSave: {
      lastMatchTactic: slot0Fallback,
      decodedPayload: {
        tactics: [{ name: 'Tactic 1' }, { name: 'Tactic 2' }],
      },
    } as never,
  });
  assert.ok(
    slot1FallbackCtx.includes('[Slot 1/2]') &&
      (slot1FallbackCtx.includes('Slot 1 Fallback Tactic') ||
        slot1FallbackCtx.includes('Tactic 1')),
  );
});

test('R588: formats War Room XI for non-4-3-3 shape, rotated B-team compact lines, and decoded-save staff with secondaryJob/jobRatings/scoutingKnowledge', () => {
  const positions = ['GK', 'DR', 'DC', 'DC', 'DL', 'DM', 'DM', 'AMR', 'AMC', 'AML', 'ST'];
  const full22: PlayerRecord[] = [0, 1].flatMap((tier) =>
    positions.map((pos, idx) => ({
      ...samplePlayers[1],
      id: `p-${tier}-${idx}`,
      number: tier * 20 + idx + 1,
      name: `${tier === 0 ? 'First' : 'Backup'} ${pos} ${idx}`,
      position: pos,
      positionRatings: { [pos]: tier === 0 ? 20 : 16 },
      condition: tier === 0 && idx === 0 ? undefined : 95,
      ability: tier === 0 ? 4.0 : 3.0,
      potential: 4.0,
    })),
  );

  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs KAA Gent (H)',
    leagueStandingSub: '2nd',
    wageSpend: '£12K/wk',
    balance: '£250K',
    players: full22,
    matches: sampleMatches,
    activeShape: '4-2-3-1 DM AM Wide',
    staff: [],
    hydratedFmSave: {
      decodedPayload: {
        staff: [
          {
            uid: 801,
            name: 'Pieter Scout',
            role: 'Chief Scout',
            age: 44,
            nation: 'BEL',
            wagePw: 650,
            expires: '30/11/2027',
            secondaryJob: 'Recruitment Analyst',
            jobRatings: { scout: 19, analyst: 15 },
            scoutingKnowledge: [
              { nation: 'Belgium', knowledgePct: 100 },
              { nation: 'Netherlands', knowledgePct: 80 },
            ],
          },
          {
            uid: 802,
            name: '',
            role: '',
            age: null,
            nation: null,
            wagePw: null,
            expires: null,
            secondaryJob: null,
            jobRatings: null,
            scoutingKnowledge: null,
          },
        ],
      },
    } as never,
  });

  // Non-4-3-3 War Room XI header, CB Lock, and condition fallback C?%
  assert.ok(ctx.includes('=== WAR ROOM COMPUTED 4-2-3-1 DM AM Wide STARTING XI ==='));
  assert.match(ctx, /CB Lock: First DC [23] \+ First DC [23]/);
  assert.ok(ctx.includes('C?%'));

  // 100%-Fit Best XI + Rotated B-Team compact line
  assert.ok(ctx.includes('=== 100%-FIT FULL-STRENGTH BEST XI (4-2-3-1 DM AM Wide) ==='));
  assert.ok(ctx.includes('B-Team:'));
  assert.ok(ctx.includes('Backup ST 10'));

  // Decoded-save staff mapping with secondaryJob, jobRatings, and scoutingKnowledge
  assert.ok(ctx.includes('Pieter Scout:Recruitment Analyst'));
  assert.ok(ctx.includes('Pieter Scout ('));
  assert.ok(ctx.includes(PREFERRED_JOB_AFFINITY_CAPTION));
});

test('R588: covers customSlots, pitchBuilderOverride, mobile compaction, journey report, governance, rival benchmarks, and squad flags', () => {
  const largeSquad: PlayerRecord[] = Array.from({ length: 30 }, (_, idx) => ({
    ...samplePlayers[1],
    id: `p-big-${idx}`,
    uid: 9000 + idx,
    number: idx + 1,
    name:
      idx === 0
        ? 'Trial Star'
        : idx === 1
          ? 'HGC Ace'
          : idx === 2
            ? 'HGN Ace'
            : `Squad Player ${idx}`,
    position: idx === 0 ? 'GK' : idx % 3 === 0 ? 'DC' : idx % 3 === 1 ? 'MC' : 'ST',
    positionRatings: {
      [idx === 0 ? 'GK' : idx % 3 === 0 ? 'DC' : idx % 3 === 1 ? 'MC' : 'ST']: 18,
    },
    onTrial: idx === 0,
    homeGrownClub: idx === 1,
    homeGrownNation: idx === 2,
    activeSuspensions:
      idx === 1
        ? [
            {
              playerUid: 9001,
              playerName: 'HGC Ace',
              competitionName: '1e Nationale VV',
              scope: 'league',
              reason: 'Red Card',
              matchesRemaining: 1,
            },
          ]
        : idx === 2
          ? [
              {
                playerUid: 9002,
                playerName: 'HGN Ace',
                competitionName: 'Croky Cup',
                scope: 'cup',
                reason: 'Yellow Cards',
                matchesRemaining: 1,
              },
            ]
          : undefined,
  }));

  const denseCtx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs KAA Gent (H)',
    leagueStandingSub: '2nd',
    wageSpend: '£12K/wk',
    balance: '£250K',
    players: largeSquad,
    matches: sampleMatches,
    userQuery: 'Evaluate Squad Player 28 and our tactics',
    customSlots: [
      { slotId: 'ST', playerId: 'p-big-2', ipRole: 'Poacher', oopRole: 'Pressing Forward' },
      { slotId: 'DM', playerId: 'missing-id', ipRole: 'Anchor', oopRole: 'Holding DM' },
    ],
    liveGovernance: {
      managerContract: {
        available: true,
        managerName: 'Bobby Dean',
        expires: '2029-06-30',
        contractExpiryMonths: 21,
        wagePw: 1200,
        jobSecurity: 'Secure',
      },
      boardConfidence: { available: true, grade: 'B+', summary: 'Pleased with league form' },
      supporterConfidence: {
        available: true,
        grade: 'A-',
        summary: 'Thrilled with attacking play',
      },
      boardObjectives: [
        {
          title: '1e Nationale VV',
          target: 'Top Half',
          importance: 'Required',
          status: 'On Track',
        },
      ],
      clubPromises: [
        {
          subject: 'Sign Depth',
          targetName: 'Right-Back',
          role: 'Full-Back',
          position: 'DR',
          dueDate: '2028-01-31',
          status: 'Active',
        },
        { subject: 'Improve Training', role: 'Coach' },
        { subject: 'Promote Youth', position: 'MC' },
      ],
      playerPromiseAudits: [
        {
          playerName: 'HGC Ace',
          promisedPlayingTime: 'Important Player',
          actualMinutesSharePct: 35,
          minutesPlayed: 315,
          status: 'at_risk',
        },
        {
          playerName: 'HGN Ace',
          promisedPlayingTime: 'Regular Starter',
          actualMinutesSharePct: 80,
          minutesPlayed: 720,
          status: 'on_track',
        },
      ],
    } as never,
    liveLastMatchTactic: {
      tacticName: '4-3-3 Gegenpress',
      inPossessionFormation: '4-3-3 DM Wide',
      outOfPossessionFormation: '4-5-1',
      mentality: 'Positive',
      styleName: 'Gegenpress',
      tacticalEffectivenessScore: 84,
      opponent: 'Royal Knokke FC',
      matchDate: '15/09/2027',
      result: 'W',
      score: '2-1',
      teamInstructions: {
        inPossession: ['Shorter Passing'],
        inTransition: ['Counter-Press'],
        outOfPossession: ['High Press'],
      },
      starters: [
        {
          position: 'ST',
          playerName: 'HGC Ace',
          inPossessionRole: 'Channel Forward',
          outOfPossessionRole: 'Centre Forward',
          ipRoleSource: 'confirmed',
          oopRoleSource: 'inferred',
          inPossessionInstructions: ['Roam From Position'],
          outOfPossessionInstructions: ['Tackle Harder'],
        },
        {
          position: 'MC',
          playerName: '',
          inPossessionRole: '',
          outOfPossessionRole: '',
          inPossessionInstructions: [],
          outOfPossessionInstructions: [],
        },
      ],
      substitutes: [
        { playerName: 'HGN Ace', position: 'MC', lastMatchRating: 7.4 },
        { playerName: 'Sub Two', position: '' },
      ],
      tacticalEffectivenessNotes: ['Compact rest defence maintained'],
    } as never,
    latestJourneyReport: {
      fromDate: '01/09/2027',
      toDate: '15/09/2027',
      fromSeason: '2026/27',
      toSeason: '2027/28',
      sameSeason: false,
      timeline: [{}, {}],
      baseDiff: {
        kpiDeltas: {
          toClubWagePayrollWeekly: 12000,
          toWageMissingCount: 2,
          toSquadCount: 30,
          squadCountDelta: 3,
          toAvgAbility: 3.5,
          avgAbilityDelta: 0.2,
          toTotalWagePw: 11500,
          totalWageDeltaPw: 500,
          fromBalance: '£200K',
          toBalance: '£250K',
        },
      },
      improved: [{ title: 'League Points', deltaLabel: '+6 pts' }, { title: 'xG Differential' }],
      worsened: [
        { title: 'Squad Fatigue', deltaLabel: '-4% avg' },
        { title: 'Disciplinary Cards' },
      ],
      thingsToNote: [{ title: 'Right-Back Depth', detail: 'Needs rotation next week' }],
      playerStatDeltas: [
        { name: 'HGC Ace', goalsDelta: 2, assistsDelta: 1, minutesDelta: 180, ratingTo: 7.45 },
        { name: 'HGN Ace', goalsDelta: -1, assistsDelta: 0, minutesDelta: -30, ratingTo: null },
      ],
    } as never,
    hydratedFmSave: {
      competitionRules: {
        competitionName: '',
        maxSquadSize: 25,
        minHomeGrownNation: 6,
      },
      divisionBenchmarks: {
        competitionName: '1e Nationale VV',
        clubCount: 16,
        avgReputation: 3000,
        avgWeeklyWageBill: 15000,
        topRivals: [
          { clubName: 'KAA Gent B', reputation: 4500, weeklyWageBill: 25000, avgAge: 21.4 },
        ],
      },
      decodedPayload: {
        upcomingFixtures: [
          {
            dateIso: '2027-09-18',
            dateDmy: '18/09/2027',
            competition: '1e Nationale VV',
            opponent: 'KAA Gent',
            venue: 'H',
          },
        ],
      },
    } as never,
  });

  assert.ok(denseCtx.includes('HGC Ace'));
  assert.ok(denseCtx.includes('[BANNED]'));
  assert.ok(denseCtx.includes('[CUP-BAN]'));
  assert.ok(denseCtx.includes('|HGC'));
  assert.ok(denseCtx.includes('|HGN'));
  assert.ok(denseCtx.includes('Squad Player 28'));
  assert.ok(denseCtx.includes('LAST GAME / ACTIVE SAVE TACTIC BLUEPRINT (4-3-3 Gegenpress)'));
  assert.ok(denseCtx.includes('SAVE-TO-SAVE JOURNEY REPORT'));
  assert.ok(denseCtx.length <= MAX_LIVE_ANALYST_CONTEXT_CHARS);

  // Pitch builder override (analyst-only)
  const overrideCtx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    players: samplePlayers,
    matches: [],
    hydratedFmSave: null,
    activeLineupOverride: {
      shape: '4-3-3 DM Wide',
      applyToAnalystOnly: true,
      slots: [
        {
          slotId: 'ST',
          playerName: 'Nathan Karinda',
          ipRole: 'Channel Forward',
          oopRole: 'Centre Forward',
          condition: undefined,
        },
      ],
    } as never,
  });
  assert.ok(
    overrideCtx.includes('ACTIVE PITCH BUILDER LINEUP OVERRIDE (4-3-3 DM Wide · Analyst-Only)'),
  );
  assert.ok(overrideCtx.includes('C?%'));
});

test('R588: covers buildConversationTranscript, incrementPlayerApps, and applyAnalystPlayerUpdates edge cases', () => {
  // incrementPlayerApps
  assert.equal(incrementPlayerApps('5'), '6');
  assert.equal(incrementPlayerApps('5 (2)'), '6 (2)');
  assert.equal(incrementPlayerApps(''), '1');

  // buildConversationTranscript with minimal turns
  const transcript = buildConversationTranscript([
    { id: 'u1', role: 'user', userText: 'Check tactics' },
    { id: 'a1', role: 'assistant', analysisMarkdown: 'Looks solid.' },
  ]);
  assert.equal(transcript.length, 2);
  assert.equal(transcript[0].text, 'Check tactics');
  assert.equal(transcript[1].text, 'Looks solid.');

  // applyAnalystPlayerUpdates edge cases
  const emptyRes = applyAnalystPlayerUpdates(samplePlayers, []);
  assert.deepEqual(emptyRes.matchedNames, []);
  assert.equal(emptyRes.updatedPlayers.length, samplePlayers.length);

  const noPlayersRes = applyAnalystPlayerUpdates(
    [],
    [{ name: 'Karinda', goalsAdded: 1, notes: '' }],
  );
  assert.deepEqual(noPlayersRes.matchedNames, []);

  const updated = applyAnalystPlayerUpdates(samplePlayers, [
    {
      name: 'Nathan Karinda',
      goalsAdded: 2,
      assistsAdded: 1,
      minutesAdded: 90,
      rating: 8.2,
      status: 'Starter',
      ipRole: 'Winger (W)',
      oopRole: 'Tracking Winger (TW)',
      notes: 'Brace off the right',
    },
    {
      name: 'Unknown Player',
      goalsAdded: 1,
      notes: '',
    },
  ]);
  assert.deepEqual(updated.matchedNames, ['Nathan Karinda']);
  const karinda = updated.updatedPlayers.find((p) => p.name === 'Nathan Karinda')!;
  assert.equal(karinda.goals, 5);
  assert.equal(karinda.assists, 3);
  assert.equal(karinda.apps, '6');
});

test('R606: scrubRawCaPaTokens covers all canonical formats without over-redacting Pa=14/ca=12 and diagnoseTacticalAnalystPayload audits history turns', async () => {
  const { scrubRawCaPaTokens } = await import('./caPaPrivacy.ts');
  const { diagnoseTacticalAnalystPayload } = await import('./analystPayload.ts');

  for (const rawToken of [
    'PA -8.5',
    'PA: -9',
    'Potential Ability: -10',
    '-8.5 PA',
    '145 CA',
    '175 PA',
    '145 Current Ability',
    'CA of 138',
    'PA is 165',
    'CA at 130',
    'CA145/PA175',
    'CA (145)',
    '| CA | 145 |',
  ]) {
    const scrubbed = scrubRawCaPaTokens(`Scout note: ${rawToken} noted.`);
    assert.equal(
      scrubbed.includes(rawToken),
      false,
      `Expected scrubRawCaPaTokens to redact "${rawToken}", got: "${scrubbed}"`,
    );
    assert.ok(scrubbed.includes('[redacted]'));
  }

  for (const cleanShorthand of [
    'Shortlist target (MC, Pa=14, Sta=15)',
    'Metric key ca=12 in CSV header',
    'Normal lowercase ca 145 prose stays intact',
  ]) {
    assert.equal(
      scrubRawCaPaTokens(cleanShorthand),
      cleanShorthand,
      `Expected scrubRawCaPaTokens not to over-redact "${cleanShorthand}"`,
    );
  }

  const report = diagnoseTacticalAnalystPayload(
    {
      clubName: 'KVV Zelzate',
      managerName: 'Boss',
      saveDate: '15 Feb 2027',
      nextFixture: 'vs Anderlecht',
      leagueStandingSub: '#4 · 51 pts',
      wageSpend: '£20,000/wk',
      balance: '£1,200,000',
      players: [],
      matches: [],
      hydratedFmSave: null,
    },
    {
      liveAppContextOverride: 'Clean live context without raw ability values.',
      history: [
        { role: 'user', text: 'Earlier scout note had PA -8.5 and CA145/PA175.' },
        { role: 'assistant', text: 'Tracked | CA | 145 | earlier.' },
      ],
    },
  );

  assert.equal(report.privacyAudit.zeroRawCaPa, false);
  assert.ok(report.privacyAudit.flaggedTokens.includes('PA -8.5'));
  assert.ok(report.privacyAudit.flaggedTokens.includes('CA145/PA175'));
  assert.ok(report.privacyAudit.flaggedTokens.includes('| CA | 145 |'));
  assert.ok(
    report.warnings.some((w) => w.includes('detected in history') && w.includes('PA -8.5')),
    `Expected history privacy warning, got: ${report.warnings.join(' | ')}`,
  );
});

test('R607: excludes trialists before 11-player XI threshold, suppresses all-1 PosFam, and preserves decoded.staff attributes via hydrateStaff', () => {
  const makePlayer = (overrides: Partial<PlayerRecord>): PlayerRecord => ({
    ...samplePlayers[0],
    ...overrides,
  });

  // 1. formatCompactPositionRatings returns "" when every rating is <= 1
  const allOneStriker = makePlayer({
    id: 'all-one-st',
    name: 'All One Striker',
    position: 'ST',
    positionRatings: { GK: 1, DL: 1, DC: 1, DR: 1, MC: 1, ST: 1 },
  });
  assert.equal(formatCompactPositionRatings(allOneStriker), '');

  // 2. 10 active first-team players + 2 teamSlot=0 trialists + 1 eligible U21 striker => full 11-player XI
  const tenFirstTeamPositions = ['GK', 'DR', 'DC', 'DC', 'DL', 'DM', 'MC', 'MC', 'AMR', 'AML'];
  const squadWithTrialists: PlayerRecord[] = [
    ...tenFirstTeamPositions.map((pos, idx) =>
      makePlayer({
        id: `ft-${idx}`,
        uid: 9001 + idx,
        name: `FT Player ${idx + 1}`,
        position: pos,
        positionRatings: { [pos]: 20 },
        teamSlot: 0,
        onTrial: false,
      }),
    ),
    makePlayer({
      id: 'trial-a',
      uid: 9051,
      name: 'Trialist Alpha',
      position: 'ST',
      positionRatings: { ST: 20 },
      teamSlot: 0,
      onTrial: true,
    }),
    makePlayer({
      id: 'trial-b',
      uid: 9052,
      name: 'Trialist Beta',
      position: 'MC',
      positionRatings: { MC: 20 },
      teamSlot: 0,
      onTrial: true,
    }),
    makePlayer({
      id: 'u21-st',
      uid: 9061,
      name: 'U21 Cover Striker',
      position: 'ST',
      positionRatings: { ST: 20 },
      teamSlot: 1,
      onTrial: false,
    }),
  ];

  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Boss',
    saveDate: '15 Feb 2027',
    nextFixture: 'vs Anderlecht',
    leagueStandingSub: '#4 · 51 pts',
    wageSpend: '£20,000/wk',
    balance: '£1,200,000',
    players: squadWithTrialists,
    matches: [],
    staff: [],
    activeShape: '4-3-3 DM Wide',
    hydratedFmSave: {
      decodedPayload: {
        meta: {
          clubName: 'KVV Zelzate',
          managerName: 'Boss',
          gameDate: '15 Feb 2027',
        },
        staff: [
          {
            uid: 5001,
            name: 'Koen Coach',
            role: 'Assistant Manager',
            age: 41,
            nation: 'Belgium',
            wagePw: 650,
            expires: '30/06/2029',
            attributes: {
              attacking: 16,
              defending: 15,
              fitness: 14,
              goalkeeping: 10,
              mental: 15,
              possession: 15,
              set_pieces: 14,
              tactical: 16,
              technical: 15,
              working_with_youngsters: 15,
              adaptability: 14,
              authority: 14,
              determination: 15,
              judging_player_ability: 15,
              judging_player_potential: 15,
              judging_staff_ability: 14,
              man_management: 16,
              motivating: 16,
              negotiating: 12,
              physiotherapy: 10,
              sports_science: 10,
              tactical_knowledge: 16,
              analysing_data: 14,
            },
          },
        ],
      },
    } as never,
  });

  const ctxLines = ctx.split('\n');
  const xiHeaderIdx = ctxLines.findIndex((line) =>
    line.includes('WAR ROOM COMPUTED DUAL-PHASE 4-3-3 STARTING XI'),
  );
  assert.ok(xiHeaderIdx >= 0, 'Expected War Room XI section in context');
  const xiLine = ctxLines[xiHeaderIdx + 2] ?? '';
  assert.equal(xiLine.split(' | ').length, 11, `Expected 11 filled XI slots, got: ${xiLine}`);
  assert.ok(xiLine.includes('U21 Cover Striker'), `Expected U21 cover striker in XI: ${xiLine}`);
  assert.equal(xiLine.includes('Trialist Alpha'), false);
  assert.equal(xiLine.includes('Trialist Beta'), false);
  assert.ok(ctx.includes('Department Ratings (shared with Staff tab):'));
  assert.ok(ctx.includes('Department Leads:'));
  assert.ok(ctx.includes('Koen Coach'));
});

test('R661: scrubRawCaPaTokens and detectRawCaPaTokens preserve decimal star ratings and percentages while redacting markdown, JSON, slash, and range leaks', async () => {
  const { detectRawCaPaTokens, scrubRawCaPaTokens } = await import('./caPaPrivacy.ts');

  for (const safeSample of [
    'Current Ability: 3.5★ and Potential Ability: 4.5★',
    'Passing accuracy PA 85% across 90 minutes',
    'Current Ability: 4 stars in this division',
    'Shortlist target (MC, Pa=14, Sta=15, ca=12)',
  ]) {
    assert.equal(
      scrubRawCaPaTokens(safeSample),
      safeSample,
      `Expected scrubRawCaPaTokens to preserve "${safeSample}"`,
    );
    assert.deepEqual(
      detectRawCaPaTokens(safeSample),
      [],
      `Expected detectRawCaPaTokens to ignore "${safeSample}"`,
    );
  }

  for (const leakyToken of [
    '**CA**: 145',
    '**CA:** 145',
    '"CA": 145',
    '"PA": -8.5',
    'CA/PA: 145/175',
    'PA: 150-180',
    '**Current Ability**: 148',
    '"Potential Ability": 175',
  ]) {
    const scrubbed = scrubRawCaPaTokens(`Report: ${leakyToken} noted.`);
    assert.equal(
      scrubbed,
      'Report: [redacted] noted.',
      `Expected full redaction for "${leakyToken}", got "${scrubbed}"`,
    );
    const detected = detectRawCaPaTokens(`Report: ${leakyToken} noted.`);
    assert.equal(
      detected.length,
      1,
      `Expected detectRawCaPaTokens to match "${leakyToken}", got ${JSON.stringify(detected)}`,
    );
  }
});

test('R664/R831: assemblePriorityBudgetedContext compacts P0 details and trims dynamic P0 squad_profiles before dropping P1 blocks', () => {
  const squadFull = `=== SQUAD PROFILES ===\n${Array.from({ length: 12 }, (_, i) => `Player ${i + 1} | ST | 10/900m 5G(4.50xG)`).join('\n')}`;
  const p0OptionalFull = `=== P0 OPTIONAL ===\n${'D'.repeat(220)}`;
  const p0OptionalCompact = '=== P0 OPTIONAL ===\nCompact';
  const p1Block = `=== P1 SECONDARY ===\n${'S'.repeat(120)}`;

  // Budget fits trimmed squad_profiles + p0OptionalCompact + p1Block, so refitDynamicP0 trims tail rows to preserve P1
  const maxChars = 220 + 2 + p0OptionalCompact.length + 2 + p1Block.length;
  let refitCalled = false;
  const out = assemblePriorityBudgetedContext(
    [
      {
        id: 'squad_profiles',
        tier: 'P0',
        fullText: squadFull,
        renderToFit: (avail) => {
          refitCalled = true;
          return squadFull.slice(0, avail);
        },
      },
      {
        id: 'p0_opt',
        tier: 'P0',
        fullText: p0OptionalFull,
        compactText: p0OptionalCompact,
      },
      {
        id: 'p1_sec',
        tier: 'P1',
        fullText: p1Block,
      },
    ],
    maxChars,
  );

  assert.ok(out.length <= maxChars);
  assert.equal(refitCalled, true, 'refitDynamicP0 must run before dropping P1 blocks');
  assert.ok(out.includes(p0OptionalCompact), 'P0 optional detail must compact first');
  assert.ok(
    out.includes('=== P1 SECONDARY ==='),
    'P1 block must survive when dynamic P0 refit fits',
  );
  assert.ok(out.length < squadFull.length + p0OptionalFull.length + p1Block.length);
});

test('R664: buildLiveTacticalAnalystContext omits missing/zero job budgets, invalid divisionBenchmarks, and fabricated xG/xA/undefined stats while preserving R470', () => {
  const originalLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  let clubDnaReadCount = 0;
  (globalThis as Record<string, unknown>).localStorage = {
    getItem(key: string) {
      if (key.includes('club_dna')) clubDnaReadCount += 1;
      return null;
    },
    setItem() {},
    removeItem() {},
    clear() {},
    key() {
      return null;
    },
    length: 0,
  };

  try {
    const surplusMissingStats = {
      id: 'surp-1',
      name: 'Surplus Missing',
      position: 'ST (C)',
      age: 28,
      ability: 2.5,
      potential: 2.5,
      status: 'Surplus',
      wagePw: 1500,
      expires: '30/06/2028',
      ipRole: 'Poacher',
      oopRole: 'Centre Forward',
      apps: '5',
      minutes: undefined as unknown as number,
      goals: undefined as unknown as number,
      assists: undefined as unknown as number,
      xG: undefined as unknown as number,
      xA: undefined as unknown as number,
      rating: 0,
      attributes: { pace: 12, finishing: 11 },
    } as unknown as PlayerRecord;

    const ctx = buildLiveTacticalAnalystContext({
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      saveDate: '15/10/2027',
      nextFixture: 'KVK Tienen (H)',
      leagueStandingSub: '1st · 1 pts',
      wageSpend: '£12,000/wk',
      balance: '£400K',
      players: [surplusMissingStats],
      matches: [],
      hydratedFmSave: {
        divisionBenchmarks: {
          competitionName: 'League',
          clubCount: undefined as unknown as number,
          byPositionGroup: {
            GK: { sampleSize: 10, medianWeeklyWage: Number.NaN },
            DEF: { sampleSize: 10, medianWeeklyWage: 0 },
            MID: { sampleSize: 10, medianWeeklyWage: 950 },
          },
        },
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/10/2027' },
          jobVacancies: [
            {
              club: 'Zero Budget FC',
              role: 'Manager',
              roleCode: 16,
              teamSlot: 0,
              verifiedOpenManager: true,
              transferBudget: 0,
            },
            {
              club: 'NaN Budget FC',
              role: 'Manager',
              roleCode: 16,
              teamSlot: 0,
              verifiedOpenManager: true,
              transferBudget: Number.NaN,
            },
          ],
        },
      } as never,
    });

    assert.equal(clubDnaReadCount, 0, 'R470: must not read Club DNA localStorage without targets');
    assert.equal(ctx.includes('£0.0M'), false, 'Must not emit £0.0M for zero/missing job budgets');
    assert.equal(ctx.includes('£NaN/wk'), false, 'Must not emit £NaN/wk in division benchmarks');
    assert.equal(ctx.includes('undefined clubs'), false, 'Must not emit undefined clubs');
    assert.ok(ctx.includes('Division Benchmarks: MID £950/wk'));
    assert.equal(ctx.includes('0.00xG'), false, 'Must not fabricate 0.00xG for missing xG');
    assert.equal(ctx.includes('0.00xA'), false, 'Must not fabricate 0.00xA for missing xA');
    assert.equal(ctx.includes('undefined'), false, 'Must not interpolate literal undefined');
    assert.ok(ctx.includes('--xG'));
    assert.ok(ctx.includes('--xA'));
  } finally {
    (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
  }
});

test('R664: diagnoseTacticalAnalystPayload uses boundary-anchored standing checks and counts non-trialist active players for War Room XI', async () => {
  const { diagnoseTacticalAnalystPayload } = await import('./analystPayload.ts');

  const activeSquad: PlayerRecord[] = Array.from({ length: 8 }, (_, idx) => ({
    ...samplePlayers[0],
    id: `act-${idx}`,
    number: idx + 1,
    name: `Active Player ${idx + 1}`,
    position: idx === 0 ? 'GK' : 'M (C)',
    age: 23,
    ability: 3.0,
    potential: 3.5,
    status: 'Starter',
    wagePw: 1000,
    expires: '30/06/2029',
    ipRole: idx === 0 ? 'Goalkeeper' : 'Central Midfielder',
    oopRole: idx === 0 ? 'Goalkeeper' : 'Central Midfielder',
    apps: '5',
    minutes: 450,
    goals: 1,
    assists: 1,
    xG: 0.8,
    xA: 0.6,
    rating: 7.0,
    attributes: {
      ...samplePlayers[0].attributes,
      pace: 13,
      passing: 13,
      stamina: 14,
      decisions: 13,
      workRate: 13,
    },
  }));
  const trialists: PlayerRecord[] = Array.from({ length: 5 }, (_, idx) => ({
    ...activeSquad[1],
    id: `tri-${idx}`,
    name: `Trialist ${idx + 1}`,
    onTrial: true,
  }));

  // 1. Standing verification rejects #12 for #1 and 21pts for 1pts
  const mismatchReport = diagnoseTacticalAnalystPayload(
    {
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      saveDate: '15/10/2027',
      nextFixture: 'KVK Tienen (H)',
      leagueStandingSub: '#12 · 21pts',
      wageSpend: '£12,000/wk',
      balance: '£400K',
      players: [...activeSquad, ...trialists],
      matches: [],
      hydratedFmSave: {
        leagueRecordLabel: '#12 (21pts)',
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/10/2027' },
          leagueStanding: {
            competitionName: 'League',
            position: 1,
            points: 1,
            played: 1,
            totalTeams: 16,
            rows: [],
          },
        },
      } as never,
    },
    {
      liveAppContextOverride:
        '=== LIVE CLUB SNAPSHOT ===\nStanding: #12 · 21pts\nNext: KVK Tienen (H)\n\n=== WAR ROOM COMPUTED 4-3-3 DM WIDE STARTING XI ===\nAvgFit: 75%\nGK:Active Player 1(75%) | DCR:Active Player 2(75%) | DCL:Active Player 3(75%) | DR:Active Player 4(75%) | DL:Active Player 5(75%) | DM:Active Player 6(75%) | MCR:Active Player 7(75%) | MCL:Active Player 8(75%) | AMR:OPEN(0%) | AML:OPEN(0%) | ST:OPEN(0%)',
    },
  );
  assert.equal(
    mismatchReport.requiredData.clubStanding.ok,
    false,
    'Must reject #12 for #1 and 21pts for 1pts',
  );
  // 2. 8 active players + 5 trialists (13 total) with 8 filled War Room XI slots must NOT warn
  assert.equal(mismatchReport.requiredData.squadRoleFits.ok, true);
  assert.equal(
    mismatchReport.warnings.some((w) => w.includes('War Room XI role-fit slots')),
    false,
    'Trialists must not trigger false War Room XI slot warnings',
  );
});

test('R689: live context uses loanSemantics (club wage share, [LOAN], loan expiry), suppresses trialist wages, and routes customSlots through applyCustomSlotOverrides while preserving R470', () => {
  const originalLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  let clubDnaReadCount = 0;
  (globalThis as Record<string, unknown>).localStorage = {
    getItem(key: string) {
      if (key.includes('club_dna')) clubDnaReadCount += 1;
      return null;
    },
    setItem() {},
    removeItem() {},
    clear() {},
    key() {
      return null;
    },
    length: 0,
  };

  try {
    const baseAttrs = {
      pace: 14,
      acceleration: 14,
      stamina: 14,
      jumpingReach: 13,
      passing: 14,
      finishing: 13,
      tackling: 13,
      decisions: 14,
      workRate: 14,
      positioning: 13,
      composure: 13,
      firstTouch: 14,
      vision: 13,
      marking: 13,
      crossing: 13,
      dribbling: 13,
      offTheBall: 13,
      reflexes: 14,
      handling: 14,
      oneOnOnes: 14,
      aerialReach: 14,
    };
    const mk = (
      id: string,
      name: string,
      position: string,
      overrides: Partial<PlayerRecord> = {},
    ): PlayerRecord => ({
      ...samplePlayers[0],
      id,
      name,
      number: 10,
      position,
      age: 24,
      ability: 3.5,
      potential: 4.0,
      status: 'Starter',
      wagePw: 18_000,
      expires: '30/06/2028',
      condition: 96,
      ipRole: position === 'GK' ? 'Goalkeeper' : 'Central Midfielder',
      oopRole: position === 'GK' ? 'Goalkeeper' : 'Central Midfielder',
      apps: '10',
      minutes: 900,
      goals: 1,
      assists: 2,
      xG: 1.1,
      xA: 1.5,
      rating: 7.1,
      attributes: baseAttrs,
      ...overrides,
    });

    const players: PlayerRecord[] = [
      mk('gk-1', 'Starter Keeper', 'GK', {
        positionRatings: { GK: 20 },
        attributes: {
          ...baseAttrs,
          finishing: 3,
          dribbling: 3,
          offTheBall: 3,
          passing: 6,
          firstTouch: 6,
          reflexes: 17,
          handling: 17,
          oneOnOnes: 17,
          aerialReach: 17,
        },
      }),
      mk('gk-2', 'Backup Keeper', 'GK', {
        ability: 2.5,
        status: 'Rotation',
        wagePw: 6_000,
        positionRatings: { GK: 18 },
      }),
      mk('dc-1', 'Solid CB One', 'D (C)'),
      mk('dc-2', 'Solid CB Two', 'D (C)'),
      mk('dr-1', 'Right Back', 'D (R)'),
      mk('dl-1', 'Left Back', 'D (L)'),
      mk('dm-1', 'Anchor Six', 'DM'),
      mk('mc-1', 'Box Mid One', 'M (C)'),
      mk('mc-2', 'Zero Loanee', 'M (C)', {
        onLoan: true,
        wagePw: 65_000,
        expires: '30/06/2031',
        loanDetails: {
          parentClub: 'Giant FC',
          parentClubUid: 5001,
          loanStart: '01/07/2027',
          parentWagePw: 65_000,
          borrowerWagePw: 0,
          wageSharePct: 0,
          loanEnd: '30/06/2028',
          loanMonthsLeft: 8,
        },
      }),
      mk('amr-1', 'Partial Loanee', 'AM (R)', {
        onLoan: true,
        wagePw: 65_000,
        expires: '30/06/2030',
        loanDetails: {
          parentClub: 'Parent FC',
          parentClubUid: 5002,
          loanStart: '01/07/2027',
          parentWagePw: 65_000,
          borrowerWagePw: 20_000,
          wageSharePct: 31,
          loanEnd: '31/05/2028',
          loanMonthsLeft: 7,
        },
      }),
      mk('aml-1', 'Left Winger', 'AM (L)'),
      mk('st-1', 'Main Striker', 'ST (C)', {
        positionRatings: { ST: 20 },
        attributes: { ...baseAttrs, finishing: 17, offTheBall: 17, composure: 17 },
      }),
      mk('st-2', 'Bench Striker', 'ST (C)', { ability: 3.0, status: 'Rotation', wagePw: 9_000 }),
      mk('inj-1', 'Injured Star', 'ST (C)', {
        ability: 4.5,
        status: 'Injured',
        wagePw: 35_000,
      }),
      mk('ban-1', 'Banned Mid', 'M (C)', {
        uid: 9991,
        ability: 4.0,
        wagePw: 25_000,
      }),
      mk('tri-1', 'Trialist Mid', 'M (C)', {
        onTrial: true,
        status: 'Surplus',
        wagePw: 12_000,
      }),
    ];

    const baseState = {
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      saveDate: '15/10/2027',
      nextFixture: 'KVK Tienen (H) · League',
      leagueStandingSub: '1st · 24 pts',
      wageSpend: '£150,000/wk',
      balance: '£4.0M',
      players,
      matches: [],
      hydratedFmSave: {
        activeSuspensions: [
          {
            playerUid: 9991,
            playerName: 'Banned Mid',
            competition: 'League',
            matchesRemaining: 1,
            scope: 'league',
          },
        ],
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/10/2027' },
          leagueStanding: {
            competitionName: 'League',
            position: 1,
            points: 24,
            played: 10,
            totalTeams: 16,
            rows: [],
          },
        },
      } as never,
    };

    const baselineCtx = buildLiveTacticalAnalystContext(baseState);

    // Trigger manual overrides:
    // - Try to place Starter Keeper into ST (duplicate of GK -> GK slot must be refilled!)
    // - Try to place Injured Star, Banned Mid, and Trialist Mid into XI (all must be rejected!)
    const overriddenCtx = buildLiveTacticalAnalystContext({
      ...baseState,
      customSlots: [
        { slotId: 'ST', playerId: 'gk-1' },
        { slotId: 'MCL', playerId: 'inj-1' },
        { slotId: 'MCR', playerId: 'ban-1' },
        { slotId: 'DM', playerId: 'tri-1' },
      ],
    });

    assert.equal(clubDnaReadCount, 0, 'R470: must not read Club DNA localStorage without targets');

    // 1. Incoming zero-cost loanee: £0/wk (never £65.0K/wk), [LOAN] tag, loan expiry (never parent 2031)
    const zeroLoaneeLine = overriddenCtx
      .split('\n')
      .find((line) => line.startsWith('Zero Loanee|'));
    assert.ok(zeroLoaneeLine, 'Expected Zero Loanee line in P0 squad profiles');
    assert.ok(zeroLoaneeLine.includes('|£0/wk|'), `Expected £0/wk in line: ${zeroLoaneeLine}`);
    assert.equal(zeroLoaneeLine.includes('£65.0K/wk'), false);
    assert.ok(zeroLoaneeLine.includes('[LOAN]'), `Expected [LOAN] tag in line: ${zeroLoaneeLine}`);
    assert.ok(
      zeroLoaneeLine.includes('Loan 06/28(8m)'),
      `Expected loan expiry in line: ${zeroLoaneeLine}`,
    );
    assert.equal(zeroLoaneeLine.includes('31'), false, 'Must not show parent-club 2031 expiry');

    // 2. Partial-share loanee: £20.0K/wk (never parent £65.0K/wk), [LOAN] tag, loan expiry
    const partialLoaneeLine = overriddenCtx
      .split('\n')
      .find((line) => line.startsWith('Partial Loanee|'));
    assert.ok(partialLoaneeLine, 'Expected Partial Loanee line in P0 squad profiles');
    assert.ok(
      partialLoaneeLine.includes('|£20.0K/wk|'),
      `Expected £20.0K/wk in line: ${partialLoaneeLine}`,
    );
    assert.equal(partialLoaneeLine.includes('£65.0K/wk'), false);
    assert.ok(partialLoaneeLine.includes('[LOAN]'));
    assert.ok(partialLoaneeLine.includes('Loan 05/28(7m)'));

    // 3. Trialist excluded from default P0 squad profiles and wage suppressed (--) on direct lookup
    assert.equal(
      overriddenCtx.includes('£12.0K/wk'),
      false,
      'Trialist wage must never appear anywhere in live context',
    );
    assert.equal(
      overriddenCtx.split('\n').some((line) => line.startsWith('Trialist Mid|')),
      false,
      'Trialist Mid must be excluded from default P0 squad profiles',
    );
    const directTrialistCtx = buildLiveTacticalAnalystContext({
      ...baseState,
      userQuery: 'Should we sign Trialist Mid?',
    });
    const trialistLine = directTrialistCtx
      .split('\n')
      .find((line) => line.startsWith('Trialist Mid|'));
    assert.ok(trialistLine, 'Expected Trialist Mid line when directly queried by name');
    assert.ok(trialistLine.includes('|--|'), `Expected -- wage for trialist: ${trialistLine}`);
    assert.ok(
      trialistLine.includes('[ON TRIAL]'),
      `Expected [ON TRIAL] tag for trialist: ${trialistLine}`,
    );

    // 4. Manual overrides: rejected injured/suspended/trialist, unique starters, refilled GK, updated AvgFit
    const xiBlockMatch = overriddenCtx.match(
      /=== WAR ROOM COMPUTED[\s\S]*?\n(AvgFit:\d+%[^\n]*)\n([^\n]+)/,
    );
    assert.ok(xiBlockMatch, 'Expected War Room XI block');
    const avgFitLine = xiBlockMatch[1];
    const xiLine = xiBlockMatch[2];
    const baselineAvgFitMatch = baselineCtx.match(/AvgFit:(\d+)%/);
    const overriddenAvgFitMatch = avgFitLine.match(/AvgFit:(\d+)%/);
    assert.ok(baselineAvgFitMatch && overriddenAvgFitMatch);
    assert.notEqual(
      overriddenAvgFitMatch[1],
      baselineAvgFitMatch[1],
      'Putting GK at ST must recompute AvgFit',
    );
    assert.equal(xiLine.includes('Injured Star'), false, 'Injured override must be rejected');
    assert.equal(xiLine.includes('Banned Mid'), false, 'Suspended override must be rejected');
    assert.equal(xiLine.includes('Trialist Mid'), false, 'Trialist override must be rejected');
    assert.ok(xiLine.includes('ST:Starter Keeper('), 'Eligible override must be applied');
    assert.ok(xiLine.includes('GK:Backup Keeper('), 'Displaced GK slot must be refilled');
    const starterNames = xiLine
      .split(' | ')
      .map((entry) => entry.replace(/^[^:]+:/, '').replace(/\(.+$/, ''));
    assert.equal(starterNames.length, 11, 'Expected 11 starters');
    assert.equal(new Set(starterNames).size, 11, 'All 11 starters must be unique');
  } finally {
    if (originalLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
    }
  }
});

test('R689: scrubRawCaPaTokens and detectRawCaPaTokens preserve /5 star ratings and catch compact, Markdown table, and bold parenthesized tokens', async () => {
  const { scrubRawCaPaTokens, detectRawCaPaTokens } = await import('./caPaPrivacy.ts');
  const preserved = [
    'Current Ability: 4/5 stars',
    'CA: 3/5★',
    'Potential Ability: 4/5 stars',
    'PA: 4/5★',
    'Pa=14',
    'ca=12',
    'ca 145',
    'Current Ability: 3.5★',
    'PA 85%',
  ];
  for (const safe of preserved) {
    assert.equal(scrubRawCaPaTokens(safe), safe, `Expected safe string untouched: "${safe}"`);
    assert.deepEqual(detectRawCaPaTokens(safe), [], `Expected zero detections for: "${safe}"`);
  }

  const leaks = [
    'CA145',
    'PA175',
    'PA-9',
    'PA-8.5',
    '| **CA** | **145** |',
    '| **Current Ability** | 145 |',
    '**CA** (145)',
    '**PA** (175)',
  ];
  for (const leak of leaks) {
    const scrubbed = scrubRawCaPaTokens(leak);
    assert.equal(scrubbed.includes('[redacted]'), true, `Expected redaction for: "${leak}"`);
    assert.ok(detectRawCaPaTokens(leak).length > 0, `Expected detection for: "${leak}"`);
  }
});

test('R690: applyAnalystPlayerUpdates coalesces undefined/NaN stats, rejects retired FM24 duties, and preserves notes on note-less partial updates', () => {
  const baseKarinda = samplePlayers.find((p) => p.name === 'Nathan Karinda')!;
  const sparsePlayer: PlayerRecord = {
    ...baseKarinda,
    id: 'p-sparse',
    name: 'Kyle Striker',
    goals: undefined as unknown as number,
    assists: Number.NaN,
    minutes: Number.POSITIVE_INFINITY,
    apps: '--',
    ipRole: 'Channel Forward',
    oopRole: 'Tracking Centre Forward',
    notes: 'Existing scout note',
  };

  // 1. Sparse stats coalesce to 0 before adding finite deltas; retired FM24 duties are rejected; omitted notes preserve existing notes
  const res = applyAnalystPlayerUpdates(
    [sparsePlayer],
    [
      {
        name: 'Kyle Striker',
        ipRole: 'Winger - Attack',
        oopRole: 'Central Defender (Defend)',
        goalsAdded: 2,
        assistsAdded: 1,
        minutesAdded: 90,
        condition: 88,
      },
    ],
  );

  assert.deepEqual(res.matchedNames, ['Kyle Striker']);
  const updated = res.updatedPlayers[0];
  assert.equal(updated.goals, 2);
  assert.equal(updated.assists, 1);
  assert.equal(updated.minutes, 90);
  assert.equal(updated.apps, '1');
  assert.equal(updated.condition, 88);
  assert.equal(updated.ipRole, 'Channel Forward');
  assert.equal(updated.oopRole, 'Tracking Centre Forward');
  assert.equal(updated.notes, 'Existing scout note');

  // 2. Negative or non-finite deltas are clamped/ignored and valid FM27 roles apply when notes is empty
  const res2 = applyAnalystPlayerUpdates(
    [updated],
    [
      {
        name: 'Kyle Striker',
        ipRole: 'Poacher',
        goalsAdded: -5,
        assistsAdded: Number.NaN,
        minutesAdded: Number.POSITIVE_INFINITY,
        notes: '   ',
      },
    ],
  );

  const updated2 = res2.updatedPlayers[0];
  assert.equal(updated2.ipRole, 'Poacher');
  assert.equal(updated2.goals, 2);
  assert.equal(updated2.assists, 1);
  assert.equal(updated2.minutes, 90);
  assert.equal(updated2.notes, 'Existing scout note');
});

test('R742: composable CA/PA privacy scrubber redacts prose slash pairs and approximate markers while preserving star ratings, percentages, and lowercase tokens', async () => {
  const { scrubRawCaPaTokens, detectRawCaPaTokens } = await import('./caPaPrivacy.ts');

  for (const leaky of [
    'CA/PA of 145/175',
    'CA/PA is 145/175',
    'CA/PA ~145/175',
    'CA/PA of ~145/175',
    'CA/PA is around 145/175',
    'CA ~145',
    'PA ≈ 175',
    'PA is ~175',
    'Current Ability ~145',
    'Potential Ability around 175',
    'Potential Ability approx. 175',
    'Current Ability roughly 142',
    'PA approximately 180',
    'CA (~145)',
    'Potential Ability (about 170)',
    '| CA | ~145 |',
    '| Potential Ability | ≈ 175 |',
    '~145 CA',
    '≈ 175 PA',
    '~145 Current Ability',
  ]) {
    const scrubbed = scrubRawCaPaTokens(`Report: ${leaky} noted.`);
    assert.equal(
      scrubbed,
      'Report: [redacted] noted.',
      `Expected single [redacted] token for "${leaky}", got "${scrubbed}"`,
    );
    assert.ok(!scrubbed.includes('/175'), `Trailing slash value leaked for "${leaky}"`);
    const detected = detectRawCaPaTokens(`Report: ${leaky} noted.`);
    assert.equal(
      detected.length,
      1,
      `Expected 1 detected leak for "${leaky}", got ${JSON.stringify(detected)}`,
    );
  }

  for (const safe of [
    'Current Ability: 4/5 stars',
    'CA: 3/5★',
    'PA: 4/5★',
    'CA ~4/5 stars',
    'Current Ability ~4/5 stars',
    'Rated 3.5★ by scouts',
    'PA 85% completion',
    'Pa=14, ca=12, ca 145',
  ]) {
    assert.equal(scrubRawCaPaTokens(safe), safe, `Expected safe string preserved: "${safe}"`);
    assert.deepEqual(
      detectRawCaPaTokens(safe),
      [],
      `Expected zero leaks detected for safe string: "${safe}"`,
    );
  }
});

test('R742: season-aware pre-flight validation accepts pre-season 0GP standings and off-season empty fixtures as informational while flagging real mapping failures', async () => {
  const {
    diagnoseTacticalAnalystPayload,
    runPreFlightAnalystValidation,
    PRE_SEASON_STANDING_LABEL,
    OFF_SEASON_NO_FIXTURES_LABEL,
  } = await import('./analystPayload.ts');

  const preSeasonState = {
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '01/07/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '£8,200 / £10,000 p/w',
    balance: '£120K',
    players: samplePlayers,
    matches: [],
    hydratedFmSave: {
      leagueRecordLabel: '',
      decodedPayload: {
        meta: {
          clubName: 'KVV Zelzate',
          managerName: 'Bobby Dean',
          gameDateIso: '2027-07-01',
          gameDateDmy: '01/07/2027',
          saveName: 'preseason.fm',
        },
        players: [],
        staff: [],
        playedMatches: [],
        upcomingFixtures: [],
        leagueStanding: {
          position: 1,
          played: 0,
          won: 0,
          drawn: 0,
          lost: 0,
          goalsFor: 0,
          goalsAgainst: 0,
          goalDiff: 0,
          points: 0,
          teamCount: 16,
        },
      },
    } as never,
  };

  const preSeasonRun = runPreFlightAnalystValidation(preSeasonState);
  assert.equal(preSeasonRun.diagnostics.requiredData.clubStanding.ok, true);
  assert.equal(preSeasonRun.diagnostics.requiredData.clubStanding.preSeason, true);
  assert.equal(preSeasonRun.diagnostics.requiredData.nextOpponent.ok, true);
  assert.equal(preSeasonRun.diagnostics.requiredData.nextOpponent.offSeasonEmpty, true);
  assert.equal(preSeasonRun.diagnostics.warnings.length, 0);
  assert.equal(preSeasonRun.validation.valid, true);
  assert.equal(preSeasonRun.validation.needsReimport, false);
  assert.deepEqual(preSeasonRun.validation.missingFields, []);
  assert.equal(preSeasonRun.validation.fields.clubStanding.informational, true);
  assert.equal(preSeasonRun.validation.fields.clubStanding.detail, PRE_SEASON_STANDING_LABEL);
  assert.equal(preSeasonRun.validation.fields.nextOpponent.informational, true);
  assert.equal(preSeasonRun.validation.fields.nextOpponent.detail, OFF_SEASON_NO_FIXTURES_LABEL);

  // Real mapping failure 1: decoded pre-season standing failed to map into liveAppContext (`Standing: -- · --`)
  const brokenStandingRun = runPreFlightAnalystValidation(preSeasonState, {
    liveAppContextOverride:
      '=== LIVE CLUB SNAPSHOT ===\nStanding: -- · --\nNext: --\n\n=== WAR ROOM COMPUTED DUAL-PHASE STARTING XI ===\nAvgFit: 88%\nGK:P1(88) | DL:P2(88) | DC:P3(88) | DC:P4(88) | DR:P5(88) | DM:P6(88) | MC:P7(88) | MC:P8(88) | AML:P9(88) | AMR:P10(88) | ST:P11(88)',
  });
  assert.equal(brokenStandingRun.diagnostics.requiredData.clubStanding.ok, false);
  assert.equal(brokenStandingRun.validation.valid, false);
  assert.equal(brokenStandingRun.validation.needsReimport, true);
  assert.deepEqual(brokenStandingRun.validation.missingFields, ['clubStanding']);

  // Real mapping failure 2: missing squadRoleFits even when pre-season standing & empty fixtures are clean
  const missingRoleFitsRun = runPreFlightAnalystValidation(preSeasonState, {
    liveAppContextOverride:
      '=== LIVE CLUB SNAPSHOT ===\nStanding: 0GP (0W-0D-0L, 0Pts) · --\nNext: --',
  });
  assert.equal(missingRoleFitsRun.validation.valid, false);
  assert.equal(missingRoleFitsRun.validation.needsReimport, true);
  assert.deepEqual(missingRoleFitsRun.validation.missingFields, ['squadRoleFits']);

  // Direct diagnose check: non-empty upcomingFixtures failing to map produces warning and nextOpponent.ok=false
  const brokenFixtureDiag = diagnoseTacticalAnalystPayload({
    ...preSeasonState,
    hydratedFmSave: {
      leagueRecordLabel: '',
      decodedPayload: {
        ...(
          preSeasonState.hydratedFmSave as unknown as {
            decodedPayload: Record<string, unknown>;
          }
        ).decodedPayload,
        upcomingFixtures: [
          {
            dateIso: '2027-07-10',
            dateDmy: '10/07/2027',
            opponent: 'Club Brugge',
            venue: 'H',
            competition: 'Friendly',
          },
        ],
      },
    } as never,
  });
  assert.equal(brokenFixtureDiag.requiredData.nextOpponent.ok, false);
  assert.ok(brokenFixtureDiag.warnings.some((w) => w.includes('Club Brugge')));
});

test('R742: buildLiveTacticalAnalystContext merges in-game, pinned, and imported shortlist targets without mutating inputs, retains cross-UID Agent Quotes, and preserves R470 zero-read guard', () => {
  const { createMemoryStorage } = {
    createMemoryStorage: () => {
      const store = new Map<string, string>();
      return {
        getItem(k: string) {
          return store.get(k) ?? null;
        },
        setItem(k: string, v: string) {
          store.set(k, v);
        },
        removeItem(k: string) {
          store.delete(k);
        },
      };
    },
  };

  const inGameDuplicate = {
    uid: 1001,
    name: 'Jean-Luc Rossi',
    club: 'RFC Liege (Fresh Save)',
    nationality: 'Belgium',
    age: 22,
    primaryPosition: 'ST',
    positionText: 'ST',
    transferValue: 90_000,
    transferValueState: 'ok' as const,
    demandedWageEur: 1200,
    isFreeAgent: false,
    isLoanCandidate: false,
    contractExpiryDmy: '30/06/2028',
    contractExpiryMonths: 9,
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 14,
      jumpingReach: 13,
      finishing: 14,
      offTheBall: 14,
      composure: 13,
      decisions: 13,
      workRate: 14,
    },
  };
  const pinnedDuplicate = {
    ...inGameDuplicate,
    uid: 9001,
    name: '  jean-luc rossi  ',
    club: 'Stale Pinned Club',
    transferValue: 500_000,
    demandedWageEur: 4000,
  };
  const uniquePinned = {
    uid: 9002,
    name: 'Matteo Verdi',
    club: 'KSK Heist',
    nationality: 'Belgium',
    age: 21,
    primaryPosition: 'MC',
    positionText: 'MC',
    transferValue: 0,
    transferValueState: 'zero' as const,
    demandedWageEur: 700,
    isFreeAgent: true,
    isLoanCandidate: false,
    contractExpiryDmy: '',
    contractExpiryMonths: 0,
    attributes: {
      pace: 13,
      stamina: 15,
      passing: 14,
      decisions: 14,
      workRate: 15,
    },
  };
  const uniqueImported = {
    uid: 9503,
    name: 'Bram Peeters',
    club: 'KVK Tienen',
    nationality: 'Belgium',
    age: 23,
    primaryPosition: 'DC',
    positionText: 'DC',
    transferValue: 0,
    transferValueState: 'zero' as const,
    demandedWageEur: 650,
    isFreeAgent: true,
    isLoanCandidate: false,
    contractExpiryDmy: '',
    contractExpiryMonths: 0,
    attributes: {
      pace: 13,
      jumpingReach: 16,
      tackling: 14,
      positioning: 14,
    },
  };

  const inGameInput = [inGameDuplicate];
  const trackedInput = [pinnedDuplicate, uniquePinned];
  const importedInput = [uniqueImported];

  const storage = createMemoryStorage();
  // Quote logged under pinned UID 9001 (NOT in-game UID 1001)
  storage.setItem(
    SHORTLIST_AGENT_QUOTES_KEY,
    JSON.stringify({
      '9001': {
        targetUid: 9001,
        interest: 'interested',
        dealType: 'free',
        quotedWagePw: 950,
        quotedFee: 0,
        notes: 'Willing to drop wage for starter role',
        updatedAt: '2026-12-23',
      },
    }),
  );

  const ctx = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs Jong Cercle (Away)',
    leagueStandingSub: '#3 of 16 (9 Pts)',
    wageSpend: '£8,200 / £10,000 p/w',
    balance: '£250K',
    players: samplePlayers,
    matches: sampleMatches,
    trackedTargets: trackedInput,
    importedScoutingTargets: importedInput,
    userQuery: 'Review my shortlist targets Jean-Luc Rossi, Matteo Verdi, and Bram Peeters',
    storage,
    hydratedFmSave: {
      leagueRecordLabel: '#3 · 9 pts (4 GP)',
      decodedPayload: {
        meta: {
          clubName: 'KVV Zelzate',
          managerName: 'Bobby Dean',
          gameDateIso: '2027-09-15',
          gameDateDmy: '15/09/2027',
          saveName: 'shortlist.fm',
        },
        players: [],
        staff: [],
        playedMatches: [],
        upcomingFixtures: [],
        recruitmentTargets: inGameInput,
      },
    } as never,
  });

  // Inputs not mutated
  assert.equal(inGameInput.length, 1);
  assert.equal(trackedInput.length, 2);
  assert.equal(importedInput.length, 1);

  // All 3 unique players surface (in-game + pinned + imported) and cross-UID quote survives
  assert.ok(ctx.includes('Jean-Luc Rossi'), 'Expected merged in-game target Jean-Luc Rossi');
  assert.ok(ctx.includes('Matteo Verdi'), 'Expected unique pinned target Matteo Verdi');
  assert.ok(ctx.includes('Bram Peeters'), 'Expected unique imported target Bram Peeters');
  assert.ok(
    ctx.includes('[VERIFIED FM27 AGENT QUOTES LOGGED BY MANAGER]'),
    'Expected cross-UID agent quotes section',
  );
  assert.ok(
    ctx.includes('Willing to drop wage for starter role'),
    'Expected pinned-UID quote note to resolve onto fresh in-game target',
  );
  assert.ok(ctx.includes('£950/wk'), 'Expected cross-UID quoted wage to surface');

  // R470 zero-read guard: zero Club DNA storage reads when all shortlist inputs are empty
  let clubDnaReads = 0;
  const spyStorage = {
    getItem(key: string) {
      if (key.includes('club_dna')) clubDnaReads += 1;
      return null;
    },
    setItem() {},
    removeItem() {},
  };
  buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs Jong Cercle (Away)',
    leagueStandingSub: '#3 of 16 (9 Pts)',
    wageSpend: '£8,200 / £10,000 p/w',
    balance: '£250K',
    players: samplePlayers,
    matches: sampleMatches,
    trackedTargets: [],
    importedScoutingTargets: [],
    storage: spyStorage,
    hydratedFmSave: null,
  });
  assert.equal(
    clubDnaReads,
    0,
    'R470 guard: Club DNA storage must not be read when shortlist is empty',
  );
});

test('R825: buildLiveTacticalAnalystContext caches save-derived snapshot across turns, keeps query/grounding fresh, invalidates on customSlots/playbook/storage changes, isolates Demo Mode & storage:null, and skips lazy P3 blocks over soft cap', async () => {
  const { createMemoryStorage } = await import('./browserStorage.ts');
  const { createBlankCustomPlaybook, writePersonalPlaybookStore } =
    await import('./personalPlaybook.ts');
  const { hasMentoringBadInfluences } = await import('./mentoringOptimizer.ts');

  // 1) Lazy P3 blocks are NOT invoked when P0+P1+P2 already exceed softMaxChars
  let lazyP3Evaluated = 0;
  const overSoftCap = assemblePriorityBudgetedContext(
    [
      { id: 'p0', tier: 'P0', fullText: 'A'.repeat(220) },
      {
        id: 'p3_lazy',
        tier: 'P3',
        fullText: '',
        resolveLazy: () => {
          lazyP3Evaluated += 1;
          return { fullText: 'LAZY-P3-BODY' };
        },
      },
    ],
    500,
    200,
  );
  assert.equal(
    lazyP3Evaluated,
    0,
    'Lazy P3 builder must not run when non-P3 blocks exceed softMaxChars',
  );
  assert.equal(overSoftCap.includes('LAZY-P3-BODY'), false);

  // Under softMaxChars, lazy P3 builder runs and is included
  const underSoftCap = assemblePriorityBudgetedContext(
    [
      { id: 'p0', tier: 'P0', fullText: 'A'.repeat(50) },
      {
        id: 'p3_lazy',
        tier: 'P3',
        fullText: '',
        resolveLazy: () => {
          lazyP3Evaluated += 1;
          return { fullText: 'LAZY-P3-BODY' };
        },
      },
    ],
    500,
    200,
  );
  assert.equal(lazyP3Evaluated, 1, 'Lazy P3 builder must run when budget allows');
  assert.ok(underSoftCap.includes('LAZY-P3-BODY'));

  // 2) Cheap hasMentoringBadInfluences matches senior risk-tier personality check
  const seniorRiskPlayer: PlayerRecord = {
    ...samplePlayers[0],
    id: 'r825-risk',
    name: 'Risk Senior',
    age: 27,
    teamSlot: 0,
    onTrial: false,
    personality: 'Slack',
    attributes: { ...samplePlayers[0].attributes, determination: 4 },
  };
  assert.equal(hasMentoringBadInfluences([seniorRiskPlayer]), true);
  assert.equal(hasMentoringBadInfluences([{ ...seniorRiskPlayer, age: 20 }]), false);

  // 3) Repeat-turn caching keeps userQuery, queriedPlayers, and knowledge grounding fresh
  const storageA = createMemoryStorage();
  const extraSquad: PlayerRecord[] = [
    ...samplePlayers,
    ...Array.from({ length: 35 }, (_, idx) => ({
      ...samplePlayers[0],
      id: `r825-extra-${idx}`,
      uid: 825000 + idx,
      name: `Bench Prospect ${idx}`,
      status: 'Youth' as const,
      ability: 1.5,
      potential: 2.0,
      minutes: 0,
      apps: '0',
      teamSlot: 1,
      squadUnit: 'U21' as const,
    })),
  ];
  const baseState = {
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs Jong Cercle (Away)',
    leagueStandingSub: '#3 of 16 (9 Pts)',
    wageSpend: '£8,200 / £10,000 p/w',
    balance: '£250K',
    players: extraSquad,
    matches: sampleMatches,
    hydratedFmSave: null,
    storage: storageA,
  };

  const turn1 = buildLiveTacticalAnalystContext({
    ...baseState,
    userQuery: 'How is our squad balance?',
  });
  const turn1Profiles = turn1.split('=== SQUAD PROFILES')[1]?.split('\n=== ')[0] ?? '';
  assert.equal(turn1Profiles.includes('Bench Prospect 34'), false);

  const turn2 = buildLiveTacticalAnalystContext({
    ...baseState,
    userQuery: 'Should we play Bench Prospect 34 in midfield?',
  });
  const turn2Profiles = turn2.split('=== SQUAD PROFILES')[1]?.split('\n=== ')[0] ?? '';
  assert.ok(
    turn2Profiles.includes('Bench Prospect 34'),
    'Cached repeat turn must still prioritize newly queried players into squad_profiles',
  );

  // 4) Editing Personal Playbook invalidates cached snapshot immediately
  const customPb = {
    ...createBlankCustomPlaybook('R825 Press Trap Playbook'),
    philosophy: 'High counter-press with aggressive wing-backs',
    clubAims: 'Win promotion',
  };
  writePersonalPlaybookStore(
    {
      activePlaybookId: customPb.id,
      customPlaybooks: [customPb],
    },
    storageA,
  );
  const afterPlaybookEdit = buildLiveTacticalAnalystContext({
    ...baseState,
    userQuery: 'How is our squad balance?',
  });
  assert.ok(
    afterPlaybookEdit.includes('R825 Press Trap Playbook'),
    'Personal playbook storage change must invalidate cached analyst snapshot',
  );

  // 5) Demo Mode storage isolation & storage: null never leak storageA's playbook
  const demoStorage = createMemoryStorage();
  const demoCtx = buildLiveTacticalAnalystContext({
    ...baseState,
    storage: demoStorage,
    userQuery: 'How is our squad balance?',
  });
  assert.equal(
    demoCtx.includes('R825 Press Trap Playbook'),
    false,
    'Separate Demo Mode storage must never read cached snapshot from storageA',
  );

  const nullStorageCtx = buildLiveTacticalAnalystContext({
    ...baseState,
    storage: null,
    userQuery: 'How is our squad balance?',
  });
  assert.equal(
    nullStorageCtx.includes('R825 Press Trap Playbook'),
    false,
    'storage: null must bypass cache and never leak persisted playbook',
  );

  // 6) customSlots / activeShape changes invalidate cached War Room XI
  const withDifferentShape = buildLiveTacticalAnalystContext({
    ...baseState,
    activeShape: '3-5-2',
    userQuery: 'How is our squad balance?',
  });
  assert.ok(
    withDifferentShape.includes('3-5-2') && !afterPlaybookEdit.includes('3-5-2'),
    'Changing activeShape must invalidate cached analyst snapshot',
  );
  const withCustomSlot = buildLiveTacticalAnalystContext({
    ...baseState,
    customSlots: [{ slotId: 'ST', playerId: extraSquad[2].id }],
    userQuery: 'How is our squad balance?',
  });
  assert.notEqual(
    withCustomSlot,
    afterPlaybookEdit,
    'Changing customSlots must invalidate cached analyst snapshot',
  );
});

test('R825 currency invalidation: switching resolved currencySymbol invalidates both sync and async analyst snapshot caches while keeping same-symbol cache hits and storage:null isolation', async () => {
  const { createMemoryStorage } = await import('./browserStorage.ts');
  const storage = createMemoryStorage();
  const wagePlayer: PlayerRecord = {
    ...samplePlayers[0],
    id: 'r825-currency-player',
    name: 'Currency Striker',
    wagePw: 560,
    teamSlot: 0,
    onTrial: false,
  };
  const baseCurrencyState: LiveAnalystStateInput = {
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '12/08/2027',
    nextFixture: 'vs Gent',
    leagueStandingSub: '3rd',
    wageSpend: '--',
    balance: '--',
    players: [wagePlayer, ...samplePlayers.slice(1)],
    matches: [],
    hydratedFmSave: null,
    storage,
    userQuery: 'Review our wage structure',
  };

  // Initial GBP build
  const gbpSync = buildLiveTacticalAnalystContext({
    ...baseCurrencyState,
    currencySymbol: '£',
  });
  assert.ok(gbpSync.includes('£560/wk'), 'Expected GBP wage formatting in initial sync build');

  // Repeat GBP build hits cache with same symbol
  const gbpRepeat = buildLiveTacticalAnalystContext({
    ...baseCurrencyState,
    currencySymbol: '£',
  });
  assert.equal(gbpRepeat, gbpSync, 'Same resolved currencySymbol must keep cached snapshot output');

  // Switch to EUR: sync build must invalidate and emit € with no stale £
  const eurSync = buildLiveTacticalAnalystContext({
    ...baseCurrencyState,
    currencySymbol: '€',
  });
  assert.ok(eurSync.includes('€560/wk'), 'Expected EUR wage formatting after currency switch');
  assert.equal(eurSync.includes('£560/wk'), false, 'Stale GBP wage must not leak into EUR context');

  // Switch back to GBP then to EUR via async builder
  const gbpAsync = await buildLiveTacticalAnalystContextAsync({
    ...baseCurrencyState,
    currencySymbol: '£',
  });
  assert.ok(gbpAsync && gbpAsync.includes('£560/wk'), 'Expected GBP wage in async build');

  const eurAsync = await buildLiveTacticalAnalystContextAsync({
    ...baseCurrencyState,
    currencySymbol: '€',
  });
  assert.ok(
    eurAsync && eurAsync.includes('€560/wk'),
    'Expected EUR wage formatting in async build after currency switch',
  );
  assert.equal(
    eurAsync?.includes('£560/wk'),
    false,
    'Stale GBP wage must not leak into async EUR context',
  );

  // storage: null stays isolated and respects its own currencySymbol
  const usdNullStorage = buildLiveTacticalAnalystContext({
    ...baseCurrencyState,
    storage: null,
    currencySymbol: '$',
  });
  assert.ok(usdNullStorage.includes('$560/wk'), 'Expected USD wage for storage: null');
  assert.equal(usdNullStorage.includes('€560/wk'), false);
  assert.equal(usdNullStorage.includes('£560/wk'), false);
});

test('R831: isSeasonRecapQuery matches season recap, awards, POTS, and loanee review prompts deterministically', () => {
  assert.equal(isSeasonRecapQuery(''), false);
  assert.equal(isSeasonRecapQuery(null), false);
  assert.equal(isSeasonRecapQuery('Who should start at right-back next match?'), false);
  assert.equal(isSeasonRecapQuery('Give me our season recap and awards summary'), true);
  assert.equal(isSeasonRecapQuery('Who won Player of the Season?'), true);
  assert.equal(isSeasonRecapQuery('Review our loaned-out performers and grades'), true);
  assert.equal(isSeasonRecapQuery('Show the Manager Report Card and Golden Boot winner'), true);
  assert.equal(
    isSeasonRecapQuery('Write a sharp, magazine-style FM27 Season Review for Arsenal'),
    true,
  );
});

test('R831: rich 28-player shortlist prompt retains Personal Playbook, FM27 grounding, agent quotes, and recent matches without [Context trimmed]; season recap promotes to P1 and aligns isFastSync', () => {
  const positions = [
    'GK',
    'GK',
    'DR',
    'DR',
    'DL',
    'DL',
    'DC',
    'DC',
    'DC',
    'DC',
    'DM',
    'DM',
    'MC',
    'MC',
    'MC',
    'MC',
    'AMC',
    'AMC',
    'AMR',
    'AMR',
    'AML',
    'AML',
    'ST',
    'ST',
    'ST',
    'ST',
    'MC',
    'DC',
  ];
  const richSquad: PlayerRecord[] = positions.map((pos, idx) => ({
    ...samplePlayers[idx % samplePlayers.length],
    id: `r831-p-${idx + 1}`,
    uid: 83100 + idx,
    number: idx + 1,
    name: `Premier Player ${idx + 1}`,
    position: pos,
    apps: idx < 18 ? '28' : '4',
    minutes: idx < 18 ? 2400 - idx * 45 : 180,
    rating: idx < 18 ? Number((7.55 - idx * 0.03).toFixed(2)) : 6.55,
    goals: pos === 'ST' ? 14 - (idx % 4) * 2 : idx < 10 ? 2 : 5,
    xG: pos === 'ST' ? 12.1 : 3.2,
    assists: pos === 'MC' || pos === 'AMR' ? 8 : 2,
    xA: 4.1,
    age: 20 + (idx % 12),
    ability: idx < 14 ? 4.0 : 3.0,
    potential: 4.5,
    wagePw: 45_000 + idx * 2500,
    expires: idx % 5 === 0 ? '2027-06-30' : '2029-06-30',
    status: idx < 11 ? 'Starter' : 'Rotation',
  }));

  const richMatches: MatchLogEntry[] = Array.from({ length: 8 }, (_, idx) => ({
    id: `r831-m-${idx + 1}`,
    eventNumber: idx + 1,
    date: `2027-02-${String(10 + idx * 2).padStart(2, '0')}`,
    competition: 'Premier League',
    opponent: `Opponent Club ${idx + 1}`,
    venue: idx % 2 === 0 ? 'H' : 'A',
    result: idx % 3 === 0 ? 'W' : idx % 3 === 1 ? 'D' : 'L',
    score: idx % 3 === 0 ? '2-0' : idx % 3 === 1 ? '1-1' : '0-1',
    xGFor: 1.85,
    xGAgainst: 0.92,
    possession: 57,
    shotsFor: '15 (6)',
    shotsAgainst: '8 (3)',
    cccFor: 3,
    cccAgainst: 1,
    passCompletion: 86,
    goalTimeline: "22' Premier Player 23",
    potm: 'Premier Player 23',
    defensiveWatchpoints: 'Compact mid-block',
    tacticalAudit: 'Controlled transitions',
  }));

  const shortlistTargets = Array.from({ length: 14 }, (_, idx) => ({
    uid: 99000 + idx,
    name: `Shortlist Target ${idx + 1}`,
    primaryPosition: idx % 2 === 0 ? 'ST' : 'MC',
    currentClub: `Selling Club ${idx + 1}`,
    age: 21 + (idx % 6),
    wagePw: 28_000 + idx * 2000,
    estimatedValue: 8_000_000 + idx * 1_500_000,
    isFreeAgent: idx === 0,
    isLoanListed: idx === 1,
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 15,
      finishing: 15,
      passing: 14,
      decisions: 14,
      workRate: 15,
      jumpingReach: 13,
      tackling: 12,
    },
  }));

  const storageMap = new Map<string, string>();
  const storage = {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storageMap.set(k, v);
    },
    removeItem: (k: string) => {
      storageMap.delete(k);
    },
  };
  storage.setItem(
    PERSONAL_PLAYBOOK_STORAGE_KEY,
    JSON.stringify({
      activePlaybookId: 'r831-pb',
      customPlaybooks: [
        {
          id: 'r831-pb',
          name: 'R831 High-Press Recruitment Rulebook',
          preferredShape: '4-3-3 DM Wide',
          philosophy: 'Aggressive counter-press with mobile channel strikers',
          clubAims: 'Qualify for Champions League while keeping wage ratio disciplined',
          nonNegotiables: [
            'Never sign outfield players under 14 Stamina',
            'Always keep two natural left-footed centre-backs',
          ],
          substitutionScript: ['62m: Refresh pressing wingers', '75m: Lock midfield'],
          transferRules: ['Prioritise U24 resale value'],
          tacticalNotes: 'Pin opponent full-backs wide',
          updatedAt: '2027-03-01T00:00:00Z',
        },
      ],
    }),
  );
  storage.setItem(
    SHORTLIST_AGENT_QUOTES_KEY,
    JSON.stringify({
      '99000': {
        targetUid: 99000,
        interest: 'interested',
        dealType: 'free',
        quotedFee: 0,
        quotedWagePw: 32_000,
        notes: 'Agent confirms summer move open',
        updatedAt: '2027-03-01',
      },
    }),
  );

  const hydratedBase = {
    clubName: 'Arsenal FC',
    saveDateLabel: '14/03/2027',
    balanceLabel: '£82.5M',
    wageComplianceLabel: '£1.95M/wk / £2.40M/wk',
    canonicalBalanceNum: 82_500_000,
    clubCountry: 'England',
    clubReputation: 8800,
    loansOut: [
      {
        uid: 88101,
        name: 'Loanee Starlet',
        position: 'AM',
        age: 19,
        loanClub: 'Championship Town',
        loanEnd: '2027-05-31',
        apps: '24',
        minutes: 1950,
        rating: 7.28,
        goals: 7,
        assists: 6,
      },
    ],
    decodedPayload: {
      meta: {
        clubName: 'Arsenal FC',
        gameDateIso: '2027-03-14',
        clubCountry: 'England',
        clubReputation: 8800,
      },
      finances: {
        balance: 82_500_000,
        wagePayrollWeekly: 1_950_000,
        wageBudgetWeekly: 2_400_000,
        transferBudgetRemaining: 45_000_000,
      },
      leagueStanding: {
        competitionName: 'Premier League',
        position: 2,
        totalTeams: 20,
        played: 28,
        points: 63,
        goalDiff: 31,
      },
      recruitmentTargets: shortlistTargets,
    },
  } as unknown as Parameters<typeof buildLiveTacticalAnalystContext>[0]['hydratedFmSave'];

  // 1) Rich 28-player shortlist query keeps P1 blocks intact within 15,500 chars without [Context trimmed]
  const shortlistContext = buildLiveTacticalAnalystContext({
    clubName: 'Arsenal FC',
    managerName: 'Mikel Arteta',
    saveDate: '14/03/2027',
    nextFixture: 'Chelsea (H)',
    leagueStandingSub: '#2 · 63 pts',
    wageSpend: '£1.95M/wk / £2.40M/wk',
    balance: '£82.5M',
    players: richSquad,
    matches: richMatches,
    hydratedFmSave: hydratedBase,
    storage,
    userQuery: 'Which shortlisted striker targets should we sign for our dual-phase 4-3-3?',
  });
  assert.ok(
    shortlistContext.length <= MAX_LIVE_ANALYST_CONTEXT_CHARS,
    `Expected <= ${MAX_LIVE_ANALYST_CONTEXT_CHARS}, got ${shortlistContext.length}`,
  );
  assert.equal(shortlistContext.includes('[Context trimmed]'), false);
  assert.ok(
    shortlistContext.includes('R831 High-Press Recruitment Rulebook'),
    'personal_playbook must survive on rich 28-player save',
  );
  assert.ok(
    shortlistContext.includes('VERIFIED FM27 KNOWLEDGE BASE (LIVE GROUNDING'),
    'fm27_knowledge_grounding must survive on rich 28-player save',
  );
  assert.ok(
    shortlistContext.includes('[VERIFIED FM27 AGENT QUOTES LOGGED BY MANAGER]'),
    'shortlist_agent_quotes must survive on rich 28-player save',
  );
  assert.ok(
    shortlistContext.includes('RECENT MATCHES'),
    'recent_matches must survive on rich 28-player save',
  );
  // Non-recap query above 10,000 chars keeps season_recap_awards at P3 and trims/drops it
  assert.ok(shortlistContext.length > LIVE_ANALYST_SOFT_MAX_CHARS);
  assert.equal(
    shortlistContext.includes('SEASON RECAP & AWARDS'),
    false,
    'season_recap_awards must remain P3 and drop on non-recap queries above soft cap',
  );

  // 2) Explicit season recap query promotes season_recap_awards from P3 to P1 and retains it above 10,000 chars
  const recapContext = buildLiveTacticalAnalystContext({
    clubName: 'Arsenal FC',
    managerName: 'Mikel Arteta',
    saveDate: '14/03/2027',
    nextFixture: 'Chelsea (H)',
    leagueStandingSub: '#2 · 63 pts',
    wageSpend: '£1.95M/wk / £2.40M/wk',
    balance: '£82.5M',
    players: richSquad,
    matches: richMatches,
    hydratedFmSave: hydratedBase,
    storage,
    userQuery: 'Give me our season recap and Player of the Season awards summary',
  });
  assert.ok(recapContext.length <= MAX_LIVE_ANALYST_CONTEXT_CHARS);
  assert.equal(recapContext.includes('[Context trimmed]'), false);
  assert.ok(
    recapContext.includes('SEASON RECAP & AWARDS'),
    'season_recap_awards must be promoted to P1 and retained on explicit recap queries',
  );

  // 3) isFastSync fallback chain: decoded.meta.fastSync propagates to buildSeasonRecapReport
  const fastSyncMetaSave = {
    ...hydratedBase,
    fastSync: undefined,
    decodedPayload: {
      ...hydratedBase!.decodedPayload!,
      fastSync: undefined,
      meta: {
        ...hydratedBase!.decodedPayload!.meta,
        fastSync: true,
      },
    },
  } as unknown as Parameters<typeof buildLiveTacticalAnalystContext>[0]['hydratedFmSave'];

  const fastSyncRecapContext = buildLiveTacticalAnalystContext({
    clubName: 'Arsenal FC',
    managerName: 'Mikel Arteta',
    saveDate: '14/03/2027',
    nextFixture: 'Chelsea (H)',
    leagueStandingSub: '#2 · 63 pts',
    wageSpend: '£1.95M/wk / £2.40M/wk',
    balance: '£82.5M',
    players: richSquad,
    matches: richMatches,
    hydratedFmSave: fastSyncMetaSave,
    storage: null,
    userQuery: 'Show my season recap awards',
  });
  assert.ok(
    fastSyncRecapContext.includes('SEASON STATS PENDING (Fast Sync)'),
    'decoded.meta.fastSync must propagate isFastSync: true into buildSeasonRecapReport',
  );
});

test('R863: Latin-folded queriedPlayers surfaces accented players outside top 26 for both accented and ASCII queries', () => {
  const top26: PlayerRecord[] = Array.from({ length: 26 }, (_, i) => ({
    ...samplePlayers[i % samplePlayers.length],
    id: `r863-top-${i}`,
    uid: 50000 + i,
    name: `First Teamer ${String.fromCharCode(65 + i)}`,
    ability: 4.5 - i * 0.02,
    minutes: 2400 - i * 30,
    status: i < 11 ? 'Starter' : 'Rotation',
    teamSlot: 0,
  }));

  const accentedTargets: Array<{ name: string; queries: string[] }> = [
    {
      name: 'Martin Ødegaard',
      queries: ['How is Martin Ødegaard performing?', 'Should Odegaard start at AM?'],
    },
    {
      name: 'Luka Modrić',
      queries: ['Tell me about Luka Modrić', 'Can Modric still play 90 minutes?'],
    },
    {
      name: 'Benjamin Šeško',
      queries: ['Evaluate Benjamin Šeško as a striker', 'Should Sesko lead the line?'],
    },
    {
      name: 'José Giménez',
      queries: ['Check José Giménez defensively', 'Is Gimenez fit for the derby?'],
    },
  ];

  const tailPlayers: PlayerRecord[] = accentedTargets.map((entry, idx) => ({
    ...samplePlayers[idx % samplePlayers.length],
    id: `r863-tail-${idx}`,
    uid: 51000 + idx,
    name: entry.name,
    ability: 2.0,
    minutes: 120,
    status: 'Youth',
    teamSlot: 1,
  }));

  const squad30 = [...top26, ...tailPlayers];

  const genericCtx = buildLiveTacticalAnalystContext({
    clubName: 'Arsenal FC',
    managerName: 'Mikel Arteta',
    saveDate: '14/03/2027',
    nextFixture: 'Chelsea (H)',
    leagueStandingSub: '#2 · 63 pts',
    wageSpend: '£1.95M/wk / £2.40M/wk',
    balance: '£82.5M',
    players: squad30,
    matches: sampleMatches,
    hydratedFmSave: null,
    userQuery: 'Give me an overview of our starting XI',
  });
  const genericSquadSection = genericCtx.slice(genericCtx.indexOf('SQUAD PROFILES & SEASON STATS'));
  for (const target of accentedTargets) {
    assert.equal(
      genericSquadSection.includes(target.name),
      false,
      `Expected ${target.name} to sit outside default top-26 squad profiles`,
    );
  }

  for (const target of accentedTargets) {
    for (const userQuery of target.queries) {
      const ctx = buildLiveTacticalAnalystContext({
        clubName: 'Arsenal FC',
        managerName: 'Mikel Arteta',
        saveDate: '14/03/2027',
        nextFixture: 'Chelsea (H)',
        leagueStandingSub: '#2 · 63 pts',
        wageSpend: '£1.95M/wk / £2.40M/wk',
        balance: '£82.5M',
        players: squad30,
        matches: sampleMatches,
        hydratedFmSave: null,
        userQuery,
      });
      const squadSection = ctx.slice(ctx.indexOf('SQUAD PROFILES & SEASON STATS'));
      assert.ok(
        squadSection.includes(target.name),
        `Expected query "${userQuery}" to surface ${target.name} in SQUAD PROFILES & SEASON STATS`,
      );
    }
  }
});

test('R863: dense 45-player save promotes season_recap_awards to P0 retaining all club awards within 15,500 chars while preserving R831 and R470', () => {
  const denseSquad: PlayerRecord[] = Array.from({ length: 45 }, (_, i) => ({
    ...samplePlayers[i % samplePlayers.length],
    id: `r863-dense-p-${i}`,
    uid: 60000 + i,
    name: `Dense Squad Player ${i + 1}`,
    age: i < 8 ? 20 : 25 + (i % 7),
    ability: 4.5 - i * 0.04,
    potential: 4.8 - i * 0.03,
    minutes: i < 20 ? 2200 - i * 60 : 400,
    apps: i < 20 ? `${26 - Math.floor(i / 2)}` : '6 (4)',
    goals: i === 0 ? 24 : i < 15 ? Math.max(0, 14 - i) : 0,
    xG: i === 0 ? 19.2 : i < 15 ? Math.max(0.2, 11.5 - i * 0.7) : 0.1,
    assists: i === 1 ? 16 : i < 15 ? Math.max(0, 10 - Math.floor(i / 2)) : 0,
    xA: i === 1 ? 12.8 : i < 15 ? Math.max(0.2, 8.2 - i * 0.4) : 0.1,
    rating: Number((7.58 - i * 0.025).toFixed(2)),
    status: i < 11 ? 'Starter' : i < 26 ? 'Rotation' : 'Youth',
    teamSlot: i < 26 ? 0 : 1,
    contractEnd: '2029-06-30',
    wage: '£65k/wk',
    wageNum: 65_000,
  }));

  const denseMatches: MatchLogEntry[] = Array.from({ length: 15 }, (_, i) => ({
    id: `r863-m-${i}`,
    eventNumber: i + 1,
    date: `2027-02-${String(i + 1).padStart(2, '0')}`,
    competition: 'Premier League',
    opponent: `Dense Opponent FC ${i + 1}`,
    venue: i % 2 === 0 ? 'H' : 'A',
    result: i % 5 === 4 ? 'D' : 'W',
    score: i % 5 === 4 ? '1-1' : '3-1',
    xGFor: 2.35,
    xGAgainst: 0.85,
    possession: 61,
    passCompletion: 87,
    shotsFor: '17',
    shotsAgainst: '7',
    cccFor: 4,
    cccAgainst: 1,
    goalTimeline: "14' Dense Squad Player 1",
    potm: 'Dense Squad Player 1',
    defensiveWatchpoints: 'Track far-post runs',
    tacticalAudit: 'High press controlled midfield',
  }));

  const denseShortlist = Array.from({ length: 60 }, (_, i) => ({
    uid: 70000 + i,
    name: `Dense Target ${i + 1}`,
    club: `Rival Club ${i + 1}`,
    position: i % 3 === 0 ? 'ST' : i % 3 === 1 ? 'MC' : 'DC',
    age: 20 + (i % 7),
    nationality: 'England',
    value: '£12M - £18M',
    wageNum: 42_000,
    contractEnd: '2028-06-30',
    attributes: {
      pace: 16,
      acceleration: 16,
      stamina: 15,
      finishing: 15,
      passing: 14,
      decisions: 15,
      anticipation: 15,
      workRate: 15,
      tackling: 14,
      marking: 14,
    },
  }));

  const denseStaff = Array.from({ length: 15 }, (_, i) => ({
    uid: 80000 + i,
    name: `Dense Staff ${i + 1}`,
    role: i === 0 ? 'Assistant Manager' : i < 6 ? 'Coach' : i < 11 ? 'Scout' : 'Physio',
    age: 36 + i,
    wageNum: 6500,
    contractEnd: '2029-06-30',
    attributes: {
      attacking: 15,
      defending: 15,
      tactical: 16,
      judgingPlayerAbility: 15,
      judgingPlayerPotential: 16,
      physiotherapy: 15,
      sportsScience: 14,
      motivation: 15,
      determination: 15,
      levelOfDiscipline: 15,
    },
  }));

  const denseLoansOut = Array.from({ length: 10 }, (_, i) => ({
    uid: 85000 + i,
    name: `Dense Loanee ${i + 1}`,
    position: i % 2 === 0 ? 'AM' : 'ST',
    age: 19 + (i % 3),
    loanClub: `Loan Club ${i + 1}`,
    loanEnd: '2027-05-31',
    apps: `${20 + i}`,
    minutes: 1600 + i * 70,
    rating: Number((7.35 - i * 0.04).toFixed(2)),
    goals: 9 - Math.min(i, 6),
    assists: 6 - Math.min(i, 4),
  }));

  const denseHydrated = {
    clubName: 'Arsenal FC',
    saveDateLabel: '14/03/2027',
    balanceLabel: '£82.5M',
    wageComplianceLabel: '£1.95M/wk / £2.40M/wk',
    canonicalBalanceNum: 82_500_000,
    clubCountry: 'England',
    clubReputation: 8800,
    loansOut: denseLoansOut,
    decodedPayload: {
      meta: {
        clubName: 'Arsenal FC',
        gameDateIso: '2027-03-14',
        clubCountry: 'England',
        clubReputation: 8800,
      },
      finances: {
        balance: 82_500_000,
        wagePayrollWeekly: 1_950_000,
        wageBudgetWeekly: 2_400_000,
        transferBudgetRemaining: 45_000_000,
      },
      leagueStanding: {
        competitionName: 'Premier League',
        position: 1,
        totalTeams: 20,
        played: 30,
        points: 72,
        goalDiff: 41,
      },
      recruitmentTargets: denseShortlist,
      staff: denseStaff,
    },
  } as unknown as Parameters<typeof buildLiveTacticalAnalystContext>[0]['hydratedFmSave'];

  const expectedRecap = buildSeasonRecapReport({
    clubName: 'Arsenal FC',
    saveDate: '14/03/2027',
    players: denseSquad,
    matches: denseMatches,
    loansOut: denseHydrated?.loansOut ?? null,
    leagueStanding: denseHydrated!.decodedPayload!.leagueStanding ?? null,
    bankBalance: 82_500_000,
    tacticFormation: null,
    currencySymbol: '£',
    isFastSync: false,
  });
  assert.ok(expectedRecap.awards.length >= 4, 'Expected dense fixture to produce multiple awards');

  const recapCtx = buildLiveTacticalAnalystContext({
    clubName: 'Arsenal FC',
    managerName: 'Mikel Arteta',
    saveDate: '14/03/2027',
    nextFixture: 'Chelsea (H)',
    leagueStandingSub: '#1 · 72 pts',
    wageSpend: '£1.95M/wk / £2.40M/wk',
    balance: '£82.5M',
    players: denseSquad,
    matches: denseMatches,
    hydratedFmSave: denseHydrated,
    userQuery: 'Give me a season recap and awards',
  });

  assert.ok(
    recapCtx.length <= MAX_LIVE_ANALYST_CONTEXT_CHARS,
    `Expected <= ${MAX_LIVE_ANALYST_CONTEXT_CHARS}, got ${recapCtx.length}`,
  );
  assert.equal(recapCtx.includes('[Context trimmed]'), false);
  assert.ok(recapCtx.includes('SEASON RECAP & AWARDS'));
  for (const award of expectedRecap.awards) {
    assert.ok(
      recapCtx.includes(award.title) && recapCtx.includes(award.winnerName),
      `Expected club award "${award.title}: ${award.winnerName}" to survive dense P0 season recap promotion`,
    );
  }

  // Non-recap query on the same dense save keeps season_recap_awards at P3 and omits it
  const nonRecapCtx = buildLiveTacticalAnalystContext({
    clubName: 'Arsenal FC',
    managerName: 'Mikel Arteta',
    saveDate: '14/03/2027',
    nextFixture: 'Chelsea (H)',
    leagueStandingSub: '#1 · 72 pts',
    wageSpend: '£1.95M/wk / £2.40M/wk',
    balance: '£82.5M',
    players: denseSquad,
    matches: denseMatches,
    hydratedFmSave: denseHydrated,
    userQuery: 'How should we set up our pressing trap against Chelsea?',
  });
  assert.equal(nonRecapCtx.includes('SEASON RECAP & AWARDS'), false);

  // R470 guard: zero Club DNA storage reads when no shortlist targets exist
  const readKeys: string[] = [];
  const spyStorage = {
    getItem: (key: string) => {
      readKeys.push(key);
      return null;
    },
    setItem: () => {},
    removeItem: () => {},
  };
  buildLiveTacticalAnalystContext({
    clubName: 'Arsenal FC',
    managerName: 'Mikel Arteta',
    saveDate: '14/03/2027',
    nextFixture: 'Chelsea (H)',
    leagueStandingSub: '#1 · 72 pts',
    wageSpend: '£1.95M/wk / £2.40M/wk',
    balance: '£82.5M',
    players: denseSquad,
    matches: denseMatches,
    hydratedFmSave: null,
    storage: spyStorage,
    userQuery: 'Give me a season recap and awards',
  });
  assert.equal(
    readKeys.some((k) => k.toLowerCase().includes('club_dna') || k.toLowerCase().includes('dna')),
    false,
    `Expected zero Club DNA reads without shortlist targets, got: ${JSON.stringify(readKeys)}`,
  );
});

test('R863: applyAnalystPlayerUpdates prevents wrong-player overwrites, merges split updates, folds Latin letters, and skips no-op diffs', () => {
  const squad: PlayerRecord[] = [
    {
      ...samplePlayers[0],
      id: 'p-bernardo',
      name: 'Bernardo Silva',
      ipRole: 'Wide Playmaker',
      oopRole: 'Tracking Winger',
      status: 'Starter',
      notes: 'Original Bernardo note',
    },
    {
      ...samplePlayers[1],
      id: 'p-rodri',
      name: 'Rodri',
      ipRole: 'Deep-Lying Playmaker',
      oopRole: 'Holding Midfielder',
      status: 'Starter',
      notes: 'Original Rodri note',
    },
    {
      ...samplePlayers[1],
      id: 'p-saka',
      name: 'Bukayo Saka',
      ipRole: 'Winger',
      oopRole: 'Tracking Winger',
      status: 'Starter',
      goals: 5,
      assists: 4,
      minutes: 900,
      apps: '10',
      notes: 'Existing Saka note',
    },
    {
      ...samplePlayers[1],
      id: 'p-odegaard',
      name: 'Martin Ødegaard',
      ipRole: 'Attacking Midfielder',
      oopRole: 'Pressing Attacking Midfielder',
      status: 'Starter',
      notes: 'Captain',
    },
    {
      ...samplePlayers[1],
      id: 'p-peeters',
      name: 'Bram Peeters',
      ipRole: 'Central Midfielder',
      oopRole: 'Holding Midfielder',
      status: 'Rotation',
      notes: 'Squad midfielder',
    },
    {
      ...samplePlayers[0],
      id: 'p-dv-1',
      name: 'Tom De Vries',
      status: 'Starter',
      notes: 'Twin 1',
    },
    {
      ...samplePlayers[1],
      id: 'p-dv-2',
      name: 'Jan De Vries',
      status: 'Rotation',
      notes: 'Twin 2',
    },
  ];

  // 1. Unlisted players with shared surname or name prefix never overwrite Bernardo Silva or Rodri
  const wrongPlayerRes = applyAnalystPlayerUpdates(squad, [
    { name: 'António Silva', ipRole: 'Ball-Playing Centre-Back', notes: 'Should skip' },
    { name: 'Rodrigo Muniz', ipRole: 'Target Centre Forward', notes: 'Should skip' },
  ]);
  assert.deepEqual(wrongPlayerRes.matchedNames, []);
  assert.equal(wrongPlayerRes.updatedPlayers[0], squad[0]);
  assert.equal(wrongPlayerRes.updatedPlayers[1], squad[1]);

  // 2. Single-token surname "Peeters" still updates Bram Peeters; ambiguous "De Vries" matches neither twin;
  //    ASCII "Martin Odegaard" matches "Martin Ødegaard" via Latin transliteration
  const surnameAndLatinRes = applyAnalystPlayerUpdates(squad, [
    { name: 'Peeters', ipRole: 'Deep-Lying Playmaker', notes: '' },
    { name: 'De Vries', status: 'Injured', notes: 'Ambiguous' },
    { name: 'Martin Odegaard', notes: 'Set-piece leader' },
  ]);
  assert.deepEqual(surnameAndLatinRes.matchedNames, ['Martin Ødegaard', 'Bram Peeters']);
  assert.equal(surnameAndLatinRes.updatedPlayers[3].notes, 'Set-piece leader');
  assert.equal(surnameAndLatinRes.updatedPlayers[4].ipRole, 'Deep-Lying Playmaker');
  assert.equal(surnameAndLatinRes.updatedPlayers[5], squad[5]);
  assert.equal(surnameAndLatinRes.updatedPlayers[6], squad[6]);

  // 3. Split updates for Bukayo Saka merge ipRole, oopRole, notes, and additive match deltas
  const mergedRes = applyAnalystPlayerUpdates(squad, [
    {
      name: 'Bukayo Saka',
      ipRole: 'Inside Forward',
      goalsAdded: 1,
      minutesAdded: 45,
      notes: 'Cut inside onto left foot',
    },
    {
      name: 'Bukayo Saka',
      oopRole: 'Pressing Winger',
      goalsAdded: 1,
      assistsAdded: 2,
      minutesAdded: 45,
      notes: '',
    },
  ]);
  assert.deepEqual(mergedRes.matchedNames, ['Bukayo Saka']);
  const updatedSaka = mergedRes.updatedPlayers[2];
  assert.equal(updatedSaka.ipRole, 'Inside Forward');
  assert.equal(updatedSaka.oopRole, 'Pressing Winger');
  assert.equal(updatedSaka.goals, 7);
  assert.equal(updatedSaka.assists, 6);
  assert.equal(updatedSaka.minutes, 990);
  assert.equal(updatedSaka.apps, '11');
  assert.equal(updatedSaka.notes, 'Cut inside onto left foot');

  // 4. No-op updates (dropped Mezzala + empty notes, or identical values) return matchedNames: []
  const noOpRes = applyAnalystPlayerUpdates(squad, [
    { name: 'Bukayo Saka', ipRole: 'Mezzala', notes: '' },
    { name: 'Bukayo Saka', ipRole: 'Winger', status: 'Starter', notes: 'Existing Saka note' },
  ]);
  assert.deepEqual(noOpRes.matchedNames, []);
  assert.equal(noOpRes.updatedPlayers[2], squad[2]);
});

test('R905: diagnoseTacticalAnalystPayload flags unscrubbed pipe/Markdown CA/PA tables and passes after scrubbing or clean FM import', async () => {
  const { diagnoseTacticalAnalystPayload } = await import('./analystPayload.ts');
  const { scrubRawCaPaTokens } = await import('./caPaPrivacy.ts');
  const { parseFmStructuredExport } = await import('./fmFileImporter.ts');

  const baseState = {
    clubName: 'Arsenal',
    managerName: 'Boss',
    saveDate: '15 Feb 2027',
    nextFixture: 'vs Chelsea',
    leagueStandingSub: '#1 · 62 pts',
    wageSpend: '£2,400,000/wk',
    balance: '£85,000,000',
    players: [],
    matches: [],
    hydratedFmSave: null,
  };

  const unscrubbedPipeTable = [
    '[IMPORTED FM27 CSV EXPORT: squad.csv | Type: FM_ATTRIBUTES_TABLE | Rows: 2]',
    'Name | Pos | CA | PA | Pac',
    'Bukayo Saka | AM (R) | 172 | 184 | 16',
    'Martin Odegaard | M (C) | 168 | 182 | 14',
  ].join('\n');

  const leakedReport = diagnoseTacticalAnalystPayload(baseState, {
    liveAppContextOverride: 'Clean live context.',
    importedFileContext: unscrubbedPipeTable,
  });
  assert.equal(leakedReport.privacyAudit.zeroRawCaPa, false);
  assert.ok(leakedReport.privacyAudit.flaggedTokens.some((t) => t.includes('172')));
  assert.ok(leakedReport.privacyAudit.flaggedTokens.some((t) => t.includes('184')));

  const scrubbedReport = diagnoseTacticalAnalystPayload(baseState, {
    liveAppContextOverride: 'Clean live context.',
    importedFileContext: scrubRawCaPaTokens(unscrubbedPipeTable),
  });
  assert.equal(scrubbedReport.privacyAudit.zeroRawCaPa, true);

  const importedCsv = parseFmStructuredExport(
    [
      'Name,Pos,CA,PA,Pac,Sta,Pas',
      'Bukayo Saka,AM (R),172,184,16,15,15',
      'Martin Odegaard,M (C),168,182,14,16,18',
    ].join('\n'),
    'squad.csv',
  );
  const cleanImportReport = diagnoseTacticalAnalystPayload(baseState, {
    liveAppContextOverride: 'Clean live context.',
    importedFileContext: importedCsv.promptContext,
  });
  assert.equal(cleanImportReport.privacyAudit.zeroRawCaPa, true);
});

test('promotes queried P3 analytical blocks to P1 on 25-player and dense 45-player saves while keeping unqueried turns lazy and respecting !gov and R470 guards', () => {
  // Deterministic query-intent matcher sanity checks
  assert.equal(isMentoringQuery('Suggest mentoring groups for our youth'), true);
  assert.equal(isMentoringQuery('Who are our bad influences in the dressing room?'), true);
  assert.equal(isMentoringQuery('Who is injured?'), false);
  assert.equal(isMentoringQuery(''), false);

  assert.equal(isPressingLeadersQuery('Who are our pressing leaders?'), true);
  assert.equal(isPressingLeadersQuery('Show pressures per 90 stats'), true);
  assert.equal(isPressingLeadersQuery('What is our transfer budget?'), false);

  assert.equal(isCaptaincyQuery('Who should be our next captain?'), true);
  assert.equal(isCaptaincyQuery('Run a leadership succession audit'), true);
  assert.equal(isCaptaincyQuery('How are our finances?'), false);

  assert.equal(isThreeTierDepthQuery('Show our 3-tier depth across positions'), true);
  assert.equal(isThreeTierDepthQuery('Where is our squad depth thinnest?'), true);
  assert.equal(isThreeTierDepthQuery('Who scored last game?'), false);

  assert.equal(isPlayVsInstructionsQuery('Check play vs instructions alignment'), true);
  assert.equal(isPlayVsInstructionsQuery('Are we following our team instructions?'), true);
  assert.equal(isPlayVsInstructionsQuery('Who is out of contract?'), false);

  const buildRealisticSquad = (count: number): PlayerRecord[] => {
    const positions = ['GK', 'DR', 'DC', 'DC', 'DL', 'DM', 'MC', 'MC', 'AMR', 'AML', 'ST'];
    return Array.from({ length: count }, (_, i) => ({
      ...samplePlayers[i % samplePlayers.length],
      id: `p3-promo-${i}`,
      uid: 91000 + i,
      name: `Squad Member ${i + 1}`,
      position: positions[i % positions.length],
      age: i === 0 ? 30 : i < 6 ? 27 : i < 16 ? 24 : 19,
      ability: Math.max(2.0, 4.5 - i * 0.05),
      potential: Math.max(2.5, 4.8 - i * 0.04),
      minutes: i < 18 ? 1800 - i * 50 : 320,
      apps: i < 18 ? `${20 - Math.floor(i / 2)}` : '5 (2)',
      rating: Number((7.45 - i * 0.02).toFixed(2)),
      status: i < 11 ? 'Starter' : i < 22 ? 'Rotation' : 'Youth',
      teamSlot: i < 24 ? 0 : 1,
      personality:
        i === 1
          ? 'Model Citizen'
          : i === 2
            ? 'Model Professional'
            : i === 18
              ? 'Temperamental'
              : 'Professional',
      contractEnd: '2029-06-30',
      wage: '£45k/wk',
      wageNum: 45_000,
      pressuresAttempted: i === 0 ? 0 : 180 - i * 3,
      pressuresCompleted: i === 0 ? 0 : 68 - i,
      pressuresPer90: i === 0 ? 0 : Number((18.4 - i * 0.25).toFixed(1)),
      pressureSuccessPct: i === 0 ? undefined : 38,
      attributes: {
        ...samplePlayers[i % samplePlayers.length].attributes,
        leadership: i === 1 ? 18 : i === 2 ? 16 : 11,
        determination: i === 18 ? 5 : 16,
        teamwork: 15,
        workRate: 16,
        stamina: 15,
      },
    }));
  };

  const tenMatches: MatchLogEntry[] = Array.from({ length: 10 }, (_, i) => ({
    id: `p3-m-${i}`,
    eventNumber: i + 1,
    date: `2027-02-${String(i + 1).padStart(2, '0')}`,
    competition: 'Premier League',
    opponent: `League Rival ${i + 1}`,
    venue: i % 2 === 0 ? 'H' : 'A',
    result: i % 4 === 3 ? 'D' : 'W',
    score: i % 4 === 3 ? '1-1' : '2-0',
    xGFor: 2.1,
    xGAgainst: 0.75,
    possession: 59,
    passCompletion: 86,
    shotsFor: '15',
    shotsAgainst: '7',
    cccFor: 3,
    cccAgainst: 1,
    goalTimeline: "22' Squad Member 10",
    potm: 'Squad Member 10',
    defensiveWatchpoints: 'Track overlap',
    tacticalAudit: 'Controlled midfield',
  }));

  const hydratedNoGov = {
    clubName: 'Arsenal FC',
    saveDateLabel: '14/03/2027',
    balanceLabel: '£70M',
    wageComplianceLabel: '£1.8M/wk / £2.2M/wk',
    canonicalBalanceNum: 70_000_000,
    clubCountry: 'England',
    clubReputation: 8600,
    lastMatchTactic: {
      tacticName: 'High-Press 4-3-3',
      inPossessionFormation: '4-3-3 DM Wide',
      outOfPossessionFormation: '4-4-2',
      mentality: 'Positive',
      styleName: 'Gegenpress',
      tacticalEffectivenessScore: 84,
      teamInstructions: {
        inPossession: ['Shorter Passing', 'Work Ball Into Box'],
        outOfPossession: ['High Press', 'Trigger Press More Often'],
        inTransition: ['Counter-Press'],
      },
      starters: [],
      substitutes: [],
      tacticalEffectivenessNotes: [],
    },
    decodedPayload: {
      meta: { clubName: 'Arsenal FC', gameDateIso: '2027-03-14', clubCountry: 'England' },
      finances: {
        balance: 70_000_000,
        wagePayrollWeekly: 1_800_000,
        wageBudgetWeekly: 2_200_000,
        transferBudgetRemaining: 40_000_000,
      },
      leagueStanding: {
        competitionName: 'Premier League',
        position: 1,
        totalTeams: 20,
        played: 28,
        points: 68,
        goalDiff: 38,
      },
    },
  } as unknown as Parameters<typeof buildLiveTacticalAnalystContext>[0]['hydratedFmSave'];

  const squad25 = buildRealisticSquad(25);
  const base25Input = {
    clubName: 'Arsenal FC',
    managerName: 'Mikel Arteta',
    saveDate: '14/03/2027',
    nextFixture: 'Chelsea (H)',
    leagueStandingSub: '#1 · 68 pts',
    wageSpend: '£1.8M/wk / £2.2M/wk',
    balance: '£70M',
    players: squad25,
    matches: tenMatches,
    hydratedFmSave: hydratedNoGov,
  };

  const topicCases: ReadonlyArray<{
    name: string;
    query: string;
    marker: string;
    noGov?: boolean;
  }> = [
    {
      name: 'mentoring_optimizer',
      query: 'Recommend mentoring groups and flag bad influences',
      marker: 'MENTORING',
    },
    {
      name: 'pressing_leaders',
      query: 'Who are our pressing leaders by pressures per 90?',
      marker: 'PRESSING',
    },
    {
      name: 'captaincy_audit',
      query: 'Who should be our club captain and vice-captain?',
      marker: 'CAPTAINCY & SUCCESSION AUDIT',
      noGov: true,
    },
    {
      name: 'three_tier_depth',
      query: 'Audit our 3-tier depth and thin positions',
      marker: '3-TIER',
    },
    {
      name: 'play_vs_instructions',
      query: 'Check play vs instructions tactical alignment',
      marker: 'PLAY VS INSTRUCTIONS',
    },
  ];

  // 1. 25-player save: each direct query promotes its matching report
  for (const tc of topicCases) {
    const ctx = buildLiveTacticalAnalystContext({
      ...base25Input,
      hydratedFmSave: tc.noGov ? null : hydratedNoGov,
      userQuery: tc.query,
    });
    assert.ok(
      ctx.includes(tc.marker),
      `Expected ${tc.name} ("${tc.marker}") to be promoted on 25-player save for query "${tc.query}"`,
    );
    assert.ok(ctx.length <= MAX_LIVE_ANALYST_CONTEXT_CHARS);
    assert.equal(ctx.includes('[Context trimmed]'), false);
  }

  // 2. Unrelated query on the same 25-player save omits all five P3 blocks when above soft cap
  const unrelatedCtx = buildLiveTacticalAnalystContext({
    ...base25Input,
    userQuery: 'Summarise our recent league form',
  });
  const unrelatedNoGovCtx = buildLiveTacticalAnalystContext({
    ...base25Input,
    hydratedFmSave: null,
    userQuery: 'Summarise our recent league form',
  });
  for (const tc of topicCases) {
    const targetCtx = tc.noGov ? unrelatedNoGovCtx : unrelatedCtx;
    assert.equal(
      targetCtx.includes(tc.marker),
      false,
      `Expected unrelated query to omit ${tc.name} ("${tc.marker}")`,
    );
  }

  // 3. Dense 45-player save: stays <= 15,500 chars with no [Context trimmed], preserves P0 & R470 zero-read guard
  const squad45 = buildRealisticSquad(45);
  for (const tc of topicCases) {
    const readKeys: string[] = [];
    const spyStorage = {
      getItem: (key: string) => {
        readKeys.push(key);
        return null;
      },
      setItem: () => {},
      removeItem: () => {},
    };
    const denseCtx = buildLiveTacticalAnalystContext({
      ...base25Input,
      hydratedFmSave: tc.noGov ? null : hydratedNoGov,
      players: squad45,
      storage: spyStorage,
      userQuery: tc.query,
    });
    assert.ok(
      denseCtx.length <= MAX_LIVE_ANALYST_CONTEXT_CHARS,
      `Expected dense ${tc.name} context <= ${MAX_LIVE_ANALYST_CONTEXT_CHARS}, got ${denseCtx.length}`,
    );
    assert.equal(denseCtx.includes('[Context trimmed]'), false);
    assert.ok(denseCtx.includes('CLUB SNAPSHOT'));
    assert.ok(denseCtx.includes('SQUAD PROFILES'));
    assert.ok(
      denseCtx.includes(tc.marker),
      `Expected ${tc.name} ("${tc.marker}") to appear on dense 45-player save`,
    );
    assert.equal(
      readKeys.some((k) => k.toLowerCase().includes('club_dna') || k.toLowerCase().includes('dna')),
      false,
      `Expected zero Club DNA reads without shortlist targets on ${tc.name}, got: ${JSON.stringify(readKeys)}`,
    );
  }

  // 4. Preserves !gov guard on captaincy_audit when decoded governance already supplies captaincy at P0
  const hydratedWithGov = {
    ...hydratedNoGov,
    decodedPayload: {
      ...hydratedNoGov!.decodedPayload,
      governance: {
        captainUid: 91001,
        captainName: 'Squad Member 2',
        viceCaptainUid: 91002,
        viceCaptainName: 'Squad Member 3',
        promises: [],
      },
    },
  } as unknown as Parameters<typeof buildLiveTacticalAnalystContext>[0]['hydratedFmSave'];
  const govCaptainCtx = buildLiveTacticalAnalystContext({
    ...base25Input,
    hydratedFmSave: hydratedWithGov,
    userQuery: 'Who should be our club captain?',
  });
  assert.equal(govCaptainCtx.includes('=== CAPTAINCY & SUCCESSION AUDIT ==='), false);
});

test('appends bounded, CA/PA-scrubbed, delimiter-safe manager notes to recent_matches while leaving empty notes unchanged', () => {
  const baseMatch: MatchLogEntry = {
    id: 'note-m-1',
    eventNumber: 1,
    date: '2027-02-20',
    competition: 'Premier League',
    opponent: 'Tottenham',
    venue: 'H',
    result: 'W',
    score: '3-1',
    xGFor: 2.45,
    xGAgainst: 0.8,
    possession: 60,
    passCompletion: 88,
    shotsFor: '16',
    shotsAgainst: '6',
    cccFor: 4,
    cccAgainst: 1,
    goalTimeline: "12' Saka",
    potm: 'Saka',
    defensiveWatchpoints: '',
    tacticalAudit: '',
  };

  // 1. Populated note with newlines, pipes, and raw CA/PA tokens
  const longNoteWithSecrets =
    'Switched to mid-block\n\tafter 60m | shut down Son | CA: 172 and PA 185 target looked sharp ' +
    'while controlling transitions across the right half-space for the final thirty minutes.';
  const ctxWithNotes = buildLiveTacticalAnalystContext({
    clubName: 'Arsenal FC',
    managerName: 'Boss',
    saveDate: '21/02/2027',
    nextFixture: 'Chelsea (A)',
    leagueStandingSub: '#1',
    wageSpend: '£1.8M/wk',
    balance: '£70M',
    players: samplePlayers,
    matches: [
      { ...baseMatch, managerNote: longNoteWithSecrets },
      {
        ...baseMatch,
        id: 'note-m-2',
        eventNumber: 2,
        date: '2027-02-14',
        opponent: 'Everton',
        managerNote: '   \n\t  ',
      },
      { ...baseMatch, id: 'note-m-3', eventNumber: 3, date: '2027-02-07', opponent: 'Fulham' },
    ],
    hydratedFmSave: null,
  });

  const recentLine = ctxWithNotes.split('\n').find((line) => line.startsWith('Recent Results:'));
  assert.ok(recentLine, 'Expected Recent Results line');

  // Pipe inside note must be replaced with '/' so ' | ' still splits into exactly 3 match entries
  const matchSegments = recentLine.replace(/^Recent Results:\s*/, '').split(' | ');
  assert.equal(matchSegments.length, 3);

  // First match carries bounded, scrubbed note
  const noteMatch = matchSegments[0].match(/ \[Note: (.+)\]$/);
  assert.ok(noteMatch, `Expected [Note: ...] on Tottenham row, got: ${matchSegments[0]}`);
  assert.ok(
    noteMatch[1].length <= 100,
    `Expected fullText note <= 100 chars, got ${noteMatch[1].length}`,
  );
  assert.equal(noteMatch[1].includes('|'), false);
  assert.equal(noteMatch[1].includes('\n'), false);
  assert.equal(/\bCA\s*[:=]?\s*172|\bPA\s*[:=]?\s*185/i.test(noteMatch[1]), false);
  assert.ok(noteMatch[1].includes('Switched to mid-block after 60m / shut down Son'));

  // Whitespace-only and undefined notes emit no [Note: ...] suffix
  assert.equal(matchSegments[1].includes('[Note:'), false);
  assert.equal(matchSegments[2].includes('[Note:'), false);

  // 2. Six populated notes stay well within MAX_LIVE_ANALYST_CONTEXT_CHARS
  const sixNotedMatches: MatchLogEntry[] = Array.from({ length: 6 }, (_, i) => ({
    ...baseMatch,
    id: `note-6-${i}`,
    eventNumber: i + 1,
    date: `2027-02-${String(20 - i).padStart(2, '0')}`,
    opponent: `Opponent ${i + 1}`,
    managerNote: `Tactical note ${i + 1}: pressed high early then dropped into a compact 4-4-2 mid-block after taking the lead to protect legs for midweek.`,
  }));
  const sixCtx = buildLiveTacticalAnalystContext({
    clubName: 'Arsenal FC',
    managerName: 'Boss',
    saveDate: '21/02/2027',
    nextFixture: 'Chelsea (A)',
    leagueStandingSub: '#1',
    wageSpend: '£1.8M/wk',
    balance: '£70M',
    players: samplePlayers,
    matches: sixNotedMatches,
    hydratedFmSave: null,
  });
  assert.ok(sixCtx.length <= MAX_LIVE_ANALYST_CONTEXT_CHARS);
  assert.equal(sixCtx.includes('[Context trimmed]'), false);
});

test('R913: buildLiveTacticalAnalystContextAsync matches sync output on cold cache across dynamic domain intents and honors AbortSignal', async () => {
  const baseState = {
    clubName: 'Arsenal FC',
    managerName: 'Boss',
    saveDate: '21/02/2027',
    nextFixture: 'Chelsea (A)',
    leagueStandingSub: '#1',
    wageSpend: '£1.8M/wk',
    balance: '£70M',
    players: samplePlayers,
    matches: [],
    hydratedFmSave: null,
    storage: null,
  };

  for (const userQuery of [
    'Who is injured right now?',
    'Build our mentoring groups and leadership plan',
    'Give me our 3-tier squad depth audit',
    'Show our season recap and club awards',
  ]) {
    const syncCtx = buildLiveTacticalAnalystContext({ ...baseState, userQuery });
    const asyncCtx = await buildLiveTacticalAnalystContextAsync({ ...baseState, userQuery });
    assert.equal(asyncCtx, syncCtx, `Expected exact async/sync parity for "${userQuery}"`);
  }

  const aborted = new AbortController();
  aborted.abort();
  assert.equal(
    await buildLiveTacticalAnalystContextAsync(
      { ...baseState, userQuery: 'Build our mentoring groups' },
      { signal: aborted.signal },
    ),
    null,
  );
});

test('decouples mentoring and tactical-depth signal analyzers from P3 budget gating and includes decoded set pieces in wantKnowledge', async () => {
  const positions = [
    'GK',
    'D (R)',
    'D (C)',
    'D (C)',
    'D (L)',
    'DM',
    'M (C)',
    'AM (R)',
    'AM (C)',
    'AM (L)',
    'ST (C)',
  ];
  const fullSquad: PlayerRecord[] = Array.from({ length: 35 }, (_, idx) => ({
    ...samplePlayers[idx % samplePlayers.length],
    id: `full-p-${idx + 1}`,
    uid: 80000 + idx + 1,
    number: idx + 1,
    name: idx === 0 ? 'Vince Mercenary' : `Full Save Player ${idx + 1}`,
    position: positions[idx % positions.length],
    age: idx === 0 ? 31 : 20 + (idx % 10),
    status: idx < 11 ? 'Starter' : idx < 22 ? 'Rotation' : 'Surplus',
    personality: idx === 0 ? 'Slack' : idx < 5 ? 'Model Professional' : 'Balanced',
    attributes:
      idx === 0
        ? { ...samplePlayers[0].attributes, determination: 6 }
        : samplePlayers[idx % samplePlayers.length].attributes,
    ability: 3.5,
    potential: 4.0,
    condition: 96,
    sharpness: 92,
    minutes: 900,
    apps: '10',
  }));

  const mismatchMatches: MatchLogEntry[] = [1, 2, 3, 4].map((n) => ({
    id: `mm-${n}`,
    eventNumber: n,
    date: `2027-02-0${n}`,
    competition: 'Premier League',
    opponent: `Rival ${n}`,
    venue: n % 2 === 0 ? 'A' : 'H',
    result: 'L',
    score: '0-2',
    xGFor: 0.5,
    xGAgainst: 2.1,
    possession: 38,
    passCompletion: 72,
    shotsFor: '6',
    shotsAgainst: '18',
    cccFor: 0,
    cccAgainst: 4,
    goalTimeline: '',
    potm: '',
    defensiveWatchpoints: '',
    tacticalAudit: '',
  }));

  const hydratedWithSetPieces = {
    decodedPayload: {
      meta: {
        clubName: 'KVV Zelzate',
        gameVersion: '27.2.1',
        buildNumber: 2536568,
        gameDateIso: '2027-02-21',
      },
      setPieces: {
        totalSlots: 2,
        routines: [{ name: 'Near Post Overload' }, { name: 'Zonal Six-Yard Box' }],
      },
      activeInjuries: [],
      activeSuspensions: [],
      upcomingFixtures: [],
    },
  } as unknown as Parameters<typeof buildLiveTacticalAnalystContext>[0]['hydratedFmSave'];

  const fullSaveState: Parameters<typeof buildLiveTacticalAnalystContext>[0] = {
    clubName: 'KVV Zelzate',
    managerName: 'Boss',
    saveDate: '21/02/2027',
    nextFixture: 'KAA Gent (H)',
    leagueStandingSub: '#4 in Eerste Nationale VV',
    wageSpend: '£45K/wk',
    balance: '£1.2M',
    players: fullSquad,
    matches: mismatchMatches,
    hydratedFmSave: hydratedWithSetPieces,
    liveLastMatchTactic: {
      tacticName: 'High-Press Control 4-3-3',
      inPossessionFormation: '4-3-3 DM Wide',
      outOfPossessionFormation: '4-4-2',
      mentality: 'Positive',
      styleName: 'Gegenpress',
      tacticalEffectivenessScore: 68,
      teamInstructions: {
        inPossession: ['Shorter Passing', 'Work Ball Into Box', 'Play Out Of Defence'],
        inTransition: ['Counter-Press', 'Counter'],
        outOfPossession: ['Much More Often', 'Higher Defensive Line', 'High Press'],
      },
      starters: [],
      substitutes: [],
      tacticalEffectivenessNotes: [],
    } as unknown as Parameters<typeof buildLiveTacticalAnalystContext>[0]['liveLastMatchTactic'],
    userQuery: 'How should we set up for the next match?',
    storage: null,
  };

  const syncCtx = buildLiveTacticalAnalystContext(fullSaveState);
  const asyncCtx = await buildLiveTacticalAnalystContextAsync(fullSaveState);
  assert.ok(asyncCtx, 'Expected non-null async context');
  assert.ok(
    syncCtx.length >= 10_000,
    `Expected full-save context >= 10,000 chars so P3 budget is saturated, got ${syncCtx.length}`,
  );
  assert.equal(
    asyncCtx,
    syncCtx,
    'Expected exact sync-vs-async parity on saturated 35-player save',
  );
  assert.ok(asyncCtx.includes('VERIFIED FM27 KNOWLEDGE BASE'));
  // Unpromoted P3 prose blocks remain omitted when P0-P2 saturate soft cap
  assert.equal(asyncCtx.includes('=== MENTORING OPTIMIZER'), false);

  // Saturated 35-player save with mentoring bad-influence signal (and no other competing KB signals)
  // explicitly emits [Squad Dynamics & Mentoring] identically across sync and async
  const mentoringOnlyState: Parameters<typeof buildLiveTacticalAnalystContext>[0] = {
    ...fullSaveState,
    matches: [],
    liveLastMatchTactic: null,
    hydratedFmSave: null,
    userQuery: '',
  };
  const mentoringSync = buildLiveTacticalAnalystContext(mentoringOnlyState);
  const mentoringAsync = await buildLiveTacticalAnalystContextAsync(mentoringOnlyState);
  assert.ok(mentoringAsync && mentoringSync.length >= 10_000);
  assert.equal(mentoringAsync, mentoringSync);
  assert.ok(mentoringAsync.includes('[Squad Dynamics & Mentoring'));

  // Empty-query turn with decoded setPieces only (no players, no other signals) still loads KB grounding
  const setPieceOnlyState: Parameters<typeof buildLiveTacticalAnalystContext>[0] = {
    clubName: 'KVV Zelzate',
    managerName: 'Boss',
    saveDate: '21/02/2027',
    nextFixture: 'KAA Gent (H)',
    leagueStandingSub: '#4',
    wageSpend: '£45K/wk',
    balance: '£1.2M',
    players: [],
    matches: [],
    hydratedFmSave: hydratedWithSetPieces,
    userQuery: '',
    storage: null,
  };
  const spSync = buildLiveTacticalAnalystContext(setPieceOnlyState);
  const spAsync = await buildLiveTacticalAnalystContextAsync(setPieceOnlyState);
  assert.equal(spAsync, spSync);
  assert.ok(spAsync && spAsync.includes('VERIFIED FM27 KNOWLEDGE BASE'));
});

test('wires live P0 injury timelines and promotable medical_fitness_readiness block while keeping healthy non-medical turns clean', async () => {
  const medicalSquad: PlayerRecord[] = [
    {
      ...samplePlayers[0],
      id: 'med-1',
      uid: 70001,
      name: 'Tomas De Smet',
      position: 'ST (C)',
      status: 'Injured',
      condition: 75,
      sharpness: 60,
    },
    {
      ...samplePlayers[1],
      id: 'med-2',
      uid: 70002,
      name: 'Bram Peeters',
      position: 'M (C)',
      status: 'Starter',
      condition: 84,
      sharpness: 0, // Missing-sharpness sentinel — must NOT appear as 0%
      attributes: {
        ...samplePlayers[1].attributes,
        stamina: 9,
        naturalFitness: 8,
      },
    },
    {
      ...samplePlayers[0],
      id: 'med-3',
      uid: 70003,
      name: 'Lukas Vermeulen',
      position: 'D (C)',
      status: 'Rotation',
      condition: 95,
      sharpness: 55,
    },
  ];

  const hydratedMedical = {
    decodedPayload: {
      meta: {
        clubName: 'KVV Zelzate',
        gameVersion: '27.2.1',
        buildNumber: 2536568,
        gameDateIso: '2027-11-01',
      },
      activeInjuries: [
        {
          playerUid: 70001,
          playerName: 'Tomas De Smet',
          typeName: 'Pulled Hamstring',
          severity: 'Moderate',
          cause: 'Match',
          expectedReturn: '2027-11-12',
        },
      ],
      activeSuspensions: [],
      upcomingFixtures: [
        { dateIso: '2027-11-05', opponent: 'Lokeren', venue: 'A', competition: 'League' },
        { dateIso: '2027-11-09', opponent: 'Deinze', venue: 'H', competition: 'League' },
        { dateIso: '2027-11-15', opponent: 'Gent', venue: 'H', competition: 'League' },
      ],
    },
  } as unknown as Parameters<typeof buildLiveTacticalAnalystContext>[0]['hydratedFmSave'];

  const readKeys: string[] = [];
  const spyStorage = {
    getItem: (k: string) => {
      readKeys.push(k);
      return null;
    },
    setItem: () => {},
    removeItem: () => {},
  };

  const baseMedState: Parameters<typeof buildLiveTacticalAnalystContext>[0] = {
    clubName: 'KVV Zelzate',
    managerName: 'Boss',
    saveDate: '01/11/2027',
    nextFixture: 'Lokeren (A)',
    leagueStandingSub: '#3',
    wageSpend: '£40K/wk',
    balance: '£1.0M',
    players: medicalSquad,
    matches: [],
    hydratedFmSave: hydratedMedical,
    storage: spyStorage,
  };

  // 1. P0 club_snapshot includes return date, severity, and missed-match count even on a general query
  const generalAsync = await buildLiveTacticalAnalystContextAsync({
    ...baseMedState,
    userQuery: 'What is our transfer budget?',
  });
  assert.ok(generalAsync);
  assert.match(
    generalAsync,
    /Active Injuries \(1\): Tomas De Smet \(Pulled Hamstring, Moderate, ret 2027-11-12, misses 2m\)/,
  );

  // 2. Medical / rotation query promotes medical_fitness_readiness with return fixture, low condition, low sharpness, load risk, and excludes 0% sentinel
  const medQueryAsync = await buildLiveTacticalAnalystContextAsync({
    ...baseMedState,
    userQuery: 'Who is injured and which starters need rotation for fatigue?',
  });
  assert.ok(medQueryAsync);
  assert.ok(medQueryAsync.includes('=== SQUAD MEDICAL & FITNESS READINESS ==='));
  assert.ok(medQueryAsync.includes('back vs Gent (H)'));
  assert.ok(medQueryAsync.includes('Bram Peeters (M (C), 84%)'));
  assert.ok(medQueryAsync.includes('Lukas Vermeulen (D (C), 55%)'));
  assert.ok(medQueryAsync.includes('Bram Peeters (M (C), Load Risk:'));
  assert.equal(medQueryAsync.includes('Bram Peeters (M (C), 0%)'), false);
  assert.equal(
    readKeys.some((k) => k.toLowerCase().includes('club_dna') || k.toLowerCase().includes('dna')),
    false,
    'R470 guard: must not read Club DNA storage when shortlist is empty',
  );

  // 3. Injury-free fatigued squad with leftover P3 budget emits medical_fitness_readiness matching sync
  const fatiguedNoInjurySquad = medicalSquad.slice(1);
  const fatiguedSync = buildLiveTacticalAnalystContext({
    ...baseMedState,
    players: fatiguedNoInjurySquad,
    hydratedFmSave: null,
    userQuery: 'What is our transfer budget?',
  });
  const fatiguedAsync = await buildLiveTacticalAnalystContextAsync({
    ...baseMedState,
    players: fatiguedNoInjurySquad,
    hydratedFmSave: null,
    userQuery: 'What is our transfer budget?',
  });
  assert.ok(fatiguedAsync);
  assert.equal(
    fatiguedAsync.includes('=== SQUAD MEDICAL & FITNESS READINESS ==='),
    true,
    'Async context must emit medical readiness for injury-free fatigued squad with leftover P3 budget',
  );
  assert.equal(fatiguedAsync, fatiguedSync);

  // 4. Fully fit, sharp, injury-free squad + unrelated query does NOT emit medical_fitness_readiness
  const trulyHealthySquad: PlayerRecord[] = medicalSquad.slice(1).map((p) => ({
    ...p,
    condition: 98,
    sharpness: 95,
    attributes: { ...p.attributes, stamina: 15, naturalFitness: 15 },
  }));
  const healthyUnrelated = await buildLiveTacticalAnalystContextAsync({
    ...baseMedState,
    players: trulyHealthySquad,
    hydratedFmSave: null,
    userQuery: 'What is our transfer budget?',
  });
  assert.ok(healthyUnrelated);
  assert.equal(healthyUnrelated.includes('=== SQUAD MEDICAL & FITNESS READINESS ==='), false);
});

test('analystContextGuards partitions activeSquad, loanedOut, and trialists and guards incoming loans and solver pool', async () => {
  const {
    isMatchdayEligibleSquadPlayer,
    isVerifiedIncomingLoanPlayer,
    partitionAnalystSquad,
    selectActiveFirstTeamSolverPool,
  } = await import('./analystContextGuards.ts');

  const permanentFirstTeam = Array.from({ length: 10 }, (_, idx) => ({
    ...samplePlayers[0],
    id: `ft-${idx}`,
    name: `First Team ${idx}`,
    teamSlot: 0,
    onTrial: false,
    onLoan: false,
  }));
  const u21Cover = {
    ...samplePlayers[0],
    id: 'u21-cover',
    name: 'U21 Cover',
    teamSlot: 1,
    squadUnit: 'U21' as const,
  };
  const incomingLoan = {
    ...samplePlayers[0],
    id: 'in-loan',
    name: 'Verified Incoming Loan',
    teamSlot: 0,
    onLoan: true,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 901,
      loanStart: '01/07/2027',
      loanEnd: '30/06/2028',
      loanMonthsLeft: 8,
      parentWagePw: 20_000,
      borrowerWagePw: 10_000,
      wageSharePct: 50,
    },
  };
  const explicitLoanedOut = {
    ...samplePlayers[0],
    id: 'out-explicit',
    name: 'Explicit Loaned Out',
    teamSlot: 0,
    onLoan: true,
    isLoanedOut: true,
  };
  const inferredAwayLoan = {
    ...samplePlayers[0],
    id: 'out-inferred',
    name: 'Inferred Away Loan',
    teamSlot: 0,
    onLoan: true,
    ownerTeamType: 0,
    teamType: 2,
  };
  const trialist = {
    ...samplePlayers[0],
    id: 'tri-1',
    name: 'Club Trialist',
    teamSlot: 0,
    onTrial: true,
  };

  const all = [...permanentFirstTeam, u21Cover, explicitLoanedOut, inferredAwayLoan, trialist];
  const partitioned = partitionAnalystSquad(all);
  assert.equal(partitioned.activeSquad.length, 11);
  assert.deepEqual(
    partitioned.loanedOut.map((p) => p.id),
    ['out-explicit', 'out-inferred'],
  );
  assert.deepEqual(
    partitioned.trialists.map((p) => p.id),
    ['tri-1'],
  );

  // Only 10 eligible first-team players exist -> solver must fall back to include U21 cover and exclude loaned-out & trialists
  const solverPool = selectActiveFirstTeamSolverPool(all);
  assert.equal(
    solverPool.some((p) => p.id === 'u21-cover'),
    true,
  );
  assert.equal(
    solverPool.some((p) => p.id === 'out-explicit'),
    false,
  );
  assert.equal(
    solverPool.some((p) => p.id === 'out-inferred'),
    false,
  );
  assert.equal(
    solverPool.some((p) => p.id === 'tri-1'),
    false,
  );

  assert.equal(isMatchdayEligibleSquadPlayer(incomingLoan), true);
  assert.equal(isMatchdayEligibleSquadPlayer(explicitLoanedOut), false);
  assert.equal(isMatchdayEligibleSquadPlayer(inferredAwayLoan), false);
  assert.equal(isMatchdayEligibleSquadPlayer(trialist), false);

  assert.equal(isVerifiedIncomingLoanPlayer(incomingLoan), true);
  assert.equal(isVerifiedIncomingLoanPlayer(explicitLoanedOut), false);
  assert.equal(isVerifiedIncomingLoanPlayer(inferredAwayLoan), false);
  assert.equal(isVerifiedIncomingLoanPlayer(trialist), false);
});

test('live context and payload diagnostics exclude loaned-out players and trialists while preserving Loan Watch, direct lookups, and R470', async () => {
  const { diagnoseTacticalAnalystPayload, validateStructuralPreFlightAnalystState } =
    await import('./analystPayload.ts');
  const readKeys: string[] = [];
  const spyStorage = {
    getItem: (k: string) => {
      readKeys.push(k);
      return null;
    },
    setItem: () => {},
    removeItem: () => {},
  };

  const baseAttrs = {
    ...samplePlayers[0].attributes,
    pace: 14,
    stamina: 14,
    workRate: 14,
    aggression: 14,
    jumpingReach: 13,
    corners: 13,
    freeKicks: 13,
    leadership: 12,
  };
  const activePositions = [
    'GK',
    'D (R)',
    'D (C)',
    'D (C)',
    'D (L)',
    'DM',
    'M (C)',
    'M (C)',
    'AM (R)',
    'AM (L)',
    'ST (C)',
  ];
  const activePlayers: PlayerRecord[] = activePositions.map((pos, idx) => ({
    ...samplePlayers[0],
    id: `act-${idx}`,
    uid: 40000 + idx,
    name: `Active Starter ${idx + 1}`,
    position: pos,
    ability: 3.5,
    potential: 4.0,
    status: 'Starter',
    condition: 96,
    sharpness: 94,
    attributes: baseAttrs,
  }));

  const explicitLoanedOut: PlayerRecord & { isLoanedOut?: boolean } = {
    ...samplePlayers[0],
    id: 'loan-out-exp',
    uid: 49001,
    name: 'Explicit Away Star',
    position: 'ST (C)',
    ability: 5.0,
    potential: 5.0,
    status: 'Starter',
    isCaptain: true,
    onLoan: true,
    isLoanedOut: true,
    attributes: {
      ...baseAttrs,
      pace: 20,
      stamina: 20,
      workRate: 20,
      aggression: 20,
      jumpingReach: 20,
      corners: 20,
      freeKicks: 20,
      leadership: 20,
    },
  };
  const inferredAwayLoan: PlayerRecord = {
    ...samplePlayers[0],
    id: 'loan-out-inf',
    uid: 49002,
    name: 'Inferred Away Mid',
    position: 'M (C)',
    ability: 5.0,
    potential: 5.0,
    status: 'Starter',
    onLoan: true,
    ownerTeamType: 0,
    teamType: 2,
    expires: '30/06/2029',
    attributes: {
      ...baseAttrs,
      pace: 19,
      stamina: 19,
      workRate: 19,
      aggression: 19,
      corners: 19,
      freeKicks: 19,
    },
  };
  const injuredTrialist: PlayerRecord = {
    ...samplePlayers[0],
    id: 'trial-inj',
    uid: 49003,
    name: 'Injured Trialist Guy',
    position: 'D (C)',
    ability: 4.5,
    status: 'Injured',
    onTrial: true,
    attributes: { ...baseAttrs, jumpingReach: 20 },
  };

  const state: Parameters<typeof buildLiveTacticalAnalystContext>[0] = {
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/10/2027',
    nextFixture: 'Lokeren (H) · League',
    leagueStandingSub: '1st · 24 pts',
    wageSpend: '£40K/wk',
    balance: '£2.0M',
    players: [...activePlayers, explicitLoanedOut, inferredAwayLoan, injuredTrialist],
    matches: [],
    hydratedFmSave: {
      decodedPayload: {
        meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/10/2027' },
        leagueStanding: {
          competitionName: 'League',
          position: 1,
          points: 24,
          played: 10,
          totalTeams: 16,
          rows: [],
        },
        upcomingFixtures: [
          { dateIso: '2027-10-20', opponent: 'Lokeren', venue: 'H', competition: 'League' },
        ],
      },
      loansOut: [
        {
          name: 'Explicit Away Star',
          club: 'Borrow FC',
          position: 'ST (C)',
          age: 22,
          ability: 5.0,
          potential: 5.0,
        },
      ],
    } as never,
    storage: spyStorage,
  };

  const defaultCtx = buildLiveTacticalAnalystContext(state);
  assert.equal(
    readKeys.some((k) => k.toLowerCase().includes('club_dna')),
    false,
    'R470: zero Club DNA storage reads when profiling without shortlist targets',
  );

  // Active Injuries must exclude injured trialist
  assert.ok(defaultCtx.includes('Active Injuries: 0'), 'Expected Active Injuries: 0');
  assert.equal(defaultCtx.includes('Injured Trialist Guy'), false);

  // War Room XI, Full-Strength XI, Set Pieces, and Default Squad Profiles must exclude loaned-out & trialists
  const squadProfilesIdx = defaultCtx.indexOf('=== SQUAD PROFILES & SEASON STATS');
  assert.ok(squadProfilesIdx >= 0);
  const squadProfilesSection = defaultCtx.slice(squadProfilesIdx);
  assert.equal(squadProfilesSection.includes('Explicit Away Star|'), false);
  assert.equal(squadProfilesSection.includes('Inferred Away Mid|'), false);
  assert.equal(squadProfilesSection.includes('Injured Trialist Guy|'), false);

  const warRoomSection = defaultCtx.slice(
    defaultCtx.indexOf('=== WAR ROOM COMPUTED'),
    defaultCtx.indexOf('=== FULL-STRENGTH') > 0
      ? defaultCtx.indexOf('=== FULL-STRENGTH') + 400
      : defaultCtx.indexOf('=== WAR ROOM COMPUTED') + 600,
  );
  assert.equal(warRoomSection.includes('Explicit Away Star'), false);
  assert.equal(warRoomSection.includes('Inferred Away Mid'), false);
  assert.equal(warRoomSection.includes('Injured Trialist Guy'), false);

  // Loan Watch must still report loaned-out players
  assert.ok(defaultCtx.includes('Loan Watch:'));

  // Direct player lookup for inferred away loan must work and NEVER tag [LOAN] or incoming loan expiry
  const directAwayCtx = buildLiveTacticalAnalystContext({
    ...state,
    userQuery: 'How is Inferred Away Mid doing?',
  });
  const awayLine = directAwayCtx.split('\n').find((l) => l.startsWith('Inferred Away Mid|'));
  assert.ok(awayLine, 'Direct lookup should still surface Inferred Away Mid');
  assert.equal(awayLine.includes('[LOAN]'), false, `Must not tag away loan as [LOAN]: ${awayLine}`);
  assert.equal(
    awayLine.includes('|Loan '),
    false,
    `Must not label away loan with incoming Loan expiry: ${awayLine}`,
  );

  // Payload diagnostics & pre-flight validation must count only matchday-eligible players (3 active + 3 ineligible = 3 active, not 6)
  const smallIneligibleState = {
    ...state,
    players: [...activePlayers.slice(0, 3), explicitLoanedOut, inferredAwayLoan, injuredTrialist],
  };
  const diag = diagnoseTacticalAnalystPayload(smallIneligibleState);
  assert.equal(diag.requiredData.squadRoleFits.ok, true);
  assert.equal(diag.requiredData.squadRoleFits.warRoomFilledSlots, 3);
  const preFlight = validateStructuralPreFlightAnalystState(smallIneligibleState);
  assert.equal(preFlight.fields.squadRoleFits.present, true);
  const ineligibleOnlyPreFlight = validateStructuralPreFlightAnalystState({
    ...state,
    players: [explicitLoanedOut, inferredAwayLoan, injuredTrialist],
  });
  assert.equal(ineligibleOnlyPreFlight.fields.squadRoleFits.present, false);
});

test('async context preserves club reputation on zero-vacancy saves without poisoning shared snapshot cache', async () => {
  const spyStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };

  const shortlistTarget = {
    uid: 88001,
    name: 'Elite Galactico',
    position: 'ST (C)',
    age: 23,
    club: 'Real Madrid',
    nation: 'ESP',
    ability: 4.5,
    potential: 5.0,
    playerReputation: 9200,
    wagePw: 250_000,
    marketValue: 85_000_000,
    askingPrice: 95_000_000,
    expires: '30/06/2031',
    attributes: { ...samplePlayers[0].attributes, finishing: 18, pace: 18, composure: 18 },
  };

  const state: Parameters<typeof buildLiveTacticalAnalystContext>[0] = {
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/10/2027',
    nextFixture: 'Lokeren (H) · League',
    leagueStandingSub: '1st · 24 pts',
    wageSpend: '£40K/wk',
    balance: '£2.0M',
    players: samplePlayers.slice(0, 3),
    matches: [],
    hydratedFmSave: {
      decodedPayload: {
        meta: {
          clubName: 'KVV Zelzate',
          managerName: 'Bobby Dean',
          gameDateDmy: '15/10/2027',
          clubReputation: 2500,
        },
        jobVacancies: [],
        recruitmentTargets: [shortlistTarget],
      },
      recruitmentTargets: [shortlistTarget],
    } as never,
    userQuery: 'Review our shortlist targets and whether Elite Galactico would sign',
    storage: spyStorage,
  };

  // Call async FIRST on a cold cache (zero jobVacancies -> ./jobVacancies is NOT loaded)
  const asyncCtx = await buildLiveTacticalAnalystContextAsync(state);
  assert.ok(asyncCtx);
  assert.ok(
    asyncCtx.includes('Will:Unlikely'),
    'Async context with jobVacancies: [] and positive clubReputation must emit Will:Unlikely',
  );

  // Subsequent sync call hitting the same cached snapshot must ALSO emit Will:Unlikely (no cache poisoning)
  const syncCtx = buildLiveTacticalAnalystContext(state);
  assert.ok(
    syncCtx.includes('Will:Unlikely'),
    'Subsequent sync call on shared snapshot cache must also emit Will:Unlikely',
  );
  assert.equal(asyncCtx, syncCtx);
});

test('R972: live context wires rematch notes, [LOANED OUT] profile tags, EUR loan watch with clubMatchesPlayed, decoded loansOut, hydrated recruitmentTargets, and condition: 0 -> C?%', async () => {
  const baseGk = samplePlayers[0];
  const baseStriker = samplePlayers[1];
  const loanedOutU21: PlayerRecord = {
    ...baseStriker,
    id: 'r972-lo-u21',
    uid: 77101,
    name: 'Tomas LoanedOut',
    position: 'ST (C)',
    age: 20,
    ability: 3.5,
    potential: 4.5,
    status: 'Youth',
    teamSlot: 1,
    squadUnit: 'U21',
    onLoan: true,
    ownerTeamType: 1,
    teamType: 0,
    wagePw: 8_000,
    loanDetails: {
      parentClub: null,
      parentClubUid: null,
      loanStart: null,
      loanEnd: '30/06/2027',
      loanMonthsLeft: 4,
      parentWagePw: 8_000,
      borrowerWagePw: 5_000,
      wageSharePct: 63,
    },
    condition: 0,
    positionRatings: { STC: 20 },
  };
  const incomingUnderusedLoan: PlayerRecord = {
    ...baseStriker,
    id: 'r972-in-loan',
    uid: 77102,
    name: 'Marco Borrowed',
    position: 'M (C)',
    age: 22,
    ability: 3.0,
    potential: 3.5,
    status: 'Rotation',
    onLoan: true,
    wagePw: 30_000,
    minutes: 90,
    apps: '2',
    condition: 0,
    loanDetails: {
      parentClub: 'FC Porto',
      parentClubUid: 550,
      loanStart: '01/07/2026',
      loanEnd: '30/06/2027',
      loanMonthsLeft: 4,
      parentWagePw: 30_000,
      borrowerWagePw: 15_000,
      wageSharePct: 50,
    },
    positionRatings: { MC: 20 },
  };
  const zeroCondGk: PlayerRecord = {
    ...baseGk,
    id: 'r972-gk-zero',
    uid: 77103,
    name: 'Jan Keeper',
    condition: 0,
  };
  const seniorSt: PlayerRecord = {
    ...baseStriker,
    id: 'r972-st-senior',
    uid: 77104,
    name: 'Senior Nine',
    position: 'ST (C)',
    age: 26,
    ability: 3.0,
    potential: 3.0,
    status: 'Starter',
    condition: 94,
    positionRatings: { STC: 20 },
  };

  const makeMatchEntry = (overrides: Partial<MatchLogEntry>): MatchLogEntry => ({
    id: 'r972-m-default',
    eventNumber: 1,
    date: '01/10/2026',
    competition: 'League',
    opponent: 'League Club 1',
    venue: 'H',
    score: '2-1',
    result: 'W',
    xGFor: 1.6,
    xGAgainst: 0.9,
    possession: 54,
    shotsFor: '12 (5)',
    shotsAgainst: '8 (3)',
    cccFor: 2,
    cccAgainst: 1,
    passCompletion: 84,
    goalTimeline: '',
    potm: '',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    formation: '4-3-3 DM Wide',
    ...overrides,
  });

  const fifteenMatches: MatchLogEntry[] = [
    makeMatchEntry({
      id: 'r972-m-arsenal',
      eventNumber: 1,
      date: '15/08/2026',
      opponent: 'Arsenal',
      venue: 'A',
      score: '1-2',
      result: 'L',
      xGFor: 1.0,
      xGAgainst: 1.9,
      possession: 44,
      managerNote: 'Compact mid-block stopped their wide overloads | CA: 170 leaked',
    }),
    ...Array.from({ length: 14 }, (_, idx) =>
      makeMatchEntry({
        id: `r972-m-${idx + 2}`,
        eventNumber: idx + 2,
        date: `${String((idx % 20) + 1).padStart(2, '0')}/${idx < 7 ? '10' : '11'}/2026`,
        opponent: `League Club ${idx + 1}`,
        venue: idx % 2 === 0 ? 'H' : 'A',
      }),
    ),
  ];

  const hydratedOnlyTarget = {
    uid: 99123,
    name: 'Target Striker',
    position: 'ST (C)',
    primaryPosition: 'ST (C)',
    age: 22,
    club: 'Standard Liege',
    nation: 'BEL',
    ability: 3.5,
    potential: 4.5,
    wagePw: 9_000,
    marketValue: 2_500_000,
    askingPrice: 3_000_000,
    expires: '30/06/2028',
    attributes: { ...baseStriker.attributes, finishing: 16, pace: 15, composure: 15 },
  };

  const decodedOnlyLoanOut = {
    uid: 77101,
    name: 'Tomas LoanedOut',
    position: 'ST (C)',
    age: 20,
    loanClub: 'KV Kortrijk',
    apps: 12,
    minutes: 950,
    goals: 6,
    assists: 2,
    avgRating: 7.21,
    loanEnd: '30/06/2027',
    contractEnd: '30/06/2030',
    wagePw: 8_000,
    borrowerWagePw: 5_000,
  };

  const state: LiveAnalystStateInput = {
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/01/2027',
    nextFixture: 'Arsenal (H) · League',
    leagueStandingSub: '2nd · 35 pts',
    wageSpend: '€60K/wk',
    balance: '€4.2M',
    currencySymbol: '€',
    players: [zeroCondGk, seniorSt, incomingUnderusedLoan, loanedOutU21],
    matches: fifteenMatches,
    activeLineupOverride: {
      shape: '4-3-3 DM Wide',
      slots: [
        {
          slotId: 'GK',
          playerName: 'Jan Keeper',
          ipRole: 'Goalkeeper',
          oopRole: 'Goalkeeper',
          condition: 0,
        },
      ],
    },
    hydratedFmSave: {
      currencySymbol: '€',
      saveDateLabel: '15/01/2027',
      recruitmentTargets: [hydratedOnlyTarget],
      decodedPayload: {
        meta: {
          clubName: 'KVV Zelzate',
          managerName: 'Bobby Dean',
          gameDateDmy: '15/01/2027',
          currency: 'EUR',
          currencySymbol: '€',
        },
        loansOut: [decodedOnlyLoanOut],
        upcomingFixtures: [
          {
            dateIso: '2027-01-20',
            dateDmy: '20/01/2027',
            opponent: 'Arsenal',
            competition: 'League',
            venue: 'H',
          },
        ],
      },
    } as never,
    userQuery:
      'Match prep for Arsenal, evaluate Tomas LoanedOut, review shortlist Target Striker, and check loan watch & season recap',
    storage: null,
  };

  const asyncCtx = await buildLiveTacticalAnalystContextAsync(state);
  assert.ok(asyncCtx);
  const syncCtx = buildLiveTacticalAnalystContext(state);
  assert.equal(asyncCtx, syncCtx);

  // 1. Rematch notes older than 5 matches surface cleanly without raw CA/PA leak
  assert.match(syncCtx, /Rematch Memory \(1 vs Arsenal\):/);
  assert.match(syncCtx, /Compact mid-block stopped their wide overloads/);
  assert.equal(syncCtx.includes('CA: 170'), false);

  // 2. Loaned-out U21 player is tagged [LOANED OUT] with LOANED OUT standing and omitted from Promote U21
  assert.match(syncCtx, /Tomas LoanedOut\[U21\].*\|LOANED OUT\|.*\[LOANED OUT\]/);
  assert.equal(syncCtx.includes('Promote U21'), false);

  // 3. Non-GBP EUR Loan Watch uses €, clubMatchesPlayed classifies low-minutes loan as Underused (not Early Days), and decodedPayload.loansOut appears
  assert.match(syncCtx, /Loan Watch: 1 out/);
  assert.match(syncCtx, /€15,000\/wk of €30,000\/wk|€15K\/wk|€/);
  assert.match(syncCtx, /Underused/);
  assert.equal(syncCtx.includes('£15,000/wk'), false);
  assert.equal(syncCtx.includes('Early Days'), false);

  // 4. Shortlist target stored only in hydratedFmSave.recruitmentTargets loads dynamically and appears
  assert.match(syncCtx, /Target Striker/);

  // 5. Undecoded condition: 0 renders as C?% (never C0%) in Lineup Override and Squad Profiles
  assert.equal(syncCtx.includes('C0%'), false);
  assert.match(syncCtx, /GK:Jan Keeper\(Goalkeeper\/Goalkeeper,C\?%\)/);
  assert.match(syncCtx, /Jan Keeper\|GK\|.*\|C\?%\|/);

  // Also verify War Room XI (without activeLineupOverride) renders C?% for condition: 0
  const noOverrideCtx = buildLiveTacticalAnalystContext({
    ...state,
    activeLineupOverride: null,
  });
  assert.equal(noOverrideCtx.includes('C0%'), false);
  assert.match(noOverrideCtx, /GK:Jan Keeper\(\d+%,C\?%\)/);
});
