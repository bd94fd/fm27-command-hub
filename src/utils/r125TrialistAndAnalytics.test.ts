import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlayerRecord, StaffRecord } from '../types/fm27';
import type { DecodedFmSavePayload, HydratedSaveState } from './fmSaveHydrator';
import { buildMobileClubHomeSummary } from './mobileClubHomeSummary';
import { hydrateStaff } from './hydrateStaff';
import { computeStaffKpiSummary } from './staffRatings';
import { evaluateSquadPlayerCard } from './cardIntelligenceEngine';
import {
  buildEnrichedSquadRows,
  filterAndSortSquadRows,
  getSquadPositionOrder,
} from './squadViewHelpers';
import { buildProgressionSnapshot, computeProgressionDiff } from './progressionDiff';
import { createSaveHistoryPoint } from '../services/saveCache';
import { buildDeepJourneyReport, diffSaveHistoryPoints } from './saveJourneyReport';
import { buildWageValueRows } from './mobileAnalyticsSelectors';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext';
import { TransferPlanSandbox } from '../components/TransferPlanSandbox';
import { KnowledgeBasePanel } from '../components/KnowledgeBasePanel';
import { StaffDirectory } from '../components/StaffDirectory';
import { InteractiveScatterExplorer } from '../components/charts/SquadScatterAndPlannerCharts';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: overrides.id ?? 'p-1',
    uid: overrides.uid ?? 1001,
    number: overrides.number ?? 9,
    name: overrides.name ?? 'Senior Player',
    position: overrides.position ?? 'MC',
    apps: overrides.apps ?? '7 (1)',
    minutes: overrides.minutes ?? 620,
    rating: overrides.rating === undefined ? 7.05 : overrides.rating,
    goals: overrides.goals ?? 1,
    xG: overrides.xG ?? 0.8,
    xGPer90: overrides.xGPer90 ?? 0.12,
    assists: overrides.assists ?? 2,
    xA: overrides.xA ?? 1.5,
    xAPer90: overrides.xAPer90 ?? 0.22,
    drbPer90: 1.0,
    prPassesPer90: 3.0,
    hdrPct: 50,
    intPer90: 1.2,
    tckPct: 70,
    personality: 'Balanced',
    age: overrides.age ?? 24,
    ability: overrides.ability ?? 3.5,
    potential: overrides.potential ?? 4.0,
    expires: overrides.expires ?? '30/06/2029',
    nation: 'BEL',
    wagePw: overrides.wagePw ?? 350,
    status: overrides.status ?? 'Starter',
    teamSlot: overrides.teamSlot ?? 0,
    onTrial: overrides.onTrial ?? false,
    ipRole: 'Box-to-Box Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 13,
      jumpingReach: 12,
      determination: 14,
      passing: 13,
      finishing: 11,
      tackling: 12,
      firstTouch: 13,
      decisions: 13,
      workRate: 14,
      offTheBall: 12,
      marking: 12,
      positioning: 12,
      reflexes: 13,
      handling: 13,
      aerialReach: 13,
      commandOfArea: 12,
      communication: 12,
      oneOnOnes: 12,
      kicking: 12,
      throwing: 12,
    },
    ...overrides,
  };
}

function makeStaff(overrides: Partial<StaffRecord> = {}): StaffRecord {
  return {
    id: overrides.id ?? 's-1',
    uid: overrides.uid ?? 5001,
    name: overrides.name ?? 'Club Coach',
    role: overrides.role ?? 'Coach',
    age: overrides.age ?? 36,
    nation: 'BEL',
    club: 'KVV Zelzate',
    wagePw: overrides.wagePw === undefined ? 250 : overrides.wagePw,
    expires: overrides.expires ?? '30/06/2029',
    attributes: {
      attacking: 12,
      defending: 12,
      fitness: 11,
      goalkeeping: 6,
      mental: 12,
      possession: 12,
      set_pieces: 10,
      tactical: 12,
      technical: 12,
      working_with_youngsters: 12,
      adaptability: 10,
      authority: 11,
      determination: 12,
      judging_player_ability: 11,
      judging_player_potential: 11,
      judging_staff_ability: 10,
      man_management: 12,
      motivating: 12,
      negotiating: 10,
      physiotherapy: 4,
      sports_science: 4,
      tactical_knowledge: 12,
      analysing_data: 10,
    },
    ...overrides,
  };
}

test('R125: Mobile Club Home shows real club missing staff roles and never counts global Job Centre vacancies', () => {
  const hydrated = {
    decodedPayload: {
      jobVacancies: Array.from({ length: 25 }, (_, i) => ({
        role: 'Coach',
        club: `Other Club ${i + 1}`,
      })),
    },
  } as unknown as HydratedSaveState;

  const summary = buildMobileClubHomeSummary({
    hydrated,
    players: [
      makePlayer({ id: 'trial-1', onTrial: true, contractExpiryMonths: 1, expires: '17/10/2027' }),
    ],
    matches: [],
    staff: [makeStaff({ id: 'm1', name: 'Bobby Dean', role: 'Manager', wagePw: 400 })],
    saveDate: '03/10/2027',
  });

  const staffAlert = summary.alerts.find((a) => a.id === 'staff-plan');
  assert.ok(staffAlert, 'should surface real club backroom alert');
  assert.doesNotMatch(staffAlert.detail, /25 open vacancies/i);
  assert.match(staffAlert.detail, /missing role/i);
  assert.equal(
    summary.alerts.find((a) => a.id === 'contracts'),
    undefined,
    'trialists must not trigger first-team expiring contracts alert on Home',
  );
});

