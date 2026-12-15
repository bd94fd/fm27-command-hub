import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DisclosureButton } from './DisclosureButton.tsx';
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
    source: 'Playbook v2.0 Engine' as const,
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
