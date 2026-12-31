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
import { PartialSaveNotice } from './PartialSaveNotice';

describe('R696 PartialSaveNotice', () => {
  let harness: ComponentTestHarness;

  beforeEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders inline variant with title, description, and clickable action', () => {
    let clicks = 0;
    render(
      <PartialSaveNotice
        title="Fast Sync active"
        description="Season stats were skipped during Fast Sync."
        actionLabel="Run Full Sync"
        onAction={() => {
          clicks += 1;
        }}
        telemetryEventName="full_sync_cta_clicked"
        telemetrySource="finances_panel"
      />,
    );

    const notice = screen.getByTestId('partial-save-notice');
    const noticeTokens = notice.className.split(/\s+/);
    assert.ok(noticeTokens.includes('flex-col'), 'Inline notice must stack vertically below sm');
    assert.ok(
      noticeTokens.includes('sm:flex-row'),
      'Inline notice must lay out horizontally on sm+',
    );
    assert.ok(noticeTokens.includes('sm:items-center'));
    assert.ok(noticeTokens.includes('sm:justify-between'));
    assert.ok(noticeTokens.includes('gap-3'));

    const status = screen.getByRole('status');
    const statusTokens = status.className.split(/\s+/);
    assert.ok(statusTokens.includes('min-w-0'));
    assert.ok(statusTokens.includes('sm:flex-1'));
    assert.ok(
      !statusTokens.includes('flex-1'),
      'Status block must not use unconditional flex-1 when stacked on mobile',
    );
    assert.ok(screen.getByText('Fast Sync active'));
    assert.ok(screen.getByText('Season stats were skipped during Fast Sync.'));

    const actionButton = screen.getByRole('button', { name: 'Run Full Sync' });
    const buttonTokens = actionButton.className.split(/\s+/);
    assert.ok(buttonTokens.includes('w-full'), 'Mobile CTA must span banner width');
    assert.ok(buttonTokens.includes('sm:w-auto'), 'Desktop CTA must return to intrinsic width');
    assert.ok(buttonTokens.includes('whitespace-nowrap'));
    assert.ok(buttonTokens.includes('shrink-0'));
    assert.ok(buttonTokens.includes('min-h-[44px]'), 'Mobile CTA must preserve 44px touch height');

    fireEvent.click(actionButton);
    assert.equal(clicks, 1);
  });

  test('renders card variant with slate/sky tones and omits CTA when onAction is absent', () => {
    const { rerender } = render(
      <PartialSaveNotice
        variant="card"
        tone="slate"
        title="No Data Yet"
        description="Import a full .fm save to unlock this view."
      />,
    );

    assert.ok(screen.getByText('No Data Yet'));
    assert.equal(screen.queryByRole('button'), null);

    let clicks = 0;
    rerender(
      <PartialSaveNotice
        variant="card"
        tone="sky"
        title="Full Sync Needed"
        description="Run a Full Sync to populate this panel."
        actionLabel="Import Full Save"
        onAction={() => {
          clicks += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Import Full Save' }));
    assert.equal(clicks, 1);
  });
});
