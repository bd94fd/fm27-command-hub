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
} from '../test/domTestHarness';
import { FeedbackToast } from './FeedbackToast';
import { __resetFeedbackBusForTests, feedback, type FeedbackMessage } from '../utils/feedbackBus';

interface ScheduledTimer {
  id: number;
  callback: () => void;
  delay: number;
  cleared: boolean;
}

describe('FeedbackToast persistent undo and dismissal behavior (R465)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    __resetFeedbackBusForTests();
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
    __resetFeedbackBusForTests();
  });

  function installFakeWindowTimers() {
    const timers = new Map<number, ScheduledTimer>();
    let nextTimerId = 1;
    let currentTime = 1_000;

    const originalSetTimeout = window.setTimeout.bind(window);
    const originalClearTimeout = window.clearTimeout.bind(window);
    const originalDateNow = Date.now;

    Date.now = () => currentTime;
    window.setTimeout = ((callback: TimerHandler, delay?: number) => {
      const id = nextTimerId++;
      timers.set(id, {
        id,
        callback: typeof callback === 'function' ? () => callback() : () => {},
        delay: delay ?? 0,
        cleared: false,
      });
      return id;
    }) as typeof window.setTimeout;

    window.clearTimeout = ((id?: number) => {
      if (id !== undefined) {
        const entry = timers.get(id);
        if (entry) entry.cleared = true;
      }
    }) as typeof window.clearTimeout;

    return {
      timers,
      advanceBy(ms: number) {
        currentTime += ms;
        for (const entry of timers.values()) {
          if (!entry.cleared && entry.delay <= ms) {
            entry.cleared = true;
            entry.callback();
          }
        }
      },
      restore() {
        window.setTimeout = originalSetTimeout;
        window.clearTimeout = originalClearTimeout;
        Date.now = originalDateNow;
      },
    };
  }

  test('action toast persists past 10 seconds without scheduling a timer and ignores hover/focus pause-resume', () => {
    const fakeTimers = installFakeWindowTimers();
    try {
      const dismissedIds: number[] = [];
      const undoMessage = feedback.undo('Removed preset "U23 Midfielders"', () => {});
      assert.equal(undoMessage.durationMs, null);

      render(<FeedbackToast message={undoMessage} onDismiss={(id) => dismissedIds.push(id)} />);

      const toast = screen.getByRole('status');
      assert.ok(screen.getByText('Removed preset "U23 Midfielders"'));
      assert.equal(fakeTimers.timers.size, 0, 'Persistent action toast must not schedule a timer');

      // Hovering, focusing, and leaving must not start a timer or announce paused state
      fireEvent.pointerEnter(toast, { pointerType: 'mouse' });
      assert.equal(screen.queryByText('Message timer paused'), null);
      fireEvent.pointerLeave(toast, { pointerType: 'mouse' });
      fireEvent.focus(toast);
      assert.equal(screen.queryByText('Message timer paused'), null);
      fireEvent.blur(toast);
      assert.equal(
        fakeTimers.timers.size,
        0,
        'Resume must not start a timer when durationMs is null',
      );

      // Advance well past the former 10-second timeout
      act(() => {
        fakeTimers.advanceBy(30_000);
      });

      assert.deepEqual(dismissedIds, []);
      assert.ok(screen.getByRole('button', { name: 'Undo' }));
    } finally {
      fakeTimers.restore();
    }
  });

  test('action toast dismisses on Escape key press and stops listening once dismissed', () => {
    const dismissedIds: number[] = [];
    const undoMessage = feedback.undo('Deleted snapshot', () => {});

    const { rerender } = render(
      <FeedbackToast message={undoMessage} onDismiss={(id) => dismissedIds.push(id)} />,
    );

    // Non-Escape keys do not dismiss
    fireEvent.keyDown(window, { key: 'Enter' });
    assert.equal(dismissedIds.length, 0);

    // Escape dismisses the visible toast
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.deepEqual(dismissedIds, [undoMessage.id]);

    // Once unmounted/cleared, Escape no longer triggers dismissal
    rerender(<FeedbackToast message={null} onDismiss={(id) => dismissedIds.push(id)} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.deepEqual(dismissedIds, [undoMessage.id]);
  });

  test('action toast dismisses on Dismiss button click without running Undo', () => {
    const dismissedIds: number[] = [];
    let undoRuns = 0;
    const undoMessage = feedback.undo('Cleared checklist', () => {
      undoRuns += 1;
    });

    render(<FeedbackToast message={undoMessage} onDismiss={(id) => dismissedIds.push(id)} />);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss message' }));
    assert.deepEqual(dismissedIds, [undoMessage.id]);
    assert.equal(undoRuns, 0);
  });

  test('action toast dismisses and executes the action when Undo is clicked', async () => {
    const dismissedIds: number[] = [];
    let undoRuns = 0;
    const undoMessage = feedback.undo('Reset role overrides', () => {
      undoRuns += 1;
    });

    render(<FeedbackToast message={undoMessage} onDismiss={(id) => dismissedIds.push(id)} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    });

    assert.deepEqual(dismissedIds, [undoMessage.id]);
    assert.equal(undoRuns, 1);
  });

  test('non-actionable toast still auto-dismisses after its configured duration', () => {
    const fakeTimers = installFakeWindowTimers();
    try {
      const dismissedIds: number[] = [];
      const passiveMessage: FeedbackMessage = feedback.success('Backup exported');
      assert.equal(passiveMessage.durationMs, 5000);

      render(<FeedbackToast message={passiveMessage} onDismiss={(id) => dismissedIds.push(id)} />);

      assert.equal(fakeTimers.timers.size, 1);

      act(() => {
        fakeTimers.advanceBy(4999);
      });
      assert.deepEqual(dismissedIds, []);

      act(() => {
        fakeTimers.advanceBy(5000);
      });
      assert.deepEqual(dismissedIds, [passiveMessage.id]);
    } finally {
      fakeTimers.restore();
    }
  });

  test('R531/R707: rendered wrapper anchors mobile portrait toasts at bottom above --bottom-dock-offset alongside short-viewport and desktop-shell classes', () => {
    const undoMessage = feedback.undo('Removed preset "U23 Midfielders"', () => {});
    render(<FeedbackToast message={undoMessage} onDismiss={() => {}} />);

    const toastCard = screen.getByRole('status');
    const wrapper = toastCard.parentElement;
    assert.ok(wrapper);

    assert.ok(wrapper.classList.contains('top-auto'));
    assert.ok(
      wrapper.classList.contains(
        'bottom-[calc(max(var(--bottom-dock-offset,0px),env(safe-area-inset-bottom,0px))+0.75rem)]',
      ),
    );
    assert.ok(wrapper.classList.contains('transition-[bottom]'));
    assert.ok(wrapper.classList.contains('desktop-shell:top-auto'));
    assert.ok(
      wrapper.classList.contains(
        'desktop-shell:bottom-[calc(var(--bottom-dock-offset,0px)+3.75rem)]',
      ),
    );
    assert.ok(wrapper.classList.contains('short-viewport:top-auto'));
    assert.ok(
      wrapper.classList.contains(
        'short-viewport:bottom-[calc(max(var(--bottom-dock-offset,0px),env(safe-area-inset-bottom,0px))+0.75rem)]',
      ),
    );
    assert.ok(wrapper.classList.contains('short-viewport:justify-end'));
    assert.ok(wrapper.classList.contains('short-viewport:px-4'));
    assert.ok(toastCard.classList.contains('short-viewport:py-1.5'));

    const undoBtn = screen.getByRole('button', { name: 'Undo' });
    const dismissBtn = screen.getByRole('button', { name: 'Dismiss message' });
    assert.ok(undoBtn.classList.contains('min-h-[44px]'));
    assert.ok(dismissBtn.classList.contains('min-h-[44px]'));
    assert.ok(dismissBtn.classList.contains('min-w-[44px]'));
  });
});
