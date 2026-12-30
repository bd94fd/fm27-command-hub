import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27.ts';
import type { DecodedFmSavePayload } from './fmSaveHydrator.ts';
import { createSeedFm27BinaryDictionary } from './fm27BinaryDictionary.ts';
import {
  buildClubGovernanceState,
  buildLastMatchTacticBlueprint,
  formatPlayerPressingSummary as reExportedFormatPlayerPressingSummary,
  formatPlayerTrainingPlanBadge as reExportedFormatPlayerTrainingPlanBadge,
  formatPromiseAuditStatus,
} from './clubGovernanceAndTactics.ts';
import {
  formatPlayerPressingSummary,
  formatPlayerTrainingPlanBadge,
} from './playerBadgeFormatters.ts';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 2001,
    number: 8,
    name: 'Bram Verhaegen',
    age: 24,
    position: 'MC',
    ability: 3.5,
    potential: 4.0,
    wagePw: 750,
    expires: '30/06/2028',
    nation: 'Belgium',
    personality: 'Balanced',
    status: 'Starter',
    contractDetails: {
      promisedPlayingTime: 'Star Player',
      releaseClauses: [],
      optionalExtensionYears: 0,
      bonuses: {},
      loanWageContributionPct: null,
    },
    ipRole: 'Box-to-Box Midfielder',
    oopRole: 'Pressing Central Midfielder',
    condition: 95,
    morale: 'Good',
    apps: '1',
    minutes: 90,
    goals: 0,
    xG: 0.1,
    xGPer90: 0.1,
    assists: 0,
    xA: 0.2,
    xAPer90: 0.2,
    drbPer90: 1.0,
    prPassesPer90: 4.0,
    hdrPct: 45,
    intPer90: 1.2,
    tckPct: 70,
    rating: 6.9,
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 15,
      jumpingReach: 12,
      determination: 14,
      passing: 14,
      finishing: 10,
      tackling: 13,
      firstTouch: 14,
      decisions: 14,
      workRate: 14,
      offTheBall: 13,
    },
    ...overrides,
  };
}

test('buildClubGovernanceState never fabricates board/supporter grades and derives league rule objectives + competitive promise audits', () => {
  const decoded = {
    meta: {
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      gameDateDmy: '15/11/2027',
    },
    staff: [
      {
        uid: 99,
        name: 'Bobby Dean',
        role: 'Manager',
        wagePw: 1200,
        expires: '30/06/2029',
        age: 34,
        nation: 'England',
      },
    ],
    leagueStanding: {
      competitionName: 'Challenger Pro League',
      position: 2,
      totalTeams: 16,
      played: 10,
      won: 7,
      drawn: 2,
      lost: 1,
      points: 23,
    },
    competitionRules: {
      promotionPlaces: 2,
      playoffPlaces: 4,
      relegationPlaces: 2,
    },
    playedMatches: [
      // Pre-season friendlies must NOT inflate playing-time promise denominator
      { dateDmy: '10/07/2027', competition: 'Friendly', opponent: 'Test FC', score: '3-0' },
      { dateDmy: '17/07/2027', competition: 'Friendly', opponent: 'Test 2', score: '2-0' },
      // 10 current-season competitive matches
      ...Array.from({ length: 10 }, (_, idx) => ({
        dateDmy: `${String(idx + 1).padStart(2, '0')}/09/2027`,
        competition: 'Challenger Pro League',
        opponent: `Club ${idx + 1}`,
        score: '2-1',
      })),
    ],
  } as unknown as DecodedFmSavePayload;

  // Player promised Star Player (>=68% minutes) has only played 90 mins out of 10*90=900 (10%) -> breached!
  const underplayedStar = makePlayer({
    uid: 2001,
    apps: '1',
    minutes: 90,
  });

  const gov = buildClubGovernanceState(
    decoded,
    [underplayedStar],
    createSeedFm27BinaryDictionary(),
  );

  assert.equal(gov.managerContract.available, true);
  assert.equal(gov.managerContract.wagePw, 1200);
  assert.equal(gov.boardConfidence.available, false);
  assert.equal(gov.boardConfidence.grade, null);
  assert.equal(gov.supporterConfidence.available, false);
  assert.equal(gov.supporterConfidence.grade, null);

  assert.equal(gov.boardObjectives.length, 2);
  assert.equal(gov.boardObjectives[0].source, 'league_rule_context');
  assert.equal(gov.boardObjectives[0].status, 'on_track');

  assert.ok(gov.promisesAtRiskCount >= 1);
  assert.equal(gov.seasonStatsAvailable, true);
  assert.equal(gov.playerPromiseAudits[0].status, 'breached');
});

