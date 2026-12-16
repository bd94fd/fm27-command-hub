import test from 'node:test';
import assert from 'node:assert/strict';
import { formatSponsorKindLabel } from './clubFinances.ts';
import {
  buildClubGovernanceState,
  formatActiveTransferOffersSummary,
  formatCaptaincySummary,
  formatClubFacilitiesSummary,
  formatPlayerTrainingPlanBadge,
  formatStaffScoutingKnowledgeSummary,
} from './clubGovernanceAndTactics.ts';
import {
  hydrateAppFromDecodedFmSave,
  type DecodedFmSavePayload,
  type DecodedFmSavePlayer,
} from './fmSaveHydrator.ts';
import { hydrateStaff } from './hydrateStaff.ts';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext.ts';
import { buildSquadTransferAudit } from './transferAudit.ts';
import type { PlayerRecord } from '../types/fm27.ts';

function buildAttributes(): PlayerRecord['attributes'] {
  return {
    pace: 12,
    acceleration: 12,
    stamina: 13,
    jumpingReach: 11,
    determination: 14,
    workRate: 13,
    decisions: 12,
    teamwork: 13,
    positioning: 12,
    marking: 12,
    tackling: 12,
    passing: 12,
    vision: 12,
    firstTouch: 12,
    technique: 12,
    dribbling: 12,
    finishing: 11,
    composure: 12,
    anticipation: 12,
    concentration: 12,
    offTheBall: 12,
    crossing: 11,
    heading: 11,
    agility: 12,
    balance: 12,
    naturalFitness: 13,
    strength: 12,
    leadership: 10,
    bravery: 12,
  };
}

function makeDecodedPlayer(
  overrides: Partial<DecodedFmSavePlayer> & { uid: number; name: string },
): DecodedFmSavePlayer {
  return {
    position: 'DC',
    primaryPosition: 'DC',
    secondaryPositions: [],
    age: 25,
    condition: 98,
    sharpness: 92,
    wagePw: 450,
    expires: '30/06/2028',
    onLoan: false,
    teamSlot: 0,
    apps: '10',
    minutes: 850,
    rating: 7.05,
    goals: 1,
    xG: 0.7,
    xGPer90: 0.08,
    assists: 1,
    xA: 0.4,
    xAPer90: 0.04,
    drbPer90: 0.5,
    prPassesPer90: 2.8,
    hdrPct: 68,
    intPer90: 2.1,
    tckPct: 75,
    distanceKm: 10.2,
    yellowCards: 2,
    redCards: 0,
    abilityStars: 3.5,
    potentialStars: 3.5,
    personalityLabel: 'Balanced',
    attributes: buildAttributes(),
    suspensionsCount: 0,
    ...overrides,
  };
}

function makePayload(overrides: Partial<DecodedFmSavePayload> = {}): DecodedFmSavePayload {
  return {
    meta: {
      game: 'FM27',
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      gameDateDmy: '15/09/2027',
      gameDateIso: '2027-09-15',
      build: '27.1.0+2505117',
      knownBuild: true,
      saveName: 'auto_save.fm',
      clubUid: 18104898,
      balance: -250000,
      fmsaveVersion: '0.18.0',
    },
    leagueStanding: null,
    finances: {
      month: '2027-09-01',
      balance: -250000,
      wagePayrollWeekly: 8500,
      wageBudgetWeekly: 9200,
      transferBudgetRemaining: 15000,
    },
    facilities: {
      training: 12,
      youth: 11,
      corporate: 'Adequate',
      academyCoaching: 'Average',
      youthRecruitment: 'Fairly Basic',
    },
    players: [],
    staff: [],
    playedMatches: [],
    teamMatchStats: [],
    upcomingFixtures: [],
    activeInjuries: [],
    activeSuspensions: [],
    monthlyFinances: [],
    sponsorships: [],
    recruitmentTargets: [],
    jobVacancies: [],
    tactics: [],
    mentoring: [],
    warnings: [],
    ...overrides,
  };
}

