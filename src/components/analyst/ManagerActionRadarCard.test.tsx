/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../../test/focusPreservation';
import {
  makeComponentHydratedSave,
  makeComponentSquad,
  makeComponentStaff,
} from '../../test/componentFixtures';
import { WorkspaceSessionProvider } from '../../context/WorkspaceSessionContext';
import { clearAllCompanionStores } from '../../services/companionStores';
import { resetCrossTabSyncForTests } from '../../services/crossTabSync';
import type { DeepJourneyReport } from '../../services/saveCache';
import { FM27_RADAR_DISMISSALS_KEY } from '../../utils/managerActionRadarDismissalsSchema';
import type { NavigationDescriptor } from '../../utils/navigationUrl';
import {
  initTelemetry,
  resetTelemetryStateForTests,
  type AnalystPromptSourceValue,
} from '../../utils/telemetry';
import { resetUsageSignalStateForTests } from '../../utils/usageSignals';
import { ManagerActionRadarCard } from './ManagerActionRadarCard';

function makeRichHydratedSave() {
  const base = makeComponentHydratedSave();
  return {
    ...base,
    activeSuspensions: [{ playerName: 'Suspended CM', matchesRemaining: 1 }],
    loansOut: [
      {
        name: 'Loaned Striker',
        loanClub: 'Coventry',
        minutes: 10,
        rating: 6.3,
        parentContractMonthsLeft: 5,
        loanMonthsLeft: 5,
      },
    ],
    governance: {
      clubPromises: [
        {
          id: 'cp-1',
          subject: 'Improve Attacking Coaching',
          targetName: 'Board',
          status: 'breached',
          dueDate: '2027-01-20',
          source: 'board',
        },
      ],
      playerPromiseAudits: [
        {
          playerName: 'Star Winger',
          promisedPlayingTime: 'Star Player',
          actualMinutesSharePct: 30,
          expectedMinMinutesSharePct: 75,
          status: 'breached',
        },
      ],
      pendingContractRenewals: [{ playerName: 'Midfielder' }],
      agentContractDiscussions: [],
    },
    decodedPayload: {
      ...base.decodedPayload,
      meta: {
        ...base.decodedPayload?.meta,
        clubName: 'Brighton',
        saveDate: '2027-01-15',
      },
      finances: {
        ...base.decodedPayload?.finances,
        wagePayrollWeekly: 1_250_000,
        wageBudgetWeekly: 1_000_000,
      },
    },
  } as unknown as ReturnType<typeof makeComponentHydratedSave>;
}