test('R639: buildClubGovernanceState marks mid-season Fast Sync promises as unverified with zero false breaches while preserving Full Sync 0m and pre-season behavior', () => {
  const tenMatches = Array.from({ length: 10 }, (_, idx) => ({
    dateIso: `2027-09-${String(idx + 1).padStart(2, '0')}`,
    dateDmy: `${String(idx + 1).padStart(2, '0')}/09/2027`,
    competition: 'Challenger Pro League',
    opponent: `Club ${idx + 1}`,
    score: '2-1',
  }));

  const zeroMinuteStar = makePlayer({
    uid: 3001,
    id: 'p-3001',
    name: 'Fast Sync Star',
    apps: '0',
    minutes: 0,
  });

  // 1. Mid-season Fast Sync save (playedCount >= 6, 0 decoded minutes)
  const fastSyncDecoded = {
    fastSync: true,
    meta: { clubName: 'KVV Zelzate', gameDateDmy: '15/11/2027', fastSync: true },
    leagueStanding: { played: 10, position: 4, totalTeams: 16 },
    playedMatches: tenMatches,
  } as unknown as DecodedFmSavePayload;

  const fastGov = buildClubGovernanceState(
    fastSyncDecoded,
    [zeroMinuteStar],
    createSeedFm27BinaryDictionary(),
  );
  assert.equal(fastGov.seasonStatsAvailable, false);
  assert.equal(fastGov.promisesAtRiskCount, 0);
  assert.equal(fastGov.clubPromises.length, 0);
  assert.equal(fastGov.playerPromiseAudits.length, 1);
  assert.equal(fastGov.playerPromiseAudits[0].status, 'unverified');
  assert.match(fastGov.playerPromiseAudits[0].note, /Fast Sync skipped season stats/i);

  // 2. Full Sync save with a genuine 0m player still flags breached
  const fullSyncDecoded = {
    fastSync: false,
    meta: { clubName: 'KVV Zelzate', gameDateDmy: '15/11/2027', fastSync: false },
    leagueStanding: { played: 10, position: 4, totalTeams: 16 },
    playedMatches: tenMatches,
  } as unknown as DecodedFmSavePayload;

  const fullGov = buildClubGovernanceState(
    fullSyncDecoded,
    [zeroMinuteStar],
    createSeedFm27BinaryDictionary(),
  );
  assert.equal(fullGov.seasonStatsAvailable, true);
  assert.equal(fullGov.promisesAtRiskCount, 1);
  assert.equal(fullGov.playerPromiseAudits[0].status, 'breached');

  // 3. Pre-season Full Sync save (0 competitive matches) yields preseason status
  const preseasonDecoded = {
    fastSync: false,
    meta: { clubName: 'KVV Zelzate', gameDateDmy: '20/07/2027', fastSync: false },
    leagueStanding: { played: 0, position: 1, totalTeams: 16 },
    playedMatches: [],
  } as unknown as DecodedFmSavePayload;

  const preGov = buildClubGovernanceState(
    preseasonDecoded,
    [zeroMinuteStar],
    createSeedFm27BinaryDictionary(),
  );
  assert.equal(preGov.seasonStatsAvailable, true);
  assert.equal(preGov.promisesAtRiskCount, 0);
  assert.equal(preGov.playerPromiseAudits[0].status, 'preseason');
});

test('buildLastMatchTacticBlueprint returns null without tactics and never fabricates last-match ratings from older fixtures', () => {
  assert.equal(buildLastMatchTacticBlueprint(null, []), null);

  const p1 = makePlayer({ uid: 2001, name: 'Bram Verhaegen' });
  const p2 = makePlayer({ uid: 2002, name: 'No Recent App', position: 'AML' });

  const decoded = {
    meta: { clubName: 'KVV Zelzate', gameDateDmy: '15/11/2027' },
    playedMatches: [
      {
        dateIso: '2027-11-12',
        dateDmy: '12/11/2027',
        opponent: 'RWDM',
        competition: 'Challenger Pro League',
        score: '2-1',
      },
    ],
    playerMatchStats: {
      '2001': [
        {
          date: '2027-10-01',
          opponent: 'Older FC',
          rating: 6.1,
          goals: 0,
          assists: 0,
          minutes: 90,
        },
        { date: '2027-11-12', opponent: 'RWDM', rating: 7.8, goals: 1, assists: 1, minutes: 90 },
      ],
      '2002': [
        {
          date: '2027-09-15',
          opponent: 'Ancient FC',
          rating: 8.4,
          goals: 2,
          assists: 0,
          minutes: 90,
        },
      ],
    },
    tactics: [
      {
        index: 0,
        name: '4-3-3 Counter Positive',
        mentality: 'Positive',
        inPossessionFormation: '4-3-3 DM Wide',
        outOfPossessionFormation: '4-5-1',
        teamInstructions: {
          inPossession: ['Setting 1', 'Play Out of Defence'],
          inTransition: ['Counter-Press'],
          outOfPossession: ['High Press'],
        },
        slots: [
          {
            slotIndex: 0,
            position: 'MC',
            outOfPossessionPosition: 'MC',
            playerUid: 2001,
            inPossessionRole: 'Box-to-Box Midfielder',
            outOfPossessionRole: 'Pressing Central Midfielder',
          },
          {
            slotIndex: 1,
            position: 'AML',
            outOfPossessionPosition: 'AML',
            playerUid: 2002,
            inPossessionRole: 'Inside Forward',
            outOfPossessionRole: 'Tracking Winger',
          },
        ],
      },
    ],
  } as unknown as DecodedFmSavePayload;

  const bp = buildLastMatchTacticBlueprint(
    decoded,
    [p1, p2],
    0,
    { bySlot: {}, byFingerprint: {} },
    createSeedFm27BinaryDictionary(),
  );

  assert.ok(bp !== null);
  assert.equal(bp.tacticName, '4-3-3 Counter Positive');
  assert.equal(bp.starters.length, 2);
  assert.equal(bp.starters[0].inPossessionRole, 'Box-to-Box Midfielder');
  assert.equal(bp.starters[0].lastMatchRating, 7.8);
  // Player 2 did not play in the latest match -> must NOT fabricate 8.4 from September!
  assert.equal(bp.starters[1].lastMatchRating ?? null, null);
  assert.deepEqual(bp.teamInstructions.inPossession, ['Play Out of Defence']);
});

