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
      view: 'decisions',
      setView: () => {},
      scopedPlayerAdvice: [],
      expiringPlayerCount: 0,
      expiringStaffCount: 0,
      scoutedTargets: [],
      trackedTargets: [],
    }),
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

test('R645: RecruitmentHeader renders compact weekly wages in Club Strategy & Finances instead of exact comma totals', () => {
  const auditWithLargeWages = {
    ...emptyAudit,
    clubProfile: {
      ...emptyAudit.clubProfile,
      balanceLabel: '£42.5M',
      wagePayrollWeekly: 2_182_000,
      wageBudgetWeekly: 2_500_000,
      wageComplianceLabel: '£2,182,000 / £2,500,000/wk (+£318,000/wk)',
    },
    projectedWeeklySavings: 345_000,
    actualBankedWeeklySavings: 120_000,
  } as unknown as SquadAudit;

  const html = renderToStaticMarkup(
    React.createElement(RecruitmentHeader, {
      saveDate: '2026-10-01',
      youthReservesCount: 0,
      includeYouthInAudit: false,
      setIncludeYouthInAudit: () => {},
      firstTeamPlayers: [{} as unknown as PlayerRecord],
      players: [{} as unknown as PlayerRecord],
      transferWindows: null,
      financialRunway: null,
      audit: auditWithLargeWages,
      registrationCheck: null,
      competitionRules: null,
      thinPositions: [],
      successionGapPositions: [],
      view: 'decisions',
      setView: () => {},
      scopedPlayerAdvice: [],
      expiringPlayerCount: 0,
      expiringStaffCount: 0,
      scoutedTargets: [],
      trackedTargets: [],
    }),
  );

  assert.ok(html.includes('£2.18M / £2.50M/wk (+£318.0K/wk)'));
  assert.ok(html.includes('£345.0K/wk'));
  assert.ok(html.includes('Banked: £120.0K/wk'));
  assert.ok(!html.includes('£2,182,000'));
  assert.ok(!html.includes('£345,000/wk'));
  assert.ok(!html.includes('£120,000/wk'));
});

const renderCompactHeader = (overrides: {
  players?: PlayerRecord[];
  firstTeamPlayers?: PlayerRecord[];
  youthReservesCount?: number;
  includeYouthInAudit?: boolean;
  onOpenKnowledgeBase?: (topicQuery?: string) => void;
}) => {
  const players = overrides.players ?? [
    {} as unknown as PlayerRecord,
    {} as unknown as PlayerRecord,
    {} as unknown as PlayerRecord,
  ];
  return renderToStaticMarkup(
    React.createElement(RecruitmentHeader, {
      saveDate: '16/12/2026',
      youthReservesCount: overrides.youthReservesCount ?? 2,
      includeYouthInAudit: overrides.includeYouthInAudit ?? false,
      setIncludeYouthInAudit: () => {},
      firstTeamPlayers: overrides.firstTeamPlayers ?? players.slice(0, 1),
      players,
      transferWindows: null,
      financialRunway: null,
      audit: emptyAudit,
      registrationCheck: null,
      competitionRules: null,
      thinPositions: [],
      successionGapPositions: [],
      view: 'decisions',
      setView: () => {},
      scopedPlayerAdvice: [],
      expiringPlayerCount: 0,
      expiringStaffCount: 0,
      scoutedTargets: [],
      trackedTargets: [],
      onOpenKnowledgeBase: overrides.onOpenKnowledgeBase,
      layoutMode: 'header',
    }),
  );
};