describe('ManagerActionRadarCard interactive component tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders nothing when no save is loaded', () => {
    const { container } = render(
      <ManagerActionRadarCard hydrated={null} players={[]} staff={[]} saveDate="--" />,
    );
    assert.equal(container.innerHTML, '');
  });

  test('renders tiered radar with urgent badge, compared-with subtitle, filter pills, 5-row cap, deep links, Ask Analyst, and per-save dismiss/restore', () => {
    const navigated: NavigationDescriptor[] = [];
    const askedPrompts: string[] = [];
    const hydrated = makeRichHydratedSave();
    const players = makeComponentSquad().map((p, idx) =>
      idx === 0 ? { ...p, status: 'Injured' as const, expires: '30/06/2027' } : p,
    );
    const staff = [makeComponentStaff({ expires: '30/05/2027' })];
    const journey = {
      fromDate: '2026-12-01',
      baseDiff: { kpiDeltas: { clubWagePayrollDeltaPw: 8_000 } },
    } as unknown as DeepJourneyReport;

    const { unmount } = render(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={hydrated}
        players={players}
        staff={staff}
        saveDate="2027-01-15"
        latestJourneyReport={journey}
        onNavigate={(target) => navigated.push(target)}
        onAskAnalyst={(prompt) => askedPrompts.push(prompt)}
      />,
    );

    assert.ok(screen.getByText(/Manager Action Radar/i));
    assert.ok(screen.getByText('Compared with 2026-12-01'));
    assert.ok(screen.getByTestId('radar-urgent-badge').textContent?.includes('Act Now'));
    assert.ok(screen.getByTestId('radar-soon-badge').textContent?.includes('Soon'));
    assert.ok(screen.getByTestId('radar-fyi-badge').textContent?.includes('FYI'));

    // R819: Desktop defaults to compact summary strip with single-row preview & one-click Ask Analyst / expand
    assert.equal(screen.queryByTestId('radar-alert-list'), null);
    const compactPreview = screen.getByTestId('radar-compact-preview');
    assert.ok(compactPreview.textContent?.includes('Club Promise Urgent'));
    fireEvent.click(screen.getByRole('button', { name: 'Ask Analyst about Club Promise Urgent' }));
    assert.equal(askedPrompts.length, 1);
    assert.ok(askedPrompts[0]?.includes('Improve Attacking Coaching'));

    // One-click expand opens full filterable list
    fireEvent.click(screen.getByRole('button', { name: /^View all \(\d+\)$/ }));
    assert.ok(screen.getByTestId('radar-alert-list'));

    // Default top-5 cap with Show N more toggle
    const initialRows = screen.getAllByTestId(/^radar-row-/);
    assert.equal(initialRows.length, 5);
    const showMoreBtn = screen.getByRole('button', { name: /Show \d+ more/i });
    fireEvent.click(showMoreBtn);
    assert.ok(screen.getAllByTestId(/^radar-row-/).length > 5);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    assert.equal(screen.getAllByTestId(/^radar-row-/).length, 5);

    // Filter by FYI tier
    const fyiFilter = screen.getByRole('button', { name: /^FYI \(\d+\)$/ });
    fireEvent.click(fyiFilter);
    assert.equal(fyiFilter.getAttribute('aria-pressed'), 'true');
    assert.ok(screen.getByText('Contract Negotiations'));

    // Switch back to All
    fireEvent.click(screen.getByRole('button', { name: /^All \(\d+\)$/ }));

    // Deep link CTA and Ask Analyst secondary action
    const clubPromiseRow = screen.getByTestId('radar-row-promises-club');
    const playingTimeRow = screen.getByTestId('radar-row-promises-playing-time');
    const clubPromiseBtn = clubPromiseRow.querySelector('button');
    const playingTimeBtn = playingTimeRow.querySelector('button');
    assert.equal(clubPromiseBtn?.textContent, 'Open Promises');
    assert.equal(playingTimeBtn?.textContent, 'Open Promises');
    fireEvent.click(clubPromiseBtn!);
    fireEvent.click(playingTimeBtn!);
    assert.deepEqual(navigated[0], { tab: 'sync', panel: 'finances' });
    assert.deepEqual(navigated[1], { tab: 'sync', panel: 'finances' });

    fireEvent.click(screen.getByRole('button', { name: 'Ask Analyst about Club Promise Urgent' }));
    assert.equal(askedPrompts.length, 2);
    assert.ok(askedPrompts[1]?.includes('Improve Attacking Coaching'));

    // Dismiss one alert and verify Restore button appears
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Club Promise Urgent' }));
    assert.equal(screen.queryByTestId('radar-row-promises-club'), null);
    assert.ok(screen.getByRole('button', { name: /Restore 1 dismissed/i }));

    // Collapse & expand card via DisclosureButton
    const collapseBtn = screen.getByRole('button', { name: 'Collapse Manager Action Radar' });
    assert.equal(collapseBtn.getAttribute('aria-expanded'), 'true');
    fireEvent.click(collapseBtn);
    assert.equal(screen.queryByTestId('radar-alert-list'), null);
    const expandBtn = screen.getByRole('button', { name: 'Expand Manager Action Radar' });
    assert.equal(expandBtn.getAttribute('aria-expanded'), 'false');
    fireEvent.click(expandBtn);
    assert.ok(screen.getByTestId('radar-alert-list'));

    // Remount with same saveDate persists dismissal
    unmount();
    const { rerender } = render(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={hydrated}
        players={players}
        staff={staff}
        saveDate="2027-01-15"
        latestJourneyReport={journey}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand Manager Action Radar' }));
    assert.equal(screen.queryByTestId('radar-row-promises-club'), null);

    // Restore dismissed alert
    fireEvent.click(screen.getByRole('button', { name: /Restore 1 dismissed/i }));
    assert.ok(screen.getByTestId('radar-row-promises-club'));

    // Dismiss again, then advance saveDate -> automatically resets!
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Club Promise Urgent' }));
    assert.equal(screen.queryByTestId('radar-row-promises-club'), null);
    rerender(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={hydrated}
        players={players}
        staff={staff}
        saveDate="2027-02-01"
        latestJourneyReport={journey}
      />,
    );
    assert.ok(screen.getByTestId('radar-row-promises-club'));
  });

  test('R832: undated Squad View imports support dismiss/restore and reset on club switch or dated save', () => {
    const hydrated = makeRichHydratedSave();
    const players = makeComponentSquad();
    const staff = [makeComponentStaff({ expires: '30/05/2027' })];

    const { rerender } = render(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={hydrated}
        players={players}
        staff={staff}
        saveDate="--"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^View all \(\d+\)$/ }));
    assert.ok(screen.getByTestId('radar-row-promises-club'));

    // Dismiss works immediately on undated save
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Club Promise Urgent' }));
    assert.equal(screen.queryByTestId('radar-row-promises-club'), null);
    assert.ok(screen.getByRole('button', { name: /Restore 1 dismissed/i }));

    // Restore brings it back
    fireEvent.click(screen.getByRole('button', { name: /Restore 1 dismissed/i }));
    assert.ok(screen.getByTestId('radar-row-promises-club'));

    // Dismiss again, then switch to a dated save -> resets cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Club Promise Urgent' }));
    assert.equal(screen.queryByTestId('radar-row-promises-club'), null);
    rerender(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={hydrated}
        players={players}
        staff={staff}
        saveDate="2027-01-15"
      />,
    );
    assert.ok(screen.getByTestId('radar-row-promises-club'));
  });

  test('R832: clearing the last alert in a filtered tier renders only one Restore button, while clearing all alerts keeps the empty-state Restore button', () => {
    const hydrated = makeRichHydratedSave();
    const players = makeComponentSquad();
    const staff = [makeComponentStaff({ expires: '30/05/2027' })];

    render(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={hydrated}
        players={players}
        staff={staff}
        saveDate="2027-01-15"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^View all \(\d+\)$/ }));
    // Filter to FYI (only 1 alert: Contract Negotiations) while Act Now / Soon remain active
    fireEvent.click(screen.getByRole('button', { name: /^FYI \(1\)$/ }));
    assert.ok(screen.getByText('Contract Negotiations'));

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Contract Negotiations' }));
    assert.ok(screen.getByText('No FYI alerts active right now.'));
    assert.equal(
      screen.getAllByRole('button', { name: /Restore 1 dismissed/i }).length,
      1,
      'Expected a single Restore button in the filter strip when other tiers still have alerts',
    );

    // Dismissing all remaining alerts hides the filter strip and shows the single empty-state Restore button
    fireEvent.click(screen.getByRole('button', { name: /^All \(\d+\)$/ }));
    for (let guard = 0; guard < 12; guard += 1) {
      const dismissButtons = screen.queryAllByRole('button', { name: /^Dismiss / });
      if (dismissButtons.length === 0) break;
      fireEvent.click(dismissButtons[0]!);
    }
    assert.ok(screen.getByText(/All \d+ alerts? dismissed for this save\./));
    assert.equal(
      screen.getAllByRole('button', { name: /Restore \d+ dismissed/i }).length,
      1,
      'Expected the empty-state Restore button when all alerts are dismissed',
    );
  });

  test('R819: preserves expanded default on mobile viewports', () => {
    harness.cleanup();
    harness = createComponentTestHarness({
      width: 390,
      height: 844,
      matchMedia: (query) => query.includes('max-width: 1023px'),
    });
    const hydrated = makeRichHydratedSave();

    render(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={hydrated}
        players={makeComponentSquad()}
        staff={[makeComponentStaff({ expires: '30/05/2027' })]}
        saveDate="2027-01-15"
      />,
    );

    assert.ok(screen.getByTestId('radar-alert-list'));
    assert.equal(screen.queryByTestId('radar-compact-preview'), null);
    assert.equal(screen.getByRole('heading', { level: 2, name: /Since Last Save/i }).tagName, 'H2');
  });

  test('renders clean empty state when no alerts are active', () => {
    const cleanHydrated = {
      ...makeComponentHydratedSave(),
      activeSuspensions: [],
      loansOut: [],
      financialRunway: null,
      governance: {
        clubPromises: [],
        playerPromiseAudits: [],
        pendingContractRenewals: [],
        agentContractDiscussions: [],
      },
      decodedPayload: {
        ...makeComponentHydratedSave().decodedPayload,
        finances: {
          wagePayrollWeekly: 500_000,
          wageBudgetWeekly: 1_000_000,
        },
      },
    } as unknown as ReturnType<typeof makeComponentHydratedSave>;

    render(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={cleanHydrated}
        players={[]}
        staff={[]}
        saveDate="2027-01-15"
      />,
    );

    assert.equal(screen.getByRole('heading', { level: 3, name: /Since Last Save/i }).tagName, 'H3');
    assert.ok(screen.getByText('All Clear'));
    assert.ok(screen.getByText('No urgent club risks detected on this save.'));
  });

  test('R826: useManagerActionRadar refreshes dismissals, mentoring groups, and shortlist quotes on sessionResetNonce, same-tab clear, and cross-tab updates', () => {
    const channels: Array<{ onmessage: ((ev: { data: unknown }) => void) | null }> = [];
    class FakeBroadcastChannel {
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      constructor() {
        channels.push(this);
      }
      postMessage() {}
      close() {
        const idx = channels.indexOf(this);
        if (idx >= 0) channels.splice(idx, 1);
      }
    }
    const win = window as unknown as Record<string, unknown>;
    const prevBroadcastChannel = win.BroadcastChannel;
    win.BroadcastChannel = FakeBroadcastChannel;
    resetCrossTabSyncForTests('tab-radar-ui-r826');

    const backing = new Map<string, string>();
    const persistentStorage = {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backing.set(key, value);
      },
      removeItem: (key: string) => {
        backing.delete(key);
      },
    };

    const hydrated = makeRichHydratedSave();
    const players = makeComponentSquad();
    const staff = [makeComponentStaff({ expires: '30/05/2027' })];

    try {
      const { rerender } = render(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:brighton"
          sessionResetNonce={0}
          storage={persistentStorage}
        >
          <ManagerActionRadarCard
            clubName="Brighton"
            hydrated={hydrated}
            players={players}
            staff={staff}
            saveDate="2027-01-15"
          />
        </WorkspaceSessionProvider>,
      );

      // Expand to inspect alert rows
      fireEvent.click(screen.getByRole('button', { name: /^View all \(\d+\)$/ }));
      assert.ok(screen.getByTestId('radar-row-promises-club'));

      // 1. Dismiss an alert, then clearAllCompanionStores -> same-tab listener immediately restores it
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss Club Promise Urgent' }));
      assert.ok(screen.queryByTestId('radar-row-promises-club') === null);

      act(() => {
        clearAllCompanionStores(persistentStorage);
      });
      assert.ok(screen.getByTestId('radar-row-promises-club'));

      // 2. External cross-tab radarDismissals message hides the alert without reload
      persistentStorage.setItem(
        FM27_RADAR_DISMISSALS_KEY,
        JSON.stringify({
          v: 1,
          clubs: { 'club:brighton': { saveDate: '2027-01-15', alertIds: ['promises-club'] } },
        }),
      );
      act(() => {
        for (const ch of [...channels]) {
          ch.onmessage?.({
            data: {
              storeId: 'radarDismissals',
              revision: 1,
              sourceTabId: 'other-tab',
              syncedAt: '2027-01-15T12:00:00.000Z',
            },
          });
        }
      });
      assert.ok(screen.queryByTestId('radar-row-promises-club') === null);

      // 3. Incrementing sessionResetNonce after storage wipe re-reads dismissals cleanly
      persistentStorage.removeItem(FM27_RADAR_DISMISSALS_KEY);
      rerender(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:brighton"
          sessionResetNonce={1}
          storage={persistentStorage}
        >
          <ManagerActionRadarCard
            clubName="Brighton"
            hydrated={hydrated}
            players={players}
            staff={staff}
            saveDate="2027-01-15"
          />
        </WorkspaceSessionProvider>,
      );
      assert.ok(screen.getByTestId('radar-row-promises-club'));
    } finally {
      resetCrossTabSyncForTests();
      win.BroadcastChannel = prevBroadcastChannel;
    }
  });

  test('R837: emits desktop_hub Action Radar telemetry and passes action_radar prompt source to onAskAnalyst', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r837_desktop_radar' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const askedCalls: Array<{ prompt: string; source?: AnalystPromptSourceValue }> = [];
    const navigated: NavigationDescriptor[] = [];
    const hydrated = makeRichHydratedSave();
    const players = makeComponentSquad().map((p, idx) =>
      idx === 0 ? { ...p, status: 'Injured' as const, expires: '30/06/2027' } : p,
    );
    const staff = [makeComponentStaff({ expires: '30/05/2027' })];

    render(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={hydrated}
        players={players}
        staff={staff}
        saveDate="2027-01-15"
        onNavigate={(target) => navigated.push(target)}
        onAskAnalyst={(prompt, source) => askedCalls.push({ prompt, source })}
      />,
    );

    // 1. Compact preview Ask Analyst handoff
    fireEvent.click(screen.getByRole('button', { name: 'Ask Analyst about Club Promise Urgent' }));
    assert.equal(askedCalls.length, 1);
    assert.equal(askedCalls[0]?.source, 'action_radar');

    // 2. Expand via View all -> card_collapse expanded: true
    fireEvent.click(screen.getByRole('button', { name: /^View all \(\d+\)$/ }));

    // 3. Show more / Show fewer -> show_all_rows
    fireEvent.click(screen.getByRole('button', { name: /Show \d+ more/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));

    // 4. Filter pill: clicking already-active All is a no-op; clicking FYI emits action_radar_filtered
    fireEvent.click(screen.getByRole('button', { name: /^All \(\d+\)$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^FYI \(\d+\)$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^All \(\d+\)$/ }));

    // 5. Alert deep-link CTA
    const clubPromiseRow = screen.getByTestId('radar-row-promises-club');
    fireEvent.click(clubPromiseRow.querySelector('button')!);
    assert.deepEqual(navigated[0], { tab: 'sync', panel: 'finances' });

    // 6. Dismiss alert & Restore dismissed
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Club Promise Urgent' }));
    fireEvent.click(screen.getByRole('button', { name: /Restore 1 dismissed/i }));

    // 7. Collapse card via DisclosureButton
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Manager Action Radar' }));

    assert.deepEqual(
      captured.map((entry) => entry.event),
      [
        'action_radar_analyst_handoff',
        'action_radar_panel_toggled',
        'action_radar_panel_toggled',
        'action_radar_panel_toggled',
        'action_radar_filtered',
        'action_radar_filtered',
        'action_radar_alert_clicked',
        'action_radar_alert_dismissed',
        'action_radar_dismissed_restored',
        'action_radar_panel_toggled',
      ],
    );
    const stripAppVersion = (props?: Record<string, unknown>) => {
      const { app_version: _appVersion, ...rest } = props ?? {};
      return rest;
    };
    assert.deepEqual(stripAppVersion(captured[0].properties), {
      surface: 'desktop_hub',
      tier: 'act_now',
      domain: 'promises',
    });
    assert.deepEqual(stripAppVersion(captured[1].properties), {
      surface: 'desktop_hub',
      control: 'card_collapse',
      expanded: true,
    });
    assert.deepEqual(stripAppVersion(captured[2].properties), {
      surface: 'desktop_hub',
      control: 'show_all_rows',
      expanded: true,
    });
    assert.deepEqual(stripAppVersion(captured[3].properties), {
      surface: 'desktop_hub',
      control: 'show_all_rows',
      expanded: false,
    });
    assert.equal(captured[4].properties?.tier_filter, 'fyi');
    assert.equal(captured[5].properties?.tier_filter, 'all');
    assert.deepEqual(stripAppVersion(captured[6].properties), {
      surface: 'desktop_hub',
      tier: 'act_now',
      domain: 'promises',
      target_tab: 'sync',
    });
    assert.equal(captured[7].properties?.surface, 'desktop_hub');
    assert.equal(captured[7].properties?.tier, 'act_now');
    assert.equal(captured[7].properties?.domain, 'promises');
    assert.equal(typeof captured[7].properties?.remaining_count, 'number');
    assert.deepEqual(stripAppVersion(captured[8].properties), {
      surface: 'desktop_hub',
      restored_count: 1,
    });
    assert.deepEqual(stripAppVersion(captured[9].properties), {
      surface: 'desktop_hub',
      control: 'card_collapse',
      expanded: false,
    });

    const serialized = JSON.stringify(captured);
    assert.equal(serialized.includes('Brighton'), false);
    assert.equal(serialized.includes('Improve Attacking Coaching'), false);
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  test('R839: alert action group and navigation CTA wrap cleanly for 200% mobile zoom while keeping 44px touch targets', () => {
    const hydrated = makeRichHydratedSave();
    const players = makeComponentSquad().map((p, idx) =>
      idx === 0 ? { ...p, status: 'Injured' as const, expires: '30/06/2027' } : p,
    );
    const staff = [makeComponentStaff({ expires: '30/05/2027' })];

    render(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={hydrated}
        players={players}
        staff={staff}
        saveDate="2027-01-15"
        onNavigate={() => {}}
        onAskAnalyst={() => {}}
      />,
    );

    const expandBtn = screen.getByRole('button', { name: /Expand Manager Action Radar/i });
    fireEvent.click(expandBtn);

    const alertList = screen.getByTestId('radar-alert-list');
    const ctaButtons = Array.from(alertList.querySelectorAll('button')).filter(
      (btn): btn is HTMLButtonElement =>
        btn instanceof HTMLElement && /^Open\s+/.test((btn.textContent ?? '').trim()),
    );
    assert.ok(ctaButtons.length > 0, 'Expected at least one navigation CTA button');

    for (const cta of ctaButtons) {
      assert.match(cta.className, /\bmax-w-full\b/);
      assert.match(cta.className, /\bwhitespace-normal\b/);
      assert.match(cta.className, /\bsm:whitespace-nowrap\b/);
      assert.match(cta.className, /\bmin-h-\[44px\]/);

      const actionGroup = cta.parentElement;
      assert.ok(actionGroup, 'Expected action group wrapper around CTA button');
      assert.match(actionGroup.className, /\bflex-wrap\b/);
      assert.match(actionGroup.className, /\bw-full\b/);
      assert.match(actionGroup.className, /\bmin-w-0\b/);
      assert.match(actionGroup.className, /\bsm:w-auto\b/);
      assert.match(actionGroup.className, /\bsm:flex-nowrap\b/);
      assert.match(actionGroup.className, /\bsm:shrink-0\b/);
    }
  });

  test('R840: disambiguates duplicate CTA buttons with Label in Name and mounts quiet-on-mount FilterResultsStatus outside expand/restore controls', () => {
    const hydrated = makeRichHydratedSave();
    const players = makeComponentSquad();
    const staff = [makeComponentStaff({ expires: '30/05/2027' })];

    render(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={hydrated}
        players={players}
        staff={staff}
        saveDate="2027-01-15"
        onNavigate={() => {}}
      />,
    );

    // Persistent live region is mounted even while collapsed and stays quiet on initial mount
    const liveStatus = screen.getByTestId('manager-action-radar-status');
    assert.equal(liveStatus.getAttribute('role'), 'status');
    assert.equal(liveStatus.getAttribute('aria-live'), 'polite');
    assert.equal(liveStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(liveStatus.textContent, '');
    assert.equal(liveStatus.querySelector('button'), null);

    fireEvent.click(screen.getByRole('button', { name: /^View all \(\d+\)$/ }));

    // Duplicate-label CTA buttons ("Open Promises") have distinct accessible names starting with visible label
    const clubPromiseCta = screen.getByRole('button', {
      name: 'Open Promises — Club Promise Urgent',
    });
    const playingTimeCta = screen.getByRole('button', {
      name: 'Open Promises — Playing-Time Promise Breached',
    });
    assert.equal(clubPromiseCta.textContent, 'Open Promises');
    assert.equal(playingTimeCta.textContent, 'Open Promises');
    assert.ok(clubPromiseCta.getAttribute('aria-label')?.startsWith('Open Promises'));
    assert.ok(playingTimeCta.getAttribute('aria-label')?.startsWith('Open Promises'));

    // Filtering updates live region
    fireEvent.click(screen.getByRole('button', { name: /^FYI \(1\)$/ }));
    assert.match(liveStatus.textContent ?? '', /Showing 1 FYI alert of \d+ active\./);

    // Dismissing last alert in FYI tier announces empty tier state
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Contract Negotiations' }));
    assert.match(liveStatus.textContent ?? '', /^0 FYI alerts active of \d+ total\.$/);

    // Restoring dismissed alert announces updated active count
    fireEvent.click(screen.getByRole('button', { name: /Restore 1 dismissed/i }));
    assert.match(liveStatus.textContent ?? '', /Showing 1 FYI alert of \d+ active\./);
  });

  test('R841: hands focus across Dismiss alert and Restore N dismissed without dropping to document.body', () => {
    const hydrated = makeRichHydratedSave();
    const players = makeComponentSquad();
    const staff = [makeComponentStaff({ expires: '30/05/2027' })];

    render(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={hydrated}
        players={players}
        staff={staff}
        saveDate="2027-01-15"
        onNavigate={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^View all \(\d+\)$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^FYI \(1\)$/ }));

    const dismissBtn = screen.getByRole('button', { name: 'Dismiss Contract Negotiations' });
    activateAndAssertFocusPreserved(dismissBtn, {
      label: 'ManagerActionRadarCard Dismiss last visible alert',
      expectTarget: (el) => el.textContent?.includes('Restore 1 dismissed') ?? false,
      expectedDescription: 'Restore 1 dismissed button',
    });

    const restoreBtn = screen.getByRole('button', { name: /Restore 1 dismissed/i });
    activateAndAssertFocusPreserved(restoreBtn, {
      label: 'ManagerActionRadarCard Restore 1 dismissed',
      expectTarget: (el) => el.tagName === 'BUTTON',
      expectedDescription: 'first restored alert button',
    });
  });

  test('R846: preserves highest active severity tone on expanded header badge (fyi -> info, soon -> warning, actNow -> critical, 0 -> positive)', () => {
    const base = makeComponentHydratedSave();

    // 1. FYI-only save: pendingContractRenewals emits a single FYI alert
    const fyiOnlyHydrated = {
      ...base,
      governance: {
        clubPromises: [],
        playerPromiseAudits: [],
        pendingContractRenewals: [{ playerName: 'Midfielder' }],
        agentContractDiscussions: [],
      },
    } as unknown as ReturnType<typeof makeComponentHydratedSave>;

    const { rerender } = render(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={fyiOnlyHydrated}
        players={[]}
        staff={[]}
        saveDate="2027-01-15"
      />,
    );

    // Collapsed FYI badge uses info (sky)
    const collapsedFyi = screen.getByTestId('radar-fyi-badge');
    assert.match(collapsedFyi.className, /\bbg-sky-/);

    // Expand -> expanded header badge stays info (sky), NOT warning (amber)
    fireEvent.click(screen.getByRole('button', { name: 'Expand Manager Action Radar' }));
    const expandedFyiBadge = screen.getByText(/1 Active/);
    assert.match(expandedFyiBadge.className, /\bbg-sky-/);
    assert.doesNotMatch(expandedFyiBadge.className, /\bbg-amber-/);

    // 2. Soon-only save (no actNow): staff expiring soon emits a Soon alert
    rerender(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={fyiOnlyHydrated}
        players={[]}
        staff={[makeComponentStaff({ expires: '30/05/2027' })]}
        saveDate="2027-01-15"
      />,
    );
    const expandedSoonBadge = screen.getByText(/\d+ Active/);
    assert.match(expandedSoonBadge.className, /\bbg-amber-/);

    // 3. Act Now save -> critical (rose)
    rerender(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={makeRichHydratedSave()}
        players={makeComponentSquad()}
        staff={[]}
        saveDate="2027-01-15"
      />,
    );
    const expandedCriticalBadge = screen.getByTestId('radar-urgent-badge');
    assert.match(expandedCriticalBadge.className, /\bbg-rose-/);

    // 4. Zero alerts -> positive (emerald)
    const cleanHydrated = {
      ...base,
      governance: {
        clubPromises: [],
        playerPromiseAudits: [],
        pendingContractRenewals: [],
        agentContractDiscussions: [],
      },
    } as unknown as ReturnType<typeof makeComponentHydratedSave>;
    rerender(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={cleanHydrated}
        players={[]}
        staff={[]}
        saveDate="2027-01-15"
      />,
    );
    const allClearBadge = screen.getByText('All Clear');
    assert.match(allClearBadge.className, /\bbg-emerald-/);
  });

  test('R854: useManagerActionRadar refreshes immediately on same-tab quote and mentoring updates in persistent and Demo Mode storage without leakage', async () => {
    const { createMemoryStorage } = await import('../../utils/browserStorage');
    const { writeShortlistAgentQuotes } = await import('../../utils/shortlistAgentQuotesSchema');
    const {
      clearClubMentoringPlan,
      normalizeMentoringClubKey,
      writeClubMentoringPlan,
      writeClubObservedMentoringGroups,
    } = await import('../../services/mentoringPlan');
    const { replaceCompanionStores } = await import('../../services/companionStores');

    const base = makeComponentHydratedSave();
    const radarHydrated = {
      ...base,
      governance: {
        clubPromises: [],
        playerPromiseAudits: [],
        pendingContractRenewals: [],
        agentContractDiscussions: [],
      },
      decodedPayload: {
        ...base.decodedPayload,
        meta: {
          ...base.decodedPayload?.meta,
          clubName: 'Brighton',
          saveDate: '2027-01-15',
        },
        finances: {
          ...base.decodedPayload?.finances,
          wagePayrollWeekly: 800_000,
          wageBudgetWeekly: 1_200_000,
        },
        mentoring: [],
        recruitmentTargets: [
          {
            uid: 801,
            name: 'Target Reopened',
            age: 22,
            nationality: 'England',
            primaryPosition: 'M (C)',
            secondaryPositions: [],
            currentClub: 'Free Agent',
            personality: 'Resolute',
            currentWagePw: 0,
            transferValue: 0,
            transferValueState: 'zero',
            isFreeAgent: true,
            contractExpiryMonths: 0,
            expires: '',
            demandedWageEur: 5_000,
            attributes: {},
          },
        ],
      },
    } as unknown as ReturnType<typeof makeComponentHydratedSave>;

    const persistentBacking = new Map<string, string>();
    const persistentStorage = {
      getItem: (key: string) => persistentBacking.get(key) ?? null,
      setItem: (key: string, value: string) => {
        persistentBacking.set(key, value);
      },
      removeItem: (key: string) => {
        persistentBacking.delete(key);
      },
    };
    const demoStorage = createMemoryStorage();
    const clubKey = normalizeMentoringClubKey('Brighton');

    const { unmount } = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey={clubKey}
        sessionResetNonce={0}
        storage={persistentStorage}
      >
        <ManagerActionRadarCard
          clubName="Brighton"
          hydrated={radarHydrated}
          players={[]}
          staff={[]}
          saveDate="2027-01-15"
        />
      </WorkspaceSessionProvider>,
    );

    // Initially clean (All Clear)
    assert.ok(screen.getByText('All Clear'));

    // 1. Same-tab writeClubObservedMentoringGroups triggers mentoring-broken alert immediately
    act(() => {
      writeClubObservedMentoringGroups(persistentStorage, clubKey, [
        { groupNumber: 1, label: 'Leadership Unit', members: ['L. Dunk', 'J. van Hecke'] },
      ]);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Expand Manager Action Radar' }));
    assert.ok(screen.getByTestId('radar-row-mentoring-broken'));

    // 2. Same-tab writeShortlistAgentQuotes triggers shortlist-reopened alert immediately
    act(() => {
      writeShortlistAgentQuotes(
        {
          '801': {
            targetUid: 801,
            interest: 'not_interested',
            dealType: 'permanent',
            quotedWagePw: 12_000,
            quotedFee: 2_000_000,
            updatedAt: '2026-12-01',
            dismissReason: 'too_expensive',
            dismissedAt: '2026-12-01',
            dismissedSaveDate: '2026-12-01',
            dismissedClubName: 'Brighton',
            dismissedWageBudgetWeekly: 700_000,
          },
        },
        persistentStorage,
      );
    });
    assert.ok(screen.getByTestId('radar-row-shortlist-reopened'));

    // 3. Same-tab clearClubMentoringPlan removes mentoring-broken immediately
    act(() => {
      clearClubMentoringPlan(persistentStorage, clubKey);
    });
    assert.ok(screen.queryByTestId('radar-row-mentoring-broken') === null);
    assert.ok(screen.getByTestId('radar-row-shortlist-reopened'));

    // 4. Same-tab replaceCompanionStores({}) clears shortlist-reopened immediately
    act(() => {
      replaceCompanionStores({}, persistentStorage, { silentCrossTab: true });
    });
    assert.ok(screen.queryByTestId('radar-row-shortlist-reopened') === null);
    assert.ok(screen.getByText('All Clear'));

    // 5. Writing to Demo Mode storage does not affect persistent radar
    act(() => {
      writeClubMentoringPlan(demoStorage, clubKey, {
        groups: [{ id: 'g1', label: 'Demo', mentorIds: ['m1'], menteeIds: ['y1'], applied: true }],
        updatedAt: '2027-01-15T12:00:00.000Z',
        lastObservedActiveGroups: [
          { groupNumber: 1, label: 'Demo Group', members: ['Demo Mentor', 'Demo Mentee'] },
        ],
      });
    });
    assert.ok(screen.getByText('All Clear'));
    unmount();

    // 6. Demo Mode radar refreshes immediately on Demo Mode writes and clears
    render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey={clubKey}
        sessionResetNonce={0}
        storage={demoStorage}
      >
        <ManagerActionRadarCard
          clubName="Brighton"
          hydrated={radarHydrated}
          players={[]}
          staff={[]}
          saveDate="2027-01-15"
        />
      </WorkspaceSessionProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand Manager Action Radar' }));
    assert.ok(screen.getByTestId('radar-row-mentoring-broken'));

    act(() => {
      clearClubMentoringPlan(demoStorage, clubKey);
    });
    assert.ok(screen.queryByTestId('radar-row-mentoring-broken') === null);
  });

  test('R870: forwards typed focusSection on promise, loan, and contract clicks and undefined on other alerts', () => {
    const hydrated = makeRichHydratedSave();
    const players = makeComponentSquad();
    const staff = [makeComponentStaff({ expires: '30/05/2027' })];
    const navigated: Array<{ target: NavigationDescriptor; focusSection: string | undefined }> = [];

    render(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={hydrated}
        players={players}
        staff={staff}
        saveDate="2027-01-15"
        onNavigate={(target, focusSection) => {
          navigated.push({ target, focusSection });
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^View all \(\d+\)$/ }));
    const showMoreBtn = screen.queryByRole('button', { name: /Show \d+ more/i });
    if (showMoreBtn) {
      fireEvent.click(showMoreBtn);
    }

    const clickRowAction = (testId: string) => {
      const row = screen.getByTestId(testId);
      const buttons = Array.from(row.querySelectorAll('button')) as HTMLButtonElement[];
      const cta = buttons.find((btn) => !btn.getAttribute('aria-label')?.startsWith('Dismiss'));
      assert.ok(cta, `Expected navigation CTA button inside ${testId}`);
      fireEvent.click(cta);
    };

    clickRowAction('radar-row-promises-playing-time');
    clickRowAction('radar-row-promises-club');
    clickRowAction('radar-row-loans-underused');
    clickRowAction('radar-row-contract-talks');
    clickRowAction('radar-row-wage-cap');

    assert.deepEqual(navigated, [
      { target: { tab: 'sync', panel: 'finances' }, focusSection: 'promises_playing_time' },
      { target: { tab: 'sync', panel: 'finances' }, focusSection: 'promises_club' },
      { target: { tab: 'recruitment', panel: 'decisions' }, focusSection: 'decisions_loans' },
      { target: { tab: 'recruitment', panel: 'decisions' }, focusSection: 'decisions_expiring' },
      { target: { tab: 'sync', panel: 'finances' }, focusSection: undefined },
    ]);
  });

  test('re-syncs persisted radar dismissals on document visibilitychange to visible without affecting Demo Mode', async () => {
    const { createMemoryStorage } = await import('../../utils/browserStorage');
    const hydrated = makeRichHydratedSave();
    const persistentBacking = new Map<string, string>();
    const persistentStorage = {
      getItem: (key: string) => persistentBacking.get(key) ?? null,
      setItem: (key: string, value: string) => {
        persistentBacking.set(key, value);
      },
      removeItem: (key: string) => {
        persistentBacking.delete(key);
      },
    };
    const originalVisDesc = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    const setVisibilityState = (state: 'hidden' | 'visible') => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => state,
      });
    };

    try {
      const { unmount } = render(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:brighton"
          sessionResetNonce={0}
          storage={persistentStorage}
        >
          <ManagerActionRadarCard
            clubName="Brighton"
            hydrated={hydrated}
            players={makeComponentSquad()}
            staff={[]}
            saveDate="2027-01-15"
          />
        </WorkspaceSessionProvider>,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Expand Manager Action Radar' }));
      assert.ok(screen.getByTestId('radar-row-promises-club'));

      // Simulate another tab persisting a dismissal while this tab was backgrounded
      // (without firing BroadcastChannel/storage).
      persistentBacking.set(
        FM27_RADAR_DISMISSALS_KEY,
        JSON.stringify({
          v: 1,
          clubs: {
            'club:brighton': {
              saveDate: '2027-01-15',
              alertIds: ['promises-club'],
            },
          },
        }),
      );

      // Hidden visibilitychange must not re-sync yet.
      act(() => {
        setVisibilityState('hidden');
        document.dispatchEvent(new harness.window.Event('visibilitychange'));
      });
      assert.ok(screen.getByTestId('radar-row-promises-club'));

      // Returning to visible immediately reconciles persisted dismissals.
      act(() => {
        setVisibilityState('visible');
        document.dispatchEvent(new harness.window.Event('visibilitychange'));
      });
      assert.ok(screen.queryByTestId('radar-row-promises-club') === null);
      assert.ok(screen.getByRole('button', { name: /Restore 1 dismissed/i }));
      unmount();

      // Demo Mode memory storage stays isolated from persistent visibilitychange events.
      const demoStorage = createMemoryStorage();
      render(
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:brighton"
          sessionResetNonce={0}
          storage={demoStorage}
        >
          <ManagerActionRadarCard
            clubName="Brighton"
            hydrated={hydrated}
            players={makeComponentSquad()}
            staff={[]}
            saveDate="2027-01-15"
          />
        </WorkspaceSessionProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Expand Manager Action Radar' }));
      act(() => {
        setVisibilityState('visible');
        document.dispatchEvent(new harness.window.Event('visibilitychange'));
      });
      assert.ok(screen.getByTestId('radar-row-promises-club'));
    } finally {
      if (originalVisDesc) {
        Object.defineProperty(document, 'visibilityState', originalVisDesc);
      } else {
        delete (document as unknown as Record<string, unknown>).visibilityState;
      }
    }
  });

  test('renders All Clear only on full save with zero alerts and zero dismissals, and shows honest badges and recovery actions for dismissed, Fast Sync, and Squad View', () => {
    const cleanPlayers = makeComponentSquad().map((p) => ({
      ...p,
      status: 'Starter' as const,
      expires: '30/06/2030',
    }));
    const fullCleanHydrated = {
      ...makeComponentHydratedSave({ updatedSquad: cleanPlayers }),
      fastSync: false,
      activeSuspensions: [],
      loansOut: [],
      governance: {
        clubPromises: [],
        playerPromiseAudits: [],
        pendingContractRenewals: [],
        agentContractDiscussions: [],
      },
    } as unknown as ReturnType<typeof makeComponentHydratedSave>;

    // 1. Full save with 0 active alerts and 0 dismissals -> positive All Clear
    const { rerender } = render(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={fullCleanHydrated}
        players={cleanPlayers}
        staff={[]}
        saveDate="2027-01-15"
      />,
    );
    assert.ok(screen.getByText('All Clear'));
    assert.ok(screen.getByText('No urgent club risks detected on this save.'));

    // 2. Full save with all active alerts dismissed -> neutral dismissed badge + Restore button, never All Clear
    const singleAlertHydrated = {
      ...fullCleanHydrated,
      governance: {
        ...fullCleanHydrated.governance,
        clubPromises: [
          {
            id: 'cp-dismiss',
            subject: 'Play Attacking Football',
            targetName: 'Board',
            status: 'breached',
            dueDate: '2027-01-20',
            source: 'board',
          },
        ],
      },
    } as unknown as ReturnType<typeof makeComponentHydratedSave>;

    rerender(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={singleAlertHydrated}
        players={cleanPlayers}
        staff={[]}
        saveDate="2027-01-15"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand Manager Action Radar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Club Promise Urgent' }));
    assert.equal(screen.queryByText('All Clear'), null);
    assert.ok(screen.getByTestId('radar-dismissed-badge').textContent?.includes('1 Dismissed'));
    assert.ok(screen.getByRole('button', { name: /Restore 1 dismissed/i }));

    // 3. Fast Sync with 0 alerts and sinceLabel set -> warning Partial Check badge, coverage visible with sinceLabel, and Run Full Sync recovery button
    let fullSyncCalls = 0;
    const fastSyncCleanHydrated = {
      ...fullCleanHydrated,
      fastSync: true,
      governance: {
        clubPromises: [],
        playerPromiseAudits: [
          {
            playerName: 'Regular Starter',
            promisedPlayingTime: 'Regular Starter',
            actualMinutesSharePct: 0,
            expectedMinMinutesSharePct: 60,
            status: 'unverified',
          },
        ],
        pendingContractRenewals: [],
        agentContractDiscussions: [],
      },
    } as unknown as ReturnType<typeof makeComponentHydratedSave>;
    const journey = {
      fromDate: '2026-12-01',
    } as unknown as DeepJourneyReport;

    rerender(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={fastSyncCleanHydrated}
        players={cleanPlayers}
        staff={[]}
        saveDate="2027-01-20"
        latestJourneyReport={journey}
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );
    assert.equal(screen.queryByText('All Clear'), null);
    assert.equal(screen.getByTestId('radar-coverage-badge').textContent?.trim(), 'Partial Check');
    assert.ok(
      screen.getByText(/Compared with 2026-12-01 · Fast Sync partial check/i),
      'Expected Fast Sync coverage text to remain visible alongside sinceLabel',
    );
    assert.ok(screen.getByText(/loan minutes and 1 playing-time promise audit/i));
    const fastSyncRecoveryBtn = screen.getByTestId('radar-recovery-action');
    assert.match(fastSyncRecoveryBtn.textContent ?? '', /Run Full Sync/);
    fireEvent.click(fastSyncRecoveryBtn);
    assert.equal(fullSyncCalls, 1);

    // 4. Squad View import (hydrated === null with players loaded) -> neutral Squad View Only badge, unchecked domains listed, Import Full Save button
    rerender(
      <ManagerActionRadarCard
        clubName="Brighton"
        hydrated={null}
        players={cleanPlayers}
        staff={[]}
        saveDate="2027-01-20"
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );
    assert.equal(screen.queryByText('All Clear'), null);
    assert.equal(screen.getByTestId('radar-coverage-badge').textContent?.trim(), 'Squad View Only');
    assert.ok(screen.getByText(/Promises, mentoring, loans, finances, and shortlist targets/i));
    const squadViewRecoveryBtn = screen.getByTestId('radar-recovery-action');
    assert.match(squadViewRecoveryBtn.textContent ?? '', /Import Full Save/);
    fireEvent.click(squadViewRecoveryBtn);
    assert.equal(fullSyncCalls, 2);
  });
});
