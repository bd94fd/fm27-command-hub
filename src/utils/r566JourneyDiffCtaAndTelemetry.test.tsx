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
import {
  MobileClubHome,
  resetMobileJourneyDiffCtaTrackingForTests,
} from '../components/shell/MobileClubHome';
import { AutoSyncWorkspace } from '../components/AutoSyncWorkspace';
import type { DeepJourneyReport } from '../services/saveCache';
import { initTelemetry, resetTelemetryStateForTests } from './telemetry';
import { resetUsageSignalStateForTests, setUsageSignalsEnabled } from './usageSignals';

describe('R566: Save Journey diff CTA indicators & telemetry', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
    resetMobileJourneyDiffCtaTrackingForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  afterEach(() => {
    resetMobileJourneyDiffCtaTrackingForTests();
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

    const baseProps = {
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      hasSave: true,
      hydrated: null,
      latestJourneyReport: report,
      hasUnreadJourneyDiff: true,
      players: [],
      matches: [],
      staff: [],
      leagueRecordLabel: '1st',
      leagueStandingSub: '12 pts',
      nextFixture: 'vs Knokke (H)',
      balance: '£1.4M',
      wageSpend: '£9.8K/wk',
      activeShape: '4-3-3 DM Wide',
      onOpenSection: (tab: string, hubPanel?: string) => {
        opened.push({ tab, panel: hubPanel });
      },
      onSelectPlayer: () => {},
      onAskAnalystPrompt: () => {},
      onQuickSync: () => {},
      onOpenKnowledgeBase: () => {},
      onOpenShare: () => {},
    };

    const { rerender } = render(<MobileClubHome {...baseProps} />);

    assert.ok(screen.getByText('New Save Diff'));
    assert.ok(screen.getByText('01/08/2027 → 15/09/2027'));
    assert.ok(screen.getByText('New'));

    // Re-rendering in the same diff state must not duplicate journey_diff_cta_shown
    rerender(<MobileClubHome {...baseProps} nextFixture="vs Lommel (A)" />);

    const journeyButton = screen.getByRole('button', { name: /New Save Diff/i });
    fireEvent.click(journeyButton);

    assert.deepEqual(opened, [{ tab: 'sync', panel: 'journey' }]);
    assert.deepEqual(posthogCalls, [
      {
        event: 'journey_diff_cta_shown',
        properties: { app_version: '1.0.0', source: 'mobile_home_tile' },
      },
      {
        event: 'journey_diff_cta_clicked',
        properties: { app_version: '1.0.0', source: 'mobile_home_tile' },
      },
    ]);

    // Transitioning out of clickable diff state and back re-emits once
    rerender(
      <MobileClubHome {...baseProps} latestJourneyReport={null} hasUnreadJourneyDiff={false} />,
    );
    rerender(<MobileClubHome {...baseProps} latestJourneyReport={report} hasUnreadJourneyDiff />);
    assert.equal(
      posthogCalls.filter(
        (c) => c.event === 'journey_diff_cta_shown' && c.properties?.source === 'mobile_home_tile',
      ).length,
      2,
    );
  });

  test('R848: MobileClubHome deduplicates journey_diff_cta_shown across unmounts/remounts and re-emits on new report or opt-out reset', async () => {
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r848_mobile_home_dedupe_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogCalls.push({ event, properties });
          },
        }),
      },
    );

    const reportOne = {
      clubName: 'KVV Zelzate',
      fromDate: '01/08/2027',
      toDate: '15/09/2027',
    } as unknown as DeepJourneyReport;
    const reportTwo = {
      clubName: 'KVV Zelzate',
      fromDate: '15/09/2027',
      toDate: '01/10/2027',
    } as unknown as DeepJourneyReport;

    const baseProps = {
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      hasSave: true,
      hydrated: null,
      latestJourneyReport: reportOne,
      hasUnreadJourneyDiff: true,
      players: [],
      matches: [],
      staff: [],
      leagueRecordLabel: '1st',
      leagueStandingSub: '12 pts',
      nextFixture: 'vs Knokke (H)',
      balance: '£1.4M',
      wageSpend: '£9.8K/wk',
      activeShape: '4-3-3 DM Wide',
      onOpenSection: () => {},
      onSelectPlayer: () => {},
      onAskAnalystPrompt: () => {},
      onQuickSync: () => {},
      onOpenKnowledgeBase: () => {},
      onOpenShare: () => {},
    };

    const countShown = () =>
      posthogCalls.filter(
        (c) => c.event === 'journey_diff_cta_shown' && c.properties?.source === 'mobile_home_tile',
      ).length;

    // First mount emits once
    const first = render(<MobileClubHome {...baseProps} />);
    assert.equal(countShown(), 1);

    // Unmount and remount with same report (unread true and unread false) must NOT re-emit
    first.unmount();
    const second = render(<MobileClubHome {...baseProps} hasUnreadJourneyDiff={false} />);
    assert.equal(countShown(), 1);
    second.unmount();
    const third = render(<MobileClubHome {...baseProps} hasUnreadJourneyDiff={true} />);
    assert.equal(countShown(), 1);

    // A new report with updated dates emits a fresh impression
    third.unmount();
    const fourth = render(
      <MobileClubHome {...baseProps} saveDate="01/10/2027" latestJourneyReport={reportTwo} />,
    );
    assert.equal(countShown(), 2);

    // Disabling usage signals clears the module key so re-enabling + remounting re-emits
    fourth.unmount();
    setUsageSignalsEnabled(false);
    const fifth = render(
      <MobileClubHome {...baseProps} saveDate="01/10/2027" latestJourneyReport={reportTwo} />,
    );
    assert.equal(countShown(), 2);
    fifth.unmount();

    setUsageSignalsEnabled(true);
    const sixth = render(
      <MobileClubHome {...baseProps} saveDate="01/10/2027" latestJourneyReport={reportTwo} />,
    );
    assert.equal(countShown(), 3);
    sixth.unmount();
  });

  test('AutoSyncWorkspace emits deduplicated journey_diff_cta_shown for hub_tab only when unread badge is visible', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: false });
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r633_hub_tab_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogCalls.push({ event, properties });
          },
        }),
      },
    );

    const { rerender } = render(
      <AutoSyncWorkspace
        isActive={false}
        isMobileHomeOpen={false}
        panel="analyst"
        hasUnreadJourneyDiff={true}
        matches={[]}
        players={[]}
        currentSaveDate="15/09/2027"
        onAddMatch={() => {}}
      />,
    );

    // Hidden workspace must not emit hub_tab impression
    assert.equal(posthogCalls.filter((c) => c.event === 'journey_diff_cta_shown').length, 0);

    // Becoming active emits once
    rerender(
      <AutoSyncWorkspace
        isActive={true}
        isMobileHomeOpen={false}
        panel="analyst"
        hasUnreadJourneyDiff={true}
        matches={[]}
        players={[]}
        currentSaveDate="15/09/2027"
        onAddMatch={() => {}}
      />,
    );
    assert.deepEqual(
      posthogCalls.filter((c) => c.event === 'journey_diff_cta_shown'),
      [
        {
          event: 'journey_diff_cta_shown',
          properties: { app_version: '1.0.0', source: 'hub_tab' },
        },
      ],
    );

    // Re-rendering while still unread does not duplicate
    rerender(
      <AutoSyncWorkspace
        isActive={true}
        isMobileHomeOpen={false}
        panel="analyst"
        hasUnreadJourneyDiff={true}
        matches={[]}
        players={[]}
        currentSaveDate="16/09/2027"
        onAddMatch={() => {}}
      />,
    );
    assert.equal(posthogCalls.filter((c) => c.event === 'journey_diff_cta_shown').length, 1);

    // Clearing unread and receiving a new unread diff emits a second time
    rerender(
      <AutoSyncWorkspace
        isActive={true}
        isMobileHomeOpen={false}
        panel="analyst"
        hasUnreadJourneyDiff={false}
        matches={[]}
        players={[]}
        currentSaveDate="16/09/2027"
        onAddMatch={() => {}}
      />,
    );
    rerender(
      <AutoSyncWorkspace
        isActive={true}
        isMobileHomeOpen={false}
        panel="analyst"
        hasUnreadJourneyDiff={true}
        matches={[]}
        players={[]}
        currentSaveDate="17/09/2027"
        onAddMatch={() => {}}
      />,
    );
    assert.equal(posthogCalls.filter((c) => c.event === 'journey_diff_cta_shown').length, 2);
  });
});