test('a staff row with no name cannot crash the manager contract lookup', () => {
  const decoded = {
    meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/11/2027' },
    staff: [
      { uid: 98, role: 'Scout', wagePw: 400, expires: '30/06/2028', age: 51, nation: 'Belgium' },
      { uid: 99, role: 'Manager', wagePw: 1200, expires: '30/06/2029', age: 34, nation: 'England' },
    ],
  } as unknown as DecodedFmSavePayload;

  const gov = buildClubGovernanceState(decoded, [makePlayer()], createSeedFm27BinaryDictionary());

  assert.equal(gov.managerContract.available, true);
  assert.equal(gov.managerContract.wagePw, 1200);
});

test('an unnamed staff row does not stop a named manager from being matched', () => {
  const decoded = {
    meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/11/2027' },
    staff: [
      { uid: 98, role: 'Scout', wagePw: 400 },
      { uid: 99, name: 'Bobby Dean', role: 'Manager', wagePw: 1200, expires: '30/06/2029' },
    ],
  } as unknown as DecodedFmSavePayload;

  const gov = buildClubGovernanceState(decoded, [makePlayer()], createSeedFm27BinaryDictionary());

  assert.equal(gov.managerContract.available, true);
  assert.equal(gov.managerContract.wagePw, 1200);
  assert.equal(gov.managerContract.expires, '30/06/2029');
});

test('buildClubGovernanceState computes manager contract months from text/dashed dates and rejects impossible dates', () => {
  const textDecoded = {
    meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15 Feb 2027' },
    staff: [{ uid: 99, name: 'Bobby Dean', role: 'Manager', wagePw: 1200, expires: '30 Jun 2028' }],
  } as unknown as DecodedFmSavePayload;

  const textGov = buildClubGovernanceState(
    textDecoded,
    [makePlayer()],
    createSeedFm27BinaryDictionary(),
  );
  assert.equal(textGov.managerContract.contractExpiryMonths, 16);

  const impossibleDecoded = {
    meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/02/2027' },
    staff: [{ uid: 99, name: 'Bobby Dean', role: 'Manager', wagePw: 1200, expires: '31/02/2027' }],
  } as unknown as DecodedFmSavePayload;

  const impossibleGov = buildClubGovernanceState(
    impossibleDecoded,
    [makePlayer()],
    createSeedFm27BinaryDictionary(),
  );
  assert.equal(impossibleGov.managerContract.contractExpiryMonths, null);
});

test('R615: buildLastMatchTacticBlueprint skips unencoded 0 stamina warnings, stays finite on NaN, and matches D (C), D (L), M (C) without positionRatings', () => {
  const dcZeroStam = makePlayer({
    id: 'dc-1',
    uid: 201,
    name: 'Zero Stam CB',
    position: 'D (C)',
    positionRatings: undefined,
    attributes: {
      ...makePlayer().attributes,
      stamina: 0,
      decisions: Number.NaN,
      pace: 0,
    },
  });
  const dlPlayer = makePlayer({
    id: 'dl-1',
    uid: 202,
    name: 'Natural LB',
    position: 'D (L)',
    positionRatings: undefined,
    attributes: {
      ...makePlayer().attributes,
      stamina: 14,
      decisions: 13,
      pace: 14,
    },
  });
  const mcPlayer = makePlayer({
    id: 'mc-1',
    uid: 203,
    name: 'Natural CM',
    position: 'M (C)',
    positionRatings: undefined,
    attributes: {
      ...makePlayer().attributes,
      stamina: 10,
      decisions: 14,
      pace: 12,
    },
  });
  const mismatchedSt = makePlayer({
    id: 'st-1',
    uid: 204,
    name: 'Out of Pos Striker',
    position: 'ST (C)',
    positionRatings: undefined,
    attributes: {
      ...makePlayer().attributes,
      stamina: 14,
      decisions: 13,
      pace: 14,
    },
  });

  const makeDecoded = (
    starters: Array<{ pos: string; oopPos: string; uid: number; name: string }>,
  ) =>
    ({
      meta: { clubName: 'KVV Zelzate', gameDateDmy: '15/11/2027' },
      tactics: [
        {
          index: 0,
          name: '4-3-3',
          inPossessionFormation: '4-3-3',
          outOfPossessionFormation: '4-5-1',
          mentality: 'Positive',
          slots: starters.map((s, slotIndex) => ({
            slotIndex,
            position: s.pos,
            outOfPossessionPosition: s.oopPos,
            playerUid: s.uid,
            playerName: s.name,
            inPossessionRole: 'Central Midfielder',
            outOfPossessionRole: 'Central Midfielder',
          })),
        },
      ],
    }) as unknown as DecodedFmSavePayload;

  const naturalBp = buildLastMatchTacticBlueprint(
    makeDecoded([
      { pos: 'DC', oopPos: 'DM', uid: 201, name: 'Zero Stam CB' },
      { pos: 'DL', oopPos: 'DL', uid: 202, name: 'Natural LB' },
      { pos: 'MC', oopPos: 'DM', uid: 203, name: 'Natural CM' },
    ]),
    [dcZeroStam, dlPlayer, mcPlayer],
    0,
    { bySlot: {}, byFingerprint: {} },
    createSeedFm27BinaryDictionary(),
  );

  assert.ok(naturalBp);
  assert.equal(Number.isFinite(naturalBp.tacticalEffectivenessScore), true);
  // Zero Stam CB has unencoded stamina=0 so must NOT trigger a stamina warning despite IP->OOP shift
  assert.equal(
    naturalBp.tacticalEffectivenessNotes.some((n) => n.includes('Zero Stam CB')),
    false,
  );
  // Natural CM has decoded stamina=10 and shifts MC->DM, so MUST trigger stamina warning
  assert.equal(
    naturalBp.tacticalEffectivenessNotes.some((n) => n.includes('Natural CM (Sta 10)')),
    true,
  );

  // Compare natural D (L) at DL vs mismatched ST (C) at DL with identical attributes
  const naturalSingle = buildLastMatchTacticBlueprint(
    makeDecoded([{ pos: 'DL', oopPos: 'DL', uid: 202, name: 'Natural LB' }]),
    [dlPlayer],
    0,
    { bySlot: {}, byFingerprint: {} },
    createSeedFm27BinaryDictionary(),
  );
  const mismatchedSingle = buildLastMatchTacticBlueprint(
    makeDecoded([{ pos: 'DL', oopPos: 'DL', uid: 204, name: 'Out of Pos Striker' }]),
    [mismatchedSt],
    0,
    { bySlot: {}, byFingerprint: {} },
    createSeedFm27BinaryDictionary(),
  );
  assert.ok(naturalSingle && mismatchedSingle);
  assert.ok(
    naturalSingle.tacticalEffectivenessScore > mismatchedSingle.tacticalEffectivenessScore,
    `Expected natural D (L) (${naturalSingle.tacticalEffectivenessScore}) > mismatched ST (C) (${mismatchedSingle.tacticalEffectivenessScore})`,
  );
});

