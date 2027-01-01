import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type {
  PlayerAdviceItem,
  PositionalNeed,
  SquadAudit,
} from '../components/recruitment/recruitmentTypes';
import type { ShortlistAuditSummary, ShortlistTargetAdvice } from './shortlistAdviceEngine';
import {
  parseAgentQuoteMoneyInput,
  SHORTLIST_AGENT_QUOTES_KEY,
  validateAgentQuoteDraft,
} from './shortlistAgentQuotes';
import { buildTransferDecisionsSummary } from './transferDecisionsQueues';
import {
  buildShortlistActiveFilterBadges,
  EMPTY_SHORTLIST_NUMERIC_RANGES,
} from './shortlistFilterEngine';
import { AgentQuoteEditorModal } from '../components/recruitment/AgentQuoteEditorModal';
import { FilteredEmptyState } from '../components/recruitment/FilteredEmptyState';
import { ShortlistView } from '../components/recruitment/ShortlistView';
import { SquadAdviceView } from '../components/recruitment/SquadAdviceView';
import { LoanStrategyView } from '../components/recruitment/LoanStrategyView';
import { RecruitmentHeader } from '../components/recruitment/RecruitmentHeader';
import { CurrencyProvider } from '../context/CurrencyContext';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 9101,
    name: 'Marcello Rossi',
    currentClub: 'Como',
    primaryPosition: 'D (C)',
    age: 22,
    nationality: 'ITA',
    personality: 'Resolute',
    currentWagePw: 800,
    demandedWageEur: 1200,
    transferValue: 50000,
    transferValueState: 'ok',
    isFreeAgent: false,
    isLoanCandidate: true,
    contractExpiryMonths: 24,
    expires: '2029-06-30',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 14,
      jumpingReach: 15,
      determination: 15,
      passing: 12,
      finishing: 7,
      tackling: 15,
      firstTouch: 12,
      decisions: 14,
      workRate: 14,
      offTheBall: 10,
    },
    ...overrides,
  };
}

function makeShortlistAdviceItem(
  overrides: Partial<ShortlistTargetAdvice> = {},
): ShortlistTargetAdvice {
  const target = overrides.target ?? makeTarget();
  return {
    target,
    bucketCode: 'ST',
    bucketLabel: 'Striker',
    tier: 'fills_gap_now',
    tierLabel: 'Fills Gap Now',
    badgeTone: 'sky',
    isActionable: true,
    priorityScore: 80,
    bestIpRole: 'Pressing Forward',
    bestOopRole: 'Pressing Forward',
    ipRoleFitPct: 78,
    oopRoleFitPct: 75,
    clubDnaFitPct: 74,
    tacticFitBonus: 2,
    headline: 'Ready-made squad option',
    howFitsNow: 'Covers rotation minutes immediately',
    whyUpgradeOrHold: 'Strong physical profile',
    targetIncumbent: null,
    budget: {
      dealRoute: 'loan_option',
      feeLabel: '1-Yr Loan Option',
      expectedWagePw: 600,
      netWeeklyWageDelta: null,
      fitsWageBudget: true,
      fitsTransferBudget: true,
      passesStrictGate: true,
      gateNote: 'Fits budget',
    },
    character: {
      personalityLabel: 'Resolute',
      tone: 'emerald',
      riskFlags: [],
    },
    ...overrides,
  } as unknown as ShortlistTargetAdvice;
}

function makeShortlistAudit(items: ShortlistTargetAdvice[]): ShortlistAuditSummary {
  return {
    items,
    actionableCount: items.filter((i) => i.isActionable).length,
    directUpgrades: items.filter((i) => i.tier === 'direct_xi_upgrade'),
    gapFillersNow: items.filter((i) => i.tier === 'fills_gap_now'),
    cheaperBackups: items.filter((i) => i.tier === 'cheaper_squad_upgrade'),
    futureSuccessors: items.filter((i) => i.tier === 'future_succession'),
    budgetBlocked: items.filter((i) => i.tier === 'monitor_budget_blocked'),
    loanViableTargets: items.filter((i) => i.budget.dealRoute === 'loan_option'),
    byBucketCode: {},
    bySquadPlayerId: {},
  } as unknown as ShortlistAuditSummary;
}

