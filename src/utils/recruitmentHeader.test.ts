import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RecruitmentHeader } from '../components/recruitment/RecruitmentHeader';
import type { SquadAudit } from '../components/recruitment/recruitmentTypes';
import type { PlayerRecord } from '../types/fm27';

const emptyAudit = {
  clubProfile: {
    clubTierLabel: '--',
    balanceNum: null,
    balanceLabel: '--',
    isInDebt: false,
    wagePayrollWeekly: 0,
    wageBudgetWeekly: null,
    wageHeadroomWeekly: null,
    wageVariancePct: null,
    wageComplianceSeverity: 'unknown',
    wageComplianceLabel: '--',
    isOverWageBudget: false,
    isMateriallyOverWageBudget: false,
    monthlyBurnRate: null,
    strategyHeadline: '',
    strategyBullets: [],
  },
  tierBenchmarks: { divisionDeficits: [] },
  countsByVerdict: {
    'Renew Now': 0,
    'Protect Youth Asset': 0,
    'Sell / Transfer List': 0,
    'Replace Before Selling': 0,
    'Loan Out': 0,
    'Let Expire': 0,
    Hold: 0,
  },
  expiringWithin12mCount: 0,
  projectedWeeklySavings: 0,
  actualBankedWeeklySavings: 0,
  squadTierCounts: { senior: 0, youthReserve: 0, onLoan: 0 },
  actionableNeedsCount: 0,
  loanAdvice: {
    incomingLoanPriorities: [],
    developmentLoansOut: [],
    activeLoansMonitor: [],
  },
} as unknown as SquadAudit;

const renderHeader = (players: PlayerRecord[]) =>
  renderToStaticMarkup(
    React.createElement(RecruitmentHeader, {
      saveDate: '--',
      youthReservesCount: 0,
      includeYouthInAudit: false,
      setIncludeYouthInAudit: () => {},
      firstTeamPlayers: players,
      players,
      transferWindows: null,
      financialRunway: null,
      audit: emptyAudit,
      registrationCheck: null,
      competitionRules: null,
      thinPositions: [],
      successionGapPositions: [],
      view: 'advice',
      setView: () => {},
      scopedPlayerAdvice: [],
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
      scoutedTargets: [],
      trackedTargets: [],
    })
  );

test('no-save Transfers KPI cards do not print zero money or counts', () => {
  const html = renderHeader([]);

  assert.ok(html.includes('Projected Savings (Unbanked)'));
  assert.ok(!html.includes('£0/wk'), 'no save must not print a zero wage figure');
  assert.ok(!html.includes('Banked:'), 'no save must not print banked savings');
  assert.ok(!html.includes('U21 protected'), 'no save must not print zero protection counts');
  assert.ok(!html.includes('Senior ·'), 'no save must not print zero squad tiers');
});

test('loaded Transfers KPI cards keep a decoded zero', () => {
  const html = renderHeader([{} as unknown as PlayerRecord]);

  assert.ok(html.includes('Banked: £0/wk'));
  assert.ok(html.includes('0 U21 protected'));
  assert.ok(html.includes('0 Senior · 0 U21/Res'));
});
