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
      assert.match(
        chip.className,
        /\brounded-md\b/,
        `Filter chip "${chip.textContent}" must use unified rounded-md geometry`,
      );
      assert.match(
        chip.className,
        /\btype-meta\b/,
        `Filter chip "${chip.textContent}" must use 12px type-meta typography`,
      );
    }

    // Active chips across Category, Tier, and Status all share the translucent emerald active style
    const activeChips = chipButtons.filter((chip) => chip.getAttribute('aria-pressed') === 'true');
    assert.equal(
      activeChips.length,
      3,
      'Expected one active chip per filter group (Category, Tier, Status)',
    );
    for (const activeChip of activeChips) {
      assert.match(activeChip.className, /\bbg-emerald-500\/15\b/);
      assert.match(activeChip.className, /\bborder-emerald-500\/40\b/);
      assert.match(activeChip.className, /\btext-emerald-300\b/);
    }
  });
});

describe('KnowledgeBasePanel Roles tab memoized rankings (R355)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  function createTrackedPlayer(
    id: string,
    name: string,
    position: string,
    positionRatings: Record<string, number>,
    options: { onTrial?: boolean; finishing?: number } = {},
  ) {
    let ratingReads = 0;
    let attrReads = 0;
    const rawAttrs = {
      pace: 14,
      acceleration: 14,
      stamina: 14,
      jumpingReach: 13,
      determination: 14,
      passing: 14,
      finishing: options.finishing ?? 15,
      tackling: 12,
      firstTouch: 14,
      decisions: 14,
      workRate: 14,
      offTheBall: 15,
      vision: 14,
      technique: 14,
      composure: 14,
      positioning: 13,
      marking: 12,
      anticipation: 14,
      concentration: 13,
      reflexes: 15,
      handling: 15,
      oneOnOnes: 14,
      aerialReach: 14,
      communication: 14,
      rushingOut: 13,
    };
    const trackedAttrs = new Proxy(rawAttrs, {
      get(target, prop, receiver) {
        attrReads++;
        return Reflect.get(target, prop, receiver);
      },
    });
    const player = {
      id,
      number: 9,
      name,
      position,
      positionRatings,
      age: 24,
      ability: 3.5,
      potential: 4.0,
      wagePw: 1000,
      expires: '2029-06-30',
      nation: 'ENG',
      personality: 'Professional',
      status: 'Starter' as const,
      onTrial: options.onTrial,
      ipRole: 'Poacher',
      oopRole: 'Central Outlet Centre Forward',
      apps: '10',
      minutes: 900,
      rating: 7.2,
      goals: 6,
      xG: 5.0,
      xGPer90: 0.5,
      assists: 2,
      xA: 1.5,
      xAPer90: 0.15,
      drbPer90: 1.2,
      prPassesPer90: 2.5,
      hdrPct: 55,
      intPer90: 0.8,
      tckPct: 68,
      notes: '',
      attributes: trackedAttrs,
    };
    Object.defineProperty(player, 'positionRatings', {
      enumerable: false,
      get() {
        ratingReads++;
        return positionRatings;
      },
    });
    return {
      player,
      getRatingReads: () => ratingReads,
      getAttrReads: () => attrReads,
    };
  }

  test('does not compute role rankings when closed or when another drawer tab is active', () => {
    const striker = createTrackedPlayer('p-st', 'Ada Striker', 'ST (C)', { ST: 20, STC: 20 });
    const keeper = createTrackedPlayer('p-gk', 'Ben Keeper', 'GK', { GK: 20 });
    const squad = [striker.player, keeper.player];

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <KnowledgeBasePanel isOpen={false} onClose={() => {}} players={squad} />
      </CurrencyProvider>,
    );
    assert.equal(striker.getRatingReads(), 0);
    assert.equal(striker.getAttrReads(), 0);
    assert.equal(keeper.getRatingReads(), 0);
    assert.equal(keeper.getAttrReads(), 0);

    // Open on default Mechanics tab: still no role ranking work
    rerender(
      <CurrencyProvider currencySymbol="£">
        <KnowledgeBasePanel isOpen onClose={() => {}} players={squad} />
      </CurrencyProvider>,
    );
    assert.equal(striker.getRatingReads(), 0);
    assert.equal(striker.getAttrReads(), 0);

    // Switch to Playbook tab: still no role ranking work
    fireEvent.click(screen.getByRole('tab', { name: 'Playbook' }));
    assert.equal(striker.getRatingReads(), 0);
    assert.equal(striker.getAttrReads(), 0);
  });

  test('reuses memoized rankings across roleSearch, phaseFilter, and posGroupFilter and recomputes when players changes', () => {
    const striker = createTrackedPlayer('p-st', 'Ada Striker', 'ST (C)', { ST: 20, STC: 20 });
    const keeper = createTrackedPlayer('p-gk', 'Ben Keeper', 'GK', { GK: 20 });
    const trialist = createTrackedPlayer(
      'p-trial',
      'Trial Striker',
      'ST (C)',
      { ST: 20, STC: 20 },
      { onTrial: true },
    );
    const initialSquad = [striker.player, keeper.player, trialist.player];

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <KnowledgeBasePanel isOpen onClose={() => {}} players={initialSquad} />
      </CurrencyProvider>,
    );

    // Switch to Roles tab -> ranks once per permanent player
    fireEvent.click(screen.getByRole('tab', { name: 'Roles' }));

    assert.equal(
      striker.getRatingReads(),
      1,
      'Expected positionRatings to be pre-indexed once across all 79 roles',
    );
    assert.equal(
      keeper.getRatingReads(),
      1,
      'Expected positionRatings to be pre-indexed once across all 79 roles',
    );
    assert.equal(trialist.getRatingReads(), 0, 'Trial players must be excluded before indexing');
    assert.equal(trialist.getAttrReads(), 0, 'Trial players must not be scored');
    assert.ok(screen.getAllByText('Ada Striker').length > 0);
    assert.equal(screen.queryByText('Trial Striker'), null);

    const strikerAttrsAfterOpen = striker.getAttrReads();
    const keeperAttrsAfterOpen = keeper.getAttrReads();
    assert.ok(strikerAttrsAfterOpen > 0);
    assert.ok(keeperAttrsAfterOpen > 0);

    // Type in roleSearch
    const roleSearchInput = screen.getByLabelText('Search FM27 IP/OOP roles or key attributes');
    fireEvent.change(roleSearchInput, { target: { value: 'Poacher' } });
    fireEvent.change(roleSearchInput, { target: { value: 'Pace' } });
    fireEvent.change(roleSearchInput, { target: { value: '' } });

    // Toggle phase filters
    fireEvent.click(screen.getByRole('button', { name: /In-Possession \(/i }));
    fireEvent.click(screen.getByRole('button', { name: /Out-of-Possession \(/i }));
    fireEvent.click(screen.getByRole('button', { name: /All \(/i }));

    // Toggle position group filters
    fireEvent.click(screen.getByRole('button', { name: 'Striker' }));
    fireEvent.click(screen.getByRole('button', { name: 'Goalkeeper' }));
    fireEvent.click(screen.getByRole('button', { name: 'All' }));

    // Zero recomputation across all filter interactions
    assert.equal(striker.getRatingReads(), 1);
    assert.equal(keeper.getRatingReads(), 1);
    assert.equal(striker.getAttrReads(), strikerAttrsAfterOpen);
    assert.equal(keeper.getAttrReads(), keeperAttrsAfterOpen);

    // Updating players prop triggers fresh ranking computation
    const newStriker = createTrackedPlayer(
      'p-st-2',
      'Clara Finisher',
      'ST (C)',
      { ST: 20, STC: 20 },
      { finishing: 19 },
    );
    const updatedSquad = [striker.player, keeper.player, newStriker.player];

    rerender(
      <CurrencyProvider currencySymbol="£">
        <KnowledgeBasePanel isOpen onClose={() => {}} players={updatedSquad} />
      </CurrencyProvider>,
    );

    assert.equal(striker.getRatingReads(), 2);
    assert.equal(newStriker.getRatingReads(), 1);
    assert.ok(screen.getAllByText('Clara Finisher').length > 0);
  });
});