test('R195: parseAgentQuoteMoneyInput handles commas, symbols, k/m shorthand, explicit rounding, and rejects invalid/negative inputs', () => {
  // Blank / optional
  assert.deepEqual(parseAgentQuoteMoneyInput(''), {
    ok: true,
    value: null,
    error: null,
    wasRounded: false,
  });
  assert.deepEqual(parseAgentQuoteMoneyInput('   '), {
    ok: true,
    value: null,
    error: null,
    wasRounded: false,
  });

  // Plain, commas, and leading currency symbols
  assert.deepEqual(parseAgentQuoteMoneyInput('0'), {
    ok: true,
    value: 0,
    error: null,
    wasRounded: false,
  });
  assert.deepEqual(parseAgentQuoteMoneyInput('£1,250'), {
    ok: true,
    value: 1250,
    error: null,
    wasRounded: false,
  });
  assert.deepEqual(parseAgentQuoteMoneyInput('€ 50,000'), {
    ok: true,
    value: 50000,
    error: null,
    wasRounded: false,
  });

  // Shorthand k and m
  assert.deepEqual(parseAgentQuoteMoneyInput('50k'), {
    ok: true,
    value: 50000,
    error: null,
    wasRounded: false,
  });
  assert.deepEqual(parseAgentQuoteMoneyInput('1.2k'), {
    ok: true,
    value: 1200,
    error: null,
    wasRounded: false,
  });
  assert.deepEqual(parseAgentQuoteMoneyInput('1.5m'), {
    ok: true,
    value: 1500000,
    error: null,
    wasRounded: false,
  });
  assert.deepEqual(parseAgentQuoteMoneyInput('£2.5M'), {
    ok: true,
    value: 2500000,
    error: null,
    wasRounded: false,
  });

  // Explicit decimal rounding (no silent digit concatenation 1200.50 -> 120050)
  const roundedUp = parseAgentQuoteMoneyInput('1200.50');
  assert.equal(roundedUp.ok, true);
  assert.equal(roundedUp.value, 1201);
  assert.equal(roundedUp.wasRounded, true);
  assert.equal(roundedUp.error, null);

  const roundedDown = parseAgentQuoteMoneyInput('1200.40');
  assert.equal(roundedDown.ok, true);
  assert.equal(roundedDown.value, 1200);
  assert.equal(roundedDown.wasRounded, true);

  // Reject malformed and negative inputs
  for (const invalid of ['TBD', 'abc', '1.2.3', '50km', '£', 'k', '1,,000']) {
    const res = parseAgentQuoteMoneyInput(invalid);
    assert.equal(res.ok, false, `Expected "${invalid}" to be rejected`);
    assert.equal(res.value, null);
    assert.ok(res.error && res.error.length > 0);
  }

  for (const negative of ['-200', '-£50', '£-200', '-1.5k']) {
    const res = parseAgentQuoteMoneyInput(negative);
    assert.equal(res.ok, false, `Expected "${negative}" to be rejected`);
    assert.equal(res.value, null);
    assert.match(res.error ?? '', /negative/i);
  }
});

test('R195: validateAgentQuoteDraft validates wage/fee together and locks fee to 0 on free deals', () => {
  const validPermanent = validateAgentQuoteDraft({
    dealType: 'permanent',
    wageInput: '£1,250',
    feeInput: '50k',
  });
  assert.equal(validPermanent.isValid, true);
  assert.equal(validPermanent.quotedWagePw, 1250);
  assert.equal(validPermanent.quotedFee, 50000);
  assert.equal(validPermanent.wageError, null);
  assert.equal(validPermanent.feeError, null);

  const invalidWage = validateAgentQuoteDraft({
    dealType: 'permanent',
    wageInput: 'TBD',
    feeInput: '50k',
  });
  assert.equal(invalidWage.isValid, false);
  assert.ok(invalidWage.wageError);
  assert.equal(invalidWage.feeError, null);
  assert.equal(invalidWage.quotedFee, 50000);

  // Free deal ignores stale/invalid feeInput and locks quotedFee to 0
  const freeDeal = validateAgentQuoteDraft({
    dealType: 'free',
    wageInput: '1.2k',
    feeInput: 'TBD',
  });
  assert.equal(freeDeal.isValid, true);
  assert.equal(freeDeal.quotedWagePw, 1200);
  assert.equal(freeDeal.quotedFee, 0);
  assert.equal(freeDeal.feeError, null);

  // Storage key schema preserved
  assert.equal(SHORTLIST_AGENT_QUOTES_KEY, 'fm27_shortlist_agent_quotes_v1');
});

