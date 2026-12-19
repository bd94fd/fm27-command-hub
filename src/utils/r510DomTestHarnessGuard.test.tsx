/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { useState } from 'react';
import { createComponentTestHarness, render } from '../test/domTestHarness';
import { runSyncStep, tailFailureOutput } from '../../scripts/verify-gate.mjs';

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

describe('R510: verify-gate failure output preservation', () => {
  test('tailFailureOutput preserves short output and keeps the tail of oversized stdout', () => {
    assert.equal(tailFailureOutput('short output\n', 'stdout', 64), 'short output');

    const hugeStdout = `${'[FM27 Analyst Payload Diagnostics] noisy line\n'.repeat(3000)}FAIL: TargetComponent.test.tsx`;
    const tailed = tailFailureOutput(hugeStdout, 'stdout', 256);
    assert.match(tailed, /^\.\.\. \[truncated \d+ earlier chars of stdout\] \.\.\.\n/);
    assert.ok(tailed.endsWith('FAIL: TargetComponent.test.tsx'));
  });

  test('runSyncStep tails >64 KB stdout and still emits stderr before exiting', () => {
    const errors: string[] = [];
    let exitCode: number | null = null;
    const hugeStdout = `${'[FM27 Analyst Payload Diagnostics] verbose payload\n'.repeat(2500)}not ok 1 - FailingComponentTest\n`;
    const stderr = 'AssertionError: expected act-clean render\n';

    runSyncStep(9, 15, 'test:coverage:quiet', 'npm', ['run', 'test:coverage:quiet'], undefined, {
      spawnSyncImpl: () => ({
        status: 1,
        stdout: hugeStdout,
        stderr,
      }),
      errorImpl: (...parts: unknown[]) => {
        errors.push(parts.map((p) => String(p)).join(' '));
      },
      exitImpl: (code: number) => {
        exitCode = code;
      },
    });

    assert.equal(exitCode, 1);
    const combined = errors.join('\n');
    assert.match(combined, /\[9\/15\] FAIL test:coverage:quiet/);
    assert.match(combined, /truncated \d+ earlier chars of stdout/);
    assert.ok(combined.includes('not ok 1 - FailingComponentTest'));
    assert.ok(combined.includes('AssertionError: expected act-clean render'));
  });
});
