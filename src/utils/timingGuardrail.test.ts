/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { getConfig } from '@testing-library/react';
import {
  DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS,
  DEFAULT_DOM_ASYNC_TIMEOUT_MS,
  isCoverageInstrumentedRun,
  resolveDomAsyncTimeoutMs,
} from '../testUtils/timingGuardrail.ts';
import { configureDomAsyncTimeout } from '../test/domTestHarness.ts';

function withCoverageSignals<T>(
  options: { nodeV8Coverage?: string | undefined; execArgv?: string[] },
  fn: () => T,
): T {
  const prevEnv = process.env.NODE_V8_COVERAGE;
  const prevExecArgv = process.execArgv;
  try {
    if (options.nodeV8Coverage === undefined) {
      delete process.env.NODE_V8_COVERAGE;
    } else {
      process.env.NODE_V8_COVERAGE = options.nodeV8Coverage;
    }
    if (options.execArgv !== undefined) {
      Object.defineProperty(process, 'execArgv', {
        value: options.execArgv,
        configurable: true,
        writable: true,
      });
    }
    return fn();
  } finally {
    if (prevEnv === undefined) {
      delete process.env.NODE_V8_COVERAGE;
    } else {
      process.env.NODE_V8_COVERAGE = prevEnv;
    }
    Object.defineProperty(process, 'execArgv', {
      value: prevExecArgv,
      configurable: true,
      writable: true,
    });
    configureDomAsyncTimeout();
  }
}

describe('coverage-aware DOM asyncUtilTimeout (R773)', () => {
  test('stays unscaled when neither NODE_V8_COVERAGE nor a coverage execArgv flag is present', () => {
    withCoverageSignals({ nodeV8Coverage: undefined, execArgv: ['--import', 'tsx'] }, () => {
      assert.equal(isCoverageInstrumentedRun(), false);
      assert.equal(resolveDomAsyncTimeoutMs(), DEFAULT_DOM_ASYNC_TIMEOUT_MS);
      assert.equal(resolveDomAsyncTimeoutMs(2500, 12000), 2500);

      const applied = configureDomAsyncTimeout();
      assert.equal(applied, DEFAULT_DOM_ASYNC_TIMEOUT_MS);
      assert.equal(getConfig().asyncUtilTimeout, DEFAULT_DOM_ASYNC_TIMEOUT_MS);
    });
  });

  test('scales asyncUtilTimeout upward when NODE_V8_COVERAGE is set', () => {
    withCoverageSignals(
      { nodeV8Coverage: '/tmp/v8-cov-test', execArgv: ['--import', 'tsx'] },
      () => {
        assert.equal(isCoverageInstrumentedRun(), true);
        assert.equal(resolveDomAsyncTimeoutMs(), DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS);
        assert.equal(resolveDomAsyncTimeoutMs(3000, 12000), 12000);
        assert.equal(resolveDomAsyncTimeoutMs(20000, 12000), 20000);

        const applied = configureDomAsyncTimeout();
        assert.equal(applied, DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS);
        assert.equal(getConfig().asyncUtilTimeout, DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS);
      },
    );
  });

  test('scales asyncUtilTimeout upward when a coverage execArgv flag is present', () => {
    withCoverageSignals(
      {
        nodeV8Coverage: undefined,
        execArgv: ['--import', 'tsx', '--experimental-test-coverage'],
      },
      () => {
        assert.equal(isCoverageInstrumentedRun(), true);
        assert.equal(resolveDomAsyncTimeoutMs(), DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS);

        const applied = configureDomAsyncTimeout();
        assert.equal(applied, DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS);
        assert.equal(getConfig().asyncUtilTimeout, DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS);
      },
    );
  });
});