test('R195: AgentQuoteEditorModal shows live formatted preview with active currency and wires aria-invalid / disabled save', () => {
  const html = renderToStaticMarkup(
    React.createElement(CurrencyProvider, {
      currencySymbol: '£',
      children: React.createElement(AgentQuoteEditorModal, {
        target: makeTarget(),
        existingQuote: {
          targetUid: 9101,
          interest: 'interested',
          dealType: 'permanent',
          quotedWagePw: 1250,
          quotedFee: 50000,
          updatedAt: '2026-12-15',
        },
        onClose: () => undefined,
        onSave: () => undefined,
        onClear: () => undefined,
      }),
    }),
  );
  assert.match(html, /Saves as £1,250\/wk/);
  assert.match(html, /Saves as £50,000/);

  const modalSrc = readSrc('src/components/recruitment/AgentQuoteEditorModal.tsx');
  assert.match(modalSrc, /validateAgentQuoteDraft/);
  assert.match(modalSrc, /aria-invalid=/);
  assert.match(modalSrc, /disabled=\{!validation\.isValid\}/);
  assert.match(modalSrc, /if \(!validation\.isValid\) return;/);
  assert.doesNotMatch(modalSrc, /£/, 'AgentQuoteEditorModal must not hardcode £');
});

test('R195: Positional loan drill-down passes bucketCode and applies tier + position in ShortlistView', () => {
  const stLoanItem = makeShortlistAdviceItem({
    bucketCode: 'ST',
    target: makeTarget({ uid: 9102, name: 'Loan Striker', primaryPosition: 'ST (C)' }),
  });
  const audit = makeShortlistAudit([stLoanItem]);

  // Drill-down for CB loan targets when only an ST loan target exists:
  // both Loans and CB are active, FilteredEmptyState renders with both badges,
  // and Closest Near Misses remains intact below it.
  const cbHtml = renderToStaticMarkup(
    React.createElement(ShortlistView, {
      shortlistAudit: audit,
      trackedTargets: [],
      drilldown: { tier: 'LOAN', position: 'CB', requestId: 1 },
      handleAskAnalystCompareShortlist: () => {},
      handleOpenTargetCard: () => {},
      setCompareTarget: () => {},
      handleToggleTrack: () => {},
      handleToggleCompareTray: () => {},
      compareTrayTargets: [],
    }),
  );
  assert.match(cbHtml, /No shortlisted players match your active filters/);
  assert.match(cbHtml, />Loans</);
  assert.match(cbHtml, />CB</);
  assert.match(cbHtml, /Reset filters/);
  assert.match(cbHtml, /Closest Near Misses \(1\)/);
  assert.match(cbHtml, /Loan Striker/);

  // Repeating drill-down for ST selects ST and shows the matching loan striker
  const stHtml = renderToStaticMarkup(
    React.createElement(ShortlistView, {
      shortlistAudit: audit,
      trackedTargets: [],
      drilldown: { tier: 'LOAN', position: 'ST', requestId: 2 },
      handleAskAnalystCompareShortlist: () => {},
      handleOpenTargetCard: () => {},
      setCompareTarget: () => {},
      handleToggleTrack: () => {},
      handleToggleCompareTray: () => {},
      compareTrayTargets: [],
    }),
  );
  assert.doesNotMatch(stHtml, /No shortlisted players match your active filters/);
  assert.match(stHtml, /Loan Striker/);

  // Verify LoanStrategyView, TransferDecisionsView, and RecruitmentWorkspace contracts
  const loanHtml = renderToStaticMarkup(
    React.createElement(LoanStrategyView, {
      audit: {
        loanAdvice: {
          headline: 'Loan Strategy',
          leagueLoanRulesNote: 'Max 5 loanees',
          incomingLoanPriorities: [
            {
              bucketCode: 'CB',
              bucketLabel: 'Centre-Back',
              reason: 'Thin depth',
              rationale: 'Need 1 senior CB',
              recommendedWageSplitLabel: '0% wage share',
              targetRoles: 'Ball-Playing Defender',
            },
          ],
          developmentLoansOut: [],
          wageReliefLoanFallbacks: [],
          doNotLoanGuardrails: [],
          activeLoansMonitor: [],
        },
        leagueLevelCalibration: {
          competitionName: 'League Two',
          clubTierLabel: 'Tier 4',
          standingContextLabel: 'Mid-table',
          recruitmentApproachSummary: 'Loans + Free Agents',
          starterAttrBaseline: 11,
          standoutAttrBaseline: 13,
        },
        tierBenchmarks: {
          firstTeamStarterFloor: 3.0,
          firstTeamRotationFloor: 2.5,
        },
      } as unknown as SquadAudit,
      scoutedTargets: [makeTarget({ isLoanCandidate: true })],
      onSelectPlayer: () => {},
      onJumpToLoanTargets: () => {},
    }),
  );
  assert.match(loanHtml, /Filter Scouted Loan Candidates for CB/);

  const workspaceSrc = readSrc('src/components/RecruitmentWorkspace.tsx');
  assert.match(workspaceSrc, /ShortlistDrilldownState/);
  assert.match(
    workspaceSrc,
    /const handleJumpToLoanTargets = useCallback\(\s*\(bucketCode\?: string\) =>/,
  );
  assert.match(workspaceSrc, /onJumpToLoanTargets=\{handleJumpToLoanTargets\}/);
  const decisionsViewSrc = readSrc('src/components/recruitment/TransferDecisionsView.tsx');
  assert.match(decisionsViewSrc, /onJumpToLoanTargets: \(bucketCode\?: string\) => void;/);
});

test('R195: FilteredEmptyState renders in SquadAdviceView and ContractExpiryCentre with >=44px Reset filters button', () => {
  const emptyHtml = renderToStaticMarkup(
    React.createElement(FilteredEmptyState, {
      title: 'No matching players',
      description: 'Try widening your filters.',
      activeFilters: [
        { label: 'Loans', tone: 'sky' },
        { label: 'CB', tone: 'slate' },
      ],
      onReset: () => {},
    }),
  );
  assert.match(emptyHtml, /min-h-\[44px\]/);
  assert.match(emptyHtml, /Reset filters/);
  assert.match(emptyHtml, />Loans</);
  assert.match(emptyHtml, />CB</);

  const squadHtml = renderToStaticMarkup(
    React.createElement(SquadAdviceView, {
      scopedPlayerAdvice: [],
      scopedCountsByVerdict: {
        'Renew Now': 0,
        'Protect Youth Asset': 0,
        'Sell / Transfer List': 0,
        'Replace Before Selling': 0,
        'Loan Out': 0,
        'Let Expire': 0,
        Hold: 0,
      },
      verdictFilter: 'Sell / Transfer List',
      setVerdictFilter: () => {},
      search: 'UnmatchedName',
      setSearch: () => {},
      filteredAdvice: [],
      onSelectPlayer: () => {},
    }),
  );
  assert.match(squadHtml, /No squad players match your active filters/);
  assert.match(squadHtml, /Sell \/ Transfer List/);
  assert.match(squadHtml, /UnmatchedName/);
  assert.match(squadHtml, /Reset filters/);

  const contractSrc = readSrc('src/components/recruitment/ContractExpiryCentre.tsx');
  assert.match(contractSrc, /<FilteredEmptyState/);
  assert.match(contractSrc, /setKindFilter\('all'\)/);
});

test('R195: RecruitmentHeader Decisions (N) badge matches decisionsSummary.totalActionableCount in both First Team and All Squad scopes', () => {
  const seniorSell = {
    player: { id: 'p1', name: 'Senior Surplus', wagePw: 1200 } as unknown as PlayerRecord,
    verdict: 'Sell / Transfer List',
    squadTier: 'senior',
    monthsLeft: 18,
  } as unknown as PlayerAdviceItem;

  const youthExit = {
    player: { id: 'p2', name: 'Youth Exit', wagePw: 200 } as unknown as PlayerRecord,
    verdict: 'Let Expire',
    squadTier: 'youth_reserve',
    monthsLeft: 5,
  } as unknown as PlayerAdviceItem;

  const audit = {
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
      strategyHeadline: '',
      strategyBullets: [],
    },
    tierBenchmarks: { divisionDeficits: [] },
    countsByVerdict: {
      'Renew Now': 0,
      'Protect Youth Asset': 0,
      'Sell / Transfer List': 1,
      'Replace Before Selling': 0,
      'Loan Out': 0,
      'Let Expire': 1,
      Hold: 0,
    },
    expiringWithin12mCount: 1,
    projectedWeeklySavings: 1400,
    actualBankedWeeklySavings: 0,
    squadTierCounts: { senior: 1, youthReserve: 1, onLoan: 0 },
    actionableNeedsCount: 2,
    loanAdvice: {
      incomingLoanPriorities: [{ bucketCode: 'CB' }],
      developmentLoansOut: [],
      activeLoansMonitor: [],
    },
    positionalNeeds: [],
    playerAdvice: [seniorSell, youthExit],
  } as unknown as SquadAudit;

  const thinPositions = [{ code: 'CB' } as unknown as PositionalNeed];
  const successionGaps = [{ code: 'ST' } as unknown as PositionalNeed];

  // First Team scope (1 move-on + 2 expiring + 2 loans incl. 1 loanOut + 2 gaps = 7)
  const firstTeamSummary = buildTransferDecisionsSummary({
    scopedPlayerAdvice: [seniorSell],
    audit,
    loansOutCount: 1,
    expiringPlayerCount: 1,
    expiringStaffCount: 1,
    thinPositions,
    successionGapPositions: successionGaps,
  });
  assert.equal(
    firstTeamSummary.totalActionableCount,
    firstTeamSummary.expiringCount +
      firstTeamSummary.moveOnItems.length +
      firstTeamSummary.loansCount +
      firstTeamSummary.gapsCount,
  );
  assert.equal(firstTeamSummary.totalActionableCount, 7);

  // All Squad scope (2 move-on + 2 expiring + 2 loans incl. 1 loanOut + 2 gaps = 8)
  const allSquadSummary = buildTransferDecisionsSummary({
    scopedPlayerAdvice: [seniorSell, youthExit],
    audit,
    loansOutCount: 1,
    expiringPlayerCount: 1,
    expiringStaffCount: 1,
    thinPositions,
    successionGapPositions: successionGaps,
  });
  assert.equal(allSquadSummary.totalActionableCount, 8);

  const renderForScope = (includeYouth: boolean, summary: typeof firstTeamSummary) =>
    renderToStaticMarkup(
      React.createElement(RecruitmentHeader, {
        saveDate: '2026-12-15',
        youthReservesCount: 1,
        includeYouthInAudit: includeYouth,
        setIncludeYouthInAudit: () => {},
        firstTeamPlayers: [seniorSell.player],
        players: [seniorSell.player, youthExit.player],
        transferWindows: null,
        financialRunway: null,
        audit,
        registrationCheck: null,
        competitionRules: null,
        thinPositions,
        successionGapPositions: successionGaps,
        view: 'decisions',
        setView: () => {},
        scopedPlayerAdvice: includeYouth ? [seniorSell, youthExit] : [seniorSell],
        expiringPlayerCount: 1,
        expiringStaffCount: 1,
        decisionsCount: summary.totalActionableCount,
        scoutedTargets: [],
        trackedTargets: [],
      }),
    );

  assert.match(renderForScope(false, firstTeamSummary), /Decisions \(7\)/);
  assert.match(renderForScope(true, allSquadSummary), /Decisions \(8\)/);

  const workspaceSrc = readSrc('src/components/RecruitmentWorkspace.tsx');
  assert.match(workspaceSrc, /decisionsCount:\s*decisionsSummary\.totalActionableCount/);
});

