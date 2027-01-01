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
} from '../../test/domTestHarness';
import { SquadStatsNotice } from './SquadStatsNotice';

describe('R591 SquadStatsNotice behavioral DOM suite', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders nothing when showStatsNotice is false', () => {
    const { container } = render(
      <SquadStatsNotice showStatsNotice={false} statsNoticeMode="fast_sync" />,
    );
    assert.equal(container.innerHTML, '');
  });

  test('renders fast_sync, preseason, and unavailable notice modes with distinct styling, updated copy, and Run Full Sync action', () => {
    let fullSyncClicks = 0;
    const onRequestFullSync = () => {
      fullSyncClicks += 1;
    };

    const { rerender } = render(
      <SquadStatsNotice
        showStatsNotice={true}
        statsNoticeMode="fast_sync"
        onRequestFullSync={onRequestFullSync}
      />,
    );
    const fastSyncBanner = screen
      .getByText(/Fast Sync mode active:/i)
      .closest('div')?.parentElement;
    assert.ok(fastSyncBanner);
    assert.match(fastSyncBanner.className, /border-amber-500/);
    assert.match(fastSyncBanner.textContent || '', /Run Full Sync in the Hub tab/i);
    fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
    assert.equal(fullSyncClicks, 1);

    rerender(
      <SquadStatsNotice
        showStatsNotice={true}
        statsNoticeMode="preseason"
        onRequestFullSync={onRequestFullSync}
      />,
    );
    const preseasonBanner = screen.getByText(/Pre-season snapshot/i).closest('div')?.parentElement;
    assert.ok(preseasonBanner);
    assert.match(preseasonBanner.className, /border-sky-500/);
    assert.match(preseasonBanner.textContent || '', /no competitive fixtures have been played/i);
    assert.equal(screen.queryByRole('button', { name: 'Run Full Sync' }), null);

    rerender(
      <SquadStatsNotice
        showStatsNotice={true}
        statsNoticeMode="unavailable"
        onRequestFullSync={onRequestFullSync}
      />,
    );
    const unavailableBanner = screen
      .getByText(/Season match stats unavailable in this snapshot:/i)
      .closest('div')?.parentElement;
    assert.ok(unavailableBanner);
    assert.match(unavailableBanner.className, /border-amber-500/);
    assert.match(unavailableBanner.textContent || '', /Data & Save in Hub/i);
    assert.doesNotMatch(unavailableBanner.textContent || '', /Club KPIs/i);
    fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
    assert.equal(fullSyncClicks, 2);
  });

  test('R976: renders squad_view mode with amber styling, Import Full Save CTA preferring onRequestImport, fallback to onRequestFullSync, and telemetry', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();

    await initTelemetry(
      { posthogKey: 'phc_r976_squad_stats_notice_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    try {
      let importClicks = 0;
      let fullSyncClicks = 0;
      const { rerender } = render(
        <SquadStatsNotice
          showStatsNotice={true}
          statsNoticeMode="squad_view"
          onRequestImport={() => {
            importClicks += 1;
          }}
          onRequestFullSync={() => {
            fullSyncClicks += 1;
          }}
        />,
      );

      const squadViewBanner = screen
        .getByText(/Squad View import active:/i)
        .closest('div')?.parentElement;
      assert.ok(squadViewBanner);
      assert.match(squadViewBanner.className, /border-amber-500/);
      assert.doesNotMatch(squadViewBanner.textContent || '', /Pre-season|Full Sync/i);
      assert.equal(screen.queryByRole('button', { name: 'Run Full Sync' }) === null, true);

      fireEvent.click(screen.getByRole('button', { name: 'Import Full Save' }));
      assert.equal(importClicks, 1);
      assert.equal(fullSyncClicks, 0);

      // Falls back to onRequestFullSync when onRequestImport is omitted
      rerender(
        <SquadStatsNotice
          showStatsNotice={true}
          statsNoticeMode="squad_view"
          onRequestFullSync={() => {
            fullSyncClicks += 1;
          }}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Import Full Save' }));
      assert.equal(fullSyncClicks, 1);

      // Hides CTA when neither callback is supplied
      rerender(<SquadStatsNotice showStatsNotice={true} statsNoticeMode="squad_view" />);
      assert.equal(screen.queryByRole('button', { name: 'Import Full Save' }) === null, true);

      assert.deepEqual(captured, [
        {
          event: 'full_sync_cta_clicked',
          properties: { app_version: '1.0.0', source: 'squad_stats_notice' },
        },
        {
          event: 'full_sync_cta_clicked',
          properties: { app_version: '1.0.0', source: 'squad_stats_notice' },
        },
      ]);
    } finally {
      resetTelemetryStateForTests();
    }
  });
});
