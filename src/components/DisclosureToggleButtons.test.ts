import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDomTestEnv } from '../testUtils/hookTestHarness.ts';
import { DisclosureButton } from './DisclosureButton.tsx';
import { FilterResultsStatus } from './ui/FilterResultsStatus.tsx';
import { IconButton } from './IconButton.tsx';
import { MentoringMarketFinder } from './MentoringMarketFinder.tsx';
import { ToggleButton } from './ToggleButton.tsx';
import { AppHeader } from './shell/AppHeader.tsx';
import { MatchLogCard } from './MatchLogCard.tsx';
import { CurrencyProvider } from '../context/CurrencyContext.tsx';
import { ShortlistFilterDrawer } from './recruitment/ShortlistFilterDrawer.tsx';
import { ShortlistView } from './recruitment/ShortlistView.tsx';
import { RecruitmentHeader } from './recruitment/RecruitmentHeader.tsx';
import { FilteredEmptyState } from './recruitment/FilteredEmptyState.tsx';
import { AgentQuoteEditorModal } from './recruitment/AgentQuoteEditorModal.tsx';
import { MentoringOptimizerCard } from './MentoringOptimizerCard.tsx';
import { SquadListToolbar } from './squad/SquadListToolbar.tsx';
import { SquadColumnsPicker } from './squad/SquadColumnsPicker.tsx';
import { MatchdayCompanionView } from './MatchdayCompanionView.tsx';
import { LastMatchTacticBlueprintCard } from './LastMatchTacticBlueprintCard.tsx';
import {
  InteractiveScatterExplorer,
  SquadDepthAndPlannerChart,
} from './charts/SquadScatterAndPlannerCharts.tsx';
import { MatchXgMomentumChart } from './charts/MatchXgMomentumChart.tsx';
import { KnowledgeBasePanel } from './KnowledgeBasePanel.tsx';
import { AttributesTab } from './player-detail/AttributesTab.tsx';
import { Fm27BinaryCalibrationLab } from './Fm27BinaryCalibrationLab.tsx';
import { HubFinancesPanel } from './analyst/HubFinancesPanel.tsx';
import { buildFinancesPanelFromSave } from '../utils/clubFinances.ts';
import { buildPostDealBudgetLedger } from '../utils/postDealBudgetLedger.ts';
import { EMPTY_SHORTLIST_NUMERIC_RANGES } from '../utils/shortlistFilterEngine.ts';
import { evaluateInGameShortlist } from '../utils/shortlistAdviceEngine.ts';
import { buildSquadTransferAudit } from '../utils/transferAudit.ts';
import { SQUAD_VIEW_PRESETS } from '../utils/squadViewHelpers.ts';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27.ts';
import type { DeepTacticRecord, RecruitmentTarget } from '../types/fmSave.ts';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator.ts';

function extractAttr(html: string, tag: string, attr: string): string | null {
  const match = html.match(new RegExp(`<${tag}[^>]*\\s${attr}="([^"]+)"`));
  return match ? match[1] : null;
}

function assertNoDanglingAriaControls(html: string, label: string): void {
  const controlsIds = [...html.matchAll(/\baria-controls="([^"]+)"/g)].map((m) => m[1]);
  for (const id of controlsIds) {
    assert.ok(
      html.includes(`id="${id}"`),
      `${label}: aria-controls="${id}" must resolve to a mounted element with id="${id}"`,
    );
  }
}

function assertNoRolelessLabeledDivs(html: string, label: string): void {
  const divTags = [...html.matchAll(/<div\b([^>]*)>/g)].map((m) => m[1]);
  for (const attrs of divTags) {
    if (/\baria-label="/.test(attrs)) {
      assert.ok(
        /\brole="[^"]+"/.test(attrs),
        `${label}: <div> with aria-label must declare an explicit semantic role (got <div${attrs}>)`,
      );
    }
  }
}

function extractButtonAccessibleName(attrs: string, innerHtml: string): string {
  const ariaLabelMatch = attrs.match(/\baria-label="([^"]+)"/);
  if (ariaLabelMatch) return ariaLabelMatch[1].trim();
  const visibleHtml = innerHtml.replace(
    /<([a-z0-9]+)\b[^>]*\baria-hidden="true"[^>]*>[\s\S]*?<\/\1>/gi,
    '',
  );
  return visibleHtml
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

test('DisclosureButton sets aria-expanded, conditional aria-controls (with alwaysMounted opt-in), and native button type', () => {
  const collapsedHtml = renderToStaticMarkup(
    React.createElement(
      DisclosureButton,
      {
        expanded: false,
        controlsId: 'panel-sync-status',
        className: 'min-h-[36px] px-3',
      },
      'Sync Status',
    ),
  );
  assert.equal(extractAttr(collapsedHtml, 'button', 'type'), 'button');
  assert.equal(extractAttr(collapsedHtml, 'button', 'aria-expanded'), 'false');
  assert.equal(extractAttr(collapsedHtml, 'button', 'aria-controls'), null);
  assert.equal(extractAttr(collapsedHtml, 'button', 'class'), 'min-h-[36px] px-3');

  const collapsedAlwaysMountedHtml = renderToStaticMarkup(
    React.createElement(
      DisclosureButton,
      {
        expanded: false,
        controlsId: 'panel-sync-status',
        alwaysMounted: true,
      },
      'Sync Status',
    ),
  );
  assert.equal(extractAttr(collapsedAlwaysMountedHtml, 'button', 'aria-expanded'), 'false');
  assert.equal(
    extractAttr(collapsedAlwaysMountedHtml, 'button', 'aria-controls'),
    'panel-sync-status',
  );
  assert.equal(extractAttr(collapsedAlwaysMountedHtml, 'button', 'class'), 'target-min');

  const withoutMinHeightHtml = renderToStaticMarkup(
    React.createElement(
      DisclosureButton,
      {
        expanded: false,
        className: 'px-2 text-xs',
      },
      'Details',
    ),
  );
  assert.equal(extractAttr(withoutMinHeightHtml, 'button', 'class'), 'target-min px-2 text-xs');

  const expandedWithControlsHtml = renderToStaticMarkup(
    React.createElement(
      DisclosureButton,
      {
        expanded: true,
        controlsId: 'panel-sync-status',
      },
      'Sync Status',
    ),
  );
  assert.equal(extractAttr(expandedWithControlsHtml, 'button', 'aria-expanded'), 'true');
  assert.equal(
    extractAttr(expandedWithControlsHtml, 'button', 'aria-controls'),
    'panel-sync-status',
  );

  const expandedNoControlsHtml = renderToStaticMarkup(
    React.createElement(
      DisclosureButton,
      {
        expanded: true,
      },
      'Details',
    ),
  );
  assert.equal(extractAttr(expandedNoControlsHtml, 'button', 'aria-expanded'), 'true');
  assert.equal(extractAttr(expandedNoControlsHtml, 'button', 'aria-controls'), null);
});

test('ToggleButton sets aria-pressed and native button type while preserving className', () => {
  const inactiveHtml = renderToStaticMarkup(
    React.createElement(
      ToggleButton,
      {
        pressed: false,
        className: 'rounded-lg px-2.5',
      },
      'All Players',
    ),
  );
  assert.equal(extractAttr(inactiveHtml, 'button', 'type'), 'button');
  assert.equal(extractAttr(inactiveHtml, 'button', 'aria-pressed'), 'false');
  assert.equal(extractAttr(inactiveHtml, 'button', 'class'), 'rounded-lg px-2.5');

  const activeHtml = renderToStaticMarkup(
    React.createElement(
      ToggleButton,
      {
        pressed: true,
      },
      'Net Risers',
    ),
  );
  assert.equal(extractAttr(activeHtml, 'button', 'type'), 'button');
  assert.equal(extractAttr(activeHtml, 'button', 'aria-pressed'), 'true');
});