test('R250: ContractExpiryCentre supports embedded header deduplication and CompactListToolbar supports inlineChips', () => {
  const contractSrc = readSrc('src/components/recruitment/ContractExpiryCentre.tsx');
  assert.match(contractSrc, /embedded\?: boolean/);
  assert.match(contractSrc, /id="contract-centre-heading"[\s\S]*?className="sr-only"/);
  assert.match(contractSrc, /inlineChips/);
  assert.match(
    contractSrc,
    /desktop-shell:flex desktop-shell:items-center desktop-shell:justify-between/,
  );

  const decisionsSrc = readSrc('src/components/recruitment/TransferDecisionsView.tsx');
  assert.match(decisionsSrc, /<ContractExpiryCentre[\s\S]*?embedded/);

  const toolbarSrc = readSrc('src/components/CompactListToolbar.tsx');
  assert.match(toolbarSrc, /inlineChips\?: boolean/);
  assert.match(toolbarSrc, /lg:flex-row lg:items-center/);
});

test('R323: SquadAdviceView stacks mobile card headers, keeps position/age/stars nowrap, and wraps verdict filter chips', () => {
  const surplusPlayer = {
    id: 'sterling-1',
    name: 'Raheem Sterling',
    position: 'AM (RL)',
    age: 31,
    ability: 3.0,
    potential: 3.0,
    wagePw: 195000,
    expires: '2027-06-30',
    apps: 1,
    minutes: 120,
    marketValue: 14000000,
    status: 'Surplus',
  } as unknown as PlayerRecord;

  const adviceItem = {
    player: surplusPlayer,
    verdict: 'Sell / Transfer List',
    monthsLeft: 8,
    abilityReadinessTier: 'developing_prospect',
    abilityReadinessLabel: 'Developing',
    tags: ['Surplus To Requirements', '#3 W'],
    headline: 'Transfer list Surplus To Requirements player to cut £195.0K/wk',
    rationale: 'Marked Surplus To Requirements in squad standing.',
    recommendedMove: 'Transfer list & offer via TransferRoom',
    priority: 1,
  } as unknown as PlayerAdviceItem;

  const html = renderToStaticMarkup(
    React.createElement(CurrencyProvider, {
      currencySymbol: '£',
      children: React.createElement(SquadAdviceView, {
        scopedPlayerAdvice: [adviceItem],
        scopedCountsByVerdict: {
          'Renew Now': 2,
          'Protect Youth Asset': 0,
          'Sell / Transfer List': 2,
          'Replace Before Selling': 0,
          'Loan Out': 0,
          'Let Expire': 0,
          Hold: 13,
        },
        verdictFilter: 'ALL',
        setVerdictFilter: () => {},
        search: '',
        setSearch: () => {},
        filteredAdvice: [adviceItem],
        onSelectPlayer: () => {},
      }),
    }),
  );

  // Verdict filter chips wrap cleanly on mobile instead of horizontal scroll clipping
  assert.match(
    html,
    /role="group" aria-label="Filter squad transfer advice by verdict" class="flex flex-wrap gap-1\.5"/,
  );
  assert.doesNotMatch(html, /flex-nowrap overflow-x-auto/);

  // Card header stacks vertically on mobile and returns to side-by-side on sm+
  assert.match(html, /flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2/);
  assert.match(
    html,
    /text-left group min-h-\[44px\] w-full sm:w-auto sm:flex-1 min-w-0 cursor-pointer/,
  );

  // Position pill, age, and star rating never split across lines
  assert.match(
    html,
    /<span class="whitespace-nowrap rounded-md bg-slate-800 px-1\.5 py-0\.5 type-meta font-mono text-slate-300">AM \(RL\)<\/span>/,
  );
  assert.match(
    html,
    /<span class="whitespace-nowrap type-meta font-mono text-slate-400">31y<\/span>/,
  );
  assert.match(
    html,
    /<span class="whitespace-nowrap type-meta font-mono font-bold text-amber-300 tabular-nums">3\.0★\/3\.0★<\/span>/,
  );

  // Status badges align left on mobile and right-aligned with shrink-0 on sm+
  assert.match(
    html,
    /flex flex-wrap items-center justify-start sm:justify-end gap-1\.5 sm:shrink-0/,
  );
  assert.match(html, /In-Game: Surplus/);
  assert.match(html, /App Advice: Sell/);
});