test('R664: buildClubGovernanceState excludes trialist players from playerPromiseAudits', () => {
  const decoded = {
    meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/11/2027' },
    playedMatches: Array.from({ length: 10 }, (_, idx) => ({
      dateIso: `2027-09-${String(idx + 1).padStart(2, '0')}`,
      dateDmy: `${String(idx + 1).padStart(2, '0')}/09/2027`,
      competition: 'League',
      opponent: `Opp ${idx + 1}`,
      venue: 'H' as const,
      result: 'W' as const,
      score: '2-0',
    })),
    leagueStanding: { played: 10, position: 1, points: 30, totalTeams: 16, rows: [] },
    boardObjectives: [],
    promises: [],
    finances: null,
  } as unknown as DecodedFmSavePayload;

  const players: PlayerRecord[] = [
    makePlayer({
      id: 'trial-star',
      uid: 401,
      name: 'Trialist With Stale Promise',
      position: 'ST (C)',
      onTrial: true,
      minutes: 0,
      contractDetails: {
        promisedPlayingTime: 'Star Player',
        releaseClauses: [],
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
      },
    }),
    makePlayer({
      id: 'perm-star',
      uid: 402,
      name: 'Permanent Star',
      position: 'ST (C)',
      onTrial: false,
      minutes: 90,
      contractDetails: {
        promisedPlayingTime: 'Star Player',
        releaseClauses: [],
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
      },
    }),
  ];

  const gov = buildClubGovernanceState(decoded, players, createSeedFm27BinaryDictionary());
  assert.equal(
    gov.playerPromiseAudits.some((a) => a.playerId === 'trial-star'),
    false,
    'Trialist must never appear in playerPromiseAudits',
  );
  assert.equal(
    gov.playerPromiseAudits.some((a) => a.playerId === 'perm-star' && a.status === 'breached'),
    true,
    'Permanent player promise audit must remain active',
  );
});