test('AppHeader sets aria-current="page" only on the active desktop navigation button', () => {
  const noop = () => {};
  const emptyRef = { current: null };
  const html = renderToStaticMarkup(
    React.createElement(AppHeader, {
      clubName: 'RFC Liege',
      activeTab: 'tactics',
      mobileHomeOpen: false,
      hubPanel: 'analyst',
      squadCount: 25,
      matchCount: 12,
      staffCount: 8,
      hasData: true,
      isMenuOpen: false,
      backgroundSync: null,
      quickFmInputRef: emptyRef,
      backupInputRef: emptyRef,
      onSelectTab: noop,
      onOpenHome: noop,
      onOpenMobileSection: noop,
      onToggleMenu: noop,
      onQuickSync: noop,
      onQuickFmPicked: noop,
      onImportBackup: noop,
      onOpenSearch: noop,
      onOpenKnowledgeBase: noop,
      onOpenShare: noop,
      onExportBackup: noop,
      onResetMemory: noop,
    }),
  );

  const navMatch = html.match(/<nav[^>]*aria-label="Primary sections"[^>]*>([\s\S]*?)<\/nav>/);
  assert.ok(navMatch, 'Expected desktop Primary sections nav');

  const navButtons = [...navMatch[1].matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
  assert.equal(navButtons.length, 6);

  const currentButtons = navButtons.filter(([, attrs]) => /aria-current="page"/.test(attrs));
  assert.equal(currentButtons.length, 1);
  assert.equal(currentButtons[0][2].trim(), 'Tactics');

  const inactiveWithCurrent = navButtons.filter(
    ([, attrs, label]) => label.trim() !== 'Tactics' && /aria-current=/.test(attrs),
  );
  assert.equal(inactiveWithCurrent.length, 0);
});

test('Repeated MatchLogCard instances generate unique debrief panel IDs matching aria-controls', () => {
  const baseMatch: MatchLogEntry = {
    id: 'm-1',
    eventNumber: 1,
    date: '15/01/2027',
    competition: 'Challenger Pro League',
    opponent: 'Lommel SK',
    venue: 'H',
    result: 'W',
    score: '2-1',
    xGFor: 1.85,
    xGAgainst: 0.92,
    possession: 56,
    shotsFor: '14',
    shotsAgainst: '8',
    cccFor: 3,
    cccAgainst: 1,
    passCompletion: 84,
    goalTimeline: "12' Peeters, 67' Maes",
    potm: 'Jan Peeters',
    defensiveWatchpoints: '',
    tacticalAudit: '',
  };
  const debrief = {
    headlineVerdict: 'Controlled home win',
    xgAndExecutionAudit: '+0.93 xGD',
    primaryTacticalFlaws: [],
    subOptimalRoleCombinations: [],
    inGameAdjustmentRecommendations: ['Keep rest defence shape'],
    source: 'Tactical Playbook' as const,
  };

  const html = renderToStaticMarkup(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(MatchLogCard, {
        match: baseMatch,
        seasonLabel: '2026/27',
        compBucket: 'league',
        isDebriefOpen: true,
        onToggleDebrief: () => {},
        debrief,
        hasAiDebrief: false,
        isLoadingAi: false,
        onRequestAiDebrief: () => {},
      }),
      React.createElement(MatchLogCard, {
        match: { ...baseMatch, id: 'm-2', eventNumber: 2, opponent: 'Beveren' },
        seasonLabel: '2026/27',
        compBucket: 'league',
        isDebriefOpen: true,
        onToggleDebrief: () => {},
        debrief,
        hasAiDebrief: false,
        isLoadingAi: false,
        onRequestAiDebrief: () => {},
      }),
    ),
  );

  const controlsIds = [...html.matchAll(/aria-controls="([^"]+)"/g)].map((m) => m[1]);
  const expandedAttrs = [...html.matchAll(/aria-expanded="([^"]+)"/g)].map((m) => m[1]);
  const uniqueControlsIds = [...new Set(controlsIds)];

  assert.equal(
    uniqueControlsIds.length,
    2,
    'Two MatchLogCard instances must have distinct panel IDs',
  );
  assert.ok(expandedAttrs.length >= 4);
  assert.ok(expandedAttrs.every((val) => val === 'true'));

  for (const panelId of uniqueControlsIds) {
    assert.ok(
      html.includes(`id="${panelId}"`),
      `Expected rendered debrief panel with id="${panelId}"`,
    );
  }
});

test('DisclosureButton, ToggleButton, and IconButton forward object and callback refs to their native button elements', () => {
  const env = createDomTestEnv();
  const container = env.document.createElement('div');
  env.document.body.appendChild(container);
  let root: Root | null = null;

  const disclosureRef = React.createRef<HTMLButtonElement>();
  const toggleRef = React.createRef<HTMLButtonElement>();
  const iconRef = React.createRef<HTMLButtonElement>();
  let callbackButton: HTMLButtonElement | null = null;

  try {
    act(() => {
      root = createRoot(container);
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(
            DisclosureButton,
            {
              ref: disclosureRef,
              expanded: true,
              controlsId: 'panel-ref-test',
            },
            'Disclosure Ref',
          ),
          React.createElement(
            ToggleButton,
            {
              ref: toggleRef,
              pressed: true,
            },
            'Toggle Ref',
          ),
          React.createElement(
            IconButton,
            {
              ref: iconRef,
              'aria-label': 'Close panel',
            },
            '×',
          ),
          React.createElement(
            ToggleButton,
            {
              ref: (node: HTMLButtonElement | null) => {
                callbackButton = node;
              },
              pressed: false,
            },
            'Callback Ref',
          ),
        ),
      );
    });

    assert.ok(disclosureRef.current, 'Expected DisclosureButton ref to attach');
    assert.equal(disclosureRef.current.tagName, 'BUTTON');
    assert.equal(disclosureRef.current.getAttribute('type'), 'button');
    assert.equal(disclosureRef.current.getAttribute('aria-expanded'), 'true');
    assert.equal(disclosureRef.current.getAttribute('aria-controls'), 'panel-ref-test');

    assert.ok(toggleRef.current, 'Expected ToggleButton ref to attach');
    assert.equal(toggleRef.current.tagName, 'BUTTON');
    assert.equal(toggleRef.current.getAttribute('type'), 'button');
    assert.equal(toggleRef.current.getAttribute('aria-pressed'), 'true');

    assert.ok(iconRef.current, 'Expected IconButton ref to attach');
    assert.equal(iconRef.current.tagName, 'BUTTON');
    assert.equal(iconRef.current.getAttribute('type'), 'button');
    assert.equal(iconRef.current.getAttribute('aria-label'), 'Close panel');
    assert.ok(iconRef.current.className.includes('target-min'));

    assert.ok(callbackButton, 'Expected callback ref to attach');
    assert.equal((callbackButton as HTMLButtonElement).tagName, 'BUTTON');
    assert.equal((callbackButton as HTMLButtonElement).getAttribute('aria-pressed'), 'false');

    act(() => {
      root?.unmount();
    });
    root = null;

    assert.equal(disclosureRef.current, null);
    assert.equal(toggleRef.current, null);
    assert.equal(iconRef.current, null);
    assert.equal(callbackButton, null);
  } finally {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    container.remove();
    env.cleanup();
  }
});

test('R464 ARIA contract: ShortlistView omits aria-controls when collapsed and resolves shortlist-filter-drawer when expanded', () => {
  const samplePlayer: PlayerRecord = {
    id: 'p-1',
    uid: 101,
    number: 8,
    name: 'Declan Rice',
    age: 27,
    position: 'DM',
    ability: 4.5,
    potential: 4.5,
    wagePw: 200_000,
    expires: '30/06/2029',
    marketValue: 90_000_000,
    nation: 'England',
    personality: 'Model Professional',
    status: 'Starter',
    ipRole: 'Defensive Midfielder',
    oopRole: 'Defensive Midfielder',
    condition: 95,
    morale: 'Superb',
    apps: '28',
    minutes: 2400,
    goals: 5,
    xG: 3.4,
    xGPer90: 0.13,
    assists: 6,
    xA: 4.8,
    xAPer90: 0.18,
    drbPer90: 1.2,
    prPassesPer90: 6.1,
    hdrPct: 68,
    intPer90: 2.1,
    tckPct: 81,
    rating: 7.45,
    notes: '',
    attributes: {},
  };
  const target: RecruitmentTarget = {
    uid: 901,
    name: 'Lucas Bergvall',
    age: 20,
    nationality: 'Sweden',
    currentClub: 'Tottenham',
    primaryPosition: 'M (C)',
    preferredFoot: 'Right',
    isFreeAgent: false,
    contractExpiryMonths: 24,
    demandedWageEur: 35_000,
    attributes: { passing: 15, vision: 15 },
  };
  const audit = buildSquadTransferAudit([samplePlayer], '01/07/2026');
  const shortlistAudit = evaluateInGameShortlist({
    shortlistTargets: [target],
    squadPlayers: [samplePlayer],
    audit,
  });

  const renderShortlist = (initialFiltersOpen: boolean) =>
    renderToStaticMarkup(
      React.createElement(CurrencyProvider, {
        currencySymbol: '£',
        children: React.createElement(ShortlistView, {
          shortlistAudit,
          trackedTargets: [],
          initialFiltersOpen,
          handleAskAnalystCompareShortlist: () => {},
          handleOpenTargetCard: () => {},
          setCompareTarget: () => {},
          handleToggleTrack: () => {},
          handleToggleCompareTray: () => {},
          compareTrayTargets: [],
        }),
      }),
    );

  const collapsedHtml = renderShortlist(false);
  assertNoDanglingAriaControls(collapsedHtml, 'ShortlistView (collapsed)');
  assertNoRolelessLabeledDivs(collapsedHtml, 'ShortlistView (collapsed)');
  assert.equal(collapsedHtml.includes('aria-controls="shortlist-filter-drawer"'), false);

  const expandedHtml = renderShortlist(true);
  assertNoDanglingAriaControls(expandedHtml, 'ShortlistView (expanded)');
  assertNoRolelessLabeledDivs(expandedHtml, 'ShortlistView (expanded)');
  assert.ok(expandedHtml.includes('aria-controls="shortlist-filter-drawer"'));
  assert.ok(expandedHtml.includes('aria-haspopup="dialog"'));
  assert.ok(
    /<section\b[^>]*id="shortlist-filter-drawer"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="shortlist-filter-drawer-title"/.test(
      expandedHtml,
    ),
    'Expected desktop SSR <section id="shortlist-filter-drawer" role="dialog" aria-modal="true" aria-labelledby="shortlist-filter-drawer-title">',
  );
});