test('R455: FilteredEmptyState renders removable min-h-[44px] badge buttons with aria-label and preserves static badges', () => {
  const html = renderToStaticMarkup(
    React.createElement(FilteredEmptyState, {
      title: 'No matching targets',
      activeFilters: [
        { label: 'Height Range', tone: 'sky', onRemove: () => {} },
        { label: 'Static Badge', tone: 'slate' },
      ],
      onReset: () => {},
    }),
  );

  assert.match(html, /<button[^>]*aria-label="Remove Height Range filter"[^>]*min-h-\[44px\]/);
  assert.match(html, />Height Range<\/span>/);
  assert.match(html, /<span[^>]*>Static Badge<\/span>/);
  assert.doesNotMatch(html, /Remove Static Badge filter/);
});

test('R455: buildShortlistActiveFilterBadges emits relax actions for all active filters including PR #546 filters', () => {
  const badges = buildShortlistActiveFilterBadges({
    tierFilter: 'LOAN',
    tierLabels: { LOAN: 'Loans' },
    posFilter: 'CB',
    search: 'Silva',
    advancedFilters: {
      ranges: {
        ...EMPTY_SHORTLIST_NUMERIC_RANGES,
        age: { min: 18, max: 23 },
        heightCm: { min: 185, max: null },
        releaseClause: { min: null, max: 2_000_000 },
      },
      preferredFoot: 'Left',
      nationality: 'Brazil',
      hasReleaseClause: true,
      ipRole: 'Ball-Playing Defender',
      oopRole: 'Stopper',
      roleMatchMode: 'fit',
      roleFitMinPct: 75,
      attributeRules: [{ id: 'rule-pace', key: 'attr_pace', min: 14, max: null }],
    },
  });

  const byLabel = new Map(badges.map((b) => [b.label, b]));
  assert.equal(byLabel.get('Loans')?.relaxAction.kind, 'clear_tier');
  assert.equal(byLabel.get('CB')?.relaxAction.kind, 'clear_pos');
  assert.deepEqual(byLabel.get('Age Range')?.relaxAction, {
    kind: 'clear_range',
    field: 'age',
    label: 'Clear Age Range',
  });
  assert.deepEqual(byLabel.get('Height Range')?.relaxAction, {
    kind: 'clear_range',
    field: 'heightCm',
    label: 'Clear Height Range',
  });
  assert.deepEqual(byLabel.get('Release Clause')?.relaxAction, {
    kind: 'clear_range',
    field: 'releaseClause',
    label: 'Clear Release Clause',
  });
  assert.equal(byLabel.get('Foot: Left')?.relaxAction.kind, 'clear_preferred_foot');
  assert.equal(byLabel.get('Nation: Brazil')?.relaxAction.kind, 'clear_nationality');
  assert.equal(byLabel.get('Has Release Clause')?.relaxAction.kind, 'clear_has_release_clause');
  assert.equal(byLabel.get('IP: Ball-Playing Defender')?.relaxAction.kind, 'clear_ip_role');
  assert.equal(byLabel.get('OOP: Stopper')?.relaxAction.kind, 'clear_oop_role');
  assert.deepEqual(byLabel.get('Pace ≥14')?.relaxAction, {
    kind: 'clear_attribute_rule',
    ruleId: 'rule-pace',
    label: 'Clear Pace',
  });
  assert.equal(byLabel.get('Search: "Silva"')?.relaxAction.kind, 'clear_search');
});

