/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { CurrencyProvider } from '../context/CurrencyContext';
import { KnowledgeBasePanel } from './KnowledgeBasePanel';

function renderKnowledgeBase(props: Partial<React.ComponentProps<typeof KnowledgeBasePanel>> = {}) {
  return render(
    <CurrencyProvider currencySymbol="£">
      <KnowledgeBasePanel isOpen onClose={() => {}} {...props} />
    </CurrencyProvider>,
  );
}

describe('KnowledgeBasePanel mobile filter disclosure (R324)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('starts with mobile filter panel collapsed and toggles aria-expanded and visibility classes on click', () => {
    renderKnowledgeBase();

    const filtersButton = screen.getByRole('button', { name: 'Filters' });
    assert.equal(filtersButton.getAttribute('aria-expanded'), 'false');

    const panelId = filtersButton.getAttribute('aria-controls');
    assert.ok(panelId, 'Filters toggle must wire aria-controls to the filter panel');
    const panel = harness.document.getElementById(panelId);
    assert.ok(panel, 'aria-controls must reference a mounted filter panel element');
    assert.match(panel.className, /\bhidden\b/);
    assert.match(panel.className, /\bmd:block\b/);

    // Expand mobile filters
    fireEvent.click(filtersButton);
    assert.equal(filtersButton.getAttribute('aria-expanded'), 'true');
    assert.doesNotMatch(panel.className, /\bhidden\b/);

    // Collapse mobile filters again
    fireEvent.click(filtersButton);
    assert.equal(filtersButton.getAttribute('aria-expanded'), 'false');
    assert.match(panel.className, /\bhidden\b/);
  });

  test('updates active filter count badge, filters articles immediately, and resets cleanly', () => {
    renderKnowledgeBase();

    const filtersButton = screen.getByRole('button', { name: 'Filters' });
    const panelId = filtersButton.getAttribute('aria-controls')!;
    const panel = harness.document.getElementById(panelId)!;

    // Open mobile filter panel
    fireEvent.click(filtersButton);
    assert.equal(within(panel).queryByRole('button', { name: /Reset filters/i }), null);

    // 1. Select a non-default category
    fireEvent.click(within(panel).getByRole('button', { name: 'Match Engine & Patch Notes' }));
    assert.equal(filtersButton.getAttribute('aria-label'), 'Filters (1 active)');
    assert.match(filtersButton.textContent ?? '', /Filters\s*1/);

    // 2. Select a non-default verification tier
    const tierGroup = within(panel).getByRole('group', { name: 'Filter by verification tier' });
    fireEvent.click(within(tierGroup).getByRole('button', { name: 'Developer Primary' }));
    assert.equal(filtersButton.getAttribute('aria-label'), 'Filters (2 active)');
    assert.match(filtersButton.textContent ?? '', /Filters\s*2/);

    // 3. Select a non-default lifecycle status
    const statusGroup = within(panel).getByRole('group', { name: 'Filter by lifecycle status' });
    fireEvent.click(within(statusGroup).getByRole('button', { name: 'All' }));
    assert.equal(filtersButton.getAttribute('aria-label'), 'Filters (3 active)');
    assert.match(filtersButton.textContent ?? '', /Filters\s*3/);

    // First verified article remains visible under Match Engine + Dev Primary + All
    assert.ok(
      screen.getByText(/Patch 27\.2\.1 Hotfix & Native 27\.2 Save Layout Verification/),
      'Matching verified article should render immediately',
    );

    // Reset filters inside expanded panel clears filters, hides badge, and collapses mobile panel
    const resetButton = within(panel).getByRole('button', { name: /Reset filters/i });
    fireEvent.click(resetButton);

    assert.equal(filtersButton.getAttribute('aria-expanded'), 'false');
    assert.equal(filtersButton.getAttribute('aria-label'), 'Filters');
    assert.equal(filtersButton.textContent?.trim(), 'Filters');
    assert.match(panel.className, /\bhidden\b/);
    assert.equal(
      within(statusGroup).getByRole('button', { name: 'Active' }).getAttribute('aria-pressed'),
      'true',
    );
  });

  test('auto-opens How Ratings & Scores Work guide when searching a ratings query', () => {
    renderKnowledgeBase();

    const searchInput = screen.getByLabelText('Search FM27 mechanics');
    const summaryEl = screen.getByText('How Ratings & Scores Work').closest('details');
    assert.ok(summaryEl, 'Ratings guide details element must exist');
    assert.equal(summaryEl.hasAttribute('open'), false);

    fireEvent.change(searchInput, { target: { value: 'rating' } });
    assert.equal(summaryEl.hasAttribute('open'), true);
  });

  test('enforces >=44px mobile touch target classes on search, Filters button, and Mechanics filter chips', () => {
    renderKnowledgeBase();

    const searchInput = screen.getByLabelText('Search FM27 mechanics');
    assert.match(searchInput.className, /\bmin-h-\[44px\]/);

    const filtersButton = screen.getByRole('button', { name: 'Filters' });
    assert.match(filtersButton.className, /\bmin-h-\[44px\]/);
    assert.match(filtersButton.className, /\bmd:hidden\b/);

    fireEvent.click(filtersButton);
    const panel = harness.document.getElementById(filtersButton.getAttribute('aria-controls')!)!;
    const chipButtons = within(panel).getAllByRole('button');
    assert.ok(chipButtons.length >= 17, `Expected >= 17 filter chips, found ${chipButtons.length}`);
    for (const chip of chipButtons) {
      assert.match(
        chip.className,
        /\bmin-h-\[44px\]/,
        `Filter chip "${chip.textContent}" must declare min-h-[44px] for mobile touch targets`,
      );
    }
  });
});
