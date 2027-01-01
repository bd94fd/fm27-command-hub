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
import { makeComponentPlayer } from '../../test/componentFixtures';
import {
  resetDeveloperDiagnosticsSessionForTests,
  setDeveloperDiagnosticsEnabled,
} from '../../utils/developerDiagnostics';
import { HOVER_CLOSE_DELAY_MS, MetaRatingBadge } from './MetaRatingBadge';
import { COMPACT_SHELL_MEDIA_QUERY } from '../../utils/viewportBreakpoints';

describe('MetaRatingBadge hoverable popover (WCAG 2.2 SC 1.4.13)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({
      width: 1280,
      height: 800,
      matchMedia: (query) => query === '(hover: hover) and (pointer: fine)',
    });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('stays open when pointer crosses the gap onto the dialog panel and closes after leaving panel', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const player = makeComponentPlayer();
    render(<MetaRatingBadge player={player} />);

    const trigger = screen.getByRole('button', { name: /Meta/i });
    fireEvent.mouseEnter(trigger);

    const dialog = screen.getByRole('dialog', { name: 'About the Meta rating' });
    assert.ok(dialog);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');

    // Leaving trigger starts the grace timer; dialog remains open immediately
    fireEvent.mouseLeave(trigger);
    assert.ok(screen.queryByRole('dialog', { name: 'About the Meta rating' }));

    // Moving onto the panel within the grace window cancels pending dismissal
    act(() => {
      t.mock.timers.tick(Math.floor(HOVER_CLOSE_DELAY_MS / 3));
      fireEvent.mouseEnter(dialog);
      t.mock.timers.tick(HOVER_CLOSE_DELAY_MS + 60);
    });
    assert.ok(
      screen.queryByRole('dialog', { name: 'About the Meta rating' }),
      'Dialog must stay open while hovered over the panel',
    );

    // Leaving the panel dismisses the dialog after the grace delay
    fireEvent.mouseLeave(dialog);
    act(() => {
      t.mock.timers.tick(HOVER_CLOSE_DELAY_MS + 60);
    });
    assert.equal(
      screen.queryByRole('dialog', { name: 'About the Meta rating' }),
      null,
      'Dialog should close after leaving the panel once the grace timer elapses',
    );
  });

  test('re-entering trigger within grace delay cancels scheduled close, and leaving without re-entering closes', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const player = makeComponentPlayer();
    render(<MetaRatingBadge player={player} />);

    const trigger = screen.getByRole('button', { name: /Meta/i });
    fireEvent.mouseEnter(trigger);
    assert.ok(screen.getByRole('dialog', { name: 'About the Meta rating' }));

    // Leave trigger, then re-enter before timer fires
    fireEvent.mouseLeave(trigger);
    act(() => {
      t.mock.timers.tick(Math.floor(HOVER_CLOSE_DELAY_MS / 3));
      fireEvent.mouseEnter(trigger);
      t.mock.timers.tick(HOVER_CLOSE_DELAY_MS + 60);
    });
    assert.ok(
      screen.queryByRole('dialog', { name: 'About the Meta rating' }),
      'Re-entering the trigger must cancel pending dismissal',
    );

    // Leave trigger and let timer expire
    fireEvent.mouseLeave(trigger);
    act(() => {
      t.mock.timers.tick(HOVER_CLOSE_DELAY_MS + 60);
    });
    assert.equal(screen.queryByRole('dialog', { name: 'About the Meta rating' }), null);
  });

  test('clicking trigger cancels any pending hover-close timer and pins the dialog open', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const player = makeComponentPlayer();
    render(<MetaRatingBadge player={player} />);

    const trigger = screen.getByRole('button', { name: /Meta/i });
    fireEvent.mouseEnter(trigger);
    fireEvent.mouseLeave(trigger);

    // Pin via click while grace timer is pending
    fireEvent.click(trigger);

    act(() => {
      t.mock.timers.tick(HOVER_CLOSE_DELAY_MS + 60);
    });
    assert.ok(
      screen.queryByRole('dialog', { name: 'About the Meta rating' }),
      'Pinned dialog must remain open past the hover grace delay',
    );

    // Leaving panel while pinned does not close it
    const dialog = screen.getByRole('dialog', { name: 'About the Meta rating' });
    fireEvent.mouseLeave(dialog);
    act(() => {
      t.mock.timers.tick(HOVER_CLOSE_DELAY_MS + 60);
    });
    assert.ok(screen.queryByRole('dialog', { name: 'About the Meta rating' }));

    // Second click unpins and closes
    fireEvent.click(trigger);
    assert.equal(screen.queryByRole('dialog', { name: 'About the Meta rating' }), null);
  });

  test('keeps dialog persistent when keyboard focus is inside the panel and dismisses on Escape', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const player = makeComponentPlayer();
    render(<MetaRatingBadge player={player} />);

    const trigger = screen.getByRole('button', { name: /Meta/i });
    fireEvent.mouseEnter(trigger);

    const dialog = screen.getByRole('dialog', { name: 'About the Meta rating' });
    const closeBtn = screen.getByRole('button', { name: 'Close Meta rating explanation' });
    closeBtn.focus();
    assert.equal(harness.document.activeElement, closeBtn);

    // Pointer leaving the panel must not dismiss while focus stays inside
    fireEvent.mouseLeave(dialog);
    act(() => {
      t.mock.timers.tick(HOVER_CLOSE_DELAY_MS + 60);
    });
    assert.ok(
      screen.queryByRole('dialog', { name: 'About the Meta rating' }),
      'Focused dialog must stay open even after mouseLeave',
    );

    // Escape dismisses immediately
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(screen.queryByRole('dialog', { name: 'About the Meta rating' }), null);
  });

  test('clears pending hover-close timer cleanly on unmount', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const player = makeComponentPlayer();
    const { unmount } = render(<MetaRatingBadge player={player} />);

    const trigger = screen.getByRole('button', { name: /Meta/i });
    fireEvent.mouseEnter(trigger);
    fireEvent.mouseLeave(trigger);

    unmount();

    act(() => {
      t.mock.timers.tick(HOVER_CLOSE_DELAY_MS + 60);
    });
    assert.equal(screen.queryByRole('dialog', { name: 'About the Meta rating' }), null);
  });

  test('preserves tap-to-open MobileSheetFrame on small touch viewports without hover triggers', () => {
    harness.cleanup();
    harness = createComponentTestHarness({
      width: 390,
      height: 844,
      matchMedia: (query) => query === COMPACT_SHELL_MEDIA_QUERY,
    });
    const player = makeComponentPlayer();
    render(<MetaRatingBadge player={player} />);

    const trigger = screen.getByRole('button', { name: /Meta/i });
    fireEvent.mouseEnter(trigger);
    assert.equal(screen.queryByRole('dialog', { name: 'About the Meta rating' }), null);

    fireEvent.click(trigger);
    assert.ok(screen.getByRole('dialog', { name: 'About the Meta rating' }));
  });

  test('R678: opens MobileSheetFrame on 844x390 landscape phone, updates mode on resize, and clamps desktop popover with 44px touch-safe close button', () => {
    let compactMatches = true;
    harness.cleanup();
    harness = createComponentTestHarness({
      width: 844,
      height: 390,
      matchMedia: (query) => query === COMPACT_SHELL_MEDIA_QUERY && compactMatches,
    });
    const player = makeComponentPlayer();
    render(<MetaRatingBadge player={player} />);

    fireEvent.click(screen.getByRole('button', { name: /Meta/i }));
    const sheetDialog = screen.getByRole('dialog', { name: 'About the Meta rating' });
    assert.ok(
      sheetDialog.querySelector('[data-scrollable-sheet-body="true"]'),
      'Expected MobileSheetFrame at 844x390 landscape',
    );
    const sheetCloseBtn = screen.getByRole('button', { name: 'Close Meta rating explanation' });
    assert.ok(sheetCloseBtn.className.includes('min-h-[44px]'));
    assert.ok(sheetCloseBtn.className.includes('min-w-[44px]'));

    // Crossing compact-shell boundary on resize switches open dialog to viewport-clamped popover
    compactMatches = false;
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });
    act(() => {
      window.dispatchEvent(new window.Event('resize'));
    });

    const popoverDialog = screen.getByRole('dialog', { name: 'About the Meta rating' });
    assert.equal(popoverDialog.querySelector('[data-scrollable-sheet-body="true"]'), null);
    assert.ok(
      popoverDialog.style.maxHeight && popoverDialog.style.maxHeight.endsWith('px'),
      'Expected clamped pixel maxHeight on desktop popover',
    );
    const popoverCloseBtn = screen.getByRole('button', { name: 'Close Meta rating explanation' });
    assert.ok(popoverCloseBtn.className.includes('min-h-[44px]'));
    assert.ok(popoverCloseBtn.className.includes('min-w-[44px]'));
    assert.ok(popoverCloseBtn.className.includes('desktop-shell:min-h-[36px]'));
  });

  test('R529: desktop popover renders sequential h2 -> h3 headings with no skipped levels', () => {
    const player = makeComponentPlayer();
    render(<MetaRatingBadge player={player} />);

    fireEvent.click(screen.getByRole('button', { name: /Meta/i }));
    const dialog = screen.getByRole('dialog', { name: 'About the Meta rating' });
    const headingLevels = Array.from<Element>(
      dialog.querySelectorAll('h1, h2, h3, h4, h5, h6'),
    ).map((el) => Number(el.tagName.slice(1)));
    assert.deepEqual(headingLevels, [2, 3, 3, 3]);
  });

  test('R529: mobile sheet renders sequential h2 -> h3 -> h4 headings with no skipped levels', () => {
    harness.cleanup();
    harness = createComponentTestHarness({
      width: 390,
      height: 844,
      matchMedia: (query) => query === COMPACT_SHELL_MEDIA_QUERY,
    });
    const player = makeComponentPlayer();
    render(<MetaRatingBadge player={player} />);

    fireEvent.click(screen.getByRole('button', { name: /Meta/i }));
    const dialog = screen.getByRole('dialog', { name: 'About the Meta rating' });
    const headingLevels = Array.from<Element>(
      dialog.querySelectorAll('h1, h2, h3, h4, h5, h6'),
    ).map((el) => Number(el.tagName.slice(1)));
    assert.deepEqual(headingLevels, [2, 3, 4, 4, 4]);
  });

  test('R641: hides QA provenance labels by default and shows them reactively when Developer Diagnostics is toggled on', () => {
    resetDeveloperDiagnosticsSessionForTests();
    try {
      const player = makeComponentPlayer();
      render(<MetaRatingBadge player={player} />);

      fireEvent.click(screen.getByRole('button', { name: /Meta/i }));
      const dialog = screen.getByRole('dialog', { name: 'About the Meta rating' });

      assert.doesNotMatch(dialog.textContent ?? '', /Community Benchmark/);
      assert.doesNotMatch(dialog.textContent ?? '', /Personal Heuristic/);
      assert.doesNotMatch(dialog.textContent ?? '', /mavarobli\/FMSuperScout/);

      act(() => {
        setDeveloperDiagnosticsEnabled(true);
      });
      assert.match(dialog.textContent ?? '', /Community Benchmark/);
      assert.match(dialog.textContent ?? '', /Personal Heuristic/);
      assert.match(dialog.textContent ?? '', /mavarobli\/FMSuperScout/);

      act(() => {
        setDeveloperDiagnosticsEnabled(false);
      });
      assert.doesNotMatch(dialog.textContent ?? '', /Community Benchmark/);
      assert.doesNotMatch(dialog.textContent ?? '', /Personal Heuristic/);
      assert.doesNotMatch(dialog.textContent ?? '', /mavarobli\/FMSuperScout/);
    } finally {
      resetDeveloperDiagnosticsSessionForTests();
    }
  });
});