test('R687: buildClubGovernanceState audits core-starter reserve/U21 and early-season promises while keeping Squad Player excluded', () => {
  const makeMatches = (count: number) =>
    Array.from({ length: count }, (_, idx) => ({
      dateIso: `2027-09-${String(idx + 1).padStart(2, '0')}`,
      dateDmy: `${String(idx + 1).padStart(2, '0')}/09/2027`,
      competition: 'Challenger Pro League',
      opponent: `Opp ${idx + 1}`,
      score: '2-0',
    }));

  const makePromisePlayer = (
    id: string,
    uid: number,
    promisedPlayingTime: string,
    teamSlot?: number,
  ): PlayerRecord =>
    makePlayer({
      id,
      uid,
      name: id,
      minutes: 0,
      apps: '0',
      teamSlot,
      contractDetails: {
        promisedPlayingTime,
        releaseClauses: [],
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
      },
    });

  // 1. Reserve/U21 (teamSlot: 1) across 10 competitive matches:
  //    Star Player, Important Player, and Regular Starter must breach; Squad Player must stay excluded.
  const tenMatchDecoded = {
    meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/11/2027' },
    leagueStanding: { played: 10, position: 3, totalTeams: 16 },
    playedMatches: makeMatches(10),
  } as unknown as DecodedFmSavePayload;

  const reservePlayers = [
    makePromisePlayer('res-star', 501, 'Star Player', 1),
    makePromisePlayer('res-important', 502, 'Important Player', 1),
    makePromisePlayer('res-regular', 503, 'Regular Starter', 1),
    makePromisePlayer('res-squad', 504, 'Squad Player', 1),
    makePromisePlayer('res-impact', 505, 'Impact Sub', 1),
  ];

  const reserveGov = buildClubGovernanceState(
    tenMatchDecoded,
    reservePlayers,
    createSeedFm27BinaryDictionary(),
  );
  assert.equal(reserveGov.promisesAtRiskCount, 3);
  for (const expectedId of ['res-star', 'res-important', 'res-regular']) {
    const audit = reserveGov.playerPromiseAudits.find((a) => a.playerId === expectedId);
    assert.ok(audit, `Expected reserve core starter ${expectedId} to be audited`);
    assert.equal(audit.status, 'breached');
  }
  assert.equal(
    reserveGov.playerPromiseAudits.some((a) => a.playerId === 'res-squad'),
    false,
    'Reserve Squad Player must remain excluded',
  );
  assert.equal(
    reserveGov.playerPromiseAudits.some((a) => a.playerId === 'res-impact'),
    false,
    'Reserve Impact Sub must remain excluded',
  );

  // 2. Senior early-season grace (4 competitive matches):
  //    Star Player, Important Player, and Regular Starter with 0m -> at_risk; Squad Player -> preseason.
  const fourMatchDecoded = {
    meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '20/09/2027' },
    leagueStanding: { played: 4, position: 5, totalTeams: 16 },
    playedMatches: makeMatches(4),
  } as unknown as DecodedFmSavePayload;

  const seniorPlayers = [
    makePromisePlayer('sen-star', 601, 'Star Player', 0),
    makePromisePlayer('sen-important', 602, 'Important Player', 0),
    makePromisePlayer('sen-regular', 603, 'Regular Starter', 0),
    makePromisePlayer('sen-squad', 604, 'Squad Player', 0),
  ];

  const earlyGov = buildClubGovernanceState(
    fourMatchDecoded,
    seniorPlayers,
    createSeedFm27BinaryDictionary(),
  );
  assert.equal(earlyGov.promisesAtRiskCount, 3);
  for (const expectedId of ['sen-star', 'sen-important', 'sen-regular']) {
    const audit = earlyGov.playerPromiseAudits.find((a) => a.playerId === expectedId);
    assert.ok(audit, `Expected senior core starter ${expectedId} to be audited`);
    assert.equal(audit.status, 'at_risk');
  }
  const squadAudit = earlyGov.playerPromiseAudits.find((a) => a.playerId === 'sen-squad');
  assert.ok(squadAudit);
  assert.equal(squadAudit.status, 'preseason');
});

