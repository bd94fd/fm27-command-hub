import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type {
  ShortlistAuditSummary,
  ShortlistTargetAdvice,
} from '../../utils/shortlistAdviceEngine';
import { ShortlistView, planBulkAddToCompare } from './ShortlistView.tsx';
import { IN_GAME_SHORTLIST_ID, ShortlistSwitcherStrip } from './ShortlistSwitcherStrip.tsx';
import { BulkSelectionBar, getBulkSelectionBarOffset } from '../BulkSelectionBar.tsx';
import { SquadDataTable } from '../squad/SquadDataTable.tsx';
import { CompareTrayProvider } from '../../context/CompareTrayContext.tsx';
import { buildEnrichedSquadRows, SQUAD_VIEW_PRESETS } from '../../utils/squadViewHelpers.ts';

function makeSyntheticPlayer(id: string, name: string, position: string): PlayerRecord {
  return {
    id,
    name,
    position,
    number: 8,
    apps: '12',
    minutes: 960,
    rating: 7.05,
    goals: 2,
    xG: 1.7,
    xGPer90: 0.16,
    assists: 3,
    xA: 2.4,
    xAPer90: 0.23,
    drbPer90: 1.2,
    prPassesPer90: 5.5,
    hdrPct: 54,
    intPer90: 1.8,
    tckPct: 74,
    personality: 'Resolute',
    age: 23,
    ability: 3.5,
    potential: 4.0,
    expires: '30/06/2028',
    contractExpiryMonths: 18,
    nation: 'England',
    wagePw: 1200,
    status: 'Starter',
    teamSlot: 0,
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'Pressing Midfielder',
    notes: '',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 14,
      jumpingReach: 11,
      determination: 15,
      passing: 15,
      finishing: 11,
      tackling: 13,
      firstTouch: 14,
      decisions: 14,
      workRate: 14,
      offTheBall: 13,
      marking: 12,
      positioning: 13,
      anticipation: 14,
      composure: 14,
      concentration: 13,
      crossing: 11,
      dribbling: 13,
      technique: 14,
      vision: 15,
      strength: 12,
      agility: 13,
      balance: 13,
      naturalFitness: 14,
      heading: 10,
      teamwork: 14,
      leadership: 12,
      reflexes: 5,
      handling: 5,
      aerialReach: 5,
      commandOfArea: 5,
      oneOnOnes: 5,
    },
  };
}

function makeTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string; primaryPosition: string },
): RecruitmentTarget {
  return {
    age: 23,
    nationality: 'England',
    currentClub: 'Bristol Rovers',
    currentWagePw: 1200,
    transferValue: 250_000,
    demandedWageEur: 1200,
    contractExpiryMonths: 18,
    isFreeAgent: false,
    personality: 'Resolute',
    secondaryPositions: [],
    attributes: {
      passing: 15,
      vision: 15,
      firstTouch: 14,
      decisions: 14,
      stamina: 14,
      tackling: 13,
    },
    ...overrides,
  };
}

function makeAdviceItem(
  target: RecruitmentTarget,
  overrides: Partial<ShortlistTargetAdvice> = {},
): ShortlistTargetAdvice {
  return {
    target,
    syntheticPlayer: makeSyntheticPlayer(String(target.uid), target.name, target.primaryPosition),
    bucketCode: 'CM',
    exactSlot: 'MC',
    tier: 'direct_xi_upgrade',
    tierLabel: 'Direct XI Upgrade',
    badgeTone: 'emerald',
    priorityScore: 88,
    isActionable: true,
    bestIpRole: 'Deep-Lying Playmaker',
    bestOopRole: 'Pressing Midfielder',
    ipRoleFitPct: 84,
    oopRoleFitPct: 79,
    dnaFitPct: 82,
    archetypeName: 'Tempo Controller',
    archetypeScore: 83,
    targetIncumbent: null,
    incumbentRoleLabel: 'First-Team Starter',
    comparison: null,
    footballDelta: 4.5,
    budget: {
      passesBudgetGate: true,
      dealRoute: 'cash_fee',
      estimatedFee: 250_000,
      feeLabel: '£250K',
      expectedWagePw: 1200,
      netWeeklyWageDelta: -150,
      budgetSummary: 'Fits within transfer and wage budgets',
      whenViableNote: null,
    },
    character: {
      modifier: 3,
      personalityLabel: 'Resolute',
      positiveSignals: ['Resolute'],
      riskSignals: [],
      traitNotes: [],
      hasSeriousRedFlag: false,
    },
    matchedNeed: null,
    headline: 'Immediate upgrade in central midfield',
    howFitsNow: 'Steps straight into the starting XI as a progressive passer.',
    howFitsFuture: 'Prime years ahead with resale upside.',
    whyUpgradeOrHold: 'Stronger passing and composure than current starter.',
    dealStructureAdvice: 'Cash fee within remaining budget.',
    ...overrides,
  };
}

