import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlayerRecord } from '../types/fm27';
import type {
  PlayerAdviceItem,
  PositionalNeed,
  SquadAudit,
} from '../components/recruitment/recruitmentTypes';
import { AUDIT_VIEWS, coerceAuditView } from '../components/recruitment/recruitmentTypes';
import { buildTransferDecisionsSummary } from './transferDecisionsQueues';
import { TransferDecisionsView } from '../components/recruitment/TransferDecisionsView';
import { RecruitmentHeader } from '../components/recruitment/RecruitmentHeader';
import { buildContractExpiryCentre } from './contractExpiryCentre';

function makePlayer(overrides: Partial<PlayerRecord> & { id: string; name: string }): PlayerRecord {
  return {
    number: 11,
    position: 'ST (C)',
    apps: '10 (2)',
    minutes: 850,
    rating: 6.72,
    goals: 2,
    xG: 3.1,
    xGPer90: 0.33,
    assists: 1,
    xA: 0.9,
    xAPer90: 0.1,
    drbPer90: 1.1,
    prPassesPer90: 2.0,
    hdrPct: 44,
    intPer90: 0.2,
    tckPct: 55,
    personality: 'Balanced',
    age: 28,
    ability: 2.5,
    potential: 2.5,
    expires: '2027-06-30',
    nation: 'BEL',
    wagePw: 950,
    status: 'Surplus',
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 12,
      jumpingReach: 11,
      determination: 12,
      passing: 11,
      finishing: 12,
      tackling: 7,
      firstTouch: 11,
      decisions: 11,
      workRate: 12,
      offTheBall: 12,
    },
    ...overrides,
  };
}

const baseAudit = {
  clubProfile: {
    clubTierLabel: 'Tier 3',
    balanceNum: 50000,
    balanceLabel: '£50K',
    isInDebt: false,
    wagePayrollWeekly: 8000,
    wageBudgetWeekly: 9000,
    wageHeadroomWeekly: 1000,
    wageVariancePct: -11,
    wageComplianceSeverity: 'healthy',
    wageComplianceLabel: '£1K headroom',
    isOverWageBudget: false,
    isMateriallyOverWageBudget: false,
    monthlyBurnRate: 1000,
    strategyHeadline: 'Balanced squad budget',
    strategyBullets: [],
  },
  tierBenchmarks: { divisionDeficits: [] },
  countsByVerdict: {
    'Renew Now': 1,
    'Protect Youth Asset': 1,
    'Sell / Transfer List': 1,
    'Replace Before Selling': 0,
    'Loan Out': 0,
    'Let Expire': 1,
    Hold: 0,
  },
  expiringWithin12mCount: 1,
  projectedWeeklySavings: 1400,
  actualBankedWeeklySavings: 0,
  squadTierCounts: { senior: 2, youthReserve: 0, onLoan: 0 },
  actionableNeedsCount: 1,
  loanAdvice: {
    incomingLoanPriorities: [],
    developmentLoansOut: [],
    activeLoansMonitor: [],
  },
  positionalNeeds: [],
  playerAdvice: [],
} as unknown as SquadAudit;

test('R139/R642: coerceAuditView consolidates legacy Transfers preferences and supports raids', () => {
  assert.deepEqual(AUDIT_VIEWS, ['decisions', 'shortlist', 'audit', 'raids']);
  assert.equal(coerceAuditView(null), 'decisions');
  assert.equal(coerceAuditView('decisions'), 'decisions');
  assert.equal(coerceAuditView('shortlist'), 'shortlist');
  assert.equal(coerceAuditView('audit'), 'audit');
  assert.equal(coerceAuditView('raids'), 'raids');
  assert.equal(coerceAuditView('relegated_raids'), 'raids');
  assert.equal(coerceAuditView('advice'), 'audit');
  assert.equal(coerceAuditView('contracts'), 'decisions');
  assert.equal(coerceAuditView('loans'), 'decisions');
  assert.equal(coerceAuditView('depth'), 'decisions');
  assert.equal(coerceAuditView('unknown_view'), 'decisions');
});

