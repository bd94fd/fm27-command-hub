/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { MobileSubTabBar } from '../components/mobile/MobileSubTabBar';
import { MobileClubHome } from '../components/shell/MobileClubHome';
import type { DeepJourneyReport } from '../services/saveCache';
import { initTelemetry, resetTelemetryStateForTests } from './telemetry';
import { resetUsageSignalStateForTests } from './usageSignals';

describe('R566: Save Journey diff CTA indicators & telemetry', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  afterEach(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  });

  test('MobileSubTabBar renders unread badge dot + sr-only label only when inactive', () => {
    const items = [
      { id: 'analyst', label: 'Analyst' },
      { id: 'journey', label: 'Journey', badge: true, badgeLabel: 'New save diff available' },
    ] as const;

    const { rerender, container } = render(
      <MobileSubTabBar
        ariaLabel="Hub sections"
        items={[...items]}
        activeId="analyst"
        onChange={() => {}}
      />,
    );

    const dot = container.querySelector('[data-unread-badge="true"]');
    assert.ok(dot, 'expected unread indicator dot when Journey tab is inactive');
    assert.equal(dot.getAttribute('aria-hidden'), 'true');
    assert.ok(screen.getByText(/New save diff available/));

    // Switching to Journey hides the unread dot
    rerender(
      <MobileSubTabBar
        ariaLabel="Hub sections"
        items={[...items]}
        activeId="journey"
        onChange={() => {}}
      />,
    );
    assert.equal(container.querySelector('[data-unread-badge="true"]'), null);
  });

  test('MobileClubHome highlights unread save diff on Journey tile and tracks mobile_home_tile click', async () => {
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r566_mobile_home_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogCalls.push({ event, properties });
          },
        }),
      },
    );

    const opened: Array<{ tab: string; panel?: string }> = [];
    const report = {
      fromDate: '01/08/2027',
      toDate: '15/09/2027',
    } as unknown as DeepJourneyReport;

    render(
      <MobileClubHome
        clubName="KVV Zelzate"
        saveDate="15/09/2027"
        hasSave={true}
        hydrated={null}
        latestJourneyReport={report}
        hasUnreadJourneyDiff={true}
        players={[]}
        matches={[]}
        staff={[]}
        leagueRecordLabel="1st"
        leagueStandingSub="12 pts"
        nextFixture="vs Knokke (H)"
        balance="£1.4M"
        wageSpend="£9.8K/wk"
        activeShape="4-3-3 DM Wide"
        onOpenSection={(tab, hubPanel) => {
          opened.push({ tab, panel: hubPanel });
        }}
        onSelectPlayer={() => {}}
        onAskAnalystPrompt={() => {}}
        onQuickSync={() => {}}
        onOpenKnowledgeBase={() => {}}
        onOpenShare={() => {}}
      />,
    );

    assert.ok(screen.getByText('New Save Diff'));
    assert.ok(screen.getByText('01/08/2027 → 15/09/2027'));
    assert.ok(screen.getByText('New'));

    const journeyButton = screen.getByRole('button', { name: /New Save Diff/i });
    fireEvent.click(journeyButton);

    assert.deepEqual(opened, [{ tab: 'sync', panel: 'journey' }]);
    assert.deepEqual(posthogCalls, [
      {
        event: 'journey_diff_cta_clicked',
        properties: { source: 'mobile_home_tile' },
      },
    ]);
  });
});