test('R646: SquadAdviceView renders surface-elevated, InlineMetricStrip, StatusPillOverflow cap, and borderless Action row', () => {
  const player = {
    id: 'p-r646',
    name: 'Samuele Ricci',
    position: 'DM',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    apps: '2 (2)',
    minutes: 210,
    rating: 6.74,
    wage: '£12K/wk',
    wageNumeric: 12000,
    value: '£8.5M',
    contractExpires: '2028-06-30',
    status: 'Starter',
    squadUnit: 'First Team',
  } as unknown as PlayerRecord;

  const adviceItem = {
    player,
    verdict: 'Sell / Transfer List',
    monthsLeft: 18,
    abilityReadinessTier: 'first_team_ready',
    abilityReadinessLabel: 'Peak Resale Window',
    tags: ['Contract 2028', 'High Wage', 'Resale Value', 'Cup Rotation'],
    headline: 'Market window open before final contract year',
    rationale: 'Wage sits 30% above role median.',
    recommendedMove: 'List at £8.5M and rotate U21 cover during cup ties.',
    priority: 1,
  } as unknown as PlayerAdviceItem;

  const html = renderToStaticMarkup(
    React.createElement(CurrencyProvider, {
      currencySymbol: '£',
      children: React.createElement(SquadAdviceView, {
        scopedPlayerAdvice: [adviceItem],
        scopedCountsByVerdict: {
          'Renew Now': 0,
          'Protect Youth Asset': 0,
          'Sell / Transfer List': 1,
          'Replace Before Selling': 0,
          'Loan Out': 0,
          'Let Expire': 0,
          Hold: 0,
        },
        verdictFilter: 'ALL',
        setVerdictFilter: () => {},
        search: '',
        setSearch: () => {},
        filteredAdvice: [adviceItem],
        onSelectPlayer: () => {},
      }),
    }),
  );

  // Flattened surface-elevated card with no nested dark boxes in SquadAdviceView
  assert.match(html, /surface-elevated/);
  assert.doesNotMatch(
    readSrc('src/components/recruitment/SquadAdviceView.tsx'),
    /dark:bg-slate-950/,
  );
  // Desktop InlineMetricStrip renders semantic <dl> KPI row with R702 proportional 12-track spans & title tooltips
  assert.match(html, /<dl\b[^>]*grid-cols-2 md:grid-cols-12/);
  assert.match(html, /md:col-span-2/);
  assert.match(html, /md:col-span-3/);
  assert.match(html, /md:col-span-4/);
  assert.match(html, /title="2 \(2\) apps · 210m · 6\.74"/);
  assert.match(html, /Wage/);
  assert.match(html, /Value/);
  assert.match(html, /Contract/);
  // StatusPillOverflow caps 5 tags (1 readiness + 4 tags) to STATUS_PILL_CAPS.card (2) visible + "+3 more"
  assert.match(html, /\+3 more/);
  // Borderless left-accented Action row
  assert.match(html, /border-l-2 border-emerald-500\/80/);
  assert.match(html, /Action:/);
});

