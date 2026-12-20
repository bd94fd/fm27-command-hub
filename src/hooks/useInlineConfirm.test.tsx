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
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { useInlineConfirm } from './useInlineConfirm';

function ClearChatConfirmFixture({ onConfirm }: { onConfirm: () => void }) {
  const confirm = useInlineConfirm({
    armedMessage: 'Confirm clearing chat history.',
    cancelledMessage: 'Clear chat cancelled.',
    confirmedMessage: 'Chat history cleared.',
  });

  return React.createElement(
    'div',
    null,
    confirm.armed
      ? React.createElement(
          React.Fragment,
          null,
          React.createElement(
            'button',
            {
              ref: confirm.confirmRef,
              type: 'button',
              onClick: () => {
                onConfirm();
                confirm.complete();
              },
            },
            'Confirm Clear',
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: () => confirm.cancel(),
            },
            'Cancel',
          ),
        )
      : React.createElement(
          'button',
          {
            ref: confirm.triggerRef,
            type: 'button',
            onClick: () => confirm.arm(),
          },
          'Clear Chat',
        ),
    React.createElement(
      'div',
      { ...confirm.statusRegionProps, 'data-testid': 'confirm-status' },
      confirm.statusMessage,
    ),
  );
}

function KeyedConfirmFixture({ ids }: { ids: string[] }) {
  const confirm = useInlineConfirm<string>({
    armedMessage: (id) => `Confirm deleting ${id}.`,
    cancelledMessage: 'Delete cancelled.',
    confirmedMessage: 'Deleted.',
    focusConfirmOnArm: false,
  });

  return React.createElement(
    'div',
    null,
    ids.map((id) =>
      React.createElement(
        'button',
        {
          key: id,
          ref: confirm.isArmed(id) ? confirm.triggerRef : undefined,
          type: 'button',
          onClick: () => {
            if (!confirm.isArmed(id)) {
              confirm.arm(id);
            } else {
              confirm.complete(`Deleted ${id}.`);
            }
          },
        },
        confirm.isArmed(id) ? `Confirm ${id}` : `Delete ${id}`,
      ),
    ),
    confirm.armed
      ? React.createElement(
          'button',
          {
            type: 'button',
            onClick: () => confirm.cancel({ restoreFocus: true }),
          },
          'Cancel',
        )
      : null,
    React.createElement(
      'div',
      { ...confirm.statusRegionProps, 'data-testid': 'keyed-status' },
      confirm.statusMessage,
    ),
  );
}

describe('useInlineConfirm', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('moves focus to Confirm button on arm, restores focus to trigger on Cancel and Escape, and announces status transitions', () => {
    let confirmed = 0;
    render(React.createElement(ClearChatConfirmFixture, { onConfirm: () => (confirmed += 1) }));

    const status = screen.getByTestId('confirm-status');
    assert.equal(status.getAttribute('role'), 'status');
    assert.equal(status.getAttribute('aria-live'), 'polite');
    assert.equal(status.getAttribute('aria-atomic'), 'true');
    assert.equal(status.textContent, '');

    // Arm confirmation: Clear Chat unmounts, Confirm Clear mounts and receives focus
    const clearBtn = screen.getByRole('button', { name: 'Clear Chat' });
    fireEvent.click(clearBtn);

    const confirmBtn = screen.getByRole('button', { name: 'Confirm Clear' });
    assert.equal(harness.document.activeElement, confirmBtn);
    assert.equal(status.textContent, 'Confirm clearing chat history.');

    // Cancel via button: disarms, announces cancellation, restores focus to Clear Chat
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const restoredClearBtn = screen.getByRole('button', { name: 'Clear Chat' });
    assert.equal(harness.document.activeElement, restoredClearBtn);
    assert.equal(status.textContent, 'Clear chat cancelled.');

    // Re-arm and cancel via Escape key
    fireEvent.click(restoredClearBtn);
    assert.equal(
      harness.document.activeElement,
      screen.getByRole('button', { name: 'Confirm Clear' }),
    );
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    const afterEscapeClearBtn = screen.getByRole('button', { name: 'Clear Chat' });
    assert.equal(harness.document.activeElement, afterEscapeClearBtn);
    assert.equal(status.textContent, 'Clear chat cancelled.');

    // Re-arm and confirm
    fireEvent.click(afterEscapeClearBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Clear' }));
    assert.equal(confirmed, 1);
    assert.equal(status.textContent, 'Chat history cleared.');
  });

  test('stays armed without a 5-second auto-cancel timer (WCAG 2.2 SC 2.2.1)', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    render(React.createElement(ClearChatConfirmFixture, { onConfirm: () => {} }));

    fireEvent.click(screen.getByRole('button', { name: 'Clear Chat' }));
    assert.ok(screen.getByRole('button', { name: 'Confirm Clear' }));

    // Advance well past the old 5000ms window
    t.mock.timers.tick(30_000);
    assert.ok(
      screen.getByRole('button', { name: 'Confirm Clear' }),
      'Confirmation must remain armed beyond 5 seconds until explicitly cancelled or confirmed',
    );
  });

  test('supports keyed arming, silent cancel, and completion announcements', () => {
    render(React.createElement(KeyedConfirmFixture, { ids: ['pb-1', 'pb-2'] }));

    const status = screen.getByTestId('keyed-status');
    fireEvent.click(screen.getByRole('button', { name: 'Delete pb-1' }));
    assert.ok(screen.getByRole('button', { name: 'Confirm pb-1' }));
    assert.ok(screen.getByRole('button', { name: 'Delete pb-2' }));
    assert.equal(status.textContent, 'Confirm deleting pb-1.');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(status.textContent, 'Delete cancelled.');
    assert.ok(screen.getByRole('button', { name: 'Delete pb-1' }));

    fireEvent.click(screen.getByRole('button', { name: 'Delete pb-2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm pb-2' }));
    assert.equal(status.textContent, 'Deleted pb-2.');
  });

  test('does not intercept Escape dispatched synchronously after silent cancel before effect cleanup', () => {
    let escapeDefaultPrevented: boolean | null = null;

    function SyncSilentCancelFixture() {
      const confirm = useInlineConfirm({
        armedMessage: 'Armed message.',
        cancelledMessage: 'Cancelled message.',
      });
      return React.createElement(
        'div',
        null,
        React.createElement('button', { type: 'button', onClick: () => confirm.arm() }, 'Arm'),
        React.createElement(
          'button',
          {
            type: 'button',
            onClick: () => {
              confirm.cancel({ restoreFocus: false, silent: true });
              const escEvent = new harness.window.KeyboardEvent('keydown', {
                key: 'Escape',
                cancelable: true,
              });
              harness.window.dispatchEvent(escEvent);
              escapeDefaultPrevented = escEvent.defaultPrevented;
            },
          },
          'Silent Cancel And Escape',
        ),
        React.createElement(
          'div',
          { ...confirm.statusRegionProps, 'data-testid': 'sync-status' },
          confirm.statusMessage,
        ),
      );
    }

    render(React.createElement(SyncSilentCancelFixture));
    fireEvent.click(screen.getByRole('button', { name: 'Arm' }));
    assert.equal(screen.getByTestId('sync-status').textContent, 'Armed message.');

    fireEvent.click(screen.getByRole('button', { name: 'Silent Cancel And Escape' }));
    assert.equal(escapeDefaultPrevented, false);
    assert.equal(screen.getByTestId('sync-status').textContent, 'Armed message.');
  });
});