test('R464 ARIA contract: ShortlistFilterDrawer keeps stable ToggleButton label across pressed states and uses semantic section', () => {
  const noop = () => {};
  const renderDrawer = (hasReleaseClauseOnly: boolean) =>
    renderToStaticMarkup(
      React.createElement(CurrencyProvider, {
        currencySymbol: '£',
        children: React.createElement(ShortlistFilterDrawer, {
          filtersOpen: true,
          numericRanges: EMPTY_SHORTLIST_NUMERIC_RANGES,
          setNumericRanges: noop,
          preferredFoot: 'ALL',
          setPreferredFoot: noop,
          nationalityFilter: '',
          setNationalityFilter: noop,
          hasReleaseClauseOnly,
          setHasReleaseClauseOnly: noop,
          ipRoleFilter: '',
          setIpRoleFilter: noop,
          oopRoleFilter: '',
          setOopRoleFilter: noop,
          roleMatchMode: 'fit',
          setRoleMatchMode: noop,
          roleFitMinPct: 0,
          setRoleFitMinPct: noop,
          attributeRules: [],
          setAttributeRules: noop,
          presets: [],
          activePresetId: null,
          onApplyPreset: noop,
          onSavePreset: noop,
          onRenamePreset: noop,
          onDeletePreset: noop,
          hasAnyActiveFilter: hasReleaseClauseOnly,
          onResetFilters: noop,
        }),
      }),
    );

  const unpressedHtml = renderDrawer(false);
  const pressedHtml = renderDrawer(true);
  assertNoRolelessLabeledDivs(unpressedHtml, 'ShortlistFilterDrawer (unpressed)');
  assertNoRolelessLabeledDivs(pressedHtml, 'ShortlistFilterDrawer (pressed)');

  const findReleaseClauseButton = (html: string) => {
    const buttons = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
    return buttons.find(([, attrs, inner]) =>
      extractButtonAccessibleName(attrs, inner).includes('Has Release Clause'),
    );
  };

  const unpressedBtn = findReleaseClauseButton(unpressedHtml);
  const pressedBtn = findReleaseClauseButton(pressedHtml);
  assert.ok(unpressedBtn, 'Expected release clause ToggleButton when unpressed');
  assert.ok(pressedBtn, 'Expected release clause ToggleButton when pressed');
  assert.match(unpressedBtn[1], /aria-pressed="false"/);
  assert.match(pressedBtn[1], /aria-pressed="true"/);
  assert.equal(
    extractButtonAccessibleName(unpressedBtn[1], unpressedBtn[2]),
    extractButtonAccessibleName(pressedBtn[1], pressedBtn[2]),
    'ToggleButton accessible name must remain stable across pressed states',
  );
});

test('R464 ARIA contract: FilteredEmptyState uses role="group" on Active filters and action-swapping buttons omit aria-pressed', () => {
  const emptyStateHtml = renderToStaticMarkup(
    React.createElement(FilteredEmptyState, {
      title: 'No targets match',
      activeFilters: [{ label: 'Position: ST', tone: 'sky' }],
      onReset: () => {},
    }),
  );
  assertNoRolelessLabeledDivs(emptyStateHtml, 'FilteredEmptyState');
  assert.ok(
    /<div\b[^>]*role="group"[^>]*aria-label="Active filters"/.test(emptyStateHtml),
    'Expected role="group" on Active filters container',
  );

  const samplePlayer: PlayerRecord = {
    id: 'p-1',
    uid: 101,
    number: 8,
    name: 'Declan Rice',
    age: 27,
    position: 'DM',
    ability: 4.5,
    potential: 4.5,
    wagePw: 200_000,
    expires: '30/06/2029',
    marketValue: 90_000_000,
    nation: 'England',
    personality: 'Model Professional',
    status: 'Starter',
    ipRole: 'Defensive Midfielder',
    oopRole: 'Defensive Midfielder',
    condition: 95,
    morale: 'Superb',
    apps: '28',
    minutes: 2400,
    goals: 5,
    xG: 3.4,
    xGPer90: 0.13,
    assists: 6,
    xA: 4.8,
    xAPer90: 0.18,
    drbPer90: 1.2,
    prPassesPer90: 6.1,
    hdrPct: 68,
    intPer90: 2.1,
    tckPct: 81,
    rating: 7.45,
    notes: '',
    attributes: {},
  };

  const mentoringHtml = renderToStaticMarkup(
    React.createElement(MentoringOptimizerCard, {
      players: [samplePlayer],
      clubName: 'Arsenal',
    }),
  );
  const editButtons = [...mentoringHtml.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].filter(
    ([, attrs, inner]) => extractButtonAccessibleName(attrs, inner) === 'Edit groups',
  );
  assert.equal(editButtons.length, 1, 'Expected Edit groups button');
  assert.equal(
    /\baria-pressed=/.test(editButtons[0][1]),
    false,
    'Action-swapping Edit groups button must not set aria-pressed',
  );

  const quoteTarget: RecruitmentTarget = {
    uid: 901,
    name: 'Lucas Bergvall',
    age: 20,
    nationality: 'Sweden',
    currentClub: 'Tottenham',
    primaryPosition: 'M (C)',
    preferredFoot: 'Right',
    isFreeAgent: false,
    contractExpiryMonths: 24,
    demandedWageEur: 35_000,
    attributes: {},
  };
  const quoteModalHtml = renderToStaticMarkup(
    React.createElement(CurrencyProvider, {
      currencySymbol: '£',
      children: React.createElement(AgentQuoteEditorModal, {
        target: quoteTarget,
        existingQuote: null,
        onSave: () => {},
        onClose: () => {},
        onClear: () => {},
      }),
    }),
  );
  const dismissButtons = [
    ...quoteModalHtml.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g),
  ].filter(([, attrs, inner]) => extractButtonAccessibleName(attrs, inner) === 'Dismiss Target');
  assert.equal(dismissButtons.length, 1, 'Expected Dismiss Target button');
  assert.equal(
    /\baria-pressed=/.test(dismissButtons[0][1]),
    false,
    'Action-swapping Dismiss Target button must not set aria-pressed',
  );
});

function makeR530Player(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    uid: 101,
    number: 8,
    name: 'Declan Rice',
    age: 27,
    position: 'DM',
    ability: 4.5,
    potential: 4.5,
    wagePw: 200_000,
    expires: '30/06/2029',
    marketValue: 90_000_000,
    nation: 'England',
    personality: 'Model Professional',
    status: 'Starter',
    ipRole: 'Defensive Midfielder',
    oopRole: 'Defensive Midfielder',
    condition: 95,
    morale: 'Superb',
    apps: '28',
    minutes: 2400,
    goals: 5,
    xG: 3.4,
    xGPer90: 0.13,
    assists: 6,
    xA: 4.8,
    xAPer90: 0.18,
    drbPer90: 1.2,
    prPassesPer90: 6.1,
    hdrPct: 68,
    intPer90: 2.1,
    tckPct: 81,
    rating: 7.45,
    notes: '',
    attributes: {
      passing: 16,
      vision: 15,
      tackling: 17,
      pace: 14,
      stamina: 18,
      determination: 17,
    },
    ...overrides,
  };
}

