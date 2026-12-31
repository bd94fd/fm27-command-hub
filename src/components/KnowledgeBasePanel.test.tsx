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
  waitFor,
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../test/focusPreservation';
import { CurrencyProvider } from '../context/CurrencyContext';
import { KnowledgeBasePanel } from './KnowledgeBasePanel';
import { LazyBoundary } from './LazyBoundary';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';

function renderKnowledgeBase(props: Partial<React.ComponentProps<typeof KnowledgeBasePanel>> = {}) {
  return render(
    <CurrencyProvider currencySymbol="£">
      <KnowledgeBasePanel isOpen onClose={() => {}} {...props} />
    </CurrencyProvider>,
  );
}

describe('KnowledgeBasePanel collapsible filter disclosure & active summary (R324/R418)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('starts with filter panel collapsed on all viewports and toggles aria-expanded and bordered card visibility on click', () => {
    renderKnowledgeBase();

    const filtersButton = screen.getByRole('button', { name: 'Filters' });
    assert.equal(filtersButton.getAttribute('aria-expanded'), 'false');
    assert.doesNotMatch(
      filtersButton.className,
      /\bmd:hidden\b/,
      'Filters button must render on desktop as well as mobile',
    );
    assert.match(
      filtersButton.className,
      /\bdesktop-shell:min-h-\[38px\]/,
      'Filters button must align with the 38px desktop search input',
    );

    const panelId = filtersButton.getAttribute('aria-controls');
    assert.ok(panelId, 'Filters toggle must wire aria-controls to the filter panel');
    const panel = harness.document.getElementById(panelId);
    assert.ok(panel, 'aria-controls must reference a mounted filter panel element');
    assert.match(panel.className, /\bhidden\b/);
    assert.doesNotMatch(
      panel.className,
      /\bmd:block\b/,
      'Filter panel must start collapsed on desktop viewports too',
    );

    // Expand filters: keeps bordered card container on all viewports
    fireEvent.click(filtersButton);
    assert.equal(filtersButton.getAttribute('aria-expanded'), 'true');
    assert.doesNotMatch(panel.className, /\bhidden\b/);
    assert.match(panel.className, /\brounded-xl\b/);
    assert.match(panel.className, /\bborder-slate-800\b/);
    assert.doesNotMatch(panel.className, /\bmd:border-0\b/);

    // Collapse filters again
    fireEvent.click(filtersButton);
    assert.equal(filtersButton.getAttribute('aria-expanded'), 'false');
    assert.match(panel.className, /\bhidden\b/);
  });

  test('updates active filter count badge, shows Reset filters header on desktop+mobile when expanded, and resets cleanly', () => {
    renderKnowledgeBase({ developerDiagnosticsEnabled: true });

    const filtersButton = screen.getByRole('button', { name: 'Filters' });
    const panelId = filtersButton.getAttribute('aria-controls')!;
    const panel = harness.document.getElementById(panelId)!;

    // Open filter panel
    fireEvent.click(filtersButton);
    assert.equal(within(panel).queryByRole('button', { name: /Reset filters/i }), null);

    // 1. Select a non-default category
    fireEvent.click(within(panel).getByRole('button', { name: 'Match Engine & Patch Notes' }));
    assert.equal(filtersButton.getAttribute('aria-label'), 'Filters (1 active)');
    assert.match(filtersButton.textContent ?? '', /Filters\s*1/);

    // Active count + Reset filters header bar is visible on all viewports (no md:hidden)
    const resetButton = within(panel).getByRole('button', { name: /Reset filters/i });
    assert.doesNotMatch(resetButton.parentElement?.className ?? '', /\bmd:hidden\b/);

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

    // Reset filters inside expanded panel clears filters, hides badge, and collapses panel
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

  test('renders collapsed active filter summary strip with removable pills and Reset button', () => {
    renderKnowledgeBase({ developerDiagnosticsEnabled: true });

    const searchInput = screen.getByLabelText('Search FM27 mechanics') as HTMLInputElement;
    const filtersButton = screen.getByRole('button', { name: 'Filters' });
    const panel = harness.document.getElementById(filtersButton.getAttribute('aria-controls')!)!;

    // No summary strip when no filters are active
    assert.equal(screen.queryByRole('group', { name: 'Active filters' }), null);

    // Expand and select all 3 non-default filters
    fireEvent.click(filtersButton);
    fireEvent.click(within(panel).getByRole('button', { name: 'Match Engine & Patch Notes' }));
    const tierGroup = within(panel).getByRole('group', { name: 'Filter by verification tier' });
    fireEvent.click(within(tierGroup).getByRole('button', { name: 'Developer Primary' }));
    const statusGroup = within(panel).getByRole('group', { name: 'Filter by lifecycle status' });
    fireEvent.click(within(statusGroup).getByRole('button', { name: 'All' }));

    // Summary strip stays hidden while the filter panel is expanded
    assert.equal(screen.queryByRole('group', { name: 'Active filters' }), null);

    // Collapse the filter panel -> summary strip appears with 3 removable pills + Reset
    fireEvent.click(filtersButton);
    const summaryStrip = screen.getByRole('group', { name: 'Active filters' });
    const categoryPill = within(summaryStrip).getByRole('button', {
      name: 'Remove category filter: Match Engine & Patch Notes',
    });
    const tierPill = within(summaryStrip).getByRole('button', {
      name: 'Remove verification tier filter: Developer Primary',
    });
    const statusPill = within(summaryStrip).getByRole('button', {
      name: 'Remove lifecycle status filter: All',
    });
    const summaryReset = within(summaryStrip).getByRole('button', { name: 'Reset' });

    assert.match(categoryPill.className, /\brounded-md\b/);
    assert.match(categoryPill.className, /\btype-meta\b/);
    assert.match(categoryPill.className, /\bmin-h-\[44px\]/);
    assert.match(summaryReset.className, /\bmin-h-\[44px\]/);

    // Removing a single pill resets only that filter and updates badge count immediately
    fireEvent.click(tierPill);
    assert.equal(filtersButton.getAttribute('aria-label'), 'Filters (2 active)');
    assert.equal(
      within(summaryStrip).queryByRole('button', {
        name: 'Remove verification tier filter: Developer Primary',
      }),
      null,
    );
    assert.equal(
      within(tierGroup).getByRole('button', { name: 'All tiers' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.ok(
      within(summaryStrip).getByRole('button', {
        name: 'Remove category filter: Match Engine & Patch Notes',
      }),
    );

    // Removing status pill resets lifecycle status back to 'active'
    fireEvent.click(statusPill);
    assert.equal(filtersButton.getAttribute('aria-label'), 'Filters (1 active)');
    assert.equal(
      within(statusGroup).getByRole('button', { name: 'Active' }).getAttribute('aria-pressed'),
      'true',
    );

    // Type a search query and click Reset in the summary strip -> clears query + remaining filter and removes strip
    fireEvent.change(searchInput, { target: { value: 'Patch 27.2.1' } });
    assert.equal(searchInput.value, 'Patch 27.2.1');
    fireEvent.click(summaryReset);

    assert.equal(searchInput.value, '');
    assert.equal(screen.queryByRole('group', { name: 'Active filters' }), null);
    assert.equal(filtersButton.getAttribute('aria-expanded'), 'false');
    assert.equal(filtersButton.getAttribute('aria-label'), 'Filters');
    assert.match(panel.className, /\bhidden\b/);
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
    renderKnowledgeBase({ developerDiagnosticsEnabled: true });

    const searchInput = screen.getByLabelText('Search FM27 mechanics');
    assert.match(searchInput.className, /\bmin-h-\[44px\]/);

    const filtersButton = screen.getByRole('button', { name: 'Filters' });
    assert.match(filtersButton.className, /\bmin-h-\[44px\]/);
    assert.match(filtersButton.className, /\bdesktop-shell:min-h-\[38px\]/);
    assert.doesNotMatch(filtersButton.className, /\bmd:hidden\b/);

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

  test('R582: hides Tier/Status QA filters, FM27 Accuracy Checker, and legacy-duty subtitle by default and resets hidden state when diagnostics turn off', () => {
    const { rerender } = renderKnowledgeBase();

    // Default (developerDiagnosticsEnabled = false): plain player subtitle, no Accuracy Checker
    assert.ok(screen.getByText(/tactical roles, match engine guides, and playbook/i));
    assert.equal(screen.queryByText(/zero legacy duties/i), null);
    assert.equal(screen.queryByText(/FM27 Accuracy Checker/i), null);
    assert.equal(screen.queryByPlaceholderText(/Paste any tactical advice or AI answer/i), null);

    const filtersButton = screen.getByRole('button', { name: 'Filters' });
    const panel = harness.document.getElementById(filtersButton.getAttribute('aria-controls')!)!;
    fireEvent.click(filtersButton);

    // Category filters are visible; Tier and Status QA groups are hidden
    assert.ok(within(panel).getByRole('group', { name: 'Filter by category' }));
    assert.equal(within(panel).queryByRole('group', { name: 'Filter by verification tier' }), null);
    assert.equal(within(panel).queryByRole('group', { name: 'Filter by lifecycle status' }), null);

    // Enable developerDiagnosticsEnabled -> QA controls appear
    rerender(
      <CurrencyProvider currencySymbol="£">
        <KnowledgeBasePanel isOpen onClose={() => {}} developerDiagnosticsEnabled />
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText(/zero legacy duties/i));
    assert.ok(screen.getByText(/FM27 Accuracy Checker/i));
    const tierGroup = within(panel).getByRole('group', { name: 'Filter by verification tier' });
    const statusGroup = within(panel).getByRole('group', { name: 'Filter by lifecycle status' });
    fireEvent.click(within(tierGroup).getByRole('button', { name: 'Developer Primary' }));
    fireEvent.click(within(statusGroup).getByRole('button', { name: 'All' }));
    assert.equal(filtersButton.getAttribute('aria-label'), 'Filters (2 active)');

    const verifyInput = screen.getByPlaceholderText(
      /Paste any tactical advice or AI answer/i,
    ) as HTMLTextAreaElement;
    fireEvent.change(verifyInput, { target: { value: 'Mezzala' } });
    assert.equal(verifyInput.value, 'Mezzala');

    // Disable developerDiagnosticsEnabled -> hidden QA filters & checker reset cleanly
    rerender(
      <CurrencyProvider currencySymbol="£">
        <KnowledgeBasePanel isOpen onClose={() => {}} developerDiagnosticsEnabled={false} />
      </CurrencyProvider>,
    );

    assert.equal(screen.queryByText(/FM27 Accuracy Checker/i), null);
    assert.equal(within(panel).queryByRole('group', { name: 'Filter by verification tier' }), null);
    assert.equal(within(panel).queryByRole('group', { name: 'Filter by lifecycle status' }), null);
    assert.equal(filtersButton.getAttribute('aria-label'), 'Filters');

    // Re-enabling shows reset defaults (All tiers, Active status, empty verify input)
    rerender(
      <CurrencyProvider currencySymbol="£">
        <KnowledgeBasePanel isOpen onClose={() => {}} developerDiagnosticsEnabled />
      </CurrencyProvider>,
    );
    const resetTierGroup = within(panel).getByRole('group', {
      name: 'Filter by verification tier',
    });
    const resetStatusGroup = within(panel).getByRole('group', {
      name: 'Filter by lifecycle status',
    });
    assert.equal(
      within(resetTierGroup)
        .getByRole('button', { name: 'All tiers' })
        .getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      within(resetStatusGroup).getByRole('button', { name: 'Active' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      (
        screen.getByPlaceholderText(
          /Paste any tactical advice or AI answer/i,
        ) as HTMLTextAreaElement
      ).value,
      '',
    );
  });

  test('R641: hides verification tier badges, patch notes, and build ranges across Ratings, Mechanics, and Dual-Phase Role cards when developerDiagnosticsEnabled is false', async () => {
    const { rerender } = renderKnowledgeBase({ developerDiagnosticsEnabled: false });

    const dialog = screen.getByRole('dialog');
    // Ratings guide + Mechanics cards with diagnostics off
    assert.equal(within(dialog).queryByText('Developer Primary'), null);
    assert.equal(within(dialog).queryByText('Reproducible Test'), null);
    assert.equal(within(dialog).queryByText('Community Benchmark'), null);
    assert.equal(within(dialog).queryByText('Personal Heuristic'), null);
    assert.doesNotMatch(dialog.textContent ?? '', /\bv27\.\d+(?:\.\d+)?–27\.\d+(?:\.\d+)?\b/);

    // Switch to Dual-Phase Roles tab -> zero tier labels or Verified v{build} telemetry
    fireEvent.click(within(dialog).getByRole('tab', { name: /Roles/i }));
    await within(dialog).findByLabelText('Search FM27 IP/OOP roles or key attributes');
    assert.doesNotMatch(
      dialog.textContent ?? '',
      /Developer Primary|Reproducible Test|Community Benchmark|Personal Heuristic/,
    );
    assert.doesNotMatch(dialog.textContent ?? '', /Verified v27\.\d+(?:\.\d+)?/);

    // Enable developerDiagnosticsEnabled -> Dual-Phase Role cards show tier and Verified build
    rerender(
      <CurrencyProvider currencySymbol="£">
        <KnowledgeBasePanel isOpen onClose={() => {}} developerDiagnosticsEnabled />
      </CurrencyProvider>,
    );
    assert.match(
      dialog.textContent ?? '',
      /Developer Primary|Reproducible Test|Community Benchmark|Personal Heuristic/,
    );
    assert.match(dialog.textContent ?? '', /Verified v27\.\d+(?:\.\d+)?/);

    // Switch back to Mechanics tab -> ratings guide and Mechanics cards show tier badges, patch note, and build ranges
    fireEvent.click(within(dialog).getByRole('tab', { name: /Mechanics/i }));
    assert.ok(within(dialog).getAllByText('Developer Primary').length > 0);
    assert.ok(within(dialog).getAllByText('Community Benchmark').length > 0);
    assert.match(dialog.textContent ?? '', /Personal Heuristic/);
    assert.match(dialog.textContent ?? '', /\bv27\.\d+(?:\.\d+)?–27\.\d+(?:\.\d+)?\b/);
  });

  test('R789: initialQuery="__playbook__" activates and lazy-loads the Playbook tab, and LazyBoundary reset returns to Mechanics', async () => {
    const { unmount } = renderKnowledgeBase({ initialQuery: '__playbook__' });

    const playbookTab = screen.getByRole('tab', { name: 'Playbook' });
    await waitFor(() => {
      assert.equal(playbookTab.getAttribute('aria-selected'), 'true');
    });
    assert.ok(await screen.findByText(/Personal Playbook — Manager Rules & Preferences/i));
    unmount();

    // Verify inline LazyBoundary invokes onResetTab cleanly when a lazy tab throws and user clicks Reload View
    let resetCalls = 0;
    let shouldThrow = true;
    const FlakyTab: React.FC = () => {
      if (shouldThrow) throw new Error('Simulated chunk failure');
      return <div>Recovered tab</div>;
    };
    const origError = console.error;
    console.error = () => {};
    try {
      render(
        <LazyBoundary
          scopeLabel="Role Catalogue"
          mode="inline"
          fallback={null}
          onResetTab={() => {
            shouldThrow = false;
            resetCalls += 1;
          }}
        >
          <FlakyTab />
        </LazyBoundary>,
      );
      await screen.findByRole('button', { name: /Copy Error Report/i });
      fireEvent.click(screen.getByRole('button', { name: /Reload View/i }));
      assert.equal(resetCalls, 1);
      assert.ok(screen.getByText('Recovered tab'));
    } finally {
      console.error = origError;
    }
  });

  test('injectLazyModuleFault on KnowledgeBaseRolesTab and KnowledgeBasePlaybookTab isolates chunk failure, resets to Mechanics on Reload View, and recovers on retry', async () => {
    const origError = console.error;
    console.error = () => {};

    const tabCases = [
      {
        key: 'KnowledgeBasePanel:KnowledgeBaseRolesTab',
        tabName: /Roles/i,
        scopeLabel: 'Role Catalogue',
        recoveredText: /In Possession/i,
      },
      {
        key: 'KnowledgeBasePanel:KnowledgeBasePlaybookTab',
        tabName: 'Playbook',
        scopeLabel: 'Personal Playbook',
        recoveredText: /Personal Playbook — Manager Rules & Preferences/i,
      },
    ] as const;

    try {
      for (const tabCase of tabCases) {
        const disposeFault = injectLazyModuleFault({
          kind: 'component',
          key: tabCase.key,
          error: new Error(`Simulated chunk failure for ${tabCase.key}`),
          times: Infinity,
        });

        const view = renderKnowledgeBase();
        const targetTab = screen.getByRole('tab', { name: tabCase.tabName });
        fireEvent.click(targetTab);

        // Inline LazyBoundary catches the rejected chunk while keeping the Knowledge Base header/tabs interactive
        await waitFor(
          () => {
            const alert = harness.document.querySelector('[role="alert"]');
            assert.ok(alert, `Expected LazyBoundary alert for ${tabCase.key}`);
            assert.ok(
              (alert.textContent ?? '').includes(
                `${tabCase.scopeLabel} encountered an unexpected data issue`,
              ),
            );
          },
          { timeout: 4000 },
        );

        // Clicking Reload View resets the boundary and returns cleanly to Mechanics via onResetTab
        disposeFault();
        fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));
        await waitFor(() => {
          assert.equal(
            screen.getByRole('tab', { name: /Mechanics/i }).getAttribute('aria-selected'),
            'true',
          );
          assert.equal(harness.document.querySelector('[role="alert"]') === null, true);
        });

        // Re-selecting the tab retries the evicted lazy wrapper and loads the real chunk cleanly
        fireEvent.click(screen.getByRole('tab', { name: tabCase.tabName }));
        await waitFor(
          () => {
            assert.ok(screen.getAllByText(tabCase.recoveredText).length > 0);
          },
          { timeout: 4000 },
        );

        view.unmount();
      }
    } finally {
      resetLazyModuleFaults();
      console.error = origError;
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

  test('reuses memoized rankings across roleSearch, phaseFilter, and posGroupFilter and recomputes when players changes', async () => {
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
    const roleSearchInput = await screen.findByLabelText(
      'Search FM27 IP/OOP roles or key attributes',
    );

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
    assert.ok(screen.getAllByText('Ben Keeper').length > 0);
    assert.equal(screen.queryByText('Trial Striker'), null);

    const strikerAttrsAfterOpen = striker.getAttrReads();
    const keeperAttrsAfterOpen = keeper.getAttrReads();
    assert.ok(strikerAttrsAfterOpen > 0);
    assert.ok(keeperAttrsAfterOpen > 0);

    // Type in roleSearch
    fireEvent.change(roleSearchInput, { target: { value: 'Poacher' } });
    assert.ok(screen.getAllByText('Ada Striker').length > 0);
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
    fireEvent.click(screen.getByRole('button', { name: 'Striker' }));
    assert.ok(screen.getAllByText('Clara Finisher').length > 0);
  });

  test('R517: Roles Encyclopedia filters by multi-position eligibility and searches canonical positionGroups', async () => {
    renderKnowledgeBase();
    fireEvent.click(screen.getByRole('tab', { name: 'Roles' }));
    const roleSearchInput = await screen.findByLabelText(
      'Search FM27 IP/OOP roles or key attributes',
    );

    // Attacking Midfielder filter includes Advanced Playmaker and Channel Midfielder
    fireEvent.click(screen.getByRole('button', { name: 'Attacking Midfielder' }));
    assert.ok(screen.getByText('Advanced Playmaker'));
    assert.ok(screen.getByText('Channel Midfielder'));
    assert.equal(screen.queryByText('Deep-Lying Playmaker'), null);

    // Central Midfielder filter includes Attacking Midfielder (role) and excludes DM-only Deep-Lying Playmaker
    fireEvent.click(screen.getByRole('button', { name: 'Central Midfielder' }));
    assert.ok(screen.getAllByText('Attacking Midfielder').length >= 2);
    assert.equal(screen.queryByText('Deep-Lying Playmaker'), null);

    // Defensive Midfielder filter includes Box-to-Box Midfielder and Box-to-Box Playmaker
    fireEvent.click(screen.getByRole('button', { name: 'Defensive Midfielder' }));
    assert.ok(screen.getByText('Box-to-Box Midfielder'));
    assert.ok(screen.getByText('Box-to-Box Playmaker'));
    assert.ok(screen.getByText('Deep-Lying Playmaker'));

    // Free-text search matches canonical positionGroups (e.g., "Defensive midfield")
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.change(roleSearchInput, { target: { value: 'Defensive midfield' } });
    assert.ok(screen.getByText('Box-to-Box Midfielder'));
    assert.ok(screen.getByText('Box-to-Box Playmaker'));
    assert.ok(screen.getByText('Deep-Lying Playmaker'));
  });

  test('R761: drawer tablist wraps on zoomed mobile with desktop-shell:grid-cols-3 and drawer badges use whitespace-normal', async () => {
    renderKnowledgeBase({ developerDiagnosticsEnabled: true });

    const tablist = screen.getByRole('tablist');
    const tablistTokens = tablist.className.split(/\s+/);
    assert.ok(tablistTokens.includes('flex'));
    assert.ok(tablistTokens.includes('flex-wrap'));
    assert.ok(tablistTokens.includes('desktop-shell:grid'));
    assert.ok(tablistTokens.includes('desktop-shell:grid-cols-3'));
    assert.equal(tablistTokens.includes('grid-cols-3'), false);

    for (const tabName of ['Mechanics', 'Roles', 'Playbook']) {
      const tab = screen.getByRole('tab', { name: tabName });
      const tokens = tab.className.split(/\s+/);
      assert.ok(tokens.includes('flex-1'));
      assert.ok(tokens.includes('min-w-fit'));
      assert.ok(tokens.includes('max-w-full'));
      assert.ok(tokens.includes('min-h-[44px]'));
      assert.ok(tokens.includes('desktop-shell:min-h-[36px]'));
    }

    // Entry category badge and verification tier badge wrap inside min-w-0 row
    const firstEntryCard = harness.document.querySelector('[id^="kb-entry-"]');
    assert.ok(firstEntryCard, 'Expected at least one knowledge base entry card');
    const categoryBadge = firstEntryCard.querySelector('span.uppercase.tracking-wider');
    assert.ok(categoryBadge, 'Expected entry category StatusBadge');
    const categoryTokens = categoryBadge.className.split(/\s+/);
    assert.ok(categoryTokens.includes('whitespace-normal'));
    assert.ok(categoryTokens.includes('max-w-full'));
    assert.equal(categoryTokens.includes('whitespace-nowrap'), false);
    assert.ok(categoryBadge.parentElement?.className.split(/\s+/).includes('min-w-0'));

    // Role phase badge also wraps inside Roles tab
    fireEvent.click(screen.getByRole('tab', { name: 'Roles' }));
    const phaseBadges = await screen.findAllByText(
      /In Possession \(IP\)|Out of Possession \(OOP\)/,
    );
    assert.ok(phaseBadges.length > 0);
    const phaseTokens = phaseBadges[0]!.className.split(/\s+/);
    assert.ok(phaseTokens.includes('whitespace-normal'));
    assert.ok(phaseTokens.includes('max-w-full'));
    assert.equal(phaseTokens.includes('whitespace-nowrap'), false);
  });

  test('R762: Mechanics and Role Catalog tabs mount quiet persistent FilterResultsStatus regions and keep Reset buttons and visible count span clean', async () => {
    renderKnowledgeBase({ developerDiagnosticsEnabled: true });

    // Mechanics tab: quiet on initial mount
    const mechanicsStatus = screen.getByTestId('kb-mechanics-filter-status');
    assert.equal(mechanicsStatus.getAttribute('role'), 'status');
    assert.equal(mechanicsStatus.getAttribute('aria-live'), 'polite');
    assert.equal(mechanicsStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(mechanicsStatus.textContent, '');

    // Mechanics search -> announces settled count
    const mechanicsSearch = screen.getByLabelText('Search FM27 mechanics');
    fireEvent.change(mechanicsSearch, { target: { value: 'Tracking Winger' } });
    assert.match(mechanicsStatus.textContent ?? '', /^\d+ FM27 knowledge (entry|entries) shown\.$/);

    // Mechanics zero-match -> announces empty state and keeps Reset filters outside live region
    fireEvent.change(mechanicsSearch, { target: { value: 'xyzzynomatch9999' } });
    assert.equal(mechanicsStatus.textContent, 'No matching FM27 knowledge entries.');
    const resetBtn = screen.getByRole('button', { name: 'Reset filters' });
    assert.equal(mechanicsStatus.contains(resetBtn), false);
    assert.equal(mechanicsStatus.querySelectorAll('button').length, 0);

    // Switch to Role Catalog tab
    fireEvent.click(screen.getByRole('tab', { name: 'Roles' }));

    const rolesStatus = await screen.findByTestId('kb-roles-filter-status');
    assert.equal(rolesStatus.getAttribute('role'), 'status');
    assert.equal(rolesStatus.getAttribute('aria-live'), 'polite');
    assert.equal(rolesStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(rolesStatus.textContent, '', 'Role Catalog live region must stay quiet on mount');

    // Visible count <span> must NOT carry duplicate live attributes
    const visibleCountSpan = screen.getByText(/^\d+ roles shown$/);
    assert.equal(visibleCountSpan.getAttribute('role'), null);
    assert.equal(visibleCountSpan.getAttribute('aria-live'), null);

    // Filter by phase -> announces updated count
    fireEvent.click(screen.getByRole('button', { name: /^Out-of-Possession/i }));
    assert.match(rolesStatus.textContent ?? '', /^\d+ roles? shown\.$/);

    // Filter by position group -> updates announcement
    fireEvent.click(screen.getByRole('button', { name: 'Attacking Midfielder' }));
    assert.match(rolesStatus.textContent ?? '', /^\d+ roles? shown\.$/);

    // Search with zero matches -> announces zero-match status
    const roleSearchInput = screen.getByLabelText('Search FM27 IP/OOP roles or key attributes');
    fireEvent.change(roleSearchInput, { target: { value: 'zzzz-no-such-role' } });
    assert.equal(rolesStatus.textContent, 'No FM27 roles match the current filters.');
  });

  test('R840: Role Catalog Phase and Position Group filter rails expose named role="group" containers', async () => {
    renderKnowledgeBase();

    fireEvent.click(screen.getByRole('tab', { name: 'Roles' }));
    await screen.findByTestId('kb-roles-filter-status');

    const phaseGroup = screen.getByRole('group', { name: 'Filter roles by phase' });
    const phaseButtons = within(phaseGroup).getAllByRole('button');
    assert.equal(phaseButtons.length, 3);
    assert.equal(phaseButtons[0].getAttribute('aria-pressed'), 'true');

    const posGroup = screen.getByRole('group', { name: 'Filter roles by position group' });
    const posButtons = within(posGroup).getAllByRole('button');
    assert.ok(posButtons.length >= 6);
    assert.equal(posButtons[0].getAttribute('aria-pressed'), 'true');
  });

  test('R880 WCAG 2.2 SC 2.4.3: filter pill removal and reset controls preserve keyboard focus', async () => {
    renderKnowledgeBase({ developerDiagnosticsEnabled: true });

    const searchInput = screen.getByLabelText('Search FM27 mechanics') as HTMLInputElement;
    const filtersButton = screen.getByRole('button', { name: 'Filters' });
    const panel = harness.document.getElementById(filtersButton.getAttribute('aria-controls')!)!;

    // Select Category + Tier filters, then collapse panel to show active filter pills
    fireEvent.click(filtersButton);
    fireEvent.click(within(panel).getByRole('button', { name: 'Match Engine & Patch Notes' }));
    const tierGroup = within(panel).getByRole('group', { name: 'Filter by verification tier' });
    fireEvent.click(within(tierGroup).getByRole('button', { name: 'Developer Primary' }));
    fireEvent.click(filtersButton);

    const summaryStrip = screen.getByRole('group', { name: 'Active filters' });
    const categoryPill = within(summaryStrip).getByRole('button', {
      name: 'Remove category filter: Match Engine & Patch Notes',
    });

    // 1. Removing first pill focuses the next remaining pill (tier)
    activateAndAssertFocusPreserved(categoryPill, {
      label: 'removing category filter pill',
      expectTarget: (el) =>
        el.getAttribute('aria-label') === 'Remove verification tier filter: Developer Primary',
      expectedDescription: 'neighbor tier filter pill',
    });

    // 2. Removing last remaining pill focuses the Filters toggle button
    const remainingTierPill = screen.getByRole('button', {
      name: 'Remove verification tier filter: Developer Primary',
    });
    activateAndAssertFocusPreserved(remainingTierPill, {
      label: 'removing last active filter pill',
      expectTarget: (el) => el === filtersButton,
      expectedDescription: 'Filters toggle button',
    });

    // 3. Summary strip Reset focuses search input before modal onFocusOut fallback
    fireEvent.click(filtersButton);
    fireEvent.click(within(panel).getByRole('button', { name: 'Match Engine & Patch Notes' }));
    fireEvent.click(filtersButton);
    const stripReset = within(screen.getByRole('group', { name: 'Active filters' })).getByRole(
      'button',
      { name: 'Reset' },
    );
    activateAndAssertFocusPreserved(stripReset, {
      label: 'activating active-filter strip Reset',
      expectTarget: (el) => el === searchInput,
      expectedDescription: 'mechanics search input',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(document.activeElement, searchInput);

    // 4. Expanded panel Reset filters focuses search input
    fireEvent.click(filtersButton);
    fireEvent.click(within(panel).getByRole('button', { name: 'Match Engine & Patch Notes' }));
    const panelReset = within(panel).getByRole('button', { name: 'Reset filters' });
    activateAndAssertFocusPreserved(panelReset, {
      label: 'activating expanded panel Reset filters',
      expectTarget: (el) => el === searchInput,
      expectedDescription: 'mechanics search input',
    });

    // 5. Empty-state Reset filters focuses search input
    fireEvent.change(searchInput, { target: { value: 'zzzzzzzzxqjw' } });
    const emptyReset = await screen.findByRole('button', { name: 'Reset filters' });
    activateAndAssertFocusPreserved(emptyReset, {
      label: 'activating empty-state Reset filters',
      expectTarget: (el) => el === searchInput,
      expectedDescription: 'mechanics search input',
    });
  });

  test('emits knowledge_base_tab_changed, knowledge_base_filtered (mechanics & roles), and knowledge_base_replacement_jumped without emitting on search keystrokes', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_kb_telemetry' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      // 1. Deep-link initialQuery='__playbook__' emits knowledge_base_tab_changed once with source='deep_link'
      const deepLinkView = renderKnowledgeBase({ initialQuery: '__playbook__' });
      const deepLinkEvents = captured.filter((e) => e.event === 'knowledge_base_tab_changed');
      assert.equal(deepLinkEvents.length, 1);
      assert.equal(deepLinkEvents[0]?.properties?.tab, 'playbook');
      assert.equal(deepLinkEvents[0]?.properties?.source, 'deep_link');
      deepLinkView.unmount();

      captured.length = 0;

      // 2. Normal mount emits zero events; search keystrokes emit zero events
      renderKnowledgeBase({ developerDiagnosticsEnabled: true });
      assert.equal(captured.length, 0);

      const searchInput = screen.getByLabelText('Search FM27 mechanics');
      fireEvent.change(searchInput, { target: { value: 'gegenpress' } });
      assert.equal(captured.length, 0);
      fireEvent.change(searchInput, { target: { value: '' } });

      // 3. Mechanics filter controls emit knowledge_base_filtered with no-op guard
      const filtersButton = screen.getByRole('button', { name: 'Filters' });
      fireEvent.click(filtersButton);
      const panel = harness.document.getElementById(filtersButton.getAttribute('aria-controls')!)!;

      const patchNotesBtn = within(panel).getByRole('button', {
        name: 'Match Engine & Patch Notes',
      });
      fireEvent.click(patchNotesBtn);
      // Clicking same category again is a no-op
      fireEvent.click(patchNotesBtn);

      const filterEvents = captured.filter((e) => e.event === 'knowledge_base_filtered');
      assert.equal(filterEvents.length, 1);
      assert.equal(filterEvents[0]?.properties?.tab, 'mechanics');
      assert.equal(filterEvents[0]?.properties?.control, 'category');
      assert.equal(filterEvents[0]?.properties?.category, 'Match Engine & Patch Notes');

      // Reset emits knowledge_base_filtered with control='reset'
      fireEvent.click(within(panel).getByRole('button', { name: /Reset filters/i }));
      const resetEvents = captured.filter(
        (e) => e.event === 'knowledge_base_filtered' && e.properties?.control === 'reset',
      );
      assert.equal(resetEvents.length, 1);

      // 4. Switch to Roles Encyclopedia tab -> emits knowledge_base_tab_changed with source='tablist'
      const rolesTab = screen.getByRole('tab', { name: /Roles/i });
      fireEvent.click(rolesTab);
      // Re-clicking active tab is a no-op
      fireEvent.click(rolesTab);

      const tabEvents = captured.filter((e) => e.event === 'knowledge_base_tab_changed');
      assert.equal(tabEvents.length, 1);
      assert.equal(tabEvents[0]?.properties?.tab, 'roles');
      assert.equal(tabEvents[0]?.properties?.source, 'tablist');

      // 5. Roles tab phase filter emits knowledge_base_filtered with tab='roles'
      const ipBtn = await screen.findByRole('button', { name: /^In-Possession/i });
      fireEvent.click(ipBtn);
      fireEvent.click(ipBtn);

      const rolesFilterEvents = captured.filter(
        (e) => e.event === 'knowledge_base_filtered' && e.properties?.tab === 'roles',
      );
      assert.equal(rolesFilterEvents.length, 1);
      assert.equal(rolesFilterEvents[0]?.properties?.control, 'phase');
      assert.equal(rolesFilterEvents[0]?.properties?.phase, 'IP');

      // Zero search query text in emitted telemetry
      assert.doesNotMatch(JSON.stringify(captured), /gegenpress/i);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R944: KnowledgeBaseRolesTab windows initial role cards, expands via Show More / Show All, resets on filter change, and preserves telemetry', async () => {
    const { KnowledgeBaseRolesTab } = await import('./knowledge-base/KnowledgeBaseRolesTab');
    const { FM27_ROLE_CATALOG } = await import('../data/fm27KnowledgeBase');
    assert.equal(
      (KnowledgeBaseRolesTab as unknown as { $$typeof?: symbol }).$$typeof,
      Symbol.for('react.memo'),
      'KnowledgeBaseRolesTab should be wrapped in React.memo',
    );

    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_kb_r944' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      renderKnowledgeBase();

      fireEvent.click(screen.getByRole('tab', { name: /Roles/i }));
      const initialCards = await screen.findAllByTestId('kb-role-card');
      assert.equal(initialCards.length, 20, 'Initial roles window should mount 20 cards');
      assert.ok(screen.getByText(`${FM27_ROLE_CATALOG.length} roles shown`));
      assert.ok(screen.getByTestId('kb-roles-pagination'));
      assert.ok(screen.getByText(`Showing 20 of ${FM27_ROLE_CATALOG.length} roles`));

      // Show 20 More -> 40 cards
      const showMoreBtn = screen.getByRole('button', { name: 'Show 20 More' });
      assert.ok(showMoreBtn.className.includes('min-h-[44px]'));
      fireEvent.click(showMoreBtn);
      assert.equal(screen.getAllByTestId('kb-role-card').length, 40);

      // Show All -> full catalog mounted and pagination footer hidden
      const showAllBtn = screen.getByRole('button', {
        name: `Show All (${FM27_ROLE_CATALOG.length})`,
      });
      assert.ok(showAllBtn.className.includes('min-h-[44px]'));
      fireEvent.click(showAllBtn);
      assert.equal(screen.getAllByTestId('kb-role-card').length, FM27_ROLE_CATALOG.length);
      assert.equal(screen.queryByTestId('kb-roles-pagination'), null);

      // Switching phase filter resets window to 20 and emits knowledge_base_filtered with exact result_count
      const ipExpectedCount = FM27_ROLE_CATALOG.filter((r) => r.phase === 'IP').length;
      const ipBtn = screen.getByRole('button', { name: /^In-Possession/i });
      fireEvent.click(ipBtn);
      assert.equal(screen.getAllByTestId('kb-role-card').length, Math.min(20, ipExpectedCount));
      assert.ok(screen.getByText(`${ipExpectedCount} roles shown`));

      const phaseEvents = captured.filter(
        (e) =>
          e.event === 'knowledge_base_filtered' &&
          e.properties?.tab === 'roles' &&
          e.properties?.control === 'phase',
      );
      assert.equal(phaseEvents.length, 1);
      assert.equal(phaseEvents[0]?.properties?.phase, 'IP');
      assert.equal(phaseEvents[0]?.properties?.result_count, ipExpectedCount);
      assert.equal(phaseEvents[0]?.properties?.has_search, false);

      // Zero-match search hides pagination footer cleanly
      const searchInput = screen.getByLabelText('Search FM27 IP/OOP roles or key attributes');
      fireEvent.change(searchInput, { target: { value: 'zzzz-no-such-role' } });
      assert.equal(screen.queryAllByTestId('kb-role-card').length, 0);
      assert.equal(screen.queryByTestId('kb-roles-pagination'), null);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