test('SquadAdviceView renders compact mobile label for Promote to Backup (...) tags while preserving full title and desktop label', () => {
  const youthPlayer = {
    id: 'nwaneri-1',
    name: 'Ethan Nwaneri',
    position: 'AM (RC)',
    age: 19,
    ability: 3.0,
    potential: 4.5,
    wagePw: 18000,
    expires: '2029-06-30',
    apps: 14,
    minutes: 820,
    marketValue: 28000000,
    status: 'Breakthrough Prospect',
  } as unknown as PlayerRecord;

  const fullTag = 'Promote to Backup (Raheem Sterling, Leandro Trossard)';
  const adviceItem = {
    player: youthPlayer,
    verdict: 'Hold',
    monthsLeft: 30,
    abilityReadinessTier: 'starter_level',
    abilityReadinessLabel: 'First-Team Ready',
    tags: [fullTag, 'U21 · First-Team Ready'],
    headline: 'Promote to Backup behind departing wingers',
    rationale: 'Ready to absorb rotation minutes immediately.',
    recommendedMove:
      'Promote into first-team rotation once Raheem Sterling and Leandro Trossard depart.',
    priority: 2,
  } as unknown as PlayerAdviceItem;

  const html = renderToStaticMarkup(
    React.createElement(CurrencyProvider, {
      currencySymbol: '£',
      children: React.createElement(SquadAdviceView, {
        scopedPlayerAdvice: [adviceItem],
        scopedCountsByVerdict: {
          'Renew Now': 0,
          'Protect Youth Asset': 0,
          'Sell / Transfer List': 0,
          'Replace Before Selling': 0,
          'Loan Out': 0,
          'Let Expire': 0,
          Hold: 1,
        },
        verdictFilter: 'ALL',
        setVerdictFilter: () => {},
        search: '',
        setSearch: () => {},
        filteredAdvice: [adviceItem],
        onSelectPlayer: () => {},
      }),
    }),
  );

  assert.match(
    html,
    /title="Promote to Backup \(Raheem Sterling, Leandro Trossard\)"/,
    'Full Promote to Backup tag must be preserved in title attribute',
  );
  assert.match(
    html,
    /<span class="sm:hidden">Promote to Backup<\/span>/,
    'Mobile pill must render compact Promote to Backup label',
  );
  assert.match(
    html,
    /<span class="hidden sm:inline">Promote to Backup \(Raheem Sterling, Leandro Trossard\)<\/span>/,
    'Desktop pill must preserve full Promote to Backup tag',
  );
});

test('R948: RecruitmentWorkspace desktop strategy rail uses sticky positioning with --app-header-offset clearance and viewport-bounded vertical scroll', () => {
  const src = readSrc('src/components/RecruitmentWorkspace.tsx');
  assert.match(
    src,
    /railClassName="hidden lg:block lg:sticky lg:top-\[calc\(var\(--app-header-offset,61px\)\+1rem\)\] lg:max-h-\[calc\(100vh-var\(--app-header-offset,61px\)-2rem\)\] lg:overflow-y-auto"/,
    'RecruitmentWorkspace must pin the desktop strategy rail below AppHeader with bounded internal scrolling',
  );
  const shellSrc = readSrc('src/components/shell/WorkspaceViewShell.tsx');
  assert.match(
    shellSrc,
    /items-start/,
    'WorkspaceViewShell rail grid must keep items-start so the sticky rail preserves intrinsic height',
  );
});