function findButtonsByLabel(
  html: string,
  predicate: (name: string) => boolean,
): Array<{ attrs: string; inner: string; name: string }> {
  return [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
    .map(([, attrs, inner]) => ({
      attrs,
      inner,
      name: extractButtonAccessibleName(attrs, inner),
    }))
    .filter((b) => predicate(b.name));
}

test('R530: SquadListToolbar, SquadColumnsPicker, RecruitmentHeader, and ShortlistView expose aria-pressed and stable accessible names', () => {
  const player = makeR530Player();
  const youth = makeR530Player({
    id: 'p-2',
    uid: 102,
    name: 'Ethan Nwaneri',
    age: 18,
    status: 'Youth',
  });

  // 1. SquadListToolbar: display mode + squad unit toggles
  const toolbarHtml = renderToStaticMarkup(
    React.createElement(SquadListToolbar, {
      youthReservesCount: 1,
      firstTeamCount: 1,
      players: [player, youth],
      squadUnitFilter: 'FIRST_TEAM',
      setSquadUnitFilter: () => {},
      activePresetId: 'overview',
      setActivePresetId: () => {},
      search: '',
      setSearch: () => {},
      sortBy: 'position',
      sortDir: 'asc',
      setSortDir: () => {},
      handleSortSelect: () => {},
      filtersOpen: false,
      setFiltersOpen: () => {},
      columnsOpen: false,
      setColumnsOpen: () => {},
      activeSecondaryFilterCount: 0,
      hasCustomColumnsForPreset: false,
      displayMode: 'cards',
      setDisplayMode: () => {},
      setDisplayManuallySet: () => {},
    }),
  );
  const [cardsBtn] = findButtonsByLabel(toolbarHtml, (n) => n === 'Compact card view');
  const [tableBtn] = findButtonsByLabel(toolbarHtml, (n) => n === 'Table view');
  assert.ok(cardsBtn && tableBtn);
  assert.match(cardsBtn.attrs, /\baria-pressed="true"/);
  assert.match(tableBtn.attrs, /\baria-pressed="false"/);

  const [firstTeamUnit] = findButtonsByLabel(toolbarHtml, (n) => n.startsWith('First Team ('));
  const [youthUnit] = findButtonsByLabel(toolbarHtml, (n) => n.startsWith('Youth ('));
  const [allUnit] = findButtonsByLabel(toolbarHtml, (n) => n.startsWith('All ('));
  assert.ok(firstTeamUnit && youthUnit && allUnit);
  assert.match(firstTeamUnit.attrs, /\baria-pressed="true"/);
  assert.match(youthUnit.attrs, /\baria-pressed="false"/);
  assert.match(allUnit.attrs, /\baria-pressed="false"/);

  // 2. SquadColumnsPicker: aria-pressed + stable accessible name (aria-hidden prefix)
  const renderColumns = (activeColumns: Array<'age' | 'wage'>) =>
    renderToStaticMarkup(
      React.createElement(SquadColumnsPicker, {
        columnsOpen: true,
        activePreset: SQUAD_VIEW_PRESETS[0],
        hasCustomColumnsForPreset: true,
        handleResetPresetColumns: () => {},
        activeColumns,
        handleToggleColumn: () => {},
      }),
    );
  const colsCheckedHtml = renderColumns(['age']);
  const colsUncheckedHtml = renderColumns(['wage']);
  const [ageChecked] = findButtonsByLabel(colsCheckedHtml, (n) => n === 'Age');
  const [ageUnchecked] = findButtonsByLabel(colsUncheckedHtml, (n) => n === 'Age');
  assert.ok(ageChecked && ageUnchecked, 'Expected Age column ToggleButton in both states');
  assert.match(ageChecked.attrs, /\baria-pressed="true"/);
  assert.match(ageUnchecked.attrs, /\baria-pressed="false"/);
  assert.equal(ageChecked.name, ageUnchecked.name);
  assert.match(ageChecked.inner, /<span[^>]*aria-hidden="true"[^>]*>✓ <\/span>/);
  assert.match(ageUnchecked.inner, /<span[^>]*aria-hidden="true"[^>]*>\+ <\/span>/);

  // 3. RecruitmentHeader: First Team / All Squad scope toggles
  const audit = buildSquadTransferAudit([player, youth], '01/07/2026');
  const headerHtml = renderToStaticMarkup(
    React.createElement(CurrencyProvider, {
      currencySymbol: '£',
      children: React.createElement(RecruitmentHeader, {
        clubName: 'Arsenal',
        saveDate: '01/07/2026',
        youthReservesCount: 1,
        includeYouthInAudit: false,
        setIncludeYouthInAudit: () => {},
        firstTeamPlayers: [player],
        players: [player, youth],
        transferWindows: null,
        financialRunway: null,
        audit,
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
      }),
    }),
  );
  const [headerFirstTeam] = findButtonsByLabel(headerHtml, (n) => n.startsWith('First Team ('));
  const [headerAllSquad] = findButtonsByLabel(headerHtml, (n) => n.startsWith('All Squad ('));
  assert.ok(headerFirstTeam && headerAllSquad);
  assert.match(headerFirstTeam.attrs, /\baria-pressed="true"/);
  assert.match(headerAllSquad.attrs, /\baria-pressed="false"/);

  // 4. ShortlistView: compare tray + pin toggles keep constant accessible names across states
  const target: RecruitmentTarget = {
    uid: 901,
    name: 'Lucas Bergvall',
    age: 20,
    nationality: 'Sweden',
    currentClub: 'Tottenham',
    primaryPosition: 'M (C)',
    preferredFoot: 'Right',
    isFreeAgent: false,
    contractExpiryMonths: 24,
    demandedWageEur: 35_000,
    attributes: { passing: 15, vision: 15 },
  };
  const shortlistAudit = evaluateInGameShortlist({
    shortlistTargets: [target],
    squadPlayers: [player],
    audit,
  });
  const renderShortlistState = (active: boolean) =>
    renderToStaticMarkup(
      React.createElement(CurrencyProvider, {
        currencySymbol: '£',
        children: React.createElement(ShortlistView, {
          shortlistAudit,
          trackedTargets: active ? [target] : [],
          handleAskAnalystCompareShortlist: () => {},
          handleOpenTargetCard: () => {},
          setCompareTarget: () => {},
          handleToggleTrack: () => {},
          handleToggleCompareTray: () => {},
          compareTrayTargets: active ? [target] : [],
        }),
      }),
    );
  const shortlistOff = renderShortlistState(false);
  const shortlistOn = renderShortlistState(true);
  const [trayOff] = findButtonsByLabel(shortlistOff, (n) => n === 'Tray for Lucas Bergvall');
  const [trayOn] = findButtonsByLabel(shortlistOn, (n) => n === 'In Tray for Lucas Bergvall');
  const [pinOff] = findButtonsByLabel(shortlistOff, (n) => n === 'Pin Lucas Bergvall');
  const [pinOn] = findButtonsByLabel(shortlistOn, (n) => n === 'Pinned Lucas Bergvall');
  assert.ok(trayOff && trayOn && pinOff && pinOn);
  assert.match(trayOff.attrs, /\baria-pressed="false"/);
  assert.match(trayOn.attrs, /\baria-pressed="true"/);
  assert.match(pinOff.attrs, /\baria-pressed="false"/);
  assert.match(pinOn.attrs, /\baria-pressed="true"/);
});

test('R530: MatchdayCompanionView checklist exposes role="checkbox", aria-checked, and aria-hidden icons', () => {
  const player = makeR530Player();
  const renderChecklist = (checkedItems: Record<string, boolean>) =>
    renderToStaticMarkup(
      React.createElement(MatchdayCompanionView, {
        clubName: 'Arsenal',
        nextFixture: 'Liverpool (H)',
        activeShape: '4-3-3 DM Wide',
        slots: [],
        allPlayers: [player],
        checkedItems,
        onToggleCheckItem: () => {},
      }),
    );

  const uncheckedHtml = renderChecklist({});
  const uncheckedBoxes = [
    ...uncheckedHtml.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g),
  ].filter(([, attrs]) => /\brole="checkbox"/.test(attrs));
  assert.ok(uncheckedBoxes.length >= 1, 'Expected checklist checkbox buttons');
  for (const [, attrs, inner] of uncheckedBoxes) {
    assert.match(attrs, /\baria-checked="false"/);
    assert.match(inner, /<svg\b[^>]*aria-hidden="true"/);
  }

  const checkedHtml = renderChecklist({ kickoff: true, ht: true, w62: true, w75: true });
  const checkedBoxes = [...checkedHtml.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].filter(
    ([, attrs]) => /\brole="checkbox"/.test(attrs) && /\baria-checked="true"/.test(attrs),
  );
  assert.ok(checkedBoxes.length >= 1, 'Expected checked checklist checkbox buttons');
  for (const [, , inner] of checkedBoxes) {
    assert.match(inner, /<svg\b[^>]*aria-hidden="true"/);
  }
});