test('R150: captaincy hydration marks captain/vice-captain and clears stale flags across re-sync & ?v=42', () => {
  const payloadWithArmbands = makePayload({
    players: [
      makeDecodedPlayer({
        uid: 101,
        name: 'Quinten Boudry',
        position: 'AML',
        weakerFootTraining: true,
        individualTrainingIntensity: 'double',
      }),
      makeDecodedPlayer({
        uid: 102,
        name: 'Bram Peeters',
        position: 'DC',
        weakerFootTraining: false,
        individualTrainingIntensity: 'invalid_token',
      }),
    ],
    governance: {
      captaincy: {
        captainUid: 101,
        captainName: 'Quinten Boudry',
        viceCaptainUid: 102,
        viceCaptainName: 'Bram Peeters',
      },
    },
  });

  const first = hydrateAppFromDecodedFmSave(payloadWithArmbands, [], []);
  const boudry = first.updatedSquad.find((p) => p.uid === 101);
  const peeters = first.updatedSquad.find((p) => p.uid === 102);

  assert.equal(boudry?.isCaptain, true);
  assert.equal(boudry?.isViceCaptain, false);
  assert.equal(boudry?.weakerFootTraining, true);
  assert.equal(boudry?.individualTrainingIntensity, 'double');

  assert.equal(peeters?.isCaptain, false);
  assert.equal(peeters?.isViceCaptain, true);
  assert.equal(peeters?.weakerFootTraining, false);
  assert.equal(peeters?.individualTrainingIntensity, null);

  // Re-syncing from a legacy ?v=42 payload with no captaincy or training flags must clear stale badges cleanly.
  const legacyV42Payload = makePayload({
    players: [
      makeDecodedPlayer({ uid: 101, name: 'Quinten Boudry', position: 'AML' }),
      makeDecodedPlayer({ uid: 102, name: 'Bram Peeters', position: 'DC' }),
    ],
  });
  const second = hydrateAppFromDecodedFmSave(legacyV42Payload, first.updatedSquad, []);
  const boudryAfter = second.updatedSquad.find((p) => p.uid === 101);
  const peetersAfter = second.updatedSquad.find((p) => p.uid === 102);

  assert.equal(boudryAfter?.isCaptain, false);
  assert.equal(boudryAfter?.weakerFootTraining, null);
  assert.equal(boudryAfter?.individualTrainingIntensity, null);
  assert.equal(peetersAfter?.isViceCaptain, false);
});

test('R150: buildSquadTransferAudit protects decoded captains/vice-captains without manual captainNames', () => {
  const payload = makePayload({
    players: [
      makeDecodedPlayer({
        uid: 201,
        name: 'Club Skipper',
        position: 'MC',
        age: 30,
        wagePw: 1100,
        expires: '30/06/2029',
        abilityStars: 3.0,
        potentialStars: 3.0,
      }),
      makeDecodedPlayer({
        uid: 202,
        name: 'Vice Skipper',
        position: 'DC',
        age: 29,
        wagePw: 950,
        expires: '30/06/2029',
        abilityStars: 3.0,
        potentialStars: 3.0,
      }),
      makeDecodedPlayer({
        uid: 203,
        name: 'Squad Backup',
        position: 'ST',
        age: 26,
        wagePw: 400,
        expires: '30/06/2029',
        abilityStars: 3.5,
        potentialStars: 3.5,
      }),
    ],
    governance: {
      captaincy: {
        captainUid: 201,
        viceCaptainUid: 202,
      },
    },
  });

  const hydrated = hydrateAppFromDecodedFmSave(payload, [], []);
  const audit = buildSquadTransferAudit(hydrated.updatedSquad, '15/09/2027');
  const skipperAdvice = audit.playerAdvice.find((a) => a.player.uid === 201);
  const viceAdvice = audit.playerAdvice.find((a) => a.player.uid === 202);

  assert.ok(skipperAdvice?.tags.includes('Captain / Leader'));
  assert.ok(viceAdvice?.tags.includes('Captain / Leader'));
  assert.notEqual(skipperAdvice?.verdict, 'Sell');
});

