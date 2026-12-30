import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMobileClubHomeSummary, buildTodayAdminTiles } from './mobileClubHomeSummary';
import type { DeepJourneyReport } from '../services/saveCache';
import { isStaffContractExpiringSoon } from './staffRatings';
import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27';
import type { HydratedSaveState } from './fmSaveHydrator';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    number: 9,
    name: 'Test Forward',
    position: 'ST',
    apps: '4',
    minutes: 340,
    rating: 7.42,
    goals: 3,
    xG: 2.1,
    xGPer90: 0.56,
    assists: 1,
    xA: 0.6,
    xAPer90: 0.16,
    drbPer90: 1.4,
    prPassesPer90: 2.0,
    hdrPct: 45,
    intPer90: 0.5,
    tckPct: 60,
    personality: 'Balanced',
    age: 23,
    ability: 3.5,
    potential: 4.0,
    expires: '30/06/2028',
    nation: 'BEL',
    wagePw: 450,
    status: 'Starter',
    teamSlot: 0,
    ipRole: 'Channel Forward',
    oopRole: 'Centre Forward',
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 13,
      jumpingReach: 12,
      determination: 14,
      passing: 12,
      finishing: 14,
      tackling: 8,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 14,
    },
    ...overrides,
  };
}

function makeMatch(overrides: Partial<MatchLogEntry> = {}): MatchLogEntry {
  return {
    id: 'm1',
    eventNumber: 1,
    date: '14/09/2027',
    competition: '1ste Nationale VV',
    opponent: 'KVK Tienen',
    venue: 'H',
    result: 'W',
    score: '2-0',
    xGFor: 1.8,
    xGAgainst: 0.6,
    possession: 54,
    shotsFor: '14',
    shotsAgainst: '6',
    cccFor: 2,
    cccAgainst: 0,
    passCompletion: 82,
    goalTimeline: '',
    potm: 'Test Forward',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

test('buildMobileClubHomeSummary returns empty arrays with zero fake data when no save is loaded', () => {
  const result = buildMobileClubHomeSummary({
    hydrated: null,
    players: [],
    matches: [],
    staff: [],
    saveDate: '--',
  });

  assert.equal(result.nextMatch, null);
  assert.deepEqual(result.recentForm, []);
  assert.deepEqual(result.alerts, []);
  assert.deepEqual(result.topPerformers, []);
});

test('buildMobileClubHomeSummary surfaces live form, attention alerts, and top 3 performers', () => {
  const players: PlayerRecord[] = [
    makePlayer({ id: 'p1', name: 'Striker A', rating: 7.65, goals: 4, assists: 1 }),
    makePlayer({
      id: 'p2',
      name: 'Midfielder B',
      rating: 7.3,
      goals: 1,
      assists: 3,
      contractExpiryMonths: 8,
    }),
    makePlayer({ id: 'p3', name: 'Keeper C', rating: 7.12, goals: 0, assists: 0, minutes: 360 }),
    makePlayer({ id: 'p4', name: 'Injured Winger', rating: 6.95, status: 'Injured' }),
  ];

  const matches: MatchLogEntry[] = [
    makeMatch({ id: 'm1', opponent: 'Knokke', result: 'W', score: '2-1' }),
    makeMatch({
      id: 'm2',
      opponent: 'Friendly XI',
      competition: 'Club Friendly',
      result: 'L',
      score: '0-3',
    }),
    makeMatch({ id: 'm3', opponent: 'Tienen', result: 'D', score: '1-1' }),
  ];

  const staff: StaffRecord[] = [];

  const hydrated = {
    activeSuspensions: [{ playerName: 'Midfielder B', competition: 'League', matchesRemaining: 1 }],
    financialRunway: {
      status: 'Critical',
      runwayMonths: 4,
      monthlyBurnRate: 12000,
    },
    decodedPayload: {
      finances: {
        wagePayrollWeekly: 10257,
        wageBudgetWeekly: 10203,
      },
      upcomingFixtures: [
        {
          opponent: 'KSV Cercle Brugge B',
          venue: 'H',
          competition: '1ste Nationale VV',
          dateDmy: '18/09/2027',
        },
      ],
      leagueStanding: {
        nextOpponentStanding: {
          position: 3,
          points: 9,
          played: 4,
          goalDiff: 4,
        },
      },
    },
  } as unknown as HydratedSaveState;

  const result = buildMobileClubHomeSummary({
    hydrated,
    players,
    matches,
    staff,
    saveDate: '18/09/2027',
  });

  assert.equal(result.nextMatch?.opponentName, 'KSV Cercle Brugge B');
  assert.equal(result.nextMatch?.venueLabel, 'Home');

  // Friendly is excluded from competitive form
  assert.equal(result.recentForm.length, 2);
  assert.equal(result.recentForm[0].result, 'W');
  assert.equal(result.recentForm[1].result, 'D');

  // Alerts include availability, wage cap, and expiring contracts
  assert.deepEqual(
    result.alerts.map((a) => a.id),
    ['availability', 'wage-cap', 'contracts'],
  );
  assert.match(result.alerts[0].detail, /1 injured · 1 suspended/);
  assert.match(result.alerts[1].detail, /£54\/wk above cap/);

  // Top 3 performers sorted by rating
  assert.deepEqual(
    result.topPerformers.map((p) => p.player.name),
    ['Striker A', 'Midfielder B', 'Keeper C'],
  );
  assert.equal(result.topPerformers[0].ratingLabel, '7.65');
  assert.equal(result.topPerformers[0].outputLabel, '4G · 1A');
  assert.equal(result.topPerformers[2].outputLabel, "360'");
});

test('buildMobileClubHomeSummary agrees with staffRatings on all valid staff expiry formats and rejects impossible dates', () => {
  const makeStaffMember = (id: string, expires: string): StaffRecord => ({
    id,
    name: `Staff ${id}`,
    role: 'Coach',
    age: 40,
    nation: 'BEL',
    club: 'KVV Zelzate',
    wagePw: 500,
    expires,
    attributes: {} as StaffRecord['attributes'],
  });

  const staff: StaffRecord[] = [
    makeStaffMember('s1', '30/06/2027'),
    makeStaffMember('s2', '30-06-2027'),
    makeStaffMember('s3', '2027-06-30'),
    makeStaffMember('s4', '30 Jun 2027'),
    makeStaffMember('s5', 'Jun 30, 2027'),
    makeStaffMember('s6', '31/02/2027'), // impossible date must not roll over to March 3
    makeStaffMember('s7', '30 Jun 2029'), // outside 190-day window
  ];

  for (const saveDate of ['15/02/2027', '15-02-2027', '2027-02-15', '15 Feb 2027']) {
    const expectedCount = staff.filter((m) =>
      isStaffContractExpiringSoon(m.expires, saveDate),
    ).length;
    assert.equal(expectedCount, 5, `staffRatings expected 5 expiring for saveDate=${saveDate}`);

    const summary = buildMobileClubHomeSummary({
      hydrated: null,
      players: [],
      matches: [],
      staff,
      saveDate,
    });
    const staffAlert = summary.alerts.find((a) => a.id === 'staff-plan');
    assert.ok(staffAlert, `Expected staff-plan alert for saveDate=${saveDate}`);
    assert.match(staffAlert.detail, /5 expiring ≤ 190d/);
  }

  // Bare-year saveDate must not count as a valid reference date
  const bareYearSummary = buildMobileClubHomeSummary({
    hydrated: null,
    players: [],
    matches: [],
    staff,
    saveDate: '2027',
  });
  const bareYearAlert = bareYearSummary.alerts.find((a) => a.id === 'staff-plan');
  assert.ok(!bareYearAlert?.detail.includes('expiring ≤ 190d'));
});

test('R566: buildTodayAdminTiles highlights unread save diffs and read diffs on the Journey tile', () => {
  const sampleReport = {
    fromDate: '01/08/2027',
    toDate: '15/09/2027',
  } as unknown as DeepJourneyReport;

  // 1. Unread save diff surfaces "New Save Diff", date span, and "New" badge
  const unreadTiles = buildTodayAdminTiles({
    hasSave: true,
    hydrated: null,
    staff: [],
    matches: [],
    balance: '£2.4M',
    latestJourneyReport: sampleReport,
    hasUnreadJourneyDiff: true,
  });
  const unreadJourney = unreadTiles.find((t) => t.id === 'journey');
  assert.ok(unreadJourney);
  assert.equal(unreadJourney.headline, 'New Save Diff');
  assert.equal(unreadJourney.sublabel, '01/08/2027 → 15/09/2027');
  assert.equal(unreadJourney.badge, 'New');
  assert.equal(unreadJourney.tab, 'sync');
  assert.equal(unreadJourney.hubPanel, 'journey');

  // 2. Read save diff drops the "New" badge and keeps diff date span in sublabel
  const readTiles = buildTodayAdminTiles({
    hasSave: true,
    hydrated: null,
    staff: [],
    matches: [makeMatch({ result: 'W' }), makeMatch({ id: 'm2', result: 'D' })],
    balance: '£2.4M',
    latestJourneyReport: sampleReport,
    hasUnreadJourneyDiff: false,
  });
  const readJourney = readTiles.find((t) => t.id === 'journey');
  assert.ok(readJourney);
  assert.equal(readJourney.headline, '1W-1D-0L');
  assert.equal(readJourney.sublabel, 'Diff · 01/08/2027 → 15/09/2027');
  assert.equal(readJourney.badge, undefined);

  // 3. No save diff falls back to standard Season Recap / W-D-L without badge
  const noDiffTiles = buildTodayAdminTiles({
    hasSave: true,
    hydrated: null,
    staff: [],
    matches: [],
    balance: '£2.4M',
    latestJourneyReport: null,
    hasUnreadJourneyDiff: true,
  });
  const noDiffJourney = noDiffTiles.find((t) => t.id === 'journey');
  assert.ok(noDiffJourney);
  assert.equal(noDiffJourney.headline, 'Season Recap');
  assert.equal(noDiffJourney.sublabel, 'Recap & history');
  assert.equal(noDiffJourney.badge, undefined);
});

test('buildMobileClubHomeSummary excludes trialists, loaned-out players, and non-finite ratings from topPerformers', () => {
  const players: PlayerRecord[] = [
    makePlayer({
      id: 'trial-1',
      name: 'Trialist Star',
      rating: 8.8,
      goals: 10,
      minutes: 500,
      onTrial: true,
    }),
    {
      ...makePlayer({
        id: 'loan-out-explicit',
        name: 'Loaned Out Explicit',
        rating: 8.6,
        goals: 9,
        minutes: 800,
        onLoan: true,
      }),
      isLoanedOut: true,
    } as PlayerRecord,
    makePlayer({
      id: 'loan-out-inferred',
      name: 'Loaned Out Inferred',
      rating: 8.4,
      goals: 8,
      minutes: 700,
      onLoan: true,
      ownerTeamType: 0,
      teamType: 1,
    }),
    makePlayer({
      id: 'nan-rating',
      name: 'NaN Rating Player',
      rating: Number.NaN,
      goals: 5,
      minutes: 400,
    }),
    makePlayer({
      id: 'inf-rating',
      name: 'Infinite Rating Player',
      rating: Number.POSITIVE_INFINITY,
      goals: 5,
      minutes: 400,
    }),
    makePlayer({
      id: 'active-1',
      name: 'Active Starter',
      rating: 7.5,
      goals: 4,
      minutes: 600,
    }),
    makePlayer({
      id: 'loan-in-1',
      name: 'Incoming Loanee',
      rating: 7.35,
      goals: 2,
      minutes: 500,
      onLoan: true,
      loanDetails: {
        parentClub: 'Parent FC',
        parentClubUid: 10,
        loanStart: '2027-08-01',
        loanEnd: '2028-06-30',
        loanMonthsLeft: 6,
        parentWagePw: 3000,
        borrowerWagePw: 1500,
        wageSharePct: 50,
      },
    }),
    makePlayer({
      id: 'active-2',
      name: 'Active Midfielder',
      rating: 7.1,
      goals: 1,
      assists: 2,
      minutes: 550,
    }),
  ];

  const summary = buildMobileClubHomeSummary({
    hydrated: null,
    players,
    matches: [],
    staff: [],
    saveDate: '18/09/2027',
  });

  assert.deepEqual(
    summary.topPerformers.map((p) => p.player.id),
    ['active-1', 'loan-in-1', 'active-2'],
  );
  assert.deepEqual(
    summary.topPerformers.map((p) => p.ratingLabel),
    ['7.50', '7.35', '7.10'],
  );
});