test('R920: buildClubGovernanceState excludes loaned-out players from promise audits and Fast Sync minutes while retaining incoming loans and canonical first-team classification', () => {
  const tenMatchDecoded = {
    meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/11/2027' },
    leagueStanding: { played: 10, position: 3, totalTeams: 16 },
    playedMatches: Array.from({ length: 10 }, (_, idx) => ({
      dateIso: `2027-09-${String(idx + 1).padStart(2, '0')}`,
      dateDmy: `${String(idx + 1).padStart(2, '0')}/09/2027`,
      competition: 'Challenger Pro League',
      opponent: `Opp ${idx + 1}`,
      score: '2-0',
    })),
  } as unknown as DecodedFmSavePayload;

  const makeContract = (promisedPlayingTime: string) => ({
    promisedPlayingTime,
    releaseClauses: [],
    optionalExtensionYears: 0,
    bonuses: {},
    loanWageContributionPct: null,
  });

  const players: PlayerRecord[] = [
    // Explicit loaned-out senior starter with 0 club minutes -> must be excluded
    Object.assign(
      makePlayer({
        id: 'loan-out-explicit',
        uid: 801,
        name: 'Loaned Out Explicit',
        onLoan: true,
        minutes: 0,
        teamSlot: 0,
        teamType: 0,
        ownerTeamType: 0,
        contractDetails: makeContract('Regular Starter'),
      }),
      { isLoanedOut: true },
    ),
    // Legacy loaned-out snapshot (onLoan: true, no parentClub, ownerTeamType !== teamType) -> must be excluded
    makePlayer({
      id: 'loan-out-legacy',
      uid: 802,
      name: 'Loaned Out Legacy',
      onLoan: true,
      minutes: 0,
      teamSlot: 0,
      teamType: 1,
      ownerTeamType: 0,
      contractDetails: makeContract('Star Player'),
    }),
    // Incoming borrowed player with parentClub -> must stay audited
    makePlayer({
      id: 'loan-in-parent',
      uid: 803,
      name: 'Incoming Loan Starter',
      onLoan: true,
      minutes: 0,
      teamSlot: 0,
      teamType: 0,
      loanDetails: {
        parentClub: 'KAA Gent',
        parentClubUid: 9001,
        loanStart: null,
        loanEnd: '30/06/2028',
        loanMonthsLeft: 7,
        parentWagePw: 2000,
        borrowerWagePw: 1000,
        wageSharePct: 50,
      },
      contractDetails: makeContract('Regular Starter'),
    }),
    // Trialist -> must stay excluded
    makePlayer({
      id: 'trialist-1',
      uid: 804,
      name: 'Trialist Starter',
      onTrial: true,
      minutes: 0,
      teamSlot: 0,
      contractDetails: makeContract('Star Player'),
    }),
    // Reserve Squad Player with decoded teamType=1 (even if teamSlot is 0) -> excluded via isFirstTeamPlayer
    makePlayer({
      id: 'reserve-squad-typed',
      uid: 805,
      name: 'Reserve Typed Squad Player',
      minutes: 0,
      teamSlot: 0,
      teamType: 1,
      contractDetails: makeContract('Squad Player'),
    }),
    // Reserve core starter with decoded teamType=1 -> still audited
    makePlayer({
      id: 'reserve-core-typed',
      uid: 806,
      name: 'Reserve Typed Core Starter',
      minutes: 0,
      teamSlot: 0,
      teamType: 1,
      contractDetails: makeContract('Important Player'),
    }),
    // Permanent first-team starter meeting target
    makePlayer({
      id: 'perm-first-team',
      uid: 807,
      name: 'Permanent First Team',
      minutes: 810,
      teamSlot: 0,
      teamType: 0,
      contractDetails: makeContract('Regular Starter'),
    }),
  ];

  const gov = buildClubGovernanceState(tenMatchDecoded, players, createSeedFm27BinaryDictionary());
  const auditedIds = new Set(gov.playerPromiseAudits.map((a) => a.playerId));

  assert.equal(
    auditedIds.has('loan-out-explicit'),
    false,
    'Explicit loaned-out player must be excluded',
  );
  assert.equal(
    auditedIds.has('loan-out-legacy'),
    false,
    'Legacy loaned-out player must be excluded',
  );
  assert.equal(auditedIds.has('trialist-1'), false, 'Trialist must remain excluded');
  assert.equal(
    auditedIds.has('reserve-squad-typed'),
    false,
    'Reserve Squad Player (teamType=1) must be excluded by isFirstTeamPlayer',
  );
  assert.equal(
    auditedIds.has('loan-in-parent'),
    true,
    'Incoming loan with parentClub must be audited',
  );
  assert.equal(
    auditedIds.has('reserve-core-typed'),
    true,
    'Reserve core starter must remain audited',
  );
  assert.equal(
    auditedIds.has('perm-first-team'),
    true,
    'Permanent first-team player must be audited',
  );

  assert.equal(
    gov.clubPromises.some(
      (pr) => pr.id === 'pt_loan-out-explicit' || pr.id === 'pt_loan-out-legacy',
    ),
    false,
    'Loaned-out players must never enter clubPromises',
  );
  // Only loan-in-parent and reserve-core-typed are breached (perm-first-team is met)
  assert.equal(gov.promisesAtRiskCount, 2);

  // Fast Sync: minutes on loaned-out or trialist players must NOT flip hasDecodedSeasonMinutes to true
  const fastSyncDecoded = {
    ...tenMatchDecoded,
    fastSync: true,
  } as unknown as DecodedFmSavePayload;
  const fastSyncPlayers: PlayerRecord[] = [
    Object.assign(
      makePlayer({
        id: 'fs-loan-out',
        uid: 811,
        name: 'Loaned Out With Loan Club Mins',
        minutes: 720,
        contractDetails: makeContract('Regular Starter'),
      }),
      { isLoanedOut: true },
    ),
    makePlayer({
      id: 'fs-trialist',
      uid: 812,
      name: 'Trialist With Old Mins',
      onTrial: true,
      minutes: 450,
      contractDetails: makeContract('Regular Starter'),
    }),
    makePlayer({
      id: 'fs-active',
      uid: 813,
      name: 'Active Starter',
      minutes: 0,
      teamType: 0,
      contractDetails: makeContract('Star Player'),
    }),
  ];

  const fastSyncGov = buildClubGovernanceState(
    fastSyncDecoded,
    fastSyncPlayers,
    createSeedFm27BinaryDictionary(),
  );
  assert.equal(fastSyncGov.seasonStatsAvailable, false);
  assert.equal(fastSyncGov.promisesAtRiskCount, 0);
  assert.equal(fastSyncGov.playerPromiseAudits.length, 1);
  assert.equal(fastSyncGov.playerPromiseAudits[0].playerId, 'fs-active');
  assert.equal(fastSyncGov.playerPromiseAudits[0].status, 'unverified');
});

