import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatActiveTransferOffersSummary,
  formatPlayerPressingSummary,
} from './clubGovernanceAndTactics.ts';
import { hydrateAppFromDecodedFmSave, type DecodedFmSavePayload } from './fmSaveHydrator.ts';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext.ts';

test('R112: formatActiveTransferOffersSummary formats fmsave 0.16.0 loan bids with monthly playing fee cleanly', () => {
  const summary = formatActiveTransferOffersSummary([
    {
      id: 10,
      playerUid: 501,
      playerName: 'Lucas Peeters',
      direction: 'incoming',
      otherClubName: 'Club Brugge',
      fee: 0,
      isLoan: true,
      playingMonthlyFee: 8500,
      status: 'Pending',
    },
    {
      id: 11,
      playerUid: 502,
      playerName: 'Noah Janssens',
      direction: 'outgoing',
      otherClubName: 'KSC Lokeren',
      fee: 0,
      isLoan: true,
      playingMonthlyFee: null,
      status: 'Negotiating',
    },
  ]);
  assert.ok(summary);
  assert.match(
    summary,
    /Loan bid for Lucas Peeters from Club Brugge \(£9K\/mo playing fee, Pending\)/,
  );
  assert.match(summary, /Loan offer for Noah Janssens by KSC Lokeren \(Loan, Negotiating\)/);
});

test('R112: formatPlayerPressingSummary formats real pressing stats and returns null when missing or zero', () => {
  assert.equal(formatPlayerPressingSummary({}), null);
  assert.equal(
    formatPlayerPressingSummary({
      pressuresAttempted: 0,
      pressuresPer90: 0,
      pressureSuccessPct: 0,
    }),
    null,
  );
  assert.equal(
    formatPlayerPressingSummary({
      pressuresAttempted: 95,
      pressuresPer90: 14.25,
      pressureSuccessPct: 68,
    }),
    '14.3/90 (68%)',
  );
  assert.equal(
    formatPlayerPressingSummary({
      pressuresAttempted: 40,
      pressuresPer90: 10.0,
      pressureSuccessPct: null,
    }),
    '10.0/90',
  );
});

test('R112: hydrator and live Analyst share fmsave 0.16.0 pressing stats, loan bids, and match positions', () => {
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
      balance: 250000,
      fmsaveVersion: '0.16.0',
    },
    clubUid: 18104898,
    players: [
      {
        uid: 2001,
        name: 'Mbey Epolo',
        position: 'STC',
        primaryPosition: 'STC',
        age: 22,
        nation: 'BEL',
        abilityStars: 3.5,
        potentialStars: 4.0,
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
        xGPer90: 0.47,
        assists: 1,
        xA: 0.8,
        xAPer90: 0.12,
        drbPer90: 1.5,
        prPassesPer90: 2.1,
        hdrPct: 45,
        intPer90: 0.5,
        tckPct: 60,
        distanceKm: 72.4,
        yellowCards: 1,
        redCards: 0,
        onLoan: false,
        suspensionsCount: 0,
        pressuresAttempted: 95,
        pressuresCompleted: 65,
        pressuresPer90: 14.25,
        pressureSuccessPct: 68,
        attributes: {
          pace: 14,
          acceleration: 14,
          stamina: 13,
          jumpingReach: 11,
          determination: 14,
          passing: 11,
          finishing: 13,
          tackling: 6,
          firstTouch: 12,
          decisions: 12,
          workRate: 14,
          offTheBall: 13,
        },
      },
    ],
    playerMatchStats: {
      2001: [
        {
          date: '2027-09-26',
          rating: 7.6,
          goals: 2,
          assists: 0,
          opponent: 'KVK Tienen',
          minutes: 90,
          position: 'ST',
        },
      ],
    },
    activeTransferOffers: [
      {
        id: 10,
        playerUid: 501,
        playerName: 'Lucas Peeters',
        direction: 'incoming',
        otherClubName: 'Club Brugge',
        fee: 0,
        isLoan: true,
        playingMonthlyFee: 8500,
        status: 'Pending',
      },
    ],
    staff: [],
    tactics: [],
    leagueStanding: null,
    finances: null,
    activeInjuries: [],
    mentoring: [],
    playedMatches: [],
    upcomingFixtures: [],
    teamMatchStats: [],
    recruitmentTargets: [],
    warnings: [],
  };

  const hydrated = hydrateAppFromDecodedFmSave(payload, [], []);
  const player = hydrated.updatedSquad[0];
  assert.equal(player.pressuresAttempted, 95);
  assert.equal(player.pressuresCompleted, 65);
  assert.equal(player.pressuresPer90, 14.25);
  assert.equal(player.pressureSuccessPct, 68);
  assert.equal(player.last5Ratings?.[0]?.position, 'ST');

  const liveContext = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '03/10/2027',
    nextFixture: 'SV Belisia Bilzen (H)',
    leagueStandingSub: '2nd · 13 pts',
    wageSpend: '£10,095/wk',
    balance: '£250K',
    players: hydrated.updatedSquad,
    staff: [],
    matches: [],
    hydratedFmSave: hydrated,
  });
  assert.match(liveContext, /\|Pr:14\.3\/90 \(68%\)/);
  assert.match(
    liveContext,
    /Loan bid for Lucas Peeters from Club Brugge \(£9K\/mo playing fee, Pending\)/,
  );
});