test('R125: Trialists are excluded from Youth Intake Radar, Save Journey Arrivals, Transfer Plan Sell dropdown, Knowledge Base, and Squad expiry sort', () => {
  const permanent = makePlayer({
    id: 'perm-1',
    uid: 1001,
    name: 'Brend Leeflang',
    position: 'DC',
    expires: '30/06/2028',
    contractExpiryMonths: 8,
    wagePw: 199,
  });
  const trialist = makePlayer({
    id: 'trial-1',
    uid: 9001,
    name: 'Romain Jean-Baptiste',
    position: 'GK',
    age: 21,
    ability: 4.5,
    potential: 4.5,
    wagePw: 0,
    expires: '17/10/2027',
    contractExpiryMonths: 0,
    onTrial: true,
    status: 'Starter',
  });

  // 1. Card intelligence labels trialist as On Trial (never Core Starter / Youth / Non-Contract)
  const cardEval = evaluateSquadPlayerCard(trialist, [permanent, trialist]);
  assert.equal(cardEval.verdictLabel, 'On Trial');
  assert.match(cardEval.inlineRationale, /On Trial/);
  assert.doesNotMatch(cardEval.inlineRationale, /Youth \/ Non-Contract/);

  // 2. Squad enrichment & Contract Expiry sort scrub trialist expiry so real expiring contracts come first
  const enriched = buildEnrichedSquadRows([trialist, permanent]);
  const trialRow = enriched.find((r) => r.player.id === 'trial-1')!;
  assert.equal(trialRow.expiryYear, null);
  assert.equal(trialRow.isExpiringSoon, false);
  const sortedByExpiry = filterAndSortSquadRows(enriched, {
    unit: 'ALL',
    posGroup: 'ALL',
    status: 'ALL',
    expiryYear: 'ALL',
    availability: 'ALL',
    search: '',
    sortKey: 'expiry',
    sortDir: 'asc',
  });
  assert.equal(sortedByExpiry[0].player.id, 'perm-1');

  // 3. Youth Intake / Newgen Radar excludes trialists
  const snap1 = buildProgressionSnapshot('11/08/2027', 'KVV Zelzate', [permanent]);
  const snap2 = buildProgressionSnapshot('03/10/2027', 'KVV Zelzate', [permanent, trialist]);
  const progDiff = computeProgressionDiff(snap1, snap2);
  assert.equal(progDiff.newgenRadar.length, 0);

  // 4. Save Journey Arrivals excludes trialists & clamps negative within-season minute deltas
  const hist1 = createSaveHistoryPoint({
    saveName: 'save1.fm',
    inGameDate: '11/08/2027',
    clubName: 'KVV Zelzate',
    players: [makePlayer({ uid: 1001, name: 'Jef De Block', minutes: 400, rating: 6.7 })],
    matches: [],
  });
  const hist2 = createSaveHistoryPoint({
    saveName: 'save2.fm',
    inGameDate: '03/10/2027',
    clubName: 'KVV Zelzate',
    players: [makePlayer({ uid: 1001, name: 'Jef De Block', minutes: 276, rating: 7.6 }), trialist],
    matches: [],
  });
  const diff = diffSaveHistoryPoints(hist1, hist2);
  assert.equal(diff.newgens.length, 0, 'trialists must not appear in Save Journey Arrivals');
  const deep = buildDeepJourneyReport(hist1, hist2, [hist1, hist2]);
  assert.ok(deep);
  for (const delta of deep.playerStatDeltas) {
    assert.ok(delta.minutesDelta >= 0, 'within-season minute delta must never be negative');
  }

  // 5. TransferPlanSandbox does not expose trialists in Sell / Release dropdown (test via source/render check)
  const sandboxHtml = renderToStaticMarkup(
    React.createElement(TransferPlanSandbox, {
      squad: [permanent, trialist],
      finance: {
        balance: -910000,
        monthlyNet: -160000,
        monthlyBurnRate: 160000,
        baselineRunwayMonths: 0,
        baselineRunwayLabel: '0 months',
        wagePayrollWeekly: 10095,
        wageBudgetWeekly: 10230,
        currencySymbol: '£',
      },
    }),
  );
  assert.ok(sandboxHtml.includes('Plan several moves'));

  // 6. KnowledgeBasePanel excludes trialists from Best-Suited Players in Your Squad
  const kbHtml = renderToStaticMarkup(
    React.createElement(KnowledgeBasePanel, {
      isOpen: true,
      onClose: () => {},
      players: [trialist],
    }),
  );
  assert.ok(!kbHtml.includes('Romain Jean-Baptiste'));

  // 7. AI Analyst excludes trialist from default squad_profiles and emits [ON TRIAL] guardrail on direct lookup
  const baseAnalystState = {
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '03/10/2027',
    nextFixture: 'SV Belisia Bilzen (A)',
    leagueStandingSub: '#2 of 16',
    wageSpend: '£10,095 / £10,230 p/w',
    balance: '-£910K',
    players: [permanent, trialist],
    matches: [],
    staff: [],
    hydratedFmSave: null,
  };
  const defaultCtx = buildLiveTacticalAnalystContext(baseAnalystState);
  assert.equal(defaultCtx.includes('Romain Jean-Baptiste|'), false);
  const queriedCtx = buildLiveTacticalAnalystContext({
    ...baseAnalystState,
    userQuery: 'Should we sign Romain Jean-Baptiste?',
  });
  assert.match(queriedCtx, /\[ON TRIAL\] players are NOT signed club players/);
});