function makeShortlistAudit(items: ShortlistTargetAdvice[]): ShortlistAuditSummary {
  const byBucketCode: ShortlistAuditSummary['byBucketCode'] = {
    GK: [],
    RB: [],
    CB: [],
    LB: [],
    DM: [],
    CM: [],
    AM: [],
    W: [],
    ST: [],
  };
  for (const item of items) {
    byBucketCode[item.bucketCode].push(item);
  }
  return {
    items,
    directUpgrades: items.filter((i) => i.tier === 'direct_xi_upgrade'),
    gapFillersNow: items.filter((i) => i.tier === 'fills_gap_now'),
    cheaperBackups: items.filter((i) => i.tier === 'cheaper_squad_upgrade'),
    futureSuccessors: items.filter((i) => i.tier === 'future_succession'),
    budgetBlocked: items.filter((i) => i.tier === 'monitor_budget_blocked'),
    belowLevel: items.filter((i) => i.tier === 'below_squad_level'),
    actionableCount: items.filter((i) => i.isActionable).length,
    bySquadPlayerId: {},
    byBucketCode,
    loanViableTargets: items.filter((i) => i.budget.dealRoute === 'loan_option'),
  };
}

/**
 * Walks HTML tags in document order and returns any interactive elements that
 * appear nested inside another interactive ancestor (<button>, <a>, or
 * role="button").
 */
function findNestedInteractiveElements(html: string): string[] {
  const violations: string[] = [];
  const stack: Array<{ tag: string; interactive: boolean }> = [];
  const voidTags = new Set([
    'area',
    'base',
    'br',
    'col',
    'embed',
    'hr',
    'img',
    'input',
    'link',
    'meta',
    'param',
    'source',
    'track',
    'wbr',
  ]);
  const tagRegex = /<\/?([a-zA-Z0-9-]+)([^>]*)>/g;

  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(html)) !== null) {
    const full = match[0];
    const tag = match[1].toLowerCase();
    const attrs = match[2] ?? '';
    const isClosing = full.startsWith('</');
    const isSelfClosing = full.endsWith('/>') || voidTags.has(tag);

    if (isClosing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          stack.splice(i);
          break;
        }
      }
      continue;
    }

    const isInteractive =
      tag === 'button' ||
      tag === 'select' ||
      tag === 'textarea' ||
      (tag === 'input' && !/\btype="hidden"/i.test(attrs)) ||
      (tag === 'a' && /\bhref=/i.test(attrs)) ||
      /\brole="button"/i.test(attrs);

    const interactiveAncestor = stack.find((entry) => entry.interactive);
    if (isInteractive && interactiveAncestor) {
      violations.push(`<${tag}> nested inside <${interactiveAncestor.tag}>`);
    }

    if (!isSelfClosing) {
      stack.push({ tag, interactive: isInteractive });
    }
  }

  return violations;
}

