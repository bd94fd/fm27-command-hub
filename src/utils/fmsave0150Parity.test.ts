import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClubGovernanceState,
  formatActiveTransferOffersSummary,
  formatBoardRequestsSummary,
  formatClubFacilitiesSummary,
  formatPlayerMoraleLabel,
} from './clubGovernanceAndTactics.ts';
import { buildDecodedTrainingSummary } from './trainingPlanner.ts';
import { hydrateAppFromDecodedFmSave, type DecodedFmSavePayload } from './fmSaveHydrator.ts';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext.ts';

test('R110/R920: formatPlayerMoraleLabel maps fmsave 0.15.0+ 1-20 raw_morale bands cleanly and rejects out-of-range sentinels', () => {
  assert.equal(formatPlayerMoraleLabel(null), null);
  assert.equal(formatPlayerMoraleLabel(undefined), null);
  assert.equal(formatPlayerMoraleLabel(Number.NaN), null);
  assert.equal(formatPlayerMoraleLabel(0), null);
  assert.equal(formatPlayerMoraleLabel(-1), null);
  assert.equal(formatPlayerMoraleLabel(0.4), null);
  assert.equal(formatPlayerMoraleLabel(20.6), null);
  assert.equal(formatPlayerMoraleLabel(21), null);
  assert.equal(formatPlayerMoraleLabel(255), null);
  assert.equal(formatPlayerMoraleLabel(20), 'Perfect');
  assert.equal(formatPlayerMoraleLabel(19), 'Exceptional');
  assert.equal(formatPlayerMoraleLabel(16), 'Extremely Good');
  assert.equal(formatPlayerMoraleLabel(13), 'Good');
  assert.equal(formatPlayerMoraleLabel(10), 'Okay');
  assert.equal(formatPlayerMoraleLabel(7), 'Slightly Poor');
  assert.equal(formatPlayerMoraleLabel(4), 'Poor');
  assert.equal(formatPlayerMoraleLabel(1), 'Abysmal');
});

test('R110: formatClubFacilitiesSummary surfaces Academy Coaching and Youth Recruitment when decoded', () => {
  assert.equal(
    formatClubFacilitiesSummary({
      corporate: 'Fairly Basic',
      academyCoaching: '10/20',
      youthRecruitment: '5/20',
    }),
    'Academy Coaching=10/20, Youth Recruitment=5/20, Corporate=Fairly Basic',
  );
  assert.equal(
    formatClubFacilitiesSummary({
      training: 'Good',
      youth: 'Average',
      academyCoaching: 'Adequate',
      youthRecruitment: 'Above Average',
      corporate: 'Good',
    }),
    'Training=Good, Youth=Average, Academy Coaching=Adequate, Youth Recruitment=Above Average, Corporate=Good',
  );
  assert.equal(
    formatClubFacilitiesSummary(null),
    'Training=Unknown, Youth=Unknown, Corporate=Unknown',
  );
});

test('R110: formatBoardRequestsSummary groups pending requests and surfaces in-progress completion dates', () => {
  assert.equal(formatBoardRequestsSummary([]), null);
  assert.equal(formatBoardRequestsSummary(null), null);
  const summary = formatBoardRequestsSummary([
    {
      id: 'br_1',
      kind: 'Improve Training Facilities',
      status: 'in_progress',
      startedOn: '26/09/2027',
      expectedCompletionOn: '13/10/2027',
    },
    {
      id: 'br_2',
      kind: 'Affiliate Club',
      status: 'pending',
      requestedOn: '09/09/2027',
    },
    {
      id: 'br_3',
      kind: 'Affiliate Club',
      status: 'pending',
      requestedOn: '16/09/2027',
    },
  ]);
  assert.equal(
    summary,
    '1 in progress: Improve Training Facilities (est. 13/10/2027) | 2 pending: Affiliate Club (×2)',
  );
});

test('R110: formatActiveTransferOffersSummary formats incoming/outgoing bids with shared money formatter', () => {
  assert.equal(formatActiveTransferOffersSummary([]), null);
  const summary = formatActiveTransferOffersSummary([
    {
      id: 1,
      playerUid: 101,
      playerName: 'Mbey Epolo',
      direction: 'outgoing',
      otherClubName: 'RFC Seraing',
      fee: 150000,
      installmentsTotal: 50000,
      appearanceFeesTotal: 0,
      status: 'Pending',
    },
    {
      id: 2,
      playerUid: 202,
      playerName: 'Free Striker',
      direction: 'incoming',
      otherClubName: 'KVK Tienen',
      fee: 0,
      installmentsTotal: 0,
      appearanceFeesTotal: 0,
      status: 'Negotiating',
    },
  ]);
  assert.ok(summary);
  assert.match(summary, /Offer for Mbey Epolo by RFC Seraing \(£150K \+ £50K add-ons, Pending\)/);
  assert.match(summary, /Bid for Free Striker from KVK Tienen \(Free\/Unspecified, Negotiating\)/);
});