test('R687: buildLastMatchTacticBlueprint normalizes standard position aliases to match canonical tacticalEffectivenessScore', () => {
  const xiSpecs: Array<{
    uid: number;
    canonicalSlot: string;
    aliasSlot: string;
    ratingKey: string;
    positionText: string;
  }> = [
    { uid: 701, canonicalSlot: 'DL', aliasSlot: 'LB', ratingKey: 'DL', positionText: 'D (L)' },
    { uid: 702, canonicalSlot: 'DCL', aliasSlot: 'LCB', ratingKey: 'DC', positionText: 'D (C)' },
    { uid: 703, canonicalSlot: 'DCR', aliasSlot: 'RCB', ratingKey: 'DC', positionText: 'D (C)' },
    { uid: 704, canonicalSlot: 'DR', aliasSlot: 'RB', ratingKey: 'DR', positionText: 'D (R)' },
    { uid: 705, canonicalSlot: 'DM', aliasSlot: 'CDM', ratingKey: 'DM', positionText: 'DM' },
    { uid: 706, canonicalSlot: 'MCL', aliasSlot: 'LCM', ratingKey: 'MC', positionText: 'M (C)' },
    { uid: 707, canonicalSlot: 'MCR', aliasSlot: 'RCM', ratingKey: 'MC', positionText: 'M (C)' },
    { uid: 708, canonicalSlot: 'AML', aliasSlot: 'LW', ratingKey: 'AML', positionText: 'AM (L)' },
    { uid: 709, canonicalSlot: 'AMC', aliasSlot: 'CAM', ratingKey: 'AMC', positionText: 'AM (C)' },
    { uid: 710, canonicalSlot: 'AMR', aliasSlot: 'RW', ratingKey: 'AMR', positionText: 'AM (R)' },
    { uid: 711, canonicalSlot: 'ST', aliasSlot: 'CF', ratingKey: 'ST', positionText: 'ST (C)' },
  ];

  const players: PlayerRecord[] = xiSpecs.map((spec) =>
    makePlayer({
      id: `p-${spec.uid}`,
      uid: spec.uid,
      name: `Player ${spec.uid}`,
      position: spec.positionText,
      positionRatings: { [spec.ratingKey]: 20 },
      attributes: {
        pace: 16,
        acceleration: 16,
        stamina: 16,
        jumpingReach: 14,
        determination: 15,
        passing: 15,
        finishing: 15,
        tackling: 15,
        firstTouch: 15,
        decisions: 16,
        workRate: 15,
        offTheBall: 15,
      },
    }),
  );

  const buildDecodedWithSlots = (useAlias: boolean) =>
    ({
      meta: { clubName: 'KVV Zelzate', gameDateDmy: '15/11/2027' },
      tactics: [
        {
          name: '4-1-2-3 Test',
          formation: '4-1-2-3',
          mentality: 'Positive',
          slots: xiSpecs.map((spec, idx) => ({
            slotIndex: idx,
            position: useAlias ? spec.aliasSlot : spec.canonicalSlot,
            outOfPossessionPosition: useAlias ? spec.aliasSlot : spec.canonicalSlot,
            inPossessionRole: 'Role',
            outOfPossessionRole: 'Role',
            playerUid: spec.uid,
            playerName: `Player ${spec.uid}`,
          })),
        },
      ],
    }) as unknown as DecodedFmSavePayload;

  const canonicalBp = buildLastMatchTacticBlueprint(
    buildDecodedWithSlots(false),
    players,
    0,
    { bySlot: {}, byFingerprint: {} },
    createSeedFm27BinaryDictionary(),
  );
  const aliasedBp = buildLastMatchTacticBlueprint(
    buildDecodedWithSlots(true),
    players,
    0,
    { bySlot: {}, byFingerprint: {} },
    createSeedFm27BinaryDictionary(),
  );

  assert.ok(canonicalBp && aliasedBp);
  assert.equal(canonicalBp.tacticalEffectivenessScore, 98);
  assert.equal(aliasedBp.tacticalEffectivenessScore, canonicalBp.tacticalEffectivenessScore);

  // Safe fallback for unrecognized custom slot codes without throwing or NaN
  const customDecoded = {
    meta: { clubName: 'KVV Zelzate', gameDateDmy: '15/11/2027' },
    tactics: [
      {
        name: 'Custom Slot Test',
        formation: 'Custom',
        mentality: 'Balanced',
        slots: [
          {
            slotIndex: 0,
            position: 'CUSTOM_XYZ',
            outOfPossessionPosition: 'CUSTOM_XYZ',
            inPossessionRole: 'Role',
            outOfPossessionRole: 'Role',
            playerUid: 701,
            playerName: 'Player 701',
          },
        ],
      },
    ],
  } as unknown as DecodedFmSavePayload;
  const customBp = buildLastMatchTacticBlueprint(
    customDecoded,
    [players[0]],
    0,
    { bySlot: {}, byFingerprint: {} },
    createSeedFm27BinaryDictionary(),
  );
  assert.ok(customBp);
  assert.equal(Number.isFinite(customBp.tacticalEffectivenessScore), true);
});

test('R696: formatPromiseAuditStatus maps all 6 PlayerPromiseAudit statuses to Title Case labels and tones', () => {
  assert.equal(formatPromiseAuditStatus('met').label, 'Met');
  assert.equal(formatPromiseAuditStatus('met').tone, 'positive');
  assert.equal(formatPromiseAuditStatus('on_track').label, 'On Track');
  assert.equal(formatPromiseAuditStatus('on_track').tone, 'positive');
  assert.equal(formatPromiseAuditStatus('at_risk').label, 'At Risk');
  assert.equal(formatPromiseAuditStatus('at_risk').tone, 'warning');
  assert.equal(formatPromiseAuditStatus('breached').label, 'Breached');
  assert.equal(formatPromiseAuditStatus('breached').tone, 'critical');
  assert.equal(formatPromiseAuditStatus('preseason').label, 'Pre-season');
  assert.equal(formatPromiseAuditStatus('preseason').tone, 'info');
  assert.equal(formatPromiseAuditStatus('unverified').label, 'Unverified');
  assert.equal(formatPromiseAuditStatus('unverified').tone, 'neutral');
});