test('R530: Tactical, Chart, KnowledgeBase, AttributesTab, and CalibrationLab toggle groups expose aria-pressed', async () => {
  const player = makeR530Player();

  // 5. AttributesTab: mobile attribute group filter buttons
  const attrsHtml = renderToStaticMarkup(
    React.createElement(AttributesTab, {
      player,
      scoutBadges: [],
      traits: [],
      formTrend: null,
      isGoalkeeper: false,
      gkAttrs: [],
      technicalAttrs: [{ label: 'Passing', value: 16 }],
      mentalAttrs: [{ label: 'Vision', value: 15 }],
      physicalAttrs: [{ label: 'Pace', value: 14 }],
      highlightedKeys: { keySet: new Set<string>(), prefSet: new Set<string>() },
      scopedIpRoles: [],
      scopedOopRoles: [],
      effectiveIpRole: 'Defensive Midfielder',
      effectiveOopRole: 'Defensive Midfielder',
      naturalDefaults: { ipRole: 'Defensive Midfielder', oopRole: 'Defensive Midfielder' },
      mobileAttrGroup: 'mental',
      onMobileAttrGroupChange: () => {},
      onSelectIpRole: () => {},
      onSelectOopRole: () => {},
    }),
  );
  const [allAttrBtn] = findButtonsByLabel(attrsHtml, (n) => n === 'All');
  const [mentalAttrBtn] = findButtonsByLabel(attrsHtml, (n) => n === 'Mental');
  assert.ok(allAttrBtn && mentalAttrBtn);
  assert.match(allAttrBtn.attrs, /\baria-pressed="false"/);
  assert.match(mentalAttrBtn.attrs, /\baria-pressed="true"/);

  // 6. InteractiveScatterExplorer + SquadDepthAndPlannerChart
  const scatterHtml = renderToStaticMarkup(
    React.createElement(CurrencyProvider, {
      currencySymbol: '£',
      children: React.createElement(InteractiveScatterExplorer, {
        players: [player],
      }),
    }),
  );
  const [posAllBtn] = findButtonsByLabel(scatterHtml, (n) => n === 'ALL');
  const [posMidBtn] = findButtonsByLabel(scatterHtml, (n) => n === 'MID');
  assert.ok(posAllBtn && posMidBtn);
  assert.match(posAllBtn.attrs, /\baria-pressed="true"/);
  assert.match(posMidBtn.attrs, /\baria-pressed="false"/);

  const plannerHtml = renderToStaticMarkup(
    React.createElement(SquadDepthAndPlannerChart, {
      positionalNeeds: [],
      squadPlanner: [
        {
          slot: 0,
          seasonOffset: 0,
          playerNames: ['David Raya'],
          playerUids: [100],
        },
        {
          slot: 1,
          seasonOffset: 0,
          playerNames: ['Declan Rice'],
          playerUids: [101],
        },
        {
          slot: 1,
          seasonOffset: 1,
          playerNames: ['Declan Rice'],
          playerUids: [101],
        },
      ],
      lastMatchTactic: {
        tacticName: '4-3-3 Press',
        inPossessionFormation: '4-3-3 DM Wide',
        outOfPossessionFormation: '4-4-2 Mid Block',
        styleName: 'Gegenpress',
        teamInstructions: { inPossession: [], inTransition: [], outOfPossession: [] },
        starters: [{ slotIndex: 0, position: 'GK', playerUid: 100, playerName: 'David Raya' }],
      } as unknown as React.ComponentProps<typeof SquadDepthAndPlannerChart>['lastMatchTactic'],
    }),
  );
  const [activeXiBtn] = findButtonsByLabel(plannerHtml, (n) => n.startsWith('Active XI ('));
  const [allPosBtn] = findButtonsByLabel(plannerHtml, (n) => n.startsWith('All Positions ('));
  assert.ok(activeXiBtn && allPosBtn);
  assert.match(activeXiBtn.attrs, /\baria-pressed="true"/);
  assert.match(allPosBtn.attrs, /\baria-pressed="false"/);

  // 7. MatchXgMomentumChart: season + competition scope toggles
  const baseMatch: MatchLogEntry = {
    id: 'm-1',
    eventNumber: 1,
    date: '15/09/2025',
    competition: 'Premier League',
    opponent: 'Chelsea',
    venue: 'H',
    result: 'W',
    score: '2-1',
    xGFor: 1.9,
    xGAgainst: 0.8,
    possession: 58,
    shotsFor: '15',
    shotsAgainst: '7',
    cccFor: 3,
    cccAgainst: 1,
    passCompletion: 86,
    goalTimeline: "15' Rice",
    potm: 'Declan Rice',
    defensiveWatchpoints: '',
    tacticalAudit: '',
  };
  const xgHtml = renderToStaticMarkup(
    React.createElement(MatchXgMomentumChart, {
      matches: [
        baseMatch,
        { ...baseMatch, id: 'm-2', eventNumber: 2, date: '15/09/2026', competition: 'FA Cup' },
      ],
    }),
  );
  const [allSeasonsBtn] = findButtonsByLabel(xgHtml, (n) => n === 'All Seasons');
  const [competitiveBtn] = findButtonsByLabel(xgHtml, (n) => n.startsWith('Competitive ('));
  const [allScopeBtn] = findButtonsByLabel(xgHtml, (n) => /^All \(\d+\)$/.test(n));
  assert.ok(allSeasonsBtn && competitiveBtn && allScopeBtn);
  assert.match(allSeasonsBtn.attrs, /\baria-pressed="(?:true|false)"/);
  assert.match(competitiveBtn.attrs, /\baria-pressed="true"/);
  assert.match(allScopeBtn.attrs, /\baria-pressed="false"/);

  // 8. LastMatchTacticBlueprintCard: tactic slots + IP/OOP phase + starter cards
  const deepTactics: DeepTacticRecord[] = [
    {
      index: 0,
      name: '4-3-3 Press',
      mentality: 'Positive',
      inPossessionFormation: '4-3-3 DM Wide',
      outOfPossessionFormation: '4-4-2',
      styleName: 'Gegenpress',
      teamInstructions: { inPossession: [], inTransition: [], outOfPossession: [] },
      slots: [
        {
          slotIndex: 0,
          position: 'DM',
          playerUid: 101,
          playerName: 'Declan Rice',
          inPossessionRole: 'Defensive Midfielder',
          outOfPossessionRole: 'Defensive Midfielder',
        },
      ],
    },
    {
      index: 1,
      name: '3-2-5 Control',
      mentality: 'Positive',
      inPossessionFormation: '3-2-5',
      outOfPossessionFormation: '4-4-2',
      styleName: 'Control Possession',
      teamInstructions: { inPossession: [], inTransition: [], outOfPossession: [] },
      slots: [],
    },
  ];
  const tacticHtml = renderToStaticMarkup(
    React.createElement(LastMatchTacticBlueprintCard, {
      players: [player],
      decodedPayload: {
        clubName: 'Arsenal',
        tactics: deepTactics,
      } as unknown as DecodedFmSavePayload,
    }),
  );
  const [slot1Btn] = findButtonsByLabel(tacticHtml, (n) => n === 'Slot 1');
  const [slot2Btn] = findButtonsByLabel(tacticHtml, (n) => n === 'Slot 2');
  const [ipPhaseBtn] = findButtonsByLabel(tacticHtml, (n) => n.startsWith('IP Roles ('));
  const [oopPhaseBtn] = findButtonsByLabel(tacticHtml, (n) => n.startsWith('OOP Roles ('));
  const [starterBtn] = findButtonsByLabel(tacticHtml, (n) => n.includes('Declan Rice'));
  assert.ok(slot1Btn && slot2Btn && ipPhaseBtn && oopPhaseBtn && starterBtn);
  assert.match(slot1Btn.attrs, /\baria-pressed="true"/);
  assert.match(slot2Btn.attrs, /\baria-pressed="false"/);
  assert.match(ipPhaseBtn.attrs, /\baria-pressed="true"/);
  assert.match(oopPhaseBtn.attrs, /\baria-pressed="false"/);
  assert.match(starterBtn.attrs, /\baria-pressed="false"/);

  // 9. KnowledgeBasePanel: role catalog phase & position group filters
  const kbEnv = createDomTestEnv();
  const kbContainer = kbEnv.document.createElement('div');
  kbEnv.document.body.appendChild(kbContainer);
  let kbRoot: Root | null = null;
  try {
    act(() => {
      kbRoot = createRoot(kbContainer);
      kbRoot.render(
        React.createElement(KnowledgeBasePanel, {
          isOpen: true,
          onClose: () => {},
          players: [player],
        }),
      );
    });
    const rolesTabBtn = Array.from(kbContainer.querySelectorAll('button[role="tab"]')).find((btn) =>
      btn.textContent?.includes('Roles'),
    ) as HTMLButtonElement | undefined;
    assert.ok(rolesTabBtn, 'Expected Role Catalog tab button in KnowledgeBasePanel');
    await act(async () => {
      rolesTabBtn.click();
      await Promise.resolve();
    });
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const hasPhaseBtn = Array.from(kbContainer.querySelectorAll('button')).some((b) =>
        /^All \(\d+\)$/.test((b.textContent ?? '').trim()),
      );
      if (hasPhaseBtn) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    const kbButtons = Array.from(kbContainer.querySelectorAll('button'));
    const kbAllPhase = kbButtons.find((b) => /^All \(\d+\)$/.test((b.textContent ?? '').trim()));
    const kbIpPhase = kbButtons.find((b) =>
      (b.textContent ?? '').trim().startsWith('In-Possession ('),
    );
    const kbAllPos = kbButtons.find((b) => (b.textContent ?? '').trim() === 'All');
    const kbGkPos = kbButtons.find((b) => (b.textContent ?? '').trim() === 'Goalkeeper');
    assert.ok(kbAllPhase && kbIpPhase && kbAllPos && kbGkPos);
    assert.equal(kbAllPhase.getAttribute('aria-pressed'), 'true');
    assert.equal(kbIpPhase.getAttribute('aria-pressed'), 'false');
    assert.equal(kbAllPos.getAttribute('aria-pressed'), 'true');
    assert.equal(kbGkPos.getAttribute('aria-pressed'), 'false');
  } finally {
    if (kbRoot) {
      act(() => {
        kbRoot?.unmount();
      });
    }
    kbContainer.remove();
    kbEnv.cleanup();
  }

  // 10. Fm27BinaryCalibrationLab: tactic slots, TI byte selector, IP/OOP Units
  const calHtml = renderToStaticMarkup(
    React.createElement(Fm27BinaryCalibrationLab, {
      isOpen: true,
      initialTab: 'instructions',
      decodedPayload: {
        clubName: 'Arsenal',
        meta: { build: '27.2.1' },
        tactics: [
          {
            ...deepTactics[0],
            teamInstructions: {
              ...deepTactics[0].teamInstructions,
              rawTeamInstructionBytes: [0, 1, 2, 0],
            },
          },
          deepTactics[1],
        ],
      } as unknown as DecodedFmSavePayload,
      onClose: () => {},
      onDictionaryChanged: () => {},
    }),
  );
  const [calSlot1] = findButtonsByLabel(calHtml, (n) => n.startsWith('Slot 1:'));
  const [calSlot2] = findButtonsByLabel(calHtml, (n) => n.startsWith('Slot 2:'));
  const [tiByte0] = findButtonsByLabel(calHtml, (n) => n.includes('TI[00]'));
  const [ipUnitsBtn] = findButtonsByLabel(calHtml, (n) => n === 'IP Units');
  const [oopUnitsBtn] = findButtonsByLabel(calHtml, (n) => n === 'OOP Units');
  assert.ok(calSlot1 && calSlot2 && tiByte0 && ipUnitsBtn && oopUnitsBtn);
  assert.match(calSlot1.attrs, /\baria-pressed="true"/);
  assert.match(calSlot2.attrs, /\baria-pressed="false"/);
  assert.match(tiByte0.attrs, /\baria-pressed="false"/);
  assert.match(ipUnitsBtn.attrs, /\baria-pressed="true"/);
  assert.match(oopUnitsBtn.attrs, /\baria-pressed="false"/);
});

