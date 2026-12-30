import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClubGovernanceState,
  formatActiveTransferOffersSummary,
  formatAgentContractDiscussionsSummary,
  formatPendingContractRenewalsSummary,
  formatPlayerMoraleLabel,
} from './clubGovernanceAndTactics.ts';
import { hydrateAppFromDecodedFmSave, type DecodedFmSavePayload } from './fmSaveHydrator.ts';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext.ts';
import { buildMobileClubHomeSummary } from './mobileClubHomeSummary.ts';

test('R121/R920: formatPlayerMoraleLabel prefers verified fmsave 0.17.0 moraleLabel and rejects out-of-range rawMorale fallbacks', () => {
  assert.equal(formatPlayerMoraleLabel(14, 'really_good'), 'Really Good');
  assert.equal(formatPlayerMoraleLabel(null, 'Very Good'), 'Very Good');
  assert.equal(formatPlayerMoraleLabel(0, 'Very Good'), 'Very Good');
  assert.equal(formatPlayerMoraleLabel(15, 'unknown'), 'Very Good');
  assert.equal(formatPlayerMoraleLabel(20, null), 'Perfect');
  assert.equal(formatPlayerMoraleLabel(2, undefined), 'Extremely Poor');
  assert.equal(formatPlayerMoraleLabel(1, 'unknown'), 'Abysmal');
  assert.equal(formatPlayerMoraleLabel(0, 'unknown'), null);
  assert.equal(formatPlayerMoraleLabel(0, null), null);
  assert.equal(formatPlayerMoraleLabel(255, 'unknown'), null);
  assert.equal(formatPlayerMoraleLabel(255, undefined), null);
  assert.equal(formatPlayerMoraleLabel(null, 'unknown'), null);
});

test('R121: formatPendingContractRenewalsSummary & formatAgentContractDiscussionsSummary format cleanly with shared money formatter', () => {
  assert.equal(formatPendingContractRenewalsSummary([]), null);
  assert.equal(formatAgentContractDiscussionsSummary([]), null);

  const renewalSummary = formatPendingContractRenewalsSummary([
    {
      id: 'renewal_0_101',
      playerUid: 101,
      playerName: 'Niels De Smet',
      weeklyWage: 1250,
      proposedEnd: '30/06/2029',
      playingTime: 'Regular Starter',
    },
  ]);
  assert.equal(renewalSummary, 'Niels De Smet (£1,250/wk, to 30/06/2029, Regular Starter)');

  const agentSummary = formatAgentContractDiscussionsSummary([
    {
      id: 'agent_0_102',
      playerUid: 102,
      playerName: 'Bram Peeters',
      weeklyWageMin: 900,
      weeklyWageMax: 1300,
      proposedEnd: '30/06/2028',
      playingTime: 'Important Player',
    },
  ]);
  assert.equal(agentSummary, 'Bram Peeters (£900/wk–£1,300/wk, to 30/06/2028, Important Player)');
});

test('R121: formatActiveTransferOffersSummary surfaces both playing and unused monthly loan fees', () => {
  const summary = formatActiveTransferOffersSummary([
    {
      id: 77,
      playerUid: 555,
      playerName: 'Kobe Maes',
      direction: 'incoming',
      otherClubName: 'KAA Gent',
      fee: 0,
      isLoan: true,
      playingMonthlyFee: 2000,
      unusedMonthlyFee: 5000,
      status: 'Pending',
    },
  ]);
  assert.ok(summary);
  assert.match(summary, /£2K\/mo playing fee/);
  assert.match(summary, /£5K\/mo unused fee/);
});

