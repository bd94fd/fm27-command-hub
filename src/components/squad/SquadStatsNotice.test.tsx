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
});