test('R150: hydrateStaff & formatStaffScoutingKnowledgeSummary handle top nations and legacy ?v=42 omissions', () => {
  const payload = makePayload({
    staff: [
      {
        uid: 301,
        name: 'Jan De Scout',
        role: 'Chief Scout',
        age: 42,
        nation: 'Belgium',
        wagePw: 650,
        expires: '30/06/2028',
        scoutingKnowledge: [
          { nation: 'Belgium', nationId: 1, knowledgePct: 95 },
          { nation: 'France', nationId: 2, knowledgePct: 80 },
          { nation: 'Netherlands', nationId: 3, knowledgePct: 65 },
          { nation: 'Germany', nationId: 4, knowledgePct: 50 },
        ],
      },
      {
        uid: 302,
        name: 'Legacy v42 Coach',
        role: 'Coach',
        age: 38,
        nation: 'Belgium',
        wagePw: 400,
        expires: '30/06/2028',
      },
    ],
  });

  const staff = hydrateStaff(payload);
  assert.equal(staff[0].scoutingKnowledge?.length, 4);
  assert.equal(
    formatStaffScoutingKnowledgeSummary(staff[0].scoutingKnowledge, 3),
    'Belgium 95%, France 80%, Netherlands 65%',
  );
  assert.equal(staff[1].scoutingKnowledge, undefined);
  assert.equal(formatStaffScoutingKnowledgeSummary(staff[1].scoutingKnowledge), null);
});

test('R150: formatClubFacilitiesSummary converts 1..20 integers cleanly and never fabricates 0/20', () => {
  assert.equal(
    formatClubFacilitiesSummary({
      training: 12,
      youth: 10,
      academyCoaching: 'Average',
      youthRecruitment: '0/20',
      corporate: 0,
    }),
    'Training=12/20, Youth=10/20, Academy Coaching=Average',
  );
  assert.equal(
    formatClubFacilitiesSummary({ training: 0, youth: '0', corporate: 'Unknown' }),
    'Training=Unknown, Youth=Unknown, Corporate=Unknown',
  );
});

test('R150: formatActiveTransferOffersSummary suppresses unconfirmed 0% wage shares and shows positive %', () => {
  const summary = formatActiveTransferOffersSummary([
    {
      id: 1,
      playerUid: 55,
      playerName: 'Loan Target',
      direction: 'incoming',
      otherClubName: 'Gent',
      fee: 0,
      isLoan: true,
      playingMonthlyFee: 2000,
      unusedMonthlyFee: 4000,
      playingWagePercent: 50,
      unusedWagePercent: 100,
      status: 'Accepted',
    },
    {
      id: 2,
      playerUid: 56,
      playerName: 'Zero Percent Loan',
      direction: 'outgoing',
      otherClubName: 'Knokke',
      fee: 0,
      isLoan: true,
      playingMonthlyFee: 0,
      unusedMonthlyFee: 0,
      playingWagePercent: 0,
      unusedWagePercent: 0,
      status: 'Pending',
    },
  ]);

  assert.ok(summary);
  assert.match(summary, /50% playing wage/);
  assert.match(summary, /100% unused wage/);
  assert.doesNotMatch(summary, /\b0% (playing|unused) wage/);
});

test('R150: shared captaincy, training plan & sponsor formatters match UI/Analyst expectations', () => {
  assert.equal(
    formatCaptaincySummary({
      captainUid: 101,
      captainName: 'Quinten Boudry',
      viceCaptainUid: 102,
      viceCaptainName: 'Bram Peeters',
    }),
    'Captain: Quinten Boudry · Vice-Captain: Bram Peeters',
  );
  assert.equal(
    formatCaptaincySummary({
      captainUid: 101,
      captainName: 'Quinten Boudry',
      viceCaptainUid: null,
    }),
    'Captain: Quinten Boudry',
  );
  assert.equal(formatCaptaincySummary({ captainUid: null, viceCaptainUid: null }), null);

  assert.equal(
    formatPlayerTrainingPlanBadge({
      weakerFootTraining: true,
      individualTrainingIntensity: 'double',
    }),
    'Double intensity · Weaker foot',
  );
  assert.equal(
    formatPlayerTrainingPlanBadge({
      weakerFootTraining: false,
      individualTrainingIntensity: 'half',
    }),
    'Half intensity',
  );
  assert.equal(
    formatPlayerTrainingPlanBadge({ weakerFootTraining: true, individualTrainingIntensity: null }),
    'Weaker foot',
  );
  assert.equal(
    formatPlayerTrainingPlanBadge({ weakerFootTraining: false, individualTrainingIntensity: null }),
    null,
  );

  assert.equal(formatSponsorKindLabel(6), 'Other Income');
  assert.equal(formatSponsorKindLabel('OTHER_INCOME'), 'Other Income');
});