test('R530 static guard: migrated views use ToggleButton and no new raw stateless toggle buttons appear in src/components', () => {
  const migratedToggleButtonFiles = [
    'src/components/squad/SquadListToolbar.tsx',
    'src/components/squad/SquadColumnsPicker.tsx',
    'src/components/squad/SquadFilterDrawer.tsx',
    'src/components/squad/SquadTrainingView.tsx',
    'src/components/LastMatchTacticBlueprintCard.tsx',
    'src/components/charts/SquadScatterAndPlannerCharts.tsx',
    'src/components/charts/MatchXgMomentumChart.tsx',
    'src/components/recruitment/ContractHorizonView.tsx',
    'src/components/recruitment/RecruitmentHeader.tsx',
    'src/components/recruitment/ShortlistView.tsx',
    'src/components/knowledge-base/KnowledgeBaseRolesTab.tsx',
    'src/components/SaveSnapshotDiffPanel.tsx',
    'src/components/player-detail/AttributesTab.tsx',
    'src/components/Fm27BinaryCalibrationLab.tsx',
  ];

  for (const rel of migratedToggleButtonFiles) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.match(
      src,
      /import\s*\{[^}]*\bToggleButton\b[^}]*\}\s*from\s*['"][^'"]*ToggleButton['"]/,
      `${rel} must import ToggleButton`,
    );
    assert.match(src, /<ToggleButton\b/, `${rel} must render ToggleButton`);
  }

  // SaveSnapshotDiffPanel uses ToggleButton for both timelineMetric and activeTab
  const diffPanelSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/SaveSnapshotDiffPanel.tsx'),
    'utf8',
  );
  assert.match(diffPanelSrc, /<ToggleButton[\s\S]*?pressed=\{timelineMetric === m\.id\}/);
  assert.match(diffPanelSrc, /<ToggleButton[\s\S]*?pressed=\{active\}/);

  // MatchdayCompanionView checklist exposes role="checkbox" + aria-checked + aria-hidden icons
  const matchdaySrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/MatchdayCompanionView.tsx'),
    'utf8',
  );
  assert.match(matchdaySrc, /role="checkbox"\s+aria-checked=\{done\}/);

  // Walk all production TSX files under src/components to catch any new raw stateless toggle <button>
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (entry.name.endsWith('.tsx') && !entry.name.includes('.test.')) out.push(full);
    }
    return out;
  };

  const activeClassTernaryRe =
    /\$\{\s*[^}]*(?:===|!==|\b(?:isActive|active|isSelected|selected|checked|done|inCompareTray|isPinned|isTracked|includeYouth|phaseView|posGroup|activeTab|activePreset|activeScope|activeSeason|displayMode|squadUnitFilter|timelineMetric|mobileAttrGroup|selectedPiPhase|phaseFilter|posGroupFilter)\b)[^}]*\?/;
  const ariaStateRe =
    /\b(?:aria-pressed|aria-checked|aria-expanded|aria-current|aria-selected)\s*=|\brole\s*=\s*["'](?:tab|switch|radio|checkbox|menuitemcheckbox|menuitemradio)["']|\bgetTabProps\s*\(/;
  const nonToggleActionRe =
    /\b(?:onToggleSortDir|handleHeaderSortClick|handleSort|handleRequestDeleteCustom|data-pitch-slot-id)\b|Sort\s+\$\{[^}]*sortDir/;

  // Existing untouched out-of-scope files ratcheted at their current count (zero growth allowed).
  // All 12 R530 views, all 6 prior ToggleButton adopters, and any new file have an implicit cap of 0.
  const LEGACY_STATELESS_TOGGLE_CAPS: Record<string, number> = {};

  const countsByFile = new Map<string, number>();
  const offenders: string[] = [];

  for (const full of walk(path.join(process.cwd(), 'src/components'))) {
    const rel = path.relative(process.cwd(), full).replace(/\\/g, '/');
    const src = fs.readFileSync(full, 'utf8');
    const re = /<button\b/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(src))) {
      let i = match.index + 7;
      let depth = 0;
      let inStr: string | null = null;
      while (i < src.length) {
        const ch = src[i];
        if (inStr) {
          if (ch === '\\' && inStr !== '`') {
            i += 2;
            continue;
          }
          if (ch === inStr) inStr = null;
        } else {
          if (ch === '"' || ch === "'" || ch === '`') inStr = ch;
          else if (ch === '{') depth++;
          else if (ch === '}') depth = Math.max(0, depth - 1);
          else if (ch === '>' && depth === 0) break;
        }
        i++;
      }
      const openTag = src.slice(match.index, i + 1);
      if (
        activeClassTernaryRe.test(openTag) &&
        !ariaStateRe.test(openTag) &&
        !nonToggleActionRe.test(openTag)
      ) {
        countsByFile.set(rel, (countsByFile.get(rel) ?? 0) + 1);
        const cap = LEGACY_STATELESS_TOGGLE_CAPS[rel] ?? 0;
        if ((countsByFile.get(rel) ?? 0) > cap) {
          const line = src.slice(0, match.index).split('\n').length;
          offenders.push(`${rel}:${line} (use ToggleButton or add aria-pressed/aria-checked)`);
        }
      }
    }
  }

  assert.equal(
    offenders.length,
    0,
    `Stateless raw toggle <button> elements detected:\n${offenders.join('\n')}`,
  );

  // Ratchet check: fail if a legacy cap becomes stale after future cleanup
  for (const [rel, cap] of Object.entries(LEGACY_STATELESS_TOGGLE_CAPS)) {
    const actual = countsByFile.get(rel) ?? 0;
    assert.equal(
      actual,
      cap,
      `${rel}: legacy stateless toggle cap ${cap} does not match actual ${actual}; tighten LEGACY_STATELESS_TOGGLE_CAPS`,
    );
  }

  // R840: Expanded static guards for flipping ToggleButton/aria-pressed labels,
  // stateless text-swapping action/state buttons, and ungrouped mapped ToggleButton rails.
  const extractJsxOpenTag = (src: string, startIdx: number, tagLen: number): number => {
    let i = startIdx + tagLen;
    let depth = 0;
    let inStr: string | null = null;
    while (i < src.length) {
      const ch = src[i];
      if (inStr) {
        if (ch === '\\' && inStr !== '`') {
          i += 2;
          continue;
        }
        if (ch === inStr) inStr = null;
      } else {
        if (ch === '"' || ch === "'" || ch === '`') inStr = ch;
        else if (ch === '{') depth++;
        else if (ch === '}') depth = Math.max(0, depth - 1);
        else if (ch === '>' && depth === 0) break;
      }
      i++;
    }
    return i;
  };

  const flippingVisibleLabelRe =
    /\?\s*(?:["'`][^"'`]*(?:Showing|Tracking|Tracked|Applied|Active|Hidden|Pinned|Selected|Included|Stop|Disable|Unpin|Untrack|Remove|Clear|Hide|Off|All Relevant)[^"'`]*["'`])\s*:\s*(?:["'`][^"'`]+["'`])|\?\s*(?:["'`][^"'`]+["'`])\s*:\s*(?:["'`][^"'`]*(?:Showing|Tracking|Tracked|Applied|Active|Hidden|Pinned|Selected|Included|Show |Track|Apply|Meaningful)[^"'`]*["'`])/i;
  const flippingAriaLabelRe = /aria-label=\{\s*([^}]+)\}/;
  const statelessSwapRe =
    /\?\s*["'`][^"'`]*(?:Applied|Active|Enabled|Pinned|Tracked|Selected)[^"'`]*["'`]\s*:\s*["'`][^"'`]*(?:Apply|Enable|Pin|Track|Select)[^"'`]*["'`]/i;

  const findFlippingPressedLabels = (src: string): number[] => {
    const lines: number[] = [];
    const re = /<(ToggleButton|button)\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const tag = m[1];
      const endTagIdx = extractJsxOpenTag(src, m.index, tag.length + 1);
      const openTag = src.slice(m.index, endTagIdx + 1);
      if (tag === 'button' && !/\baria-pressed\s*=/.test(openTag)) continue;

      const ariaLabelMatch = flippingAriaLabelRe.exec(openTag);
      const hasFlippingAriaLabel =
        Boolean(ariaLabelMatch) &&
        /\?[\s\S]*?:/.test(ariaLabelMatch![1]) &&
        !/:\s*undefined\b/.test(ariaLabelMatch![1]);

      const closeIdx = src.indexOf(`</${tag}>`, endTagIdx + 1);
      const body = closeIdx >= 0 ? src.slice(endTagIdx + 1, closeIdx) : '';
      const hasFlippingBody = flippingVisibleLabelRe.test(body);

      if (hasFlippingAriaLabel || hasFlippingBody) {
        lines.push(src.slice(0, m.index).split('\n').length);
      }
    }
    return lines;
  };

  const findStatelessTextSwapButtons = (src: string): number[] => {
    const lines: number[] = [];
    const re = /<button\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const endTagIdx = extractJsxOpenTag(src, m.index, 7);
      const openTag = src.slice(m.index, endTagIdx + 1);
      if (
        /\b(?:aria-pressed|aria-checked|aria-expanded|aria-selected|aria-current|disabled|role)\s*=/.test(
          openTag,
        )
      ) {
        continue;
      }
      const closeIdx = src.indexOf('</button>', endTagIdx + 1);
      if (closeIdx < 0) continue;
      const body = src.slice(endTagIdx + 1, closeIdx);
      if (statelessSwapRe.test(body)) {
        lines.push(src.slice(0, m.index).split('\n').length);
      }
    }
    return lines;
  };

  const findUngroupedToggleRails = (src: string): number[] => {
    const lines: number[] = [];
    const mapRe =
      /\.map\s*\([^)]*\)\s*=>\s*(?:\(\s*|\{[\s\S]{0,600}?return\s*\(\s*)<ToggleButton\b/g;
    let m: RegExpExecArray | null;
    while ((m = mapRe.exec(src))) {
      const before = src.slice(Math.max(0, m.index - 900), m.index);
      if (!/role\s*=\s*["']group["']/.test(before)) {
        lines.push(src.slice(0, m.index).split('\n').length);
      }
    }
    return lines;
  };

  // Synthetic regression checks prove the R840 guards catch all 3 defect classes
  assert.equal(
    findFlippingPressedLabels(
      `<ToggleButton pressed={show}>{show ? 'Showing Hidden' : 'Show Hidden'}</ToggleButton>`,
    ).length,
    1,
  );
  assert.equal(
    findFlippingPressedLabels(
      `<button type="button" aria-pressed={isTracked} aria-label={isTracked ? 'Stop tracking Bob' : 'Track Bob'}>Track</button>`,
    ).length,
    1,
  );
  assert.equal(
    findStatelessTextSwapButtons(
      `<button type="button" onClick={fn}>{applied ? 'Cap Applied' : 'Apply Cap Filter'}</button>`,
    ).length,
    1,
  );
  assert.equal(
    findUngroupedToggleRails(
      `<div className="flex">{opts.map((o) => (<ToggleButton key={o} pressed={x === o}>{o}</ToggleButton>))}</div>`,
    ).length,
    1,
  );
  assert.equal(
    findUngroupedToggleRails(
      `<div role="group" aria-label="Filter">{opts.map((o) => (<ToggleButton key={o} pressed={x === o}>{o}</ToggleButton>))}</div>`,
    ).length,
    0,
  );

  // Explicit legacy ratchets for untouched out-of-scope files (zero growth allowed; R840 targets are 0)
  const LEGACY_FLIPPING_LABEL_CAPS: Record<string, number> = {
    'src/components/HubAccessModal.tsx': 1,
    'src/components/PlayerModalMobileStrip.tsx': 1,
    'src/components/recruitment/ShortlistView.tsx': 4,
  };
  const LEGACY_STATELESS_SWAP_CAPS: Record<string, number> = {
    'src/components/mobile/QuickCompareSheet.tsx': 1,
    'src/components/recruitment/SelectionCompareDock.tsx': 1,
  };
  const LEGACY_UNGROUPED_RAIL_CAPS: Record<string, number> = {
    'src/components/Fm27BinaryCalibrationLab.tsx': 2,
    'src/components/LastMatchTacticBlueprintCard.tsx': 3,
    'src/components/MatchLogArchive.tsx': 6,
    'src/components/SaveSnapshotDiffPanel.tsx': 3,
    'src/components/charts/MatchXgMomentumChart.tsx': 2,
    'src/components/charts/SquadScatterAndPlannerCharts.tsx': 4,
    'src/components/player-detail/AttributesTab.tsx': 1,
    'src/components/recruitment/ContractHorizonView.tsx': 1,
    'src/components/squad/SquadColumnsPicker.tsx': 1,
    'src/components/squad/SquadCompareView.tsx': 1,
    'src/components/squad/SquadProgressionView.tsx': 1,
    'src/components/squad/SquadTrainingView.tsx': 1,
  };

  const flippingOffenders: string[] = [];
  const swapOffenders: string[] = [];
  const railOffenders: string[] = [];
  const flippingCounts = new Map<string, number>();
  const swapCounts = new Map<string, number>();
  const railCounts = new Map<string, number>();

  for (const full of walk(path.join(process.cwd(), 'src/components'))) {
    const rel = path.relative(process.cwd(), full).replace(/\\/g, '/');
    const src = fs.readFileSync(full, 'utf8');

    const flipLines = findFlippingPressedLabels(src);
    if (flipLines.length > 0) flippingCounts.set(rel, flipLines.length);
    if (flipLines.length > (LEGACY_FLIPPING_LABEL_CAPS[rel] ?? 0)) {
      flippingOffenders.push(
        `${rel}:${flipLines.join(',')} (keep ToggleButton/aria-pressed label constant)`,
      );
    }

    const swapLines = findStatelessTextSwapButtons(src);
    if (swapLines.length > 0) swapCounts.set(rel, swapLines.length);
    if (swapLines.length > (LEGACY_STATELESS_SWAP_CAPS[rel] ?? 0)) {
      swapOffenders.push(
        `${rel}:${swapLines.join(',')} (use ToggleButton or expose disabled/aria-pressed state)`,
      );
    }

    const railLines = findUngroupedToggleRails(src);
    if (railLines.length > 0) railCounts.set(rel, railLines.length);
    if (railLines.length > (LEGACY_UNGROUPED_RAIL_CAPS[rel] ?? 0)) {
      railOffenders.push(
        `${rel}:${railLines.join(',')} (wrap mapped ToggleButton rail in role="group" with aria-label)`,
      );
    }
  }

  assert.equal(
    flippingOffenders.length,
    0,
    `Flipping ToggleButton/aria-pressed labels detected:\n${flippingOffenders.join('\n')}`,
  );
  assert.equal(
    swapOffenders.length,
    0,
    `Stateless text-swapping buttons detected:\n${swapOffenders.join('\n')}`,
  );
  assert.equal(
    railOffenders.length,
    0,
    `Ungrouped ToggleButton rails detected:\n${railOffenders.join('\n')}`,
  );

  // Explicit R840 source contracts for stabilized toggles and named groups
  const kbRolesSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/knowledge-base/KnowledgeBaseRolesTab.tsx'),
    'utf8',
  );
  assert.match(kbRolesSrc, /role="group"[\s\S]*?aria-label="Filter roles by phase"/);
  assert.match(kbRolesSrc, /role="group"[\s\S]*?aria-label="Filter roles by position group"/);

  const windowPlannerSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/recruitment/WindowTransferPlannerPanel.tsx'),
    'utf8',
  );
  assert.match(
    windowPlannerSrc,
    /role="group"[\s\S]*?aria-label="Suggested player sales to include in transfer budget"/,
  );
});