test('R139: buildTransferDecisionsSummary computes counts, wage relief, and picks first non-empty urgent queue', () => {
  const highWageSell = makePlayer({ id: 'p1', name: 'High Wage Exit', wagePw: 1100 });
  const lowWageExit = makePlayer({ id: 'p2', name: 'Expiring Backup', wagePw: 300 });
  const keepStarter = makePlayer({
    id: 'p3',
    name: 'Core Starter',
    wagePw: 900,
    status: 'Starter',
  });

  const advice: PlayerAdviceItem[] = [
    { player: lowWageExit, verdict: 'Let Expire', monthsLeft: 4 } as unknown as PlayerAdviceItem,
    {
      player: highWageSell,
      verdict: 'Sell / Transfer List',
      monthsLeft: 18,
    } as unknown as PlayerAdviceItem,
    { player: keepStarter, verdict: 'Hold', monthsLeft: 24 } as unknown as PlayerAdviceItem,
  ];
  const thin = [{ code: 'RB' } as unknown as PositionalNeed];

  const withExpiring = buildTransferDecisionsSummary({
    scopedPlayerAdvice: advice,
    audit: baseAudit,
    expiringPlayerCount: 2,
    expiringStaffCount: 1,
    thinPositions: thin,
    successionGapPositions: [],
  });
  assert.equal(withExpiring.expiringCount, 3);
  assert.equal(withExpiring.moveOnItems.length, 2);
  assert.equal(withExpiring.moveOnItems[0].player.id, 'p1');
  assert.equal(withExpiring.moveOnWeeklySavings, 1400);
  assert.equal(withExpiring.gapsCount, 1);
  assert.equal(withExpiring.defaultOpenQueue, 'expiring');

  const noExpiring = buildTransferDecisionsSummary({
    scopedPlayerAdvice: advice,
    audit: baseAudit,
    expiringPlayerCount: 0,
    expiringStaffCount: 0,
    thinPositions: thin,
    successionGapPositions: [],
  });
  assert.equal(noExpiring.defaultOpenQueue, 'move_on');

  // Exercise sell_high, loans, gaps, all-empty fallback, succession gaps, loansOutCount, and missing/zero wages
  const sellHighFirst = buildTransferDecisionsSummary({
    scopedPlayerAdvice: advice,
    audit: baseAudit,
    sellHighCount: 2,
    expiringPlayerCount: 0,
    expiringStaffCount: 0,
    thinPositions: [],
    successionGapPositions: [],
  });
  assert.equal(sellHighFirst.sellHighCount, 2);
  assert.equal(sellHighFirst.defaultOpenQueue, 'sell_high');

  const loansFirst = buildTransferDecisionsSummary({
    scopedPlayerAdvice: [],
    audit: baseAudit,
    loansOutCount: 1,
    expiringPlayerCount: 0,
    expiringStaffCount: 0,
    thinPositions: [{ code: 'LB' } as unknown as PositionalNeed],
    successionGapPositions: [{ code: 'RB' } as unknown as PositionalNeed],
  });
  assert.equal(loansFirst.loansCount, 1);
  assert.equal(loansFirst.gapsCount, 2);
  assert.equal(loansFirst.defaultOpenQueue, 'loans');

  const gapsFirst = buildTransferDecisionsSummary({
    scopedPlayerAdvice: [],
    audit: baseAudit,
    expiringPlayerCount: 0,
    expiringStaffCount: 0,
    thinPositions: [],
    successionGapPositions: [{ code: 'CB' } as unknown as PositionalNeed],
  });
  assert.equal(gapsFirst.gapsCount, 1);
  assert.equal(gapsFirst.defaultOpenQueue, 'gaps');

  const allEmpty = buildTransferDecisionsSummary({
    scopedPlayerAdvice: [
      {
        player: makePlayer({ id: 'p-zero', name: 'Zero Wage', wagePw: 0 }),
        verdict: 'Replace Before Selling',
        monthsLeft: 6,
      } as unknown as PlayerAdviceItem,
      {
        player: makePlayer({ id: 'p-nan', name: 'Invalid Wage', wagePw: Number.NaN }),
        verdict: 'Let Expire',
        monthsLeft: 3,
      } as unknown as PlayerAdviceItem,
    ],
    audit: baseAudit,
    expiringPlayerCount: 0,
    expiringStaffCount: 0,
    thinPositions: [],
    successionGapPositions: [],
  });
  assert.equal(allEmpty.moveOnWeeklySavings, 0);
  assert.equal(allEmpty.moveOnItems.length, 2);

  const trulyEmpty = buildTransferDecisionsSummary({
    scopedPlayerAdvice: [],
    audit: baseAudit,
    expiringPlayerCount: 0,
    expiringStaffCount: 0,
    thinPositions: [],
    successionGapPositions: [],
  });
  assert.equal(trulyEmpty.totalActionableCount, 0);
  assert.equal(trulyEmpty.defaultOpenQueue, 'expiring');
});

