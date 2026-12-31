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
  waitFor,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../../utils/lazyModuleCache';
import { makeComponentPlayer } from '../../test/componentFixtures';
import { parseFm27TrainerSchedule } from '../../utils/trainingPlanner';
import { SquadTrainingView } from './SquadTrainingView';

describe('SquadTrainingView empty state Sample Club parity (R497)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders both import and Try Sample Club buttons when players is empty and invokes callbacks', () => {
    let importCalls = 0;
    let sampleClubCalls = 0;

    render(
      <SquadTrainingView
        players={[]}
        saveDate="--"
        upcomingFixtures={[]}
        onRequestImport={() => {
          importCalls += 1;
        }}
        onTrySampleClub={() => {
          sampleClubCalls += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Open Hub to import/i }));
    assert.equal(importCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Try Sample Club' }));
    assert.equal(sampleClubCalls, 1);
  });

  test('disables Try Sample Club button while isLoadingSampleClub is true', () => {
    let sampleClubCalls = 0;

    render(
      <SquadTrainingView
        players={[]}
        saveDate="--"
        upcomingFixtures={[]}
        onRequestImport={() => {}}
        onTrySampleClub={() => {
          sampleClubCalls += 1;
        }}
        isLoadingSampleClub
      />,
    );

    const loadingBtn = screen.getByRole('button', {
      name: 'Loading…',
    }) as HTMLButtonElement;
    assert.equal(loadingBtn.disabled, true);
    assert.equal(loadingBtn.getAttribute('aria-busy'), 'true');
    fireEvent.click(loadingBtn);
    assert.equal(sampleClubCalls, 0);
  });
});

describe('SquadTrainingView mobile touch targets and slot header wrapping (R535)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('enforces 44px mobile touch targets on schedule controls and wraps mobile day-slot headers', () => {
    const csv = [
      'Day,Session 1,Session 2,Session 3',
      'Mon,Tactical Shadow Play,Attacking Movement,Recovery',
      'Tue,High Pressing,Finishing,Rest',
      'Wed,Match Preview,Attacking Corners,Rest',
      'Thu,Matchday vs Test FC,Rest,Rest',
      'Fri,Recovery,Match Review,Rest',
      'Sat,Ball Retention,Defensive Shape,Rest',
      'Sun,Rest,Rest,Rest',
    ].join('\n');
    const parsed = parseFm27TrainerSchedule(csv);
    assert.ok(parsed !== null, 'Sample training schedule CSV should parse cleanly');

    const { container } = render(
      <SquadTrainingView
        players={[makeComponentPlayer({ id: 'p-1', name: 'Test Player', position: 'MC' })]}
        saveDate="15/02/2027"
        upcomingFixtures={[]}
        importedSchedule={{
          days: parsed.days,
          sourceLabel: `${parsed.sourceLabel} (weekly.csv)`,
        }}
        onChangeImportedSchedule={() => {}}
      />,
    );

    const importBtn = screen.getByRole('button', { name: /Import Schedule JSON\/CSV/i });
    assert.ok(importBtn.className.includes('min-h-[44px]'));
    assert.ok(importBtn.className.includes('desktop-shell:min-h-[38px]'));
    assert.ok(importBtn.className.includes('focus-visible:ring-2'));
    assert.equal(container.querySelector('label[for="fm27-trainer-import"]'), null);

    const fileInput = container.querySelector('#fm27-trainer-import') as HTMLInputElement | null;
    assert.ok(fileInput !== null, 'Hidden training schedule file input should render');
    assert.equal(fileInput.tabIndex, -1);
    assert.equal(fileInput.getAttribute('aria-hidden'), 'true');
    let delegatedClicks = 0;
    fileInput.click = () => {
      delegatedClicks += 1;
    };
    fireEvent.click(importBtn);
    assert.equal(delegatedClicks, 1, 'Import button click should delegate to hidden file input');

    const monBtn = screen.getByRole('button', { name: 'Mon' });
    const wedBtn = screen.getByRole('button', { name: 'Wed' });
    assert.equal(monBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(wedBtn.getAttribute('aria-pressed'), 'false');
    fireEvent.click(wedBtn);
    assert.equal(monBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(wedBtn.getAttribute('aria-pressed'), 'true');

    const resetAutoBtn = screen.getByRole('button', { name: /Reset Auto/i });
    assert.ok(resetAutoBtn.className.includes('min-h-[44px]'));
    assert.ok(resetAutoBtn.className.includes('desktop-shell:min-h-[38px]'));

    for (const slotLabel of ['Slot 1 (Morning)', 'Slot 2 (Afternoon)', 'Slot 3 (Extra / Rest)']) {
      const slotSpan = screen.getByText(slotLabel);
      const slotHeader = slotSpan.parentElement;
      assert.ok(slotHeader !== null, `${slotLabel} header container should exist`);
      assert.ok(slotHeader.className.includes('flex-wrap'));
      assert.ok(slotHeader.className.includes('gap-x-2'));
      assert.ok(slotHeader.className.includes('gap-y-0.5'));
    }
  });
});

