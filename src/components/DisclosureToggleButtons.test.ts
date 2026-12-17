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
import type { MatchLogEntry } from '../types/fm27.ts';

function extractAttr(html: string, tag: string, attr: string): string | null {
  const match = html.match(new RegExp(`<${tag}[^>]*\\s${attr}="([^"]+)"`));
  return match ? match[1] : null;
}

test('DisclosureButton sets aria-expanded, optional aria-controls, and native button type', () => {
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
  assert.equal(extractAttr(collapsedHtml, 'button', 'aria-controls'), 'panel-sync-status');
  assert.equal(extractAttr(collapsedHtml, 'button', 'class'), 'min-h-[36px] px-3');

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