test('ShortlistView renders primary and near-miss cards as semantic articles with zero nested interactive elements', () => {
  const primaryTarget = makeTarget({
    uid: 1001,
    name: 'Callum Vance',
    primaryPosition: 'MC',
    currentClub: 'Exeter City',
  });
  const nearMissTarget = makeTarget({
    uid: 1002,
    name: 'Tomasz Zielinski',
    primaryPosition: 'DM',
    currentClub: 'Lech Poznan',
  });

  const primaryItem = makeAdviceItem(primaryTarget, {
    bucketCode: 'CM',
    exactSlot: 'MC',
    tier: 'direct_xi_upgrade',
  });
  const nearMissItem = makeAdviceItem(nearMissTarget, {
    bucketCode: 'DM',
    exactSlot: 'DM',
    tier: 'direct_xi_upgrade',
  });

  const html = renderToStaticMarkup(
    React.createElement(ShortlistView, {
      shortlistAudit: makeShortlistAudit([primaryItem, nearMissItem]),
      trackedTargets: [],
      drilldown: {
        tier: 'direct_xi_upgrade',
        position: 'CM',
        requestId: 1,
      },
      onLogAgentQuote: () => {},
      onAskAnalyst: () => {},
      handleAskAnalystCompareShortlist: () => {},
      handleOpenTargetCard: () => {},
      setCompareTarget: () => {},
      handleToggleTrack: () => {},
      handleToggleCompareTray: () => {},
      compareTrayTargets: [],
    }),
  );

  // Zero role="button" containers and zero nested interactive controls anywhere
  assert.equal(html.includes('role="button"'), false, 'Should not use div role="button" wrappers');
  assert.deepEqual(
    findNestedInteractiveElements(html),
    [],
    'Rendered shortlist view must not contain nested interactive elements',
  );

  // Both primary card and near-miss card render as <article class="relative ...">
  const articles = [...html.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/g)].map((m) => m[0]);
  assert.equal(
    articles.length,
    2,
    'Expected 1 primary shortlist <article> and 1 near-miss <article>',
  );

  const [primaryArticle, nearMissArticle] = articles;
  assert.match(primaryArticle, /^<article\s+class="relative\b/);
  assert.match(nearMissArticle, /^<article\s+class="relative\b/);

  // Primary card: native stretched button inside <h3> with focus-visible ring
  assert.match(
    primaryArticle,
    /<h3\b[^>]*><button\s+type="button"[^>]*focus-visible:ring-2[^>]*after:content-\[(?:&#x27;&#x27;|'')\][^>]*after:absolute[^>]*after:inset-0[^>]*>Callum Vance<\/button><\/h3>/,
  );

  // Primary card: actions bar has relative z-10, balanced 2x2/4-col grid, and all four action buttons preserved
  assert.match(primaryArticle, /class="relative z-10 grid grid-cols-2 sm:grid-cols-4\b/);
  assert.match(primaryArticle, />\+ Tray<\/button>/);
  assert.match(primaryArticle, />Compare<\/span><\/button>/);
  assert.match(
    primaryArticle,
    /aria-label="Log agent quote for Callum Vance"[^>]*>[\s\S]*?>Quote<\/span><\/button>/,
  );
  assert.match(primaryArticle, />★ Pin<\/button>/);

  // Near-miss card: native stretched button for player name with focus-visible ring
  assert.match(
    nearMissArticle,
    /<button\s+type="button"[^>]*focus-visible:ring-2[^>]*after:content-\[(?:&#x27;&#x27;|'')\][^>]*after:absolute[^>]*after:inset-0[^>]*>Tomasz Zielinski<\/button>/,
  );

  // Near-miss card: actions bar has relative z-10, wraps on narrow viewports, and preserves both action buttons
  assert.match(
    nearMissArticle,
    /class="relative z-10 flex flex-wrap items-center gap-1\.5 min-w-0 desktop-shell:shrink-0"/,
  );
  assert.match(nearMissArticle, />VS Starter<\/span><\/button>/);
  assert.match(nearMissArticle, />All Pos<\/button>/);
});

test('ShortlistView reflects pinned and compare-tray button states on semantic primary cards', () => {
  const target = makeTarget({
    uid: 2001,
    name: 'Milo Navarro',
    primaryPosition: 'ST',
    currentClub: 'Wigan Athletic',
  });
  const item = makeAdviceItem(target, {
    bucketCode: 'ST',
    exactSlot: 'STC',
    tier: 'fills_gap_now',
    tierLabel: 'Fills Gap Now',
    badgeTone: 'sky',
  });

  const html = renderToStaticMarkup(
    React.createElement(ShortlistView, {
      shortlistAudit: makeShortlistAudit([item]),
      trackedTargets: [target],
      onLogAgentQuote: () => {},
      handleAskAnalystCompareShortlist: () => {},
      handleOpenTargetCard: () => {},
      setCompareTarget: () => {},
      handleToggleTrack: () => {},
      handleToggleCompareTray: () => {},
      compareTrayTargets: [target],
    }),
  );

  assert.deepEqual(findNestedInteractiveElements(html), []);
  assert.match(html, />In Tray<\/button>/);
  assert.match(html, /★ Pinned<\/button>/);
});

test('ShortlistSwitcherStrip renders in-game and custom shortlists with zero nested interactive elements (R222)', () => {
  const html = renderToStaticMarkup(
    React.createElement(ShortlistSwitcherStrip, {
      inGameCount: 5,
      shortlists: [
        {
          id: 'sl-1',
          name: 'Winter Targets',
          description: 'Priority CMs',
          playerIds: ['1001', '1002'],
          createdAt: '2026-04-01T00:00:00.000Z',
        },
      ],
      activeListId: IN_GAME_SHORTLIST_ID,
      onSelectList: () => {},
      onCreateShortlist: () => {},
      onDeleteShortlist: () => {},
    }),
  );

  assert.deepEqual(findNestedInteractiveElements(html), []);
  assert.match(html, /In-Game Shortlist \(5\)/);
  assert.match(html, /Winter Targets/);
  assert.match(html, /aria-label="Delete Winter Targets"/);
  assert.match(html, /New List/);
});

test('ShortlistView renders Export CSV button and selection checkboxes without nested interactive elements (R222)', () => {
  const target = makeTarget({
    uid: 3001,
    name: 'Lukas Lindner',
    primaryPosition: 'MC',
    currentClub: 'Sturm Graz',
  });
  const item = makeAdviceItem(target);

  const html = renderToStaticMarkup(
    React.createElement(ShortlistView, {
      shortlistAudit: makeShortlistAudit([item]),
      trackedTargets: [],
      shortlists: [
        {
          id: 'sl-1',
          name: 'Summer CMs',
          description: '',
          playerIds: ['3001'],
          createdAt: '2026-04-01T00:00:00.000Z',
        },
      ],
      onCreateShortlist: () => {},
      onDeleteShortlist: () => {},
      onLogAgentQuote: () => {},
      handleAskAnalystCompareShortlist: () => {},
      handleOpenTargetCard: () => {},
      setCompareTarget: () => {},
      handleToggleTrack: () => {},
      handleToggleCompareTray: () => {},
      compareTrayTargets: [],
    }),
  );

  assert.deepEqual(findNestedInteractiveElements(html), []);
  assert.match(html, /Export CSV/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /aria-label="Select Lukas Lindner"/);
  assert.match(html, /Summer CMs/);
});

test('BulkSelectionBar coordinates non-overlapping offset with SelectionCompareDock (R222)', () => {
  const standalone = getBulkSelectionBarOffset(false);
  const stacked = getBulkSelectionBarOffset(true);
  assert.equal(standalone.dockStacked, false);
  assert.equal(stacked.dockStacked, true);
  assert.notEqual(standalone.containerPositionClass, stacked.containerPositionClass);
  assert.match(stacked.containerPositionClass, /--bottom-overlay-compare-height/);
  assert.match(stacked.containerPositionClass, /desktop-shell:bottom-/);
  assert.doesNotMatch(stacked.containerPositionClass, /\bmd:bottom-/);
  assert.match(standalone.containerPositionClass, /desktop-shell:bottom-4/);
  assert.doesNotMatch(standalone.containerPositionClass, /\bmd:bottom-/);

  const hiddenHtml = renderToStaticMarkup(
    React.createElement(BulkSelectionBar, {
      selectedCount: 0,
      onClear: () => {},
    }),
  );
  assert.equal(hiddenHtml, '');

  const stackedHtml = renderToStaticMarkup(
    React.createElement(BulkSelectionBar, {
      selectedCount: 3,
      onClear: () => {},
      onAddToShortlist: () => {},
      onBulkPin: () => {},
      onBulkAddToCompare: () => {},
      onExportSelectedCsv: () => {},
      hasCompareDock: true,
    }),
  );
  assert.deepEqual(findNestedInteractiveElements(stackedHtml), []);
  assert.match(stackedHtml, /data-stacked="true"/);
  assert.match(stackedHtml, /3 selected/);
  assert.match(stackedHtml, /aria-haspopup="dialog"/);
  assert.match(stackedHtml, /aria-expanded="false"/);
  assert.doesNotMatch(stackedHtml, /aria-controls=/);
  assert.match(stackedHtml, /Export Selected CSV/);
  assert.match(stackedHtml, /\+ Compare/);
});

test('planBulkAddToCompare deduplicates uid === 0 targets and enforces 3-slot compare tray cap (R222)', () => {
  const zeroA = makeTarget({ uid: 0, name: 'Trialist A', primaryPosition: 'CM' });
  const zeroB = makeTarget({ uid: 0, name: 'Trialist B', primaryPosition: 'ST' });
  const p1 = makeTarget({ uid: 101, name: 'Player One', primaryPosition: 'CM' });
  const p2 = makeTarget({ uid: 102, name: 'Player Two', primaryPosition: 'DM' });
  const p3 = makeTarget({ uid: 103, name: 'Player Three', primaryPosition: 'CB' });

  // Empty selection produces no additions and no skips
  assert.deepEqual(planBulkAddToCompare([], []), { toAdd: [], skipped: 0 });

  // Multiple selected targets sharing uid === 0 only schedule the first so the loop never toggles it off
  const zeroPlan = planBulkAddToCompare([zeroA, zeroB, p1], []);
  assert.deepEqual(
    zeroPlan.toAdd.map((t) => t.name),
    ['Trialist A', 'Player One'],
  );
  assert.equal(zeroPlan.skipped, 0);

  // Respects existing compare tray entries and 3-player maximum
  const cappedPlan = planBulkAddToCompare([p1, p2, p3], [p1, zeroA]);
  assert.deepEqual(
    cappedPlan.toAdd.map((t) => t.uid),
    [102],
  );
  assert.equal(cappedPlan.skipped, 1);
});

test('SquadDataTable pins checkbox column at left-0 and offsets player column to left-11 when selection is enabled (R222)', () => {
  const player = makeSyntheticPlayer('p-1', 'Callum Vance', 'MC');
  const [row] = buildEnrichedSquadRows([player]);

  const withSelectionHtml = renderToStaticMarkup(
    React.createElement(
      CompareTrayProvider,
      null,
      React.createElement(SquadDataTable, {
        activePreset: SQUAD_VIEW_PRESETS[0],
        activeColumns: ['pos', 'age'],
        sortBy: 'name',
        sortDir: 'asc',
        handleHeaderSortClick: () => {},
        visibleRows: [row],
        selectedIds: new Set(['p-1']),
        onToggleSelect: () => {},
        onToggleSelectAll: () => {},
        allSelected: true,
        someSelected: true,
      }),
    ),
  );

  // Select header & cell are pinned at left-0; Player header & cell are offset to left-11
  assert.match(
    withSelectionHtml,
    /<th[^>]*sticky top-0 left-0 z-30[^>]*>[\s\S]*?Select all visible squad players/,
  );
  assert.match(
    withSelectionHtml,
    /<th[^>]*sticky top-0 left-11 z-30[^>]*>[\s\S]*?<span>Player<\/span>/,
  );
  assert.match(
    withSelectionHtml,
    /<td[^>]*sticky left-0 z-10[^>]*bg-slate-900[^>]*>[\s\S]*?Select Callum Vance/,
  );
  assert.match(
    withSelectionHtml,
    /<th[^>]*scope="row"[^>]*sticky left-11 z-10[^>]*>[\s\S]*?Callum Vance/,
  );

  const withoutSelectionHtml = renderToStaticMarkup(
    React.createElement(
      CompareTrayProvider,
      null,
      React.createElement(SquadDataTable, {
        activePreset: SQUAD_VIEW_PRESETS[0],
        activeColumns: ['pos', 'age'],
        sortBy: 'name',
        sortDir: 'asc',
        handleHeaderSortClick: () => {},
        visibleRows: [row],
      }),
    ),
  );

  // Without selection enabled, Player column stays pinned at left-0
  assert.match(
    withoutSelectionHtml,
    /<th[^>]*sticky top-0 left-0 z-30[^>]*>[\s\S]*?<span>Player<\/span>/,
  );
  assert.match(
    withoutSelectionHtml,
    /<th[^>]*scope="row"[^>]*sticky left-0 z-10[^>]*>[\s\S]*?Callum Vance/,
  );
  assert.equal(withoutSelectionHtml.includes('left-11'), false);
});

test('R250: MobilePlayerCard renders sibling 44x44px selection checkbox without nested interactive elements and omits it when unselected', async () => {
  const { MobilePlayerCard } = await import('../mobile/MobilePlayerCard.tsx');
  const player = makeSyntheticPlayer('p-2', 'Bram Vermeulen', 'GK');

  const withCheckboxHtml = renderToStaticMarkup(
    React.createElement(MobilePlayerCard, {
      player,
      verdictLabel: 'Core Starter',
      verdictTone: 'emerald',
      onSelect: () => {},
      selected: true,
      onToggleSelect: () => {},
    }),
  );
  assert.deepEqual(findNestedInteractiveElements(withCheckboxHtml), []);
  assert.match(withCheckboxHtml, /aria-label="Select Bram Vermeulen"/);
  assert.match(withCheckboxHtml, /min-h-\[44px\] min-w-\[44px\]/);
  assert.match(withCheckboxHtml, /border-emerald-500\/70/);

  const withoutCheckboxHtml = renderToStaticMarkup(
    React.createElement(MobilePlayerCard, {
      player,
      verdictLabel: 'Core Starter',
      verdictTone: 'emerald',
      onSelect: () => {},
    }),
  );
  assert.doesNotMatch(withoutCheckboxHtml, /type="checkbox"/);
});

test('R248: ShortlistView uses balanced 2x2 mobile / 4-col desktop action grid with 44px touch targets and gates desktop grids on mobile', () => {
  const target = makeTarget({ uid: 90248, name: 'Luka Novak', primaryPosition: 'CM' });
  const item = makeAdviceItem(target);
  const baseProps = {
    shortlistAudit: makeShortlistAudit([item]),
    clubName: 'FC Test',
    players: [],
    trackedTargets: [],
    compareTrayTargets: [],
    handleAskAnalystCompareShortlist: () => {},
    handleOpenTargetCard: () => {},
    setCompareTarget: () => {},
    handleToggleTrack: () => {},
    handleToggleCompareTray: () => {},
  };

  // With onLogAgentQuote: grid-cols-2 sm:grid-cols-4 and 44px mobile touch targets
  const withQuoteHtml = renderToStaticMarkup(
    React.createElement(ShortlistView, {
      ...baseProps,
      onLogAgentQuote: () => {},
    }),
  );
  assert.match(withQuoteHtml, /grid grid-cols-2 sm:grid-cols-4 gap-1\.5/);
  assert.match(withQuoteHtml, /min-h-\[44px\] desktop-shell:min-h-\[32px\][^>]*>\+ Tray<\/button>/);
  assert.match(
    withQuoteHtml,
    /aria-label="Log agent quote for Luka Novak"[^>]*>[\s\S]*?>Quote<\/span><\/button>/,
  );

  // Without onLogAgentQuote: grid-cols-2 sm:grid-cols-3
  const withoutQuoteHtml = renderToStaticMarkup(React.createElement(ShortlistView, baseProps));
  assert.match(withoutQuoteHtml, /grid grid-cols-2 sm:grid-cols-3 gap-1\.5/);

  // Source gates getPositionRelevantAttributes and desktop grids behind isMobileViewport
  const shortlistSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/recruitment/ShortlistView.tsx'),
    'utf8',
  );
  assert.match(shortlistSrc, /useIsMobileViewport\('compact'\)/);
  assert.match(
    shortlistSrc,
    /const relevantAttributes = isMobileViewport\s*\?\s*\[\]\s*:\s*getPositionRelevantAttributes\(target\)/,
  );
  assert.match(
    shortlistSrc,
    /\{isMobileViewport && \(\s*<div className="desktop-shell:hidden flex flex-wrap items-center/,
  );
  assert.match(
    shortlistSrc,
    /\{!isMobileViewport && \(\s*<>\s*<div className="hidden desktop-shell:grid desktop-shell:grid-cols-2/,
  );
});
