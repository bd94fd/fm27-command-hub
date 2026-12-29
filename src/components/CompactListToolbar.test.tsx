/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../test/focusPreservation';
import { CompactListToolbar, type ToolbarFilterChip } from './CompactListToolbar';

const CHIPS: readonly ToolbarFilterChip<string>[] = [
  { id: 'all', label: 'All (3)' },
  { id: 'upgrades', label: 'Upgrades for XI (0)' },
  { id: 'free', label: 'Free Agents (0)' },
  { id: 'expiring', label: 'Expiring ≤12m (2)' },
  { id: 'budget', label: 'Budget-Ready (0)' },
  { id: 'loans', label: 'Loans (0)' },
  { id: 'fills', label: 'Fills Gap (0)' },
  { id: 'cheaper', label: 'Cheaper (0)' },
  { id: 'u23', label: 'Future U23 (0)' },
  { id: 'blocked', label: 'Blocked (3)' },
  { id: 'pinned', label: '★ Pinned (0)' },
];

const SORT_OPTIONS = [{ id: 'score', label: 'Upgrade Score', defaultDir: 'desc' }] as const;

describe('CompactListToolbar R595 single-row desktop chip scroll controls', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders chevron buttons on overflow, converts vertical wheel to horizontal scroll, and updates edge fades', () => {
    render(
      <CompactListToolbar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search..."
        searchAriaLabel="Search targets"
        sortBy="score"
        sortDir="desc"
        sortOptions={SORT_OPTIONS}
        sortAriaLabel="Sort targets"
        onSortChange={() => {}}
        onToggleSortDir={() => {}}
        chips={CHIPS}
        activeChip="all"
        onChipChange={() => {}}
        chipsAriaLabel="Filter shortlist by recommendation tier"
        chipLayout="single-row"
      />,
    );

    const group = screen.getByRole('group', {
      name: 'Filter shortlist by recommendation tier',
    }) as HTMLDivElement;

    // Simulate horizontal overflow (clientWidth=850, scrollWidth=1160)
    let scrollLeftValue = 0;
    Object.defineProperty(group, 'clientWidth', { configurable: true, get: () => 850 });
    Object.defineProperty(group, 'scrollWidth', { configurable: true, get: () => 1160 });
    Object.defineProperty(group, 'scrollLeft', {
      configurable: true,
      get: () => scrollLeftValue,
      set: (v: number) => {
        scrollLeftValue = Math.max(0, Math.min(310, v));
      },
    });
    const scrollByCalls: Array<ScrollToOptions> = [];
    group.scrollBy = ((options: ScrollToOptions) => {
      scrollByCalls.push(options);
      scrollLeftValue = Math.max(0, Math.min(310, scrollLeftValue + (options.left ?? 0)));
    }) as typeof group.scrollBy;

    // Trigger resize to measure overflow
    act(() => {
      harness.window.dispatchEvent(new harness.window.Event('resize'));
    });

    assert.equal(screen.queryByRole('button', { name: 'Scroll filter chips left' }), null);
    const rightBtn = screen.getByRole('button', { name: 'Scroll filter chips right' });
    assert.ok(rightBtn, 'Expected right chevron scroll button when overflowing');
    assert.match(group.style.maskImage, /transparent 100%/);
    assert.doesNotMatch(group.style.maskImage, /transparent 0/);

    // Wheel event scrolls horizontally and calls preventDefault
    const wheelEvent = new harness.window.WheelEvent('wheel', {
      deltaY: 120,
      deltaX: 0,
      cancelable: true,
    });
    act(() => {
      group.dispatchEvent(wheelEvent);
    });
    assert.equal(wheelEvent.defaultPrevented, true);
    assert.equal(scrollLeftValue, 120);

    // Both left and right chevrons are now visible with both edge fades
    const leftBtn = screen.getByRole('button', { name: 'Scroll filter chips left' });
    assert.ok(leftBtn);
    assert.ok(screen.getByRole('button', { name: 'Scroll filter chips right' }));
    assert.match(group.style.maskImage, /transparent 0/);
    assert.match(group.style.maskImage, /transparent 100%/);

    // Click right button to reach end -> right button hides, left fade only
    fireEvent.click(rightBtn);
    assert.equal(scrollLeftValue, 310);
    assert.equal(scrollByCalls[0]?.behavior, 'smooth');
    assert.equal(screen.queryByRole('button', { name: 'Scroll filter chips right' }), null);
    assert.ok(screen.getByRole('button', { name: 'Scroll filter chips left' }));
    assert.match(group.style.maskImage, /transparent 0/);
    assert.doesNotMatch(group.style.maskImage, /transparent 100%/);

    // Click left button -> scrolls back toward start
    fireEvent.click(screen.getByRole('button', { name: 'Scroll filter chips left' }));
    assert.equal(scrollLeftValue, 0);
    assert.equal(screen.queryByRole('button', { name: 'Scroll filter chips left' }), null);
    assert.ok(screen.getByRole('button', { name: 'Scroll filter chips right' }));
  });

  test('respects prefers-reduced-motion and scrolls focused chips into view', () => {
    harness.window.matchMedia = ((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof harness.window.matchMedia;

    render(
      <CompactListToolbar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search..."
        searchAriaLabel="Search targets"
        sortBy="score"
        sortDir="desc"
        sortOptions={SORT_OPTIONS}
        sortAriaLabel="Sort targets"
        onSortChange={() => {}}
        onToggleSortDir={() => {}}
        chips={CHIPS}
        activeChip="all"
        onChipChange={() => {}}
        chipsAriaLabel="Filter shortlist by recommendation tier"
        chipLayout="single-row"
      />,
    );

    const group = screen.getByRole('group', {
      name: 'Filter shortlist by recommendation tier',
    }) as HTMLDivElement;
    Object.defineProperty(group, 'clientWidth', { configurable: true, get: () => 500 });
    Object.defineProperty(group, 'scrollWidth', { configurable: true, get: () => 900 });
    let capturedBehavior: ScrollBehavior | undefined;
    group.scrollBy = ((options: ScrollToOptions) => {
      capturedBehavior = options.behavior;
    }) as typeof group.scrollBy;

    act(() => {
      harness.window.dispatchEvent(new harness.window.Event('resize'));
    });

    fireEvent.click(screen.getByRole('button', { name: 'Scroll filter chips right' }));
    assert.equal(capturedBehavior, 'auto');

    const pinnedChip = screen.getByRole('button', { name: '★ Pinned (0)' });
    let focusedIntoViewBehavior: ScrollBehavior | undefined;
    pinnedChip.scrollIntoView = ((arg?: boolean | ScrollIntoViewOptions) => {
      if (typeof arg === 'object' && arg) {
        focusedIntoViewBehavior = arg.behavior;
      }
    }) as typeof pinnedChip.scrollIntoView;

    fireEvent.focus(pinnedChip);
    assert.equal(focusedIntoViewBehavior, 'auto');
  });

  test('omits chevrons and clears mask when single-row chips fit without overflow', () => {
    render(
      <CompactListToolbar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search..."
        searchAriaLabel="Search targets"
        sortBy="score"
        sortDir="desc"
        sortOptions={SORT_OPTIONS}
        sortAriaLabel="Sort targets"
        onSortChange={() => {}}
        onToggleSortDir={() => {}}
        chips={CHIPS.slice(0, 2)}
        activeChip="all"
        onChipChange={() => {}}
        chipsAriaLabel="Filter shortlist by recommendation tier"
        chipLayout="single-row"
      />,
    );

    const group = screen.getByRole('group', {
      name: 'Filter shortlist by recommendation tier',
    }) as HTMLDivElement;
    Object.defineProperty(group, 'clientWidth', { configurable: true, get: () => 900 });
    Object.defineProperty(group, 'scrollWidth', { configurable: true, get: () => 400 });

    act(() => {
      harness.window.dispatchEvent(new harness.window.Event('resize'));
    });

    assert.equal(screen.queryByRole('button', { name: 'Scroll filter chips left' }), null);
    assert.equal(screen.queryByRole('button', { name: 'Scroll filter chips right' }), null);
    assert.equal(group.style.maskImage, 'none');
  });

  test('R688: chipLayout="scroll" wraps all tier chips on sm+ without unlabeled overflow chevrons or mask', () => {
    render(
      <CompactListToolbar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search..."
        searchAriaLabel="Search targets"
        sortBy="score"
        sortDir="desc"
        sortOptions={SORT_OPTIONS}
        sortAriaLabel="Sort targets"
        onSortChange={() => {}}
        onToggleSortDir={() => {}}
        chips={CHIPS}
        activeChip="all"
        onChipChange={() => {}}
        chipsAriaLabel="Filter shortlist by recommendation tier"
        chipLayout="scroll"
      />,
    );

    const group = screen.getByRole('group', {
      name: 'Filter shortlist by recommendation tier',
    }) as HTMLDivElement;

    assert.match(group.className, /\bsm:flex-wrap\b/);
    assert.equal(group.style.maskImage, '');
    assert.equal(screen.queryByRole('button', { name: 'Scroll filter chips left' }), null);
    assert.equal(screen.queryByRole('button', { name: 'Scroll filter chips right' }), null);
    for (const chip of CHIPS) {
      assert.ok(screen.getByRole('button', { name: chip.label }));
    }
  });

  test('R841: hands focus to search input when Clear search unmounts and preserves focus when scroll chevrons reach edges', () => {
    function ControlledToolbar() {
      const [search, setSearch] = React.useState('haaland');
      return (
        <CompactListToolbar
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search..."
          searchAriaLabel="Search targets"
          sortBy="score"
          sortDir="desc"
          sortOptions={SORT_OPTIONS}
          sortAriaLabel="Sort targets"
          onSortChange={() => {}}
          onToggleSortDir={() => {}}
          chips={CHIPS}
          activeChip="all"
          onChipChange={() => {}}
          chipsAriaLabel="Filter shortlist by recommendation tier"
          chipLayout="single-row"
        />
      );
    }

    render(<ControlledToolbar />);

    const clearBtn = screen.getByRole('button', { name: 'Clear search' });
    const activeAfterClear = activateAndAssertFocusPreserved(clearBtn, {
      label: 'CompactListToolbar Clear search',
      expectTarget: (el) => el.tagName === 'INPUT',
      expectedDescription: 'search input',
    });
    assert.equal(activeAfterClear.getAttribute('aria-label'), 'Search targets');

    // Simulate horizontal overflow and scroll to right edge then left edge
    const group = screen.getByRole('group', {
      name: 'Filter shortlist by recommendation tier',
    }) as HTMLDivElement;
    let scrollLeftValue = 0;
    Object.defineProperty(group, 'clientWidth', { configurable: true, get: () => 850 });
    Object.defineProperty(group, 'scrollWidth', { configurable: true, get: () => 1050 });
    Object.defineProperty(group, 'scrollLeft', {
      configurable: true,
      get: () => scrollLeftValue,
      set: (v: number) => {
        scrollLeftValue = Math.max(0, Math.min(200, v));
      },
    });
    group.scrollBy = ((options?: ScrollToOptions | number) => {
      const delta = typeof options === 'number' ? options : (options?.left ?? 0);
      scrollLeftValue = Math.max(0, Math.min(200, scrollLeftValue + delta));
      fireEvent.scroll(group);
    }) as typeof group.scrollBy;

    act(() => {
      harness.window.dispatchEvent(new harness.window.Event('resize'));
    });

    const scrollRightBtn = screen.getByRole('button', { name: 'Scroll filter chips right' });
    activateAndAssertFocusPreserved(scrollRightBtn, {
      label: 'CompactListToolbar scroll right to edge',
      expectTarget: (el) => el.getAttribute('aria-label') === 'Scroll filter chips left',
      expectedDescription: 'Scroll filter chips left button',
    });

    const scrollLeftBtn = screen.getByRole('button', { name: 'Scroll filter chips left' });
    activateAndAssertFocusPreserved(scrollLeftBtn, {
      label: 'CompactListToolbar scroll left to edge',
      expectTarget: (el) => el.getAttribute('aria-label') === 'Scroll filter chips right',
      expectedDescription: 'Scroll filter chips right button',
    });
  });

  test('R875: wraps toolbar controls, stacks leadingControl below desktop-shell, and guards search min-width', () => {
    render(
      <CompactListToolbar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search player, club, personality, position..."
        searchAriaLabel="Search targets"
        sortBy="score"
        sortDir="desc"
        sortOptions={SORT_OPTIONS}
        sortAriaLabel="Sort targets"
        onSortChange={() => {}}
        onToggleSortDir={() => {}}
        leadingControl={<div data-testid="shortlist-heading">Your In-Game FM27 Shortlist</div>}
        extraControl={<button type="button">Filters</button>}
      />,
    );

    const searchInput = screen.getByLabelText('Search targets');
    const searchWrapper = searchInput.parentElement as HTMLElement;
    const toolbarRow = searchWrapper.parentElement as HTMLElement;
    const leadingWrapper = screen.getByTestId('shortlist-heading').parentElement as HTMLElement;

    assert.match(toolbarRow.className, /\bsm:flex-wrap\b/);
    assert.match(searchWrapper.className, /\bsm:min-w-\[200px\]/);
    assert.match(leadingWrapper.className, /\bw-full\b/);
    assert.match(leadingWrapper.className, /\bbasis-full\b/);
    assert.match(leadingWrapper.className, /\bdesktop-shell:w-auto\b/);
    assert.match(leadingWrapper.className, /\bdesktop-shell:basis-auto\b/);
    assert.match(leadingWrapper.className, /\bdesktop-shell:shrink-0\b/);
  });

  test('R911: sort select sizes to content within bounded width and exposes dynamic Sort tooltip', () => {
    const multiSortOptions = [
      { id: 'score', label: 'Upgrade Score', defaultDir: 'desc' },
      { id: 'expiry', label: 'Expiry Soonest', defaultDir: 'asc' },
      { id: 'peers', label: 'Rating vs Peers', defaultDir: 'desc' },
    ] as const;

    const { rerender } = render(
      <CompactListToolbar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search..."
        searchAriaLabel="Search targets"
        sortBy="score"
        sortDir="desc"
        sortOptions={multiSortOptions}
        sortAriaLabel="Sort targets"
        onSortChange={() => {}}
        onToggleSortDir={() => {}}
      />,
    );

    const select = screen.getByLabelText('Sort targets') as HTMLSelectElement;
    assert.equal(select.getAttribute('title'), 'Sort: Upgrade Score');
    assert.match(select.className, /\bsm:w-auto\b/);
    assert.match(select.className, /\bsm:min-w-40\b/);
    assert.match(select.className, /\bsm:max-w-60\b/);
    assert.doesNotMatch(select.className, /\bsm:w-40\b/);

    rerender(
      <CompactListToolbar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search..."
        searchAriaLabel="Search targets"
        sortBy="expiry"
        sortDir="asc"
        sortOptions={multiSortOptions}
        sortAriaLabel="Sort targets"
        onSortChange={() => {}}
        onToggleSortDir={() => {}}
      />,
    );

    assert.equal(select.getAttribute('title'), 'Sort: Expiry Soonest');
  });
});
