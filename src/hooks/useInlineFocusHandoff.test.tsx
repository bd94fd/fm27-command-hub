/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { useRef, useState } from 'react';
import { createComponentTestHarness, fireEvent, render, screen } from '../test/domTestHarness';
import {
  assignRef,
  isFocusableTarget,
  resolveNeighborFocusKeys,
  useInlineFocusHandoff,
} from './useInlineFocusHandoff';
import { ArmedConfirmButton } from '../components/ui/ArmedConfirmButton';
import { activateAndAssertFocusPreserved } from '../test/focusPreservation';

test('R651: resolveNeighborFocusKeys prioritizes next item, then previous item, and handles missing/single keys', () => {
  assert.deepEqual(resolveNeighborFocusKeys(['a', 'b', 'c'], 'b', 'row:'), ['row:c', 'row:a']);
  assert.deepEqual(resolveNeighborFocusKeys(['a', 'b', 'c'], 'a', 'row:'), ['row:b']);
  assert.deepEqual(resolveNeighborFocusKeys(['a', 'b', 'c'], 'c'), ['b']);
  assert.deepEqual(resolveNeighborFocusKeys(['a'], 'a', 'row:'), []);
  assert.deepEqual(resolveNeighborFocusKeys(['a', 'b'], 'missing', 'row:'), []);
});

test('R651: isFocusableTarget rejects disconnected, disabled, hidden, aria-hidden, and display:none nodes', () => {
  const harness = createComponentTestHarness();
  try {
    assert.equal(isFocusableTarget(null), false);
    assert.equal(isFocusableTarget(undefined), false);

    const detached = document.createElement('button');
    assert.equal(isFocusableTarget(detached), false);

    const btn = document.createElement('button');
    document.body.appendChild(btn);
    assert.equal(isFocusableTarget(btn), true);

    btn.disabled = true;
    assert.equal(isFocusableTarget(btn), false);
    btn.disabled = false;

    btn.setAttribute('aria-disabled', 'true');
    assert.equal(isFocusableTarget(btn), false);
    btn.removeAttribute('aria-disabled');

    btn.hidden = true;
    assert.equal(isFocusableTarget(btn), false);
    btn.hidden = false;

    const hiddenWrapper = document.createElement('div');
    hiddenWrapper.setAttribute('aria-hidden', 'true');
    hiddenWrapper.appendChild(btn);
    document.body.appendChild(hiddenWrapper);
    assert.equal(isFocusableTarget(btn), false);

    document.body.appendChild(btn);
    btn.style.display = 'none';
    assert.equal(isFocusableTarget(btn), false);
    btn.style.display = '';
    btn.style.visibility = 'hidden';
    assert.equal(isFocusableTarget(btn), false);
    btn.style.visibility = '';
    assert.equal(isFocusableTarget(btn), true);
  } finally {
    harness.cleanup();
  }
});

