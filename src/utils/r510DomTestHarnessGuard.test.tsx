/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { useState } from 'react';
import { createComponentTestHarness, render } from '../test/domTestHarness';

describe('R510: createComponentTestHarness strict act(...) warning guard', () => {
  test('fails cleanup() on unwrapped async state updates and still restores console.error', async () => {
    const originalConsoleError = console.error;
    const harness = createComponentTestHarness({ width: 1280, height: 800 });

    const holder: { trigger: (() => void) | null } = { trigger: null };
    function AsyncLeakyWidget() {
      const [count, setCount] = useState(0);
      holder.trigger = () => {
        queueMicrotask(() => {
          setCount((prev) => prev + 1);
        });
      };
      return <span>{count}</span>;
    }

    render(<AsyncLeakyWidget />);
    assert.ok(holder.trigger);
    holder.trigger();
    await harness.flushMicrotasks(4);

    assert.throws(() => {
      harness.cleanup();
    }, /Unhandled React act\(\.\.\.\) warning\(s\) detected during component test/i);
    assert.equal(
      console.error,
      originalConsoleError,
      'cleanup() must restore console.error even when throwing on act(...) warnings',
    );
  });

  test('allows intentional opt-out via allowActWarnings: true', async () => {
    const originalConsoleError = console.error;
    const captured: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      captured.push(args);
    };

    try {
      const harness = createComponentTestHarness({
        width: 1280,
        height: 800,
        allowActWarnings: true,
      });

      const holder: { trigger: (() => void) | null } = { trigger: null };
      function AsyncOptOutWidget() {
        const [count, setCount] = useState(0);
        holder.trigger = () => {
          queueMicrotask(() => {
            setCount((prev) => prev + 1);
          });
        };
        return <span>{count}</span>;
      }

      render(<AsyncOptOutWidget />);
      assert.ok(holder.trigger);
      holder.trigger();
      await harness.flushMicrotasks(4);

      assert.doesNotThrow(() => {
        harness.cleanup();
      });
      assert.ok(
        captured.some((args) => String(args[0] ?? '').includes('not wrapped in act(')),
        'Expected React act(...) warning to pass through when allowActWarnings is true',
      );
    } finally {
      console.error = originalConsoleError;
    }
  });
});