test('R697: playerBadgeFormatters leaf module formats training plan and pressing badges and matches clubGovernanceAndTactics re-exports', () => {
  assert.equal(formatPlayerPressingSummary, reExportedFormatPlayerPressingSummary);
  assert.equal(formatPlayerTrainingPlanBadge, reExportedFormatPlayerTrainingPlanBadge);

  assert.equal(formatPlayerTrainingPlanBadge({}), null);
  assert.equal(
    formatPlayerTrainingPlanBadge({
      individualTrainingIntensity: 'half',
      weakerFootTraining: false,
    }),
    'Half intensity',
  );
  assert.equal(
    formatPlayerTrainingPlanBadge({
      individualTrainingIntensity: ' NORMAL ',
      weakerFootTraining: true,
    }),
    'Normal intensity · Weaker foot',
  );
  assert.equal(
    formatPlayerTrainingPlanBadge({
      individualTrainingIntensity: 'double',
      weakerFootTraining: null,
    }),
    'Double intensity',
  );
  assert.equal(
    formatPlayerTrainingPlanBadge({
      individualTrainingIntensity: 'automatic',
      weakerFootTraining: true,
    }),
    'Auto intensity · Weaker foot',
  );
  assert.equal(
    formatPlayerTrainingPlanBadge({
      individualTrainingIntensity: 'unknown',
      weakerFootTraining: true,
    }),
    'Weaker foot',
  );

  assert.equal(formatPlayerPressingSummary({}), null);
  assert.equal(
    formatPlayerPressingSummary({
      pressuresAttempted: 0,
      pressuresPer90: 12.4,
      pressureSuccessPct: 35,
    }),
    null,
  );
  assert.equal(
    formatPlayerPressingSummary({
      pressuresAttempted: 15,
      pressuresPer90: 0,
      pressureSuccessPct: 35,
    }),
    null,
  );
  assert.equal(
    formatPlayerPressingSummary({
      pressuresAttempted: 24,
      pressuresPer90: 14.26,
      pressureSuccessPct: 38.6,
    }),
    '14.3/90 (39%)',
  );
  assert.equal(
    formatPlayerPressingSummary({
      pressuresAttempted: 18,
      pressuresPer90: 9.5,
      pressureSuccessPct: null,
    }),
    '9.5/90',
  );
});

test('R859: buildClubGovernanceState normalizes captainUid/viceCaptainUid 0 to null without matching uid 0 players', () => {
  const zeroUidPlayer = {
    id: 'p-zero',
    uid: 0,
    name: 'Undecoded Youth',
    position: 'M (C)',
    age: 18,
  } as unknown as PlayerRecord;

  const bothZero = buildClubGovernanceState(
    {
      meta: { clubName: 'Test FC', gameDateDmy: '15/09/2026' },
      governance: {
        captaincy: { captainUid: 0, viceCaptainUid: 0 },
      },
    } as unknown as DecodedFmSavePayload,
    [zeroUidPlayer],
  );
  assert.equal(bothZero.captaincy, null);

  const captainZeroVcValid = buildClubGovernanceState(
    {
      meta: { clubName: 'Test FC', gameDateDmy: '15/09/2026' },
      governance: {
        captaincy: { captainUid: 0, viceCaptainUid: 501 },
      },
    } as unknown as DecodedFmSavePayload,
    [
      zeroUidPlayer,
      {
        id: 'p-vc',
        uid: 501,
        name: 'Real Vice',
        position: 'D (C)',
        age: 27,
      } as unknown as PlayerRecord,
    ],
  );
  assert.ok(captainZeroVcValid.captaincy);
  assert.equal(captainZeroVcValid.captaincy.captainUid, null);
  assert.equal(captainZeroVcValid.captaincy.captainName, null);
  assert.equal(captainZeroVcValid.captaincy.viceCaptainUid, 501);
  assert.equal(captainZeroVcValid.captaincy.viceCaptainName, 'Real Vice');
});

test('R859: buildLastMatchTacticBlueprint resolves multiple uid 0 starters and substitutes by name without playersByUid collision', () => {
  const players = [
    {
      id: 'z1',
      uid: 0,
      name: 'Keeper Zero',
      position: 'GK',
      age: 22,
      attributes: { reflexes: 15, handling: 14 },
    },
    {
      id: 'z2',
      uid: 0,
      name: 'Striker Zero',
      position: 'ST (C)',
      age: 21,
      attributes: { finishing: 16, pace: 15 },
    },
    {
      id: 'z3',
      uid: 0,
      name: 'Bench Zero',
      position: 'M (C)',
      age: 19,
      attributes: { passing: 14 },
    },
  ] as unknown as PlayerRecord[];

  const decoded = {
    meta: { clubName: 'Test FC', gameDateDmy: '15/09/2026' },
    tactics: [
      {
        name: 'Primary 4-3-3',
        formation: '4-3-3',
        mentality: 'Positive',
        slots: [
          { slotIndex: 0, position: 'GK', playerUid: 0, playerName: 'Keeper Zero' },
          { slotIndex: 1, position: 'ST', playerUid: 0, playerName: 'Striker Zero' },
        ],
      },
    ],
    selections: {
      starters: [
        { slot: 0, playerUid: 0, playerName: 'Keeper Zero' },
        { slot: 1, playerUid: 0, playerName: 'Striker Zero' },
      ],
      substitutes: [{ slot: 1, playerUid: 0, playerName: 'Bench Zero' }],
    },
    playerMatchStats: {
      '0': [
        {
          date: '2026-09-14',
          opponent: 'Rival FC',
          rating: 9.2,
          minutes: 90,
          goals: 3,
          assists: 0,
        },
      ],
    },
  } as unknown as DecodedFmSavePayload;

  const blueprint = buildLastMatchTacticBlueprint(decoded, players, 0);
  assert.ok(blueprint);
  assert.equal(blueprint.starters[0].playerName, 'Keeper Zero');
  assert.equal(blueprint.starters[0].playerUid, null);
  assert.equal(blueprint.starters[0].lastMatchRating, null);
  assert.equal(blueprint.starters[1].playerName, 'Striker Zero');
  assert.equal(blueprint.starters[1].playerUid, null);
  assert.equal(blueprint.starters[1].lastMatchRating, null);
  assert.equal(blueprint.substitutes.length, 1);
  assert.equal(blueprint.substitutes[0].playerName, 'Bench Zero');
  assert.equal(blueprint.substitutes[0].playerUid, null);
  assert.equal(blueprint.substitutes[0].position, 'M (C)');
  assert.equal(blueprint.substitutes[0].lastMatchRating, null);
});