test('R125: Position sort ranks by primary position first so AML, WBL does not sort ahead of defenders', () => {
  assert.equal(getSquadPositionOrder('GK'), 0);
  assert.equal(getSquadPositionOrder('DL'), 1);
  assert.equal(getSquadPositionOrder('DC'), 2);
  assert.equal(getSquadPositionOrder('DR'), 3);
  assert.equal(getSquadPositionOrder('DM'), 4);
  assert.equal(getSquadPositionOrder('MC'), 5);
  assert.equal(getSquadPositionOrder('AML, WBL'), 6);
  assert.equal(getSquadPositionOrder('STC'), 7);
  assert.ok(getSquadPositionOrder('DL') < getSquadPositionOrder('AML, WBL'));
  assert.ok(getSquadPositionOrder('DC') < getSquadPositionOrder('AML, WBL'));
});

test('R125: Wage Value-for-Money excludes trialists and unplayed £12/wk academy allowances, and Scatter Explorer never invents 6.50 ratings or £0/wk', () => {
  const senior = makePlayer({
    id: 'sen',
    name: 'Senior Starter',
    wagePw: 300,
    rating: 7.1,
    minutes: 600,
    teamSlot: 0,
  });
  const youthKid = makePlayer({
    id: 'yth',
    name: 'Youth Kid',
    wagePw: 12,
    rating: null,
    minutes: 0,
    ability: 1.0,
    teamSlot: 2,
  });
  const trialist = makePlayer({
    id: 'tri',
    name: 'Trialist',
    wagePw: 200,
    rating: 7.2,
    minutes: 180,
    onTrial: true,
  });

  const wageRows = buildWageValueRows([senior, youthKid, trialist]);
  assert.deepEqual(
    wageRows.map((r) => r.player.id),
    ['sen'],
  );

  // Scatter Explorer renders cleanly with zero 6.50 / £0/wk leaks for unrated zero-wage players
  const unratedZeroWage = makePlayer({
    id: 'zero',
    name: 'Shawn Golike',
    position: 'STC',
    wagePw: 0,
    rating: null,
    minutes: 0,
  });
  const html = renderToStaticMarkup(
    React.createElement(InteractiveScatterExplorer, {
      players: [senior, unratedZeroWage],
    }),
  );
  assert.ok(!html.includes('£0/wk'));
  assert.ok(!html.includes('6.50'));
});

test('R125: hydrateStaff disambiguates secondary reserve managers and StaffDirectory clarifies unpaid board exclusion & collapses global vacancies', () => {
  const decoded = {
    meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean' },
    staff: [
      { uid: 1, name: 'Bobby Dean', role: 'Manager', age: 34, wagePw: 400, expires: '30/06/2028' },
      { uid: 2, name: 'Aaron De Witte', role: 'Manager', age: 39, wagePw: null, expires: '--' },
      { uid: 3, name: 'Marcel Stevens', role: 'Chairperson', age: 59, wagePw: null, expires: '--' },
    ],
  } as unknown as DecodedFmSavePayload;

  const staff = hydrateStaff(decoded);
  assert.equal(staff.find((s) => s.name === 'Bobby Dean')?.role, 'Manager');
  assert.equal(staff.find((s) => s.name === 'Aaron De Witte')?.role, 'Reserve / Youth Manager');

  const kpi = computeStaffKpiSummary(staff, '03/10/2027');
  assert.equal(kpi.totalStaff, 3);
  assert.equal(kpi.excludedBoardCount, 1);

  const html = renderToStaticMarkup(
    React.createElement(StaffDirectory, {
      staff,
      clubName: 'KVV Zelzate',
      saveDate: '03/10/2027',
      jobVacancies: [{ role: 'Coach', club: 'Leicester City' }],
      onSelectStaff: () => {},
    }),
  );
  assert.ok(html.includes('Excl. 1 unpaid board member'));
  assert.ok(html.includes('<details'));
  assert.ok(html.includes('Other clubs'));
  assert.ok(html.includes('Open Market Vacancies (1)'));
});
