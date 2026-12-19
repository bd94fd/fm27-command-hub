import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDomTestEnv } from '../testUtils/hookTestHarness.ts';
import { DisclosureButton } from './DisclosureButton.tsx';
import { IconButton } from './IconButton.tsx';
import { ToggleButton } from './ToggleButton.tsx';
import { AppHeader } from './shell/AppHeader.tsx';
import { MatchLogCard } from './MatchLogCard.tsx';
import { CurrencyProvider } from '../context/CurrencyContext.tsx';
import { ShortlistFilterDrawer } from './recruitment/ShortlistFilterDrawer.tsx';
import { ShortlistView } from './recruitment/ShortlistView.tsx';
import { FilteredEmptyState } from './recruitment/FilteredEmptyState.tsx';
import { AgentQuoteEditorModal } from './recruitment/AgentQuoteEditorModal.tsx';
import { MentoringOptimizerCard } from './MentoringOptimizerCard.tsx';
import { EMPTY_SHORTLIST_NUMERIC_RANGES } from '../utils/shortlistFilterEngine.ts';
import { evaluateInGameShortlist } from '../utils/shortlistAdviceEngine.ts';
import { buildSquadTransferAudit } from '../utils/transferAudit.ts';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27.ts';
import type { RecruitmentTarget } from '../types/fmSave.ts';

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
  return innerHtml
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
      confirmResetPending: false,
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
  assert.ok(
    /<section\b[^>]*id="shortlist-filter-drawer"[^>]*aria-label="Shortlist filter drawer"/.test(
      expandedHtml,
    ),
    'Expected <section id="shortlist-filter-drawer" aria-label="Shortlist filter drawer">',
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