test('R711: FilterResultsStatus renders quiet persistent polite live region and MentoringMarketFinder wires DisclosureButton without dangling aria-controls', () => {
  const statusHtml = renderToStaticMarkup(
    React.createElement(FilterResultsStatus, {
      message: '4 external mentors match the current filters.',
      changeKey: 'initial',
    }),
  );
  assert.equal(extractAttr(statusHtml, 'div', 'role'), 'status');
  assert.equal(extractAttr(statusHtml, 'div', 'aria-live'), 'polite');
  assert.equal(extractAttr(statusHtml, 'div', 'aria-atomic'), 'true');
  assert.match(statusHtml, /><\/div>$/, 'Initial render must stay quiet (empty live region)');

  const players: PlayerRecord[] = [
    {
      id: 'm-1',
      uid: 101,
      number: 4,
      name: 'Captain Leader',
      position: 'DC',
      age: 31,
      ability: 4.0,
      potential: 4.0,
      wagePw: 12_000,
      expires: '2028-06-30',
      nation: 'England',
      personality: 'Model Citizen',
      status: 'Starter',
      squadUnit: 'First Team',
      isCaptain: true,
      rating: 7.1,
      apps: '14',
      minutes: 1200,
      goals: 1,
      assists: 0,
      xG: 0.4,
      xGPer90: 0.03,
      xA: 0.2,
      xAPer90: 0.02,
      drbPer90: 0.5,
      prPassesPer90: 4.0,
      hdrPct: 70,
      intPer90: 1.8,
      tckPct: 80,
      attributes: { determination: 18, leadership: 18 },
      ipRole: 'Centre-Back',
      oopRole: 'Centre-Back',
      notes: '',
    },
    {
      id: 'y-1',
      uid: 102,
      number: 32,
      name: 'Youth Prospect',
      position: 'MC',
      age: 18,
      ability: 2.0,
      potential: 4.5,
      wagePw: 1_500,
      expires: '2029-06-30',
      nation: 'England',
      personality: 'Fickle',
      status: 'Youth',
      squadUnit: 'First Team',
      rating: 6.7,
      apps: '4',
      minutes: 250,
      goals: 0,
      assists: 1,
      xG: 0.1,
      xGPer90: 0.04,
      xA: 0.3,
      xAPer90: 0.1,
      drbPer90: 1.1,
      prPassesPer90: 3.1,
      hdrPct: 45,
      intPer90: 0.9,
      tckPct: 68,
      attributes: { determination: 8, leadership: 5 },
      ipRole: 'Central Midfielder',
      oopRole: 'Central Midfielder',
      notes: '',
    },
  ];
  const targets: RecruitmentTarget[] = [1, 2, 3, 4].map((idx) => ({
    uid: 9000 + idx,
    name: `Mentor Target ${idx}`,
    primaryPosition: 'MC',
    age: 30,
    currentClub: 'Mentor Club',
    isFreeAgent: true,
    nationality: 'England',
    personality: 'Model Citizen',
    transferValue: 0,
    demandedWageEur: 5_000,
    currentWagePw: 5_000,
    expires: '2027-06-30',
    contractExpiryMonths: 12,
    attributes: { determination: 19, leadership: 18 },
  }));

  const finderHtml = renderToStaticMarkup(
    React.createElement(CurrencyProvider, {
      currencySymbol: '£',
      children: React.createElement(MentoringMarketFinder, {
        players,
        recruitmentTargets: targets,
        existingGroups: [],
      }),
    }),
  );
  assertNoDanglingAriaControls(finderHtml, 'MentoringMarketFinder collapsed');
  assertNoRolelessLabeledDivs(finderHtml, 'MentoringMarketFinder collapsed');
  assert.match(finderHtml, /role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
  assert.match(
    finderHtml,
    /<button[^>]*aria-expanded="false"[^>]*aria-controls="[^"]+"[^>]*>Show all \(4\)<\/button>/,
  );

  // Source contract: all deferred-filter panels import shared FilterResultsStatus
  const mentoringSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/MentoringMarketFinder.tsx'),
    'utf8',
  );
  assert.match(mentoringSrc, /<FilterResultsStatus\b/);
  assert.match(mentoringSrc, /<DisclosureButton\b[\s\S]*?alwaysMounted=\{true\}/);

  const hireTargetsSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/staff/HireTargetsPanel.tsx'),
    'utf8',
  );
  assert.match(hireTargetsSrc, /<FilterResultsStatus\b/);

  const auditPanelSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/squad/IndividualTrainingAuditPanel.tsx'),
    'utf8',
  );
  assert.match(auditPanelSrc, /<FilterResultsStatus\b/);

  const knowledgeBaseRolesSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/knowledge-base/KnowledgeBaseRolesTab.tsx'),
    'utf8',
  );
  assert.match(knowledgeBaseRolesSrc, /<FilterResultsStatus\b/);

  const windowPlannerSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/recruitment/WindowTransferPlannerPanel.tsx'),
    'utf8',
  );
  assert.match(windowPlannerSrc, /<FilterResultsStatus\b/);

  const seasonRecapSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/SeasonRecapAwardsCard.tsx'),
    'utf8',
  );
  assert.match(seasonRecapSrc, /<FilterResultsStatus\b/);

  const conquestDexSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/OpponentConquestDexPanel.tsx'),
    'utf8',
  );
  assert.match(conquestDexSrc, /<FilterResultsStatus\b/);

  const actionRadarSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/analyst/ManagerActionRadarCard.tsx'),
    'utf8',
  );
  assert.match(actionRadarSrc, /<FilterResultsStatus\b/);

  const squadProgressionSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/squad/SquadProgressionView.tsx'),
    'utf8',
  );
  assert.match(squadProgressionSrc, /<FilterResultsStatus\b/);
  assert.match(
    squadProgressionSrc,
    /role="group"[\s\S]*?aria-label="Progression direction filter"/,
  );
});