test('R150: ?v=42 legacy payload degrades cleanly while fmsave 0.18.0 payload reaches Analyst within budget', () => {
  const legacyV42 = makePayload({
    facilities: { training: 0, youth: 'Basic', corporate: null },
    players: [
      makeDecodedPlayer({
        uid: 401,
        name: 'Legacy Player',
        individualTrainingIntensity: undefined,
        weakerFootTraining: undefined,
      }),
    ],
    staff: [{ uid: 402, name: 'Legacy Scout', role: 'Scout', age: 40, nation: 'Belgium' }],
  });

  const legacyHydrated = hydrateAppFromDecodedFmSave(legacyV42, [], []);
  assert.doesNotMatch(legacyHydrated.analystPromptContext, /\b0\/20\b/);
  const legacyGov = buildClubGovernanceState(legacyV42, legacyHydrated.updatedSquad);
  assert.equal(legacyGov.captaincy ?? null, null);

  const v180Payload = makePayload({
    players: [
      makeDecodedPlayer({
        uid: 501,
        name: 'Quinten Boudry',
        position: 'AML',
        weakerFootTraining: true,
        individualTrainingIntensity: 'double',
      }),
      makeDecodedPlayer({
        uid: 502,
        name: 'Bram Peeters',
        position: 'DC',
      }),
    ],
    staff: [
      {
        uid: 503,
        name: 'Jan De Scout',
        role: 'Chief Scout',
        age: 44,
        nation: 'Belgium',
        wagePw: 650,
        expires: '30/06/2028',
        scoutingKnowledge: [
          { nation: 'Belgium', nationId: 1, knowledgePct: 95 },
          { nation: 'France', nationId: 2, knowledgePct: 80 },
        ],
      },
    ],
    governance: {
      captaincy: {
        captainUid: 501,
        captainName: 'Quinten Boudry',
        viceCaptainUid: 502,
        viceCaptainName: 'Bram Peeters',
      },
    },
    activeTransferOffers: [
      {
        id: 1,
        playerUid: 901,
        playerName: 'Kobe Maes',
        direction: 'incoming',
        otherClubName: 'Club Brugge',
        fee: 0,
        isLoan: true,
        playingMonthlyFee: 2000,
        playingWagePercent: 60,
        status: 'Pending',
      },
    ],
  });

  const hydrated180 = hydrateAppFromDecodedFmSave(v180Payload, [], []);
  const context = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/09/2027',
    nextFixture: '18/09/2027 vs Knokke (H)',
    leagueStandingSub: '4th of 16',
    balance: '-£250K',
    wageSpend: '£8.5K / £9.2K/wk',
    players: hydrated180.updatedSquad,
    matches: hydrated180.updatedMatches,
    staff: hydrated180.updatedStaff,
    hydratedFmSave: hydrated180,
  });

  assert.match(context, /Captain: Quinten Boudry · Vice-Captain: Bram Peeters/);
  assert.match(context, /Scouting Knowledge:.*Jan De Scout \(Belgium 95%, France 80%\)/);
  assert.match(context, /Tr:Double intensity · Weaker foot/);
  assert.match(context, /60% playing wage/);
  assert.match(hydrated180.analystPromptContext, /Training=12\/20/);
  assert.doesNotMatch(
    hydrated180.analystPromptContext,
    /docEventBulletBlock|sheetRowValues/,
    'buildAnalystSaveContext must not request retired Google Docs/Sheets export fields',
  );
  assert.match(hydrated180.analystPromptContext, /inGameDate=/);
  assert.match(context, /Scope \(fmsave 0\.18\.0\):/);
  assert.ok(context.length <= 18000, `Analyst context exceeded 18k chars (${context.length})`);
});