describe('SquadTrainingView error reporting (R565)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('reports parse failures and file-read exceptions to Sentry and failure telemetry without leaking file names', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');
    const { act, waitFor } = await import('../../test/domTestHarness');

    const sentryCalls: Array<{ exception: unknown; context?: { tags?: Record<string, string> } }> =
      [];
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        {
          sentryDsn: 'https://public@o123.ingest.sentry.io/456',
          posthogKey: 'phc_r565_training',
        },
        {
          loadSentry: async () => ({
            init: () => {},
            captureException: (exception, context) => {
              sentryCalls.push({ exception, context });
            },
          }),
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              posthogCalls.push({ event, properties });
            },
          }),
        },
      );

      const { container } = render(
        <SquadTrainingView
          players={[makeComponentPlayer({ id: 'p-1', name: 'Test Player', position: 'MC' })]}
          saveDate="15/02/2027"
          upcomingFixtures={[]}
          onChangeImportedSchedule={() => {}}
        />,
      );

      const input = container.querySelector('#fm27-trainer-import') as HTMLInputElement;
      assert.ok(input, 'Training schedule file input should render');

      // 1. Unparseable schedule content -> synthetic Sentry error + training_schedule_import_failed(parse_error)
      const invalidFile = {
        name: 'secret_ajax_schedule.csv',
        text: async () => 'not a valid schedule',
      } as unknown as File;
      await act(async () => {
        fireEvent.change(input, { target: { files: [invalidFile] } });
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.ok(screen.getByText(/Could not read that schedule/i));
      });

      // 2. File read rejection -> caught Sentry error + training_schedule_import_failed(file_read_error)
      const unreadableFile = {
        name: 'secret_corrupt_schedule.csv',
        text: async () => {
          throw new Error('Failed reading secret_corrupt_schedule.csv');
        },
      } as unknown as File;
      await act(async () => {
        fireEvent.change(input, { target: { files: [unreadableFile] } });
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.ok(screen.getByText(/Failed to read the selected training schedule file/i));
      });

      assert.equal(sentryCalls.length, 2);
      assert.equal(sentryCalls[0].context?.tags?.scope, 'training.schedule_import');
      assert.equal(sentryCalls[0].context?.tags?.stage, 'parse_schedule');
      assert.equal(sentryCalls[1].context?.tags?.scope, 'training.schedule_import');
      assert.equal(sentryCalls[1].context?.tags?.stage, 'read_file');

      const serialized = JSON.stringify({
        messages: sentryCalls.map((c) => (c.exception as Error).message),
        tags: sentryCalls.map((c) => c.context?.tags),
        events: posthogCalls,
      });
      assert.doesNotMatch(serialized, /secret_ajax_schedule\.csv|secret_corrupt_schedule\.csv/);
      assert.deepEqual(posthogCalls, [
        {
          event: 'training_schedule_import_failed',
          properties: { app_version: '1.0.0', reason: 'parse_error' },
        },
        {
          event: 'training_schedule_import_failed',
          properties: { app_version: '1.0.0', reason: 'file_read_error' },
        },
      ]);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R672: emits workspace_subtab_viewed once per real transition in Training and Squad workspaces', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');
    const { SquadAnalyticsTable } = await import('../SquadAnalyticsTable');
    await import('./SquadAnalyticsView');
    await import('./SquadProgressionView');
    const { CompareTrayProvider } = await import('../../context/CompareTrayContext');
    const { CurrencyProvider } = await import('../../context/CurrencyContext');
    const { WorkspaceSessionProvider } = await import('../../context/WorkspaceSessionContext');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r671_squad_training_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const squad = [makeComponentPlayer({ id: 'p-1', name: 'Test Player', position: 'MC' })];

      // 1. SquadTrainingView sub-tabs
      const { unmount } = render(
        <SquadTrainingView players={squad} saveDate="15/02/2027" upcomingFixtures={[]} />,
      );
      assert.equal(captured.length, 0);

      // No-op click on active Team Schedule & Mentoring tab
      fireEvent.click(screen.getByRole('button', { name: 'Team Schedule & Mentoring' }));
      assert.equal(captured.length, 0);

      // Real transition to Individual Focus & Traits, then no-op repeat, then back
      fireEvent.click(screen.getByRole('button', { name: 'Individual Focus & Traits' }));
      fireEvent.click(screen.getByRole('button', { name: 'Individual Focus & Traits' }));
      fireEvent.click(screen.getByRole('button', { name: 'Team Schedule & Mentoring' }));
      unmount();

      // 2. SquadAnalyticsTable sub-tabs
      render(
        <CurrencyProvider currencySymbol="£">
          <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
            <CompareTrayProvider>
              <SquadAnalyticsTable players={squad} clubName="Test FC" saveDate="15/02/2027" />
            </CompareTrayProvider>
          </WorkspaceSessionProvider>
        </CurrencyProvider>,
      );

      // Initial mount emits nothing
      assert.equal(captured.length, 2);

      // No-op click on active Players tab
      fireEvent.click(screen.getByRole('tab', { name: 'Players' }));
      assert.equal(captured.length, 2);

      // Real transitions to Analytics and Progress
      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: 'Analytics' }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: 'Analytics' }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: 'Progress' }));
      });

      assert.deepEqual(captured, [
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'training', subtab: 'individual' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'training', subtab: 'team' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'squad', subtab: 'analytics' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'squad', subtab: 'progression' },
        },
      ]);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R713: SquadAnalyticsTable emits workspace_subtab_viewed on explicit externalViewRequest mount and update', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');
    const { SquadAnalyticsTable } = await import('../SquadAnalyticsTable');
    await import('./SquadAnalyticsView');
    await import('./SquadCompareView');
    const { CompareTrayProvider } = await import('../../context/CompareTrayContext');
    const { CurrencyProvider } = await import('../../context/CurrencyContext');
    const { WorkspaceSessionProvider } = await import('../../context/WorkspaceSessionContext');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r713_squad_deeplink_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const squad = [makeComponentPlayer({ id: 'p-1', name: 'Test Player', position: 'MC' })];
      let rendered!: ReturnType<typeof render>;
      await act(async () => {
        rendered = render(
          <CurrencyProvider currencySymbol="£">
            <WorkspaceSessionProvider
              clubKey="club:test-fc"
              isDemoMode={false}
              sessionResetNonce={0}
            >
              <CompareTrayProvider>
                <SquadAnalyticsTable
                  players={squad}
                  clubName="Test FC"
                  saveDate="15/02/2027"
                  externalViewRequest={{ view: 'analytics', requestId: 1 }}
                />
              </CompareTrayProvider>
            </WorkspaceSessionProvider>
          </CurrencyProvider>,
        );
      });

      assert.deepEqual(captured, [
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'squad', subtab: 'analytics' },
        },
      ]);

      await act(async () => {
        rendered.rerender(
          <CurrencyProvider currencySymbol="£">
            <WorkspaceSessionProvider
              clubKey="club:test-fc"
              isDemoMode={false}
              sessionResetNonce={0}
            >
              <CompareTrayProvider>
                <SquadAnalyticsTable
                  players={squad}
                  clubName="Test FC"
                  saveDate="15/02/2027"
                  externalViewRequest={{ view: 'compare', requestId: 2 }}
                />
              </CompareTrayProvider>
            </WorkspaceSessionProvider>
          </CurrencyProvider>,
        );
      });

      assert.deepEqual(captured, [
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'squad', subtab: 'analytics' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'squad', subtab: 'compare' },
        },
      ]);

      rendered.unmount();
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R888: IndividualTrainingAuditPanel chunk rejection triggers Individual Focus & Traits Audit LazyBoundary and recovers on Reload View', async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'IndividualTrainingAuditPanel',
        error: new Error('Simulated IndividualTrainingAuditPanel chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      render(
        <SquadTrainingView
          players={[makeComponentPlayer({ id: 'p-1', name: 'Test Player', position: 'MC' })]}
          saveDate="15/02/2027"
          upcomingFixtures={[]}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /Individual Focus & Traits/i }));

      await waitFor(() => {
        assert.ok(
          screen.getByText(/Individual Focus & Traits Audit encountered an unexpected data issue/i),
        );
      });

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(() => {
        assert.equal(
          screen.queryByText(
            /Individual Focus & Traits Audit encountered an unexpected data issue/i,
          ),
          null,
        );
        assert.equal(screen.queryByRole('button', { name: 'Reload View' }), null);
      });
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });

  test('R911: desktop 7-column planner headers format compact dates, guard spacing/truncation, preserve full tooltips, and align fixture rows', () => {
    const { container } = render(
      <SquadTrainingView
        players={[makeComponentPlayer({ id: 'p-1', name: 'Test Player', position: 'MC' })]}
        saveDate="2026-11-15"
        upcomingFixtures={[
          {
            dateIso: '2026-11-22',
            dateDmy: null,
            opponent: 'AFC Riverton',
            venue: 'H',
            competition: 'Premier League',
          },
          {
            dateIso: '2026-11-25',
            dateDmy: null,
            opponent: 'FC Valen',
            venue: 'A',
            competition: 'Champions League',
          },
        ]}
      />,
    );

    const desktopGrid = container.querySelector('.desktop-shell\\:grid-cols-7');
    assert.ok(desktopGrid, 'Expected desktop 7-column planner grid');
    const dayCards = Array.from(desktopGrid.children);
    assert.equal(dayCards.length, 7);

    let datedCount = 0;
    for (const card of dayCards) {
      const headerBlock = card.firstElementChild as HTMLElement | null;
      assert.ok(headerBlock, 'Expected day header block');
      const titleRow = headerBlock.children[0] as HTMLElement | null;
      const contextRow = headerBlock.children[1] as HTMLElement | null;
      assert.ok(titleRow && contextRow, 'Expected both title row and fixture context row');

      assert.match(titleRow.className, /\bgap-2\b/);
      assert.match(titleRow.className, /\bmin-w-0\b/);

      const dayShortEl = titleRow.children[0] as HTMLElement;
      assert.match(dayShortEl.className, /\bshrink-0\b/);

      const dateEl = titleRow.children[1] as HTMLElement | undefined;
      if (dateEl) {
        datedCount += 1;
        assert.match(dateEl.className, /\bmin-w-0\b/);
        assert.match(dateEl.className, /\btruncate\b/);
        assert.match(dateEl.textContent ?? '', /^\d{2} [A-Z][a-z]{2}$/);
        const fullTitle = dateEl.getAttribute('title');
        assert.ok(
          fullTitle && fullTitle.length > 0,
          'Expected full raw dateLabel in title tooltip',
        );
      }

      assert.match(contextRow.className, /\bmin-h-4\b/);
      assert.match(contextRow.className, /\btruncate\b/);
    }
    assert.ok(
      datedCount >= 2,
      'Expected at least two fixture-dated columns to render compact dates',
    );
  });

  test('renders inline PartialSaveNotice and removes green safety badges on Fast Sync and Squad View while preserving full-save and custom schedule behavior', () => {
    const cleanPlayer = makeComponentPlayer({
      id: 'tr-1',
      name: 'Clean Midfielder',
      position: 'MC',
      status: 'Starter',
    });

    // 1. Fast Sync import -> amber PartialSaveNotice with Run Full Sync, no green zero-alert dot
    let fullSyncCalls = 0;
    const { container, rerender } = render(
      <SquadTrainingView
        players={[cleanPlayer]}
        saveDate="2026-11-15"
        upcomingFixtures={[
          {
            dateIso: '2026-11-22',
            dateDmy: null,
            opponent: 'AFC Riverton',
            venue: 'H',
            competition: 'Premier League',
          },
        ]}
        isFastSync
        importCoverage="full_save"
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );

    const fastSyncNotice = screen.getByTestId('squad-training-partial-save-notice');
    assert.ok(fastSyncNotice.textContent?.includes('Fast Sync skips global injuries'));
    const runFullSyncBtn = fastSyncNotice.querySelector('button');
    assert.ok(runFullSyncBtn !== null);
    assert.match(runFullSyncBtn.textContent ?? '', /Run Full Sync/);
    fireEvent.click(runFullSyncBtn);
    assert.equal(fullSyncCalls, 1);
    assert.equal(screen.queryByText('0 Intensity Alerts'), null);
    assert.ok(screen.getByText('Partial Intensity Check'));
    assert.ok(screen.getByText('Partial Check'));

    // 2. Squad View import with 0 fixtures -> Import Full Save notice + neutral planner fallback instead of green Optimal badge
    let importCalls = 0;
    rerender(
      <SquadTrainingView
        players={[cleanPlayer]}
        saveDate="2026-11-15"
        upcomingFixtures={[]}
        isFastSync={false}
        importCoverage="squad_view"
        onRequestImport={() => {
          importCalls += 1;
        }}
      />,
    );

    const squadViewNotice = screen.getByTestId('squad-training-partial-save-notice');
    assert.ok(squadViewNotice.textContent?.includes('Partial training coverage from Squad View'));
    const importFullBtn = squadViewNotice.querySelector('button');
    assert.ok(importFullBtn !== null);
    assert.match(importFullBtn.textContent ?? '', /Import Full Save/);
    fireEvent.click(importFullBtn);
    assert.equal(importCalls, 1);
    assert.equal(screen.queryByText('0 Intensity Alerts'), null);
    assert.ok(screen.getByText('Intensity Unverified'));
    assert.equal(screen.queryByText(/Auto-periodised from 0 upcoming fixtures/i), null);
    assert.equal(screen.queryByText(/Optimal \/ Low Injury Risk/i), null);
    assert.ok(screen.getByTestId('training-planner-fallback-badge'));

    // 3. Squad View with custom imported schedule -> custom schedule load summary renders normally while top notice remains
    const csv = [
      'Day,Session 1,Session 2,Session 3',
      'Mon,Tactical Shadow Play,Attacking Movement,Recovery',
      'Tue,High Pressing,Finishing,Rest',
      'Wed,Match Preview,Attacking Corners,Rest',
      'Thu,Matchday vs Test FC,Rest,Rest',
      'Fri,Recovery,Match Review,Rest',
      'Sat,Ball Retention,Defensive Shape,Rest',
      'Sun,Rest,Rest,Rest',
    ].join('\n');
    const parsed = parseFm27TrainerSchedule(csv)!;
    rerender(
      <SquadTrainingView
        players={[cleanPlayer]}
        saveDate="2026-11-15"
        upcomingFixtures={[]}
        isFastSync={false}
        importCoverage="squad_view"
        importedSchedule={{
          days: parsed.days,
          sourceLabel: `${parsed.sourceLabel} (weekly.csv)`,
        }}
        onRequestImport={() => {
          importCalls += 1;
        }}
      />,
    );
    assert.ok(screen.getByTestId('squad-training-partial-save-notice'));
    assert.equal(screen.queryByTestId('training-planner-fallback-badge'), null);
    assert.ok(screen.getByText(/Active Custom Schedule:/i));

    // 4. Full .fm save with fixtures -> no PartialSaveNotice, green 0 Intensity Alerts and Optimal badge preserved
    rerender(
      <SquadTrainingView
        players={[cleanPlayer]}
        saveDate="2026-11-15"
        upcomingFixtures={[
          {
            dateIso: '2026-11-22',
            dateDmy: null,
            opponent: 'AFC Riverton',
            venue: 'H',
            competition: 'Premier League',
          },
        ]}
        isFastSync={false}
        importCoverage="full_save"
      />,
    );
    assert.equal(screen.queryByTestId('squad-training-partial-save-notice'), null);
    assert.equal(screen.queryByTestId('training-planner-fallback-badge'), null);
    assert.ok(screen.getByText('0 Intensity Alerts'));
    assert.ok(container.querySelector('.bg-emerald-400') !== null);
  });
});