test('R251: layoutMode="header" renders scope toggle and FM27 Why outside hidden desktop-shell:flex with 44px touch targets and aria-pressed', () => {
  const firstTeamHtml = renderCompactHeader({
    youthReservesCount: 2,
    includeYouthInAudit: false,
    onOpenKnowledgeBase: () => {},
  });

  // SectionHeading remains inside hidden desktop-shell:flex, while controls sit in their own visible wrapper
  const hiddenHeadingMatch = firstTeamHtml.match(
    /<div class="hidden desktop-shell:flex[^"]*">([\s\S]*?)<\/div>/,
  );
  assert.ok(hiddenHeadingMatch, 'desktop-shell heading wrapper should exist');
  assert.ok(
    !hiddenHeadingMatch[1].includes('First Team'),
    'scope toggle must not be inside hidden desktop-shell:flex',
  );
  assert.ok(
    !hiddenHeadingMatch[1].includes('FM27 Why'),
    'FM27 Why button must not be inside hidden desktop-shell:flex',
  );

  assert.match(firstTeamHtml, /data-purpose="transfers-scope-controls"/);
  assert.match(firstTeamHtml, /role="group" aria-label="Squad audit scope"/);
  assert.match(
    firstTeamHtml,
    /<button type="button" aria-pressed="true" class="min-h-\[44px\] desktop-shell:min-h-\[32px\][^"]*">First Team \(1\)<\/button>/,
  );
  assert.match(
    firstTeamHtml,
    /<button type="button" aria-pressed="false" class="min-h-\[44px\] desktop-shell:min-h-\[32px\][^"]*">All Squad \(3\)<\/button>/,
  );
  assert.match(
    firstTeamHtml,
    /aria-label="FM27 Why — Open FM27 Knowledge Base for Recruitment, SCR &amp; Contracts" class="min-h-\[44px\] desktop-shell:min-h-\[32px\]/,
  );

  const allSquadHtml = renderCompactHeader({
    youthReservesCount: 2,
    includeYouthInAudit: true,
    onOpenKnowledgeBase: () => {},
  });
  assert.match(
    allSquadHtml,
    /<button type="button" aria-pressed="false" class="min-h-\[44px\] desktop-shell:min-h-\[32px\][^"]*">First Team \(1\)<\/button>/,
  );
  assert.match(
    allSquadHtml,
    /<button type="button" aria-pressed="true" class="min-h-\[44px\] desktop-shell:min-h-\[32px\][^"]*">All Squad \(3\)<\/button>/,
  );
});

test('R251: layoutMode="header" hides scope toggle when youthReservesCount is 0 while keeping FM27 Why visible', () => {
  const html = renderCompactHeader({
    players: [],
    firstTeamPlayers: [],
    youthReservesCount: 0,
    onOpenKnowledgeBase: () => {},
  });

  assert.doesNotMatch(html, /Squad audit scope/);
  assert.doesNotMatch(html, /First Team \(/);
  assert.match(html, /FM27 Why/);
});

test('R503: RecruitmentHeader hides the 3-tab bar when empty with no shortlists or targets, and shows it when players or shortlists exist', () => {
  const emptyFullHtml = renderHeader([]);
  assert.doesNotMatch(emptyFullHtml, /aria-label="Transfers views"/);
  assert.doesNotMatch(emptyFullHtml, /Decisions \(0\)/);

  const emptyHeaderHtml = renderCompactHeader({
    players: [],
    firstTeamPlayers: [],
    youthReservesCount: 0,
  });
  assert.doesNotMatch(emptyHeaderHtml, /aria-label="Transfers views"/);
  assert.match(emptyHeaderHtml, /Transfers &amp; Audit/);

  const shortlistOnlyHtml = renderToStaticMarkup(
    React.createElement(RecruitmentHeader, {
      saveDate: '--',
      youthReservesCount: 0,
      includeYouthInAudit: false,
      setIncludeYouthInAudit: () => {},
      firstTeamPlayers: [],
      players: [],
      transferWindows: null,
      financialRunway: null,
      audit: emptyAudit,
      registrationCheck: null,
      competitionRules: null,
      thinPositions: [],
      successionGapPositions: [],
      view: 'shortlist',
      setView: () => {},
      scopedPlayerAdvice: [],
      expiringPlayerCount: 0,
      expiringStaffCount: 0,
      scoutedTargets: [],
      trackedTargets: [],
      showSubTabs: true,
      layoutMode: 'header',
    }),
  );
  assert.match(shortlistOnlyHtml, /aria-label="Transfers views"/);
  assert.match(shortlistOnlyHtml, /Shortlist \(0\)/);

  const loadedHtml = renderHeader([{} as unknown as PlayerRecord]);
  assert.match(loadedHtml, /aria-label="Transfers views"/);
});
