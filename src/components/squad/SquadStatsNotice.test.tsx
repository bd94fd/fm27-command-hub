/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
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

  test('renders fast_sync, preseason, and unavailable notice modes with distinct styling and copy', () => {
    const { rerender } = render(
      <SquadStatsNotice showStatsNotice={true} statsNoticeMode="fast_sync" />,
    );
    const fastSyncBanner = screen.getByText(/Fast Sync mode active:/i).closest('div');
    assert.ok(fastSyncBanner);
    assert.match(fastSyncBanner.className, /border-amber-500/);
    assert.match(fastSyncBanner.textContent || '', /Uncheck Fast Sync and re-import/i);

    rerender(<SquadStatsNotice showStatsNotice={true} statsNoticeMode="preseason" />);
    const preseasonBanner = screen.getByText(/Pre-season snapshot/i).closest('div');
    assert.ok(preseasonBanner);
    assert.match(preseasonBanner.className, /border-sky-500/);
    assert.match(preseasonBanner.textContent || '', /no competitive fixtures have been played/i);

    rerender(<SquadStatsNotice showStatsNotice={true} statsNoticeMode="unavailable" />);
    const unavailableBanner = screen
      .getByText(/Season match stats unavailable in this snapshot:/i)
      .closest('div');
    assert.ok(unavailableBanner);
    assert.match(unavailableBanner.className, /border-amber-500/);
    assert.match(unavailableBanner.textContent || '', /Save Reader Info/i);
  });
});