test('R651: useInlineFocusHandoff focuses keyed targets, neighbor candidates, deferred targets after busy clears, and fallback refs', () => {
  const harness = createComponentTestHarness();
  try {
    function DemoList({ enabled = true, busy = false }: { enabled?: boolean; busy?: boolean }) {
      const [items, setItems] = useState(['one', 'two', 'three']);
      const [editing, setEditing] = useState(false);
      const fallbackRef = useRef<HTMLButtonElement | null>(null);
      const handoff = useInlineFocusHandoff({ enabled, fallbackRef });

      return (
        <div>
          {items.map((item) => (
            <button
              key={item}
              ref={handoff.registerTarget(`item:${item}`)}
              type="button"
              disabled={busy}
              onClick={() => {
                const neighbors = resolveNeighborFocusKeys(items, item, 'item:');
                handoff.requestFocus(neighbors);
                setItems((prev) => prev.filter((k) => k !== item));
              }}
            >
              Item {item}
            </button>
          ))}
          {editing ? (
            <button
              type="button"
              onClick={() => {
                handoff.requestFocus('trigger');
                setEditing(false);
              }}
            >
              Done Editing
            </button>
          ) : (
            <button
              ref={handoff.registerTarget('trigger')}
              type="button"
              onClick={() => setEditing(true)}
            >
              Edit
            </button>
          )}
          <button ref={fallbackRef} type="button" disabled={busy}>
            Fallback Action
          </button>
          <button type="button" onClick={() => handoff.clearPendingFocus()}>
            Clear Pending
          </button>
        </div>
      );
    }

    const { rerender } = render(<DemoList />);

    // Single key string request (Edit -> Done Editing -> Edit)
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done Editing' }));
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Edit' }));

    // Delete middle item -> focuses next surviving item ("three")
    fireEvent.click(screen.getByRole('button', { name: 'Item two' }));
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Item three' }));

    // Delete last item -> focuses previous surviving item ("one")
    fireEvent.click(screen.getByRole('button', { name: 'Item three' }));
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Item one' }));

    // Delete final item -> focuses fallbackRef ("Fallback Action")
    fireEvent.click(screen.getByRole('button', { name: 'Item one' }));
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Fallback Action' }));

    // Disabled/busy defers handoff until busy clears
    rerender(<DemoList busy={true} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done Editing' }));
    // Clear pending works cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Clear Pending' }));

    // Disabling hook clears pending focus so re-enabling does not steal focus
    rerender(<DemoList enabled={false} busy={false} />);
    const clearBtn = screen.getByRole('button', { name: 'Clear Pending' });
    clearBtn.focus();
    rerender(<DemoList enabled={true} busy={false} />);
    assert.equal(document.activeElement, clearBtn);
  } finally {
    harness.cleanup();
  }
});

test('R841: assignRef handles callback/object/undefined refs and ArmedConfirmButton forwards triggerRef', () => {
  const harness = createComponentTestHarness();
  try {
    const btn = document.createElement('button');
    let fnCaptured: HTMLButtonElement | null = null;
    const objRef: React.MutableRefObject<HTMLButtonElement | null> = { current: null };
    assignRef<HTMLButtonElement>((node) => {
      fnCaptured = node;
    }, btn);
    assignRef<HTMLButtonElement>(objRef, btn);
    assignRef<HTMLButtonElement>(undefined, btn);
    assert.ok(fnCaptured === btn);
    assert.ok(objRef.current === btn);

    let triggerNode: HTMLButtonElement | null = null;
    let confirmed = 0;
    function ArmedHandoffHarness() {
      const { registerTarget, requestFocus } = useInlineFocusHandoff();
      const targetRef = registerTarget('armed-trigger');
      return (
        <ArmedConfirmButton
          triggerLabel="Reset Plan"
          confirmLabel="Confirm Reset"
          onConfirm={() => {
            requestFocus('armed-trigger');
            confirmed += 1;
          }}
          triggerRef={(node) => {
            triggerNode = node;
            targetRef(node);
          }}
        />
      );
    }
    render(<ArmedHandoffHarness />);
    assert.ok(triggerNode !== null);
    fireEvent.click(triggerNode);
    const confirmBtn = screen.getByRole('button', { name: 'Confirm Reset' });
    activateAndAssertFocusPreserved(confirmBtn, {
      label: 'ArmedConfirmButton confirm',
      expectTarget: (el) => el.textContent?.includes('Reset Plan') ?? false,
      expectedDescription: 'unarmed Reset Plan trigger button',
    });
    assert.equal(confirmed, 1);
  } finally {
    harness.cleanup();
  }
});

test('R944: useInlineFocusHandoff returns the same object identity across repeated renders', () => {
  const harness = createComponentTestHarness();
  try {
    const seen = new Set<ReturnType<typeof useInlineFocusHandoff>>();
    function IdentityProbe({ tick }: { tick: number }) {
      const handoff = useInlineFocusHandoff();
      seen.add(handoff);
      return <span>{tick}</span>;
    }

    const { rerender } = render(<IdentityProbe tick={0} />);
    for (let i = 1; i <= 10; i += 1) {
      rerender(<IdentityProbe tick={i} />);
    }

    assert.equal(
      seen.size,
      1,
      `Expected 1 stable object identity across 11 renders, got ${seen.size}`,
    );
  } finally {
    harness.cleanup();
  }
});