test('R121: hydrator, live Analyst, and Mobile Club Home share fmsave 0.17.0 objectives, renewals, agent talks, promises, morale, and subApps', () => {
  const payload: DecodedFmSavePayload = {
    meta: {
      game: 'FM27',
      build: '27.1.1+2511875',
      knownBuild: true,
      fmsaveVersion: '0.17.0',
      saveName: 'Kvv Zelzate 0170.fm',
      gameDateIso: '2027-10-12',
      gameDateDmy: '12/10/2027',
      clubUid: 18104898,
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      balance: 250000,
    },
    finances: {
      month: 'October 2027',
      balance: 250000,
      transferBudgetRemaining: 50000,
      wageBudgetWeekly: 9000,
      wagePayrollWeekly: 7500,
    },
    leagueStanding: null,
    players: [
      {
        uid: 101,
        name: 'Niels De Smet',
        position: 'WBR',
        primaryPosition: 'WBR',
        age: 22,
        nation: 'Belgium',
        abilityStars: 3.5,
        potentialStars: 4.0,
        rawMorale: 17,
        moraleLabel: 'Excellent',
        condition: 94,
        sharpness: 91,
        wagePw: 850,
        expires: '30/06/2028',
        contractExpiryMonths: 8,
        onLoan: false,
        teamSlot: 0,
        apps: '4 (3)',
        subApps: 3,
        minutes: 420,
        rating: 7.21,
        goals: 1,
        xG: 0.7,
        xGPer90: 0.15,
        assists: 2,
        xA: 1.3,
        xAPer90: 0.28,
        drbPer90: 1.9,
        prPassesPer90: 3.1,
        hdrPct: 50,
        intPer90: 1.4,
        tckPct: 78,
        distanceKm: 48.2,
        yellowCards: 1,
        redCards: 0,
        suspensionsCount: 0,
        attributes: {
          pace: 14,
          acceleration: 14,
          stamina: 15,
          jumpingReach: 10,
          determination: 14,
          passing: 13,
          finishing: 9,
          tackling: 13,
          firstTouch: 13,
          decisions: 13,
          positioning: 12,
          marking: 12,
          vision: 12,
          workRate: 15,
          offTheBall: 13,
        },
      },
    ],
    governance: {
      boardObjectives: [
        {
          id: 'fmsave_comp_obj_0_10',
          category: 'competition',
          title: '1ste Nationale VV',
          target: 'Be Competitive',
          importance: 'Club Vision',
          status: 'info',
          source: 'save_binary',
        },
      ],
      clubPromises: [
        {
          id: 'fmsave_promise_0_101',
          subject: 'Preferred Position',
          targetName: 'Niels De Smet',
          position: 'WBR',
          role: 'Wing-Back',
          summary: 'Preferred Position · Play as Wing-Back (WBR)',
          dueDate: '30/06/2028',
          status: 'active',
          source: 'save_binary',
        },
      ],
      pendingContractRenewals: [
        {
          id: 'renewal_0_101',
          playerUid: 101,
          playerName: 'Niels De Smet',
          weeklyWage: 1100,
          proposedEnd: '30/06/2029',
          playingTime: 'Regular Starter',
        },
      ],
      agentContractDiscussions: [
        {
          id: 'agent_0_101',
          playerUid: 101,
          playerName: 'Niels De Smet',
          weeklyWageMin: 1000,
          weeklyWageMax: 1200,
          proposedEnd: '30/06/2029',
          playingTime: 'Regular Starter',
        },
      ],
    },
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
  };

  const hydrated = hydrateAppFromDecodedFmSave(payload, [], []);
  const player = hydrated.updatedSquad[0];
  assert.equal(player.morale, 'Excellent');
  assert.equal(player.subApps, 3);

  const gov = buildClubGovernanceState(payload, hydrated.updatedSquad);
  assert.equal(gov.pendingContractRenewals?.length, 1);
  assert.equal(gov.agentContractDiscussions?.length, 1);
  assert.equal(gov.boardObjectives[0].target, 'Be Competitive');

  const liveContext = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '12/10/2027',
    nextFixture: 'vs KSK Heist (H)',
    leagueStandingSub: '5th · 1ste Nationale VV',
    balance: '£250K',
    wageSpend: '£7.5K / £9K/wk',
    players: hydrated.updatedSquad,
    matches: hydrated.updatedMatches,
    staff: hydrated.updatedStaff,
    hydratedFmSave: hydrated,
  });
  assert.match(liveContext, /1ste Nationale VV: Be Competitive/);
  assert.match(liveContext, /Preferred Position -> Niels De Smet \(Wing-Back at WBR\)/);
  assert.match(liveContext, /Pending Contract Renewals: Niels De Smet \(£1,100\/wk/);
  assert.match(liveContext, /Agent Contract Discussions: Niels De Smet \(£1,000\/wk–£1,200\/wk/);

  const homeSummary = buildMobileClubHomeSummary({
    hydrated,
    players: hydrated.updatedSquad,
    matches: hydrated.updatedMatches,
    staff: hydrated.updatedStaff,
    saveDate: '12/10/2027',
  });
  const talksAlert = homeSummary.alerts.find((a) => a.id === 'contract-talks');
  assert.ok(talksAlert, 'Mobile Club Home Action Radar should surface active contract talks');
  assert.equal(talksAlert.detail, '1 renewal offer · 1 agent talk');
});
