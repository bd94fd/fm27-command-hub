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
import { ArmedConfirmButton } from '../components/ui/ArmedConfirmButton';
import { DEFAULT_ARMED_CONFIRM_TIMEOUT_MS, useArmedConfirm } from './useArmedConfirm';

function HookFixture({
  timeoutMs = 120,
  onConfirm,
}: {
  timeoutMs?: number | null;
  onConfirm: () => void;
}) {
  const guardrail = useArmedConfirm({
    timeoutMs,
    armedMessage: 'Confirm destructive action.',
    cancelledMessage: 'Destructive action cancelled.',
    confirmedMessage: 'Destructive action completed.',
  });

  return (
    <div>
      {guardrail.armed ? (
        <>
          <button
            ref={guardrail.confirmRef}
            type="button"
            onClick={() => guardrail.confirm(onConfirm)}
          >
            Confirm Action
          </button>
          <button type="button" onClick={() => guardrail.cancel()}>
            Cancel
          </button>
        </>
      ) : (
        <button ref={guardrail.triggerRef} type="button" onClick={guardrail.arm}>
          Delete Item
        </button>
      )}
      <div {...guardrail.statusRegionProps} data-testid="armed-status">
        {guardrail.statusMessage}
      </div>
    </div>
  );
}

describe('useArmedConfirm & ArmedConfirmButton (R580)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('defaults auto-disarm timeout to 5000ms', () => {
    assert.equal(DEFAULT_ARMED_CONFIRM_TIMEOUT_MS, 5000);
  });

  test('arms on first click, transfers focus to confirm, and executes on confirm click', () => {
    let confirmed = 0;
    render(
      <HookFixture
        timeoutMs={5000}
        onConfirm={() => {
          confirmed += 1;
        }}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Delete Item' });
    fireEvent.click(trigger);

    assert.equal(confirmed, 0);
    const confirmBtn = screen.getByRole('button', { name: 'Confirm Action' });
    assert.equal(document.activeElement, confirmBtn);
    assert.equal(screen.getByTestId('armed-status').textContent, 'Confirm destructive action.');

    fireEvent.click(confirmBtn);
    assert.equal(confirmed, 1);
    assert.equal(screen.getByTestId('armed-status').textContent, 'Destructive action completed.');
    assert.ok(screen.getByRole('button', { name: 'Delete Item' }));
  });

  test('disarms cleanly on explicit Cancel button and restores focus to trigger', () => {
    let confirmed = 0;
    render(
      <HookFixture
        timeoutMs={5000}
        onConfirm={() => {
          confirmed += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete Item' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    assert.equal(confirmed, 0);
    const trigger = screen.getByRole('button', { name: 'Delete Item' });
    assert.equal(document.activeElement, trigger);
    assert.equal(screen.getByTestId('armed-status').textContent, 'Destructive action cancelled.');
  });

  test('disarms on Escape key in capture phase without bubbling to parent listeners', () => {
    let confirmed = 0;
    let parentEscapes = 0;
    const onParentKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') parentEscapes += 1;
    };
    window.addEventListener('keydown', onParentKeyDown, false);

    try {
      render(
        <HookFixture
          timeoutMs={5000}
          onConfirm={() => {
            confirmed += 1;
          }}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Delete Item' }));
      assert.ok(screen.getByRole('button', { name: 'Confirm Action' }));

      fireEvent.keyDown(window, { key: 'Escape' });

      assert.equal(confirmed, 0);
      assert.equal(parentEscapes, 0);
      const trigger = screen.getByRole('button', { name: 'Delete Item' });
      assert.equal(document.activeElement, trigger);
      assert.equal(screen.getByTestId('armed-status').textContent, 'Destructive action cancelled.');
    } finally {
      window.removeEventListener('keydown', onParentKeyDown, false);
    }
  });

  test('auto-disarms after timeoutMs elapses', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      let confirmed = 0;
      render(
        <HookFixture
          timeoutMs={60}
          onConfirm={() => {
            confirmed += 1;
          }}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Delete Item' }));
      assert.ok(screen.getByRole('button', { name: 'Confirm Action' }));

      act(() => {
        t.mock.timers.tick(60);
      });

      assert.equal(confirmed, 0);
      assert.ok(screen.getByRole('button', { name: 'Delete Item' }));
      assert.equal(screen.getByTestId('armed-status').textContent, 'Destructive action cancelled.');
    } finally {
      t.mock.timers.reset();
    }
  });

  test('cleans up pending timeout timer and Escape listener on unmount', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let confirmed = 0;
    let windowEscapesAfterUnmount = 0;
    const onAfter = (e: KeyboardEvent) => {
      if (e.key === 'Escape') windowEscapesAfterUnmount += 1;
    };

    try {
      const view = render(
        <HookFixture
          timeoutMs={50}
          onConfirm={() => {
            confirmed += 1;
          }}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Delete Item' }));
      view.unmount();

      window.addEventListener('keydown', onAfter, false);
      try {
        fireEvent.keyDown(window, { key: 'Escape' });
        assert.equal(windowEscapesAfterUnmount, 1);

        // Waiting past timeoutMs after unmount must not trigger state-update warnings
        act(() => {
          t.mock.timers.tick(90);
        });
        assert.equal(confirmed, 0);
      } finally {
        window.removeEventListener('keydown', onAfter, false);
      }
    } finally {
      t.mock.timers.reset();
    }
  });

  test('ArmedConfirmButton enforces 44px mobile touch targets and disarms on disabled/resetKey', () => {
    let confirmed = 0;
    const { rerender } = render(
      <ArmedConfirmButton
        triggerLabel="Clear plan"
        confirmLabel="Confirm clear"
        cancelLabel="Cancel"
        resetKey="club-a"
        onConfirm={() => {
          confirmed += 1;
        }}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Clear plan' });
    assert.ok(trigger.className.includes('min-h-[44px]'));
    fireEvent.click(trigger);

    const confirmBtn = screen.getByRole('button', { name: 'Confirm clear' });
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    assert.ok(confirmBtn.className.includes('min-h-[44px]'));
    assert.ok(cancelBtn.className.includes('min-h-[44px]'));

    // Changing resetKey disarms silently
    rerender(
      <ArmedConfirmButton
        triggerLabel="Clear plan"
        confirmLabel="Confirm clear"
        cancelLabel="Cancel"
        resetKey="club-b"
        onConfirm={() => {
          confirmed += 1;
        }}
      />,
    );
    assert.ok(screen.getByRole('button', { name: 'Clear plan' }));

    // Arm again, then disable -> disarms silently
    fireEvent.click(screen.getByRole('button', { name: 'Clear plan' }));
    assert.ok(screen.getByRole('button', { name: 'Confirm clear' }));
    rerender(
      <ArmedConfirmButton
        triggerLabel="Clear plan"
        confirmLabel="Confirm clear"
        cancelLabel="Cancel"
        resetKey="club-b"
        disabled={true}
        onConfirm={() => {
          confirmed += 1;
        }}
      />,
    );
    const disabledTrigger = screen.getByRole('button', { name: 'Clear plan' }) as HTMLButtonElement;
    assert.equal(disabledTrigger.disabled, true);
    assert.equal(confirmed, 0);
  });
});
