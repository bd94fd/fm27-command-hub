/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createRef } from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import type { ChatTurnPayload } from '../services/chatStorage';
import type { ShareV2ShortlistPayload } from '../utils/shareSummary';
import type { TacticalSynergyReport } from '../utils/tacticalSynergyEngine';
import { AnalystChatFeed, buildMarkdownTableLabel } from './analyst/AnalystChatFeed';
import { PreMatchDiagnosticsPanel } from './pitch/PreMatchDiagnosticsPanel';
import { SharedShortlistView } from './share/SharedShortlistView';

function simulateHorizontalOverflow(
  region: HTMLElement,
  harness: ComponentTestHarness,
  scrollWidth = 920,
  clientWidth = 480,
): void {
  Object.defineProperty(region, 'scrollWidth', { value: scrollWidth, configurable: true });
  Object.defineProperty(region, 'clientWidth', { value: clientWidth, configurable: true });
  Object.defineProperty(region, 'scrollHeight', { value: 240, configurable: true });
  Object.defineProperty(region, 'clientHeight', { value: 240, configurable: true });
  act(() => {
    harness.resizeObserver.trigger(region);
  });
}

const SAMPLE_SHORTLIST_PAYLOAD: ShareV2ShortlistPayload = {
  v: 2,
  mode: 'shortlist',
  club: 'Brighton',
  saveDate: '2027-07-01',
  created: '2026-12-17T00:00:00Z',
  name: 'Summer Strikers',
  desc: 'Primary striker targets for the summer window.',
  targets: [
    {
      n: 'Evan Ferguson',
      p: 'ST',
      a: 22,
      cl: 'Brighton',
      t: 'Priority Target',
      r: 'Channel Forward',
      f: 88,
      fe: '£42M',
      co: '2029',
    },
    {
      n: 'Benjamin Sesko',
      p: 'ST',
      a: 23,
      cl: 'RB Leipzig',
      t: 'Strong Option',
      r: 'Centre Forward',
      f: 84,
      fe: '£55M',
      co: '2028',
    },
  ],
};

const SAMPLE_SYNERGY_REPORT: TacticalSynergyReport = {
  shape: '4-3-3 DM Wide',
  mentality: 'Positive',
  channels: [
    {
      channel: 'Left',
      penetration: 'Healthy',
      solidity: 'Watch',
      support: 'Healthy',
      summary: '2 slots · Healthy penetration, Watch solidity, Healthy support',
    },
    {
      channel: 'Center',
      penetration: 'Healthy',
      solidity: 'Healthy',
      support: 'Healthy',
      summary: '4 central outfield slots · Healthy penetration, Healthy solidity, Healthy support',
    },
    {
      channel: 'Right',
      penetration: 'Watch',
      solidity: 'Healthy',
      support: 'Risk',
      summary: '2 slots · Watch penetration, Healthy solidity, Risk support',
    },
  ],
  alerts: [],
  summary: {
    contradictionCount: 0,
    roleConflictCount: 0,
    partnershipCount: 0,
    totalAlerts: 0,
    verdict: 'Balanced',
  },
};