test('R813: HubFinancesPanel uses DisclosureButton for commitments and monthly ledger without dangling aria-controls', () => {
  const financesSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/analyst/HubFinancesPanel.tsx'),
    'utf8',
  );
  assert.match(
    financesSrc,
    /import\s*\{[^}]*\bDisclosureButton\b[^}]*\}\s*from\s*['"]\.\.\/DisclosureButton['"]/,
    'HubFinancesPanel.tsx must import DisclosureButton',
  );
  assert.match(
    financesSrc,
    /<DisclosureButton[\s\S]*?expanded=\{showCommitments\}[\s\S]*?controlsId=\{commitmentsPanelId\}/,
    'HubFinancesPanel.tsx must render DisclosureButton for transfer commitments',
  );
  assert.match(
    financesSrc,
    /<DisclosureButton[\s\S]*?expanded=\{showFullLedger\}[\s\S]*?controlsId=\{ledgerPanelId\}/,
    'HubFinancesPanel.tsx must render DisclosureButton for monthly ledger',
  );

  const baseData = buildFinancesPanelFromSave({
    hydratedSave: {
      fastSync: false,
      decodedPayload: {
        fastSync: false,
        meta: {
          clubName: 'KVV Zelzate',
          gameDateDmy: '15/08/2027',
          fastSync: false,
        },
        finances: {
          balance: 2_500_000,
          wagePayrollWeekly: 18_000,
          wageBudgetWeekly: 25_000,
          transferBudgetRemaining: 650_000,
          scoutingBudget: 50_000,
        },
        monthlyFinances: [
          {
            month: '2027-06',
            balance: 2_350_000,
            wageSpend: 72_000,
            netCashflow: -40_000,
            totalIncome: 110_000,
            totalExpenditure: 150_000,
          },
          {
            month: '2027-07',
            balance: 2_500_000,
            wageSpend: 74_000,
            netCashflow: 150_000,
            totalIncome: 310_000,
            totalExpenditure: 160_000,
          },
        ],
        sponsorships: [],
      },
      balanceLabel: '£2.50M',
      wageComplianceLabel: '£18,000 / £25,000/wk',
    } as unknown as Parameters<typeof buildFinancesPanelFromSave>[0]['hydratedSave'],
    players: [],
    staff: [],
    balanceLabel: '£2.50M',
    wageSpendLabel: '£18,000/wk',
    currencySymbol: '£',
  });

  const postDealBudgetLedger = buildPostDealBudgetLedger({
    transferBudgetRemaining: 650_000,
    wagePayrollWeekly: 18_000,
    wageBudgetWeekly: 25_000,
    players: [],
    saveDate: '15/08/2027',
    agreedDeals: [
      {
        playerUid: 9101,
        playerName: 'Agreed Wingback',
        position: 'DR',
        age: 22,
        fromClub: 'KRC Genk',
        dealType: 'transfer',
        transferDate: '2028-01-01',
        weeklyWage: 2_500,
        transferFee: 180_000,
      },
    ],
    activeTransferOffers: [],
    priorSnapshots: [],
    currencySymbol: '£',
  });

  const panelData = {
    ...baseData,
    postDealBudgetLedger,
  };

  const env = createDomTestEnv();
  const container = env.document.createElement('div');
  env.document.body.appendChild(container);
  let root: Root | null = null;

  const findButton = (re: RegExp): HTMLButtonElement => {
    const btn = [...container.querySelectorAll('button')].find((el) =>
      re.test((el.textContent ?? '').replace(/\s+/g, ' ').trim()),
    );
    assert.ok(btn, `Expected button matching ${re}`);
    return btn;
  };

  try {
    act(() => {
      root = createRoot(container);
      root.render(
        React.createElement(CurrencyProvider, {
          currencySymbol: '£',
          children: React.createElement(HubFinancesPanel, {
            data: panelData,
            players: [],
            saveDate: '15/08/2027',
            priorSnapshots: [],
          }),
        }),
      );
    });

    // Initial state: commitments collapsed, monthly ledger collapsed
    assertNoDanglingAriaControls(container.innerHTML, 'HubFinancesPanel initial');
    const commitmentsBtnInitial = findButton(/Show commitments/i);
    assert.equal(commitmentsBtnInitial.getAttribute('aria-expanded'), 'false');
    assert.equal(
      commitmentsBtnInitial.getAttribute('aria-controls'),
      null,
      'Collapsed commitments toggle must omit aria-controls',
    );

    const ledgerBtnInitial = findButton(/Show 2-month ledger/i);
    assert.equal(ledgerBtnInitial.getAttribute('aria-expanded'), 'false');
    assert.equal(
      ledgerBtnInitial.getAttribute('aria-controls'),
      null,
      'Collapsed monthly ledger toggle must omit aria-controls',
    );

    // Expand commitments -> aria-controls must appear and resolve to mounted panel
    act(() => {
      commitmentsBtnInitial.click();
    });
    assertNoDanglingAriaControls(container.innerHTML, 'HubFinancesPanel commitments expanded');
    const commitmentsBtnExpanded = findButton(/Hide commitments/i);
    assert.equal(commitmentsBtnExpanded.getAttribute('aria-expanded'), 'true');
    const commitmentsControlsId = commitmentsBtnExpanded.getAttribute('aria-controls');
    assert.ok(commitmentsControlsId, 'Expanded commitments toggle must expose aria-controls');
    assert.ok(
      container.querySelector(`[id="${commitmentsControlsId}"]`),
      'Commitments aria-controls must match a mounted panel',
    );

    // Collapse commitments -> aria-controls must disappear immediately
    act(() => {
      commitmentsBtnExpanded.click();
    });
    assertNoDanglingAriaControls(container.innerHTML, 'HubFinancesPanel commitments collapsed');
    const commitmentsBtnCollapsed = findButton(/Show commitments/i);
    assert.equal(commitmentsBtnCollapsed.getAttribute('aria-expanded'), 'false');
    assert.equal(
      commitmentsBtnCollapsed.getAttribute('aria-controls'),
      null,
      'Collapsed commitments toggle must omit aria-controls',
    );
    assert.equal(
      container.querySelector(`[id="${commitmentsControlsId}"]`),
      null,
      'Commitments panel must unmount when collapsed',
    );

    // Expand monthly ledger -> aria-controls must appear and resolve to mounted wrapper id
    act(() => {
      findButton(/Show 2-month ledger/i).click();
    });
    assertNoDanglingAriaControls(container.innerHTML, 'HubFinancesPanel ledger expanded');
    const ledgerBtnExpanded = findButton(/Hide 2-month ledger/i);
    assert.equal(ledgerBtnExpanded.getAttribute('aria-expanded'), 'true');
    const ledgerControlsId = ledgerBtnExpanded.getAttribute('aria-controls');
    assert.ok(ledgerControlsId, 'Expanded monthly ledger toggle must expose aria-controls');
    const ledgerPanel = container.querySelector(`[id="${ledgerControlsId}"]`);
    assert.ok(ledgerPanel, 'Monthly ledger aria-controls must match a mounted wrapper div');
    assert.ok(ledgerPanel.querySelector('table'), 'Monthly ledger wrapper must contain DataTable');

    // Collapse monthly ledger again -> aria-controls omitted and panel unmounted
    act(() => {
      ledgerBtnExpanded.click();
    });
    assertNoDanglingAriaControls(container.innerHTML, 'HubFinancesPanel ledger re-collapsed');
    const ledgerBtnReCollapsed = findButton(/Show 2-month ledger/i);
    assert.equal(ledgerBtnReCollapsed.getAttribute('aria-expanded'), 'false');
    assert.equal(ledgerBtnReCollapsed.getAttribute('aria-controls'), null);
    assert.equal(container.querySelector(`[id="${ledgerControlsId}"]`), null);
  } finally {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    env.cleanup();
  }
});