test('R139: RecruitmentHeader renders 3 calm views (Decisions, Shortlist, Squad Audit) and TransferDecisionsView renders all 4 queues', () => {
  const p1 = makePlayer({ id: 'p1', name: 'High Wage Exit', wagePw: 1100 });
  const advice: PlayerAdviceItem[] = [
    { player: p1, verdict: 'Sell / Transfer List', monthsLeft: 18 } as unknown as PlayerAdviceItem,
  ];

  const headerHtml = renderToStaticMarkup(
    React.createElement(RecruitmentHeader, {
      saveDate: '2026-12-01',
      youthReservesCount: 0,
      includeYouthInAudit: false,
      setIncludeYouthInAudit: () => {},
      firstTeamPlayers: [p1],
      players: [p1],
      transferWindows: null,
      financialRunway: null,
      audit: baseAudit,
      registrationCheck: null,
      competitionRules: null,
      thinPositions: [],
      successionGapPositions: [],
      view: 'decisions',
      setView: () => {},
      scopedPlayerAdvice: advice,
      expiringPlayerCount: 1,
      expiringStaffCount: 0,
      scoutedTargets: [],
      trackedTargets: [],
    }),
  );
  assert.match(headerHtml, /Decisions \(/);
  assert.match(headerHtml, /Shortlist \(/);
  assert.match(headerHtml, /Squad Audit \(/);
  assert.doesNotMatch(headerHtml, /Squad Advice \(/);

  const decisions = buildTransferDecisionsSummary({
    scopedPlayerAdvice: advice,
    audit: baseAudit,
    expiringPlayerCount: 0,
    expiringStaffCount: 0,
    thinPositions: [],
    successionGapPositions: [],
  });
  const contractCentre = buildContractExpiryCentre({
    players: advice,
    staff: [],
    saveDate: '2026-12-01',
    decisions: {},
  });

  const viewHtml = renderToStaticMarkup(
    React.createElement(TransferDecisionsView, {
      decisions,
      audit: baseAudit,
      contractCentre,
      contractHorizonSummary: {
        critical6m: [],
        warning12m: [],
        watch18m: [],
        secure18mPlus: [],
        wageAtRisk12m: 0,
        keyAssetsAtRisk: [],
        projectedWageFreed: 0,
        activeList: [],
      },
      contractHorizonTier: 'ALL',
      setContractHorizonTier: () => {},
      thinPositions: [],
      promoteInternalPositions: [],
      successionGapPositions: [],
      overstockedPositions: [],
      shortlistByBucketCode: {},
      scoutedTargets: [],
      onSetContractDecision: () => {},
      onClearContractPlan: () => {},
      onSelectPlayerById: () => {},
      onSelectPlayer: () => {},
      onOpenShortlistTarget: () => {},
      onJumpToLoanTargets: () => {},
    }),
  );
  assert.match(viewHtml, /Contracts Expiring/);
  assert.match(viewHtml, /Move On &amp; Wage Relief/);
  assert.match(viewHtml, /Loan Decisions/);
  assert.match(viewHtml, /Position Gaps &amp; Succession/);
  assert.match(viewHtml, /High Wage Exit/);
});