describe('R378 ScrollableTableRegion and table semantics across remaining tables', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('SharedShortlistView wraps desktop table in ScrollableTableRegion with sr-only caption and scope="col" on all 9 headers', () => {
    const { container } = render(
      <SharedShortlistView payload={SAMPLE_SHORTLIST_PAYLOAD} onOpenOwnHub={() => {}} />,
    );

    const region = container.querySelector<HTMLElement>('[data-scrollable-table-region="true"]');
    assert.ok(region, 'Expected ScrollableTableRegion wrapper around SharedShortlistView table');
    assert.ok(region.className.includes('hidden'), 'Must preserve hidden responsive class');
    assert.ok(region.className.includes('md:block'), 'Must preserve md:block responsive class');
    assert.ok(region.className.includes('overflow-x-auto'), 'Must include overflow-x-auto');
    assert.ok(
      region.className.includes('focus-visible:outline-offset-[-2px]'),
      'Must include inset focus ring offset class',
    );

    simulateHorizontalOverflow(region, harness);
    assert.equal(region.getAttribute('tabindex'), '0');
    assert.equal(region.getAttribute('role'), 'region');
    assert.equal(region.getAttribute('aria-label'), 'Shortlist targets');

    const table = region.querySelector('table');
    assert.ok(table, 'Expected <table> inside ScrollableTableRegion');

    const caption = table.querySelector('caption');
    assert.ok(caption, 'Expected <caption> inside SharedShortlistView table');
    assert.ok(caption.className.includes('sr-only'), 'Caption must use sr-only class');
    assert.match(caption.textContent ?? '', /Summer Strikers shortlist targets \(2 targets\)/);

    const headers = Array.from(table.querySelectorAll('thead th'));
    assert.equal(headers.length, 9, 'Expected 9 column headers in SharedShortlistView');
    for (const th of headers) {
      assert.equal(
        th.getAttribute('scope'),
        'col',
        `Header "${th.textContent?.trim()}" must specify scope="col"`,
      );
    }
  });

  test('PreMatchDiagnosticsPanel uses ScrollableTableRegion, sr-only caption, scope="col", and inline row.summary without tr[title]', () => {
    const { container } = render(
      <PreMatchDiagnosticsPanel
        synergyReport={SAMPLE_SYNERGY_REPORT}
        guardrails={[]}
        avgFitPct={86}
      />,
    );

    const region = container.querySelector<HTMLElement>('[data-scrollable-table-region="true"]');
    assert.ok(region, 'Expected ScrollableTableRegion wrapper around Channel Partnerships table');

    simulateHorizontalOverflow(region, harness);
    assert.equal(region.getAttribute('tabindex'), '0');
    assert.equal(region.getAttribute('role'), 'region');

    const labelledById = region.getAttribute('aria-labelledby');
    assert.ok(labelledById, 'Expected aria-labelledby on overflowing Channel Partnerships region');
    const headingEl = harness.document.getElementById(labelledById);
    assert.ok(headingEl, 'Expected aria-labelledby target element to exist');
    assert.equal(headingEl.textContent?.trim(), 'Channel Partnerships');

    const table = region.querySelector('table');
    assert.ok(table, 'Expected <table> inside ScrollableTableRegion');

    const caption = table.querySelector('caption');
    assert.ok(caption, 'Expected <caption> inside Channel Partnerships table');
    assert.ok(caption.className.includes('sr-only'), 'Caption must use sr-only class');
    assert.match(caption.textContent ?? '', /Channel partnerships for 4-3-3 DM Wide/);

    const headers = Array.from(table.querySelectorAll('thead th'));
    assert.equal(headers.length, 4, 'Expected 4 column headers in Channel Partnerships table');
    for (const th of headers) {
      assert.equal(
        th.getAttribute('scope'),
        'col',
        `Header "${th.textContent?.trim()}" must specify scope="col"`,
      );
    }

    const bodyRows = Array.from(table.querySelectorAll('tbody tr'));
    assert.equal(bodyRows.length, 3);
    for (let i = 0; i < bodyRows.length; i += 1) {
      const tr = bodyRows[i];
      const expectedSummary = SAMPLE_SYNERGY_REPORT.channels[i].summary;
      assert.equal(
        tr.getAttribute('title'),
        null,
        'Table rows must not rely on mouse-only title attributes',
      );
      const summaryEl = tr.querySelector('p.type-meta');
      assert.ok(summaryEl, 'Expected inline type-meta summary element in channel row');
      assert.equal(summaryEl.textContent?.trim(), expectedSummary);
    }
  });

  test('AnalystChatFeed wraps markdown tables in ScrollableTableRegion with header-derived label, sr-only caption, and scope="col"', () => {
    const turns: ChatTurnPayload[] = [
      {
        id: 'turn-table-1',
        role: 'assistant',
        analysisMarkdown: [
          '### Role Comparison',
          '| **Player** | Role | `Fit` | Notes |',
          '| --- | --- | --- | --- |',
          '| Carlos Baleba | Defensive Midfielder | 91% | Anchor in build-up |',
          '| Mats Wieffer | Box-to-Box Midfielder | 84% | Late box arrivals |',
        ].join('\n'),
      },
    ];

    const { container } = render(
      <AnalystChatFeed
        turns={turns}
        isSending={false}
        copiedId={null}
        displayManagerLabel="Manager"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {}}
      />,
    );

    const region = container.querySelector<HTMLElement>('[data-scrollable-table-region="true"]');
    assert.ok(region, 'Expected ScrollableTableRegion around Analyst markdown table');

    simulateHorizontalOverflow(region, harness);
    assert.equal(region.getAttribute('tabindex'), '0');
    assert.equal(region.getAttribute('role'), 'region');
    assert.equal(region.getAttribute('aria-label'), 'Player, Role, Fit, Notes');

    const table = region.querySelector('table');
    assert.ok(table, 'Expected <table> inside ScrollableTableRegion');

    const caption = table.querySelector('caption');
    assert.ok(caption, 'Expected <caption> inside Analyst markdown table');
    assert.ok(caption.className.includes('sr-only'), 'Caption must use sr-only class');
    assert.equal(caption.textContent?.trim(), 'Player, Role, Fit, Notes');

    const headers = Array.from(table.querySelectorAll('thead th'));
    assert.equal(headers.length, 4);
    for (const th of headers) {
      assert.equal(th.getAttribute('scope'), 'col');
    }
  });

  test('R596: ScrollableTableRegion renders dynamic left and right horizontal scroll fade indicators on resize and scroll', () => {
    const { container } = render(
      <SharedShortlistView payload={SAMPLE_SHORTLIST_PAYLOAD} onOpenOwnHub={() => {}} />,
    );

    const region = container.querySelector<HTMLElement>('[data-scrollable-table-region="true"]');
    assert.ok(region);

    // Initially no overflow -> no edge fades
    assert.equal(container.querySelector('[data-scroll-fade="left"]'), null);
    assert.equal(container.querySelector('[data-scroll-fade="right"]'), null);

    // Overflow at scrollLeft = 0 -> right fade only
    Object.defineProperty(region, 'scrollLeft', { value: 0, configurable: true, writable: true });
    simulateHorizontalOverflow(region, harness, 920, 480);
    assert.equal(container.querySelector('[data-scroll-fade="left"]'), null);
    assert.ok(container.querySelector('[data-scroll-fade="right"]'));

    // Scrolled into middle -> both left and right fades
    Object.defineProperty(region, 'scrollLeft', { value: 180, configurable: true, writable: true });
    fireEvent.scroll(region);
    assert.ok(container.querySelector('[data-scroll-fade="left"]'));
    assert.ok(container.querySelector('[data-scroll-fade="right"]'));

    // Scrolled to far right -> left fade only
    Object.defineProperty(region, 'scrollLeft', { value: 440, configurable: true, writable: true });
    fireEvent.scroll(region);
    assert.ok(container.querySelector('[data-scroll-fade="left"]'));
    assert.equal(container.querySelector('[data-scroll-fade="right"]'), null);
  });

  test('buildMarkdownTableLabel strips inline markdown, summarizes wide tables, and falls back to Analyst response table', () => {
    assert.equal(buildMarkdownTableLabel([]), 'Analyst response table');
    assert.equal(buildMarkdownTableLabel(['   ', '']), 'Analyst response table');
    assert.equal(buildMarkdownTableLabel(['**Player**', '*Role*', '`Fit`']), 'Player, Role, Fit');
    assert.equal(
      buildMarkdownTableLabel(['Player', 'Pos', 'Age', 'Fit', 'Wage', 'Contract']),
      'Player, Pos, Age, Fit (6 columns)',
    );
  });
});