test('R110: buildDecodedTrainingSummary surfaces fmsave 0.15.0 coachAssignments for UI and Analyst', () => {
  const summary = buildDecodedTrainingSummary({
    totalWeeks: 4,
    calendar: [
      {
        startDateDmy: '27/09/2027',
        scheduleName: 'Tactical Focus - Balanced',
        days: [{ dateDmy: '28/09/2027', sessions: ['Conditioning', 'Passing Style'] }],
      },
    ],
    coachAssignments: [
      {
        staffUid: 18006326,
        staffName: 'Eric Lansmanne',
        categories: ['Possession Tactical', 'Set Pieces'],
      },
      {
        staffUid: 2002130391,
        staffName: 'Bobby Dean',
        categories: ['Possession Technical'],
      },
    ],
  });
  assert.ok(summary);
  assert.equal(summary.coachAssignments.length, 2);
  assert.equal(summary.coachAssignments[0].staffName, 'Eric Lansmanne');
  assert.match(
    summary.analystLine,
    /Coach assignments \(2\): Eric Lansmanne \(Possession Tactical, Set Pieces\); Bobby Dean \(Possession Technical\)/,
  );
});

test('R110: hydrator and live Analyst share rawMorale, boardRequests, activeTransferOffers, and facilities', () => {
  const payload: DecodedFmSavePayload = {
    meta: {
      game: 'FM27',
      build: '27.1.1+2511875',
      saveName: 'Kvv Zelzate 3.10.27.fm',
      gameDateIso: '2027-10-03',
      gameDateDmy: '03/10/2027',
      knownBuild: true,
      clubUid: 18104898,
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      balance: -909698,
      fmsaveVersion: '0.15.0',
    },
    clubUid: 18104898,
    players: [
      {
        uid: 1001,
        name: 'Mbey Epolo',
        position: 'STC',
        primaryPosition: 'STC',
        age: 22,
        nation: 'BEL',
        abilityStars: 3.5,
        potentialStars: 4.0,
        rawMorale: 16,
        condition: 94,
        sharpness: 88,
        wagePw: 450,
        expires: '30/06/2028',
        teamSlot: 0,
        apps: '7',
        minutes: 600,
        rating: 7.2,
        goals: 4,
        xG: 3.1,
        xGPer90: 0.46,
        assists: 1,
        xA: 0.9,
        onLoan: false,
        xAPer90: 0.13,
        drbPer90: 1.4,
        prPassesPer90: 2.1,
        hdrPct: 48,
        intPer90: 0.7,
        tckPct: 60,
        distanceKm: 10.5,
        yellowCards: 1,
        redCards: 0,
        suspensionsCount: 0,
        traits: [],
        scoutBadges: [],
        attributes: {
          pace: 15,
          acceleration: 14,
          stamina: 13,
          jumpingReach: 11,
          determination: 14,
          passing: 11,
          finishing: 13,
          tackling: 6,
          firstTouch: 12,
          decisions: 12,
          workRate: 13,
          dribbling: 13,
          positioning: 8,
          anticipation: 13,
          vision: 11,
          offTheBall: 14,
          composure: 12,
          marking: 6,
          strength: 12,
        },
      },
    ],
    staff: [],
    playedMatches: [],
    upcomingFixtures: [],
    leagueStanding: null,
    finances: {
      month: '2027-09-01',
      balance: -909698,
      wagePayrollWeekly: 10095,
      wageBudgetWeekly: 10230,
      transferBudgetRemaining: 0,
    },
    monthlyFinances: [],
    activeInjuries: [],
    tactics: [],
    mentoring: [],
    facilities: {
      corporate: 'Fairly Basic',
      academyCoaching: '10/20',
      youthRecruitment: '5/20',
    },
    activeTransferOffers: [
      {
        id: 7,
        playerUid: 1001,
        playerName: 'Mbey Epolo',
        direction: 'outgoing',
        otherClubName: 'RFC Seraing',
        fee: 120000,
        status: 'Pending',
      },
    ],
    governance: {
      boardRequests: [
        {
          id: 'br_0',
          kind: 'Improve Training Facilities',
          status: 'in_progress',
          expectedCompletionOn: '13/10/2027',
        },
      ],
      clubPromises: [
        {
          id: 'pr_0',
          subject: 'Playing Time',
          targetName: 'Mbey Epolo',
          summary: 'Playing Time · Due 04/02/2028',
          dueDate: '04/02/2028',
          status: 'active',
          source: 'save_binary',
        },
      ],
    },
  };

  const hydrated = hydrateAppFromDecodedFmSave(payload, [], []);

  assert.equal(hydrated.updatedSquad[0].rawMorale, 16);
  assert.equal(hydrated.updatedSquad[0].morale, 'Extremely Good');
  assert.equal(hydrated.governance?.boardRequests?.length, 1);

  const gov = buildClubGovernanceState(payload, hydrated.updatedSquad);
  assert.equal(gov.boardRequests?.length, 1);

  const liveContext = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '03/10/2027',
    nextFixture: 'SV Belisia Bilzen (H)',
    leagueStandingSub: '2nd · 13 pts',
    wageSpend: '£10,095/wk',
    balance: '-£910K',
    players: hydrated.updatedSquad,
    matches: [],
    staff: [],
    hydratedFmSave: hydrated,
  });
  assert.match(liveContext, /Board Requests: 1 in progress: Improve Training Facilities/);
  assert.match(liveContext, /Active Transfer Bids: Offer for Mbey Epolo by RFC Seraing/);
  assert.match(liveContext, /Active Club\/Manager Promises: Playing Time -> Mbey Epolo/);
});
