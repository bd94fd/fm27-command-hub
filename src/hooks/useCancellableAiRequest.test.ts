/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createElement, useLayoutEffect } from 'react';
import {
  act,
  createComponentTestHarness,
  render,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { CurrencyProvider } from '../context/CurrencyContext';
import { ApiResponseError, createAiRequestTimeoutError } from '../utils/apiResponse';
import { DEEP_AI_TIMEOUT_MS } from '../../server/config';
import {
  DEEP_AI_REQUEST_TIMEOUT_MS,
  DEFAULT_AI_REQUEST_TIMEOUT_MS,
  isAbortError,
  useCancellableAiRequest,
  type UseCancellableAiRequestResult,
} from './useCancellableAiRequest';

describe('useCancellableAiRequest (R689)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1024, height: 768 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('identifies AbortError instances and plain objects while ignoring other errors', () => {
    const domAbort = new Error('aborted');
    domAbort.name = 'AbortError';
    assert.equal(isAbortError(domAbort), true);
    assert.equal(isAbortError({ name: 'AbortError' }), true);
    assert.equal(isAbortError(new Error('network failure')), false);
    assert.equal(isAbortError(null), false);
    assert.equal(isAbortError(undefined), false);
    assert.equal(isAbortError('AbortError'), false);
  });

  test('provides currencySymbol, aborts superseded requests, resets on contextKey change, and aborts on unmount', async () => {
    let latest: UseCancellableAiRequestResult | null = null;
    let resetCount = 0;

    function Probe({ contextKey }: { contextKey: string }) {
      latest = useCancellableAiRequest({
        contextKey,
        onContextReset: () => {
          resetCount += 1;
        },
      });
      return null;
    }

    const { rerender, unmount } = render(
      createElement(CurrencyProvider, {
        currencySymbol: '€',
        children: createElement(Probe, { contextKey: 'club-a' }),
      }),
    );

    assert.ok(latest);
    assert.equal((latest as UseCancellableAiRequestResult).currencySymbol, '€');
    assert.equal((latest as UseCancellableAiRequestResult).isMounted(), true);
    assert.equal(resetCount, 0);

    // 1. Superseding beginRequest aborts the prior signal and invalidates its epoch
    const req1 = (latest as UseCancellableAiRequestResult).beginRequest();
    assert.equal(req1.signal.aborted, false);
    assert.equal(req1.isCurrent(), true);

    const req2 = (latest as UseCancellableAiRequestResult).beginRequest();
    assert.equal(req1.signal.aborted, true);
    assert.equal(req1.isCurrent(), false);
    assert.equal(req2.signal.aborted, false);
    assert.equal(req2.isCurrent(), true);

    // 2. contextKey change aborts active request and calls onContextReset
    await act(async () => {
      rerender(
        createElement(CurrencyProvider, {
          currencySymbol: '$',
          children: createElement(Probe, { contextKey: 'club-b' }),
        }),
      );
    });
    assert.equal(req2.signal.aborted, true);
    assert.equal(req2.isCurrent(), false);
    assert.equal(resetCount, 1);
    assert.equal((latest as UseCancellableAiRequestResult).currencySymbol, '$');

    // 3. Unmount aborts active request
    const req3 = (latest as UseCancellableAiRequestResult).beginRequest();
    assert.equal(req3.signal.aborted, false);
    assert.equal(req3.isCurrent(), true);
    assert.equal(req3.didTimeout(), false);
    unmount();
    assert.equal((latest as UseCancellableAiRequestResult).isMounted(), false);
    assert.equal(req3.signal.aborted, true);
    assert.equal(req3.isCurrent(), false);
    assert.equal(req3.didTimeout(), false);
  });

  test('R958: beginRequest called after contextKey DOM commit but before passive effects flush stays unaborted and skips onContextReset', async () => {
    let latest: UseCancellableAiRequestResult | null = null;
    let resetCount = 0;
    let preEffectReq: ReturnType<UseCancellableAiRequestResult['beginRequest']> | null = null;

    function Probe({ contextKey }: { contextKey: string }) {
      latest = useCancellableAiRequest({
        contextKey,
        onContextReset: () => {
          resetCount += 1;
        },
      });
      useLayoutEffect(() => {
        if (contextKey === 'club-b' && latest && !preEffectReq) {
          preEffectReq = latest.beginRequest();
        }
      }, [contextKey]);
      return null;
    }

    const { rerender, unmount } = render(
      createElement(CurrencyProvider, {
        currencySymbol: '€',
        children: createElement(Probe, { contextKey: 'club-a' }),
      }),
    );

    assert.ok(latest);
    const oldReq = (latest as UseCancellableAiRequestResult).beginRequest();
    assert.equal(oldReq.signal.aborted, false);
    assert.equal(resetCount, 0);

    // Rerender to club-b: useLayoutEffect invokes beginRequest() after DOM commit
    // and strictly before passive useEffect flushes.
    await act(async () => {
      rerender(
        createElement(CurrencyProvider, {
          currencySymbol: '€',
          children: createElement(Probe, { contextKey: 'club-b' }),
        }),
      );
    });

    assert.equal(oldReq.signal.aborted, true, 'Prior contextKey request must be aborted');
    assert.equal(oldReq.isCurrent(), false);
    assert.ok(preEffectReq, 'Expected pre-effect request handle');
    const started = preEffectReq as ReturnType<UseCancellableAiRequestResult['beginRequest']>;
    assert.equal(
      started.signal.aborted,
      false,
      'Pre-effect request for current contextKey must not be aborted by passive effect flush',
    );
    assert.equal(started.isCurrent(), true);
    assert.equal(
      resetCount,
      0,
      'onContextReset must be skipped when a request for the current contextKey already started',
    );

    // Subsequent contextKey switch without a pre-effect beginRequest still aborts and resets once
    await act(async () => {
      rerender(
        createElement(CurrencyProvider, {
          currencySymbol: '€',
          children: createElement(Probe, { contextKey: 'club-c' }),
        }),
      );
    });
    assert.equal(started.signal.aborted, true);
    assert.equal(started.isCurrent(), false);
    assert.equal(resetCount, 1);

    unmount();
  });

  test('R795: tracks client timeout aborts separately from manual cancel, supersede, and finish', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let latest: UseCancellableAiRequestResult | null = null;

    function Probe() {
      latest = useCancellableAiRequest();
      return null;
    }

    const { unmount } = render(
      createElement(CurrencyProvider, {
        currencySymbol: '£',
        children: createElement(Probe),
      }),
    );

    assert.ok(latest);

    // 1. Timeout aborts signal, sets didTimeout() === true, and keeps isCurrent() === true
    const timedReq = (latest as UseCancellableAiRequestResult).beginRequest(15);
    assert.equal(timedReq.didTimeout(), false);
    assert.equal(timedReq.signal.aborted, false);
    t.mock.timers.tick(40);
    assert.equal(timedReq.signal.aborted, true);
    assert.equal(timedReq.didTimeout(), true);
    assert.equal(timedReq.isCurrent(), true);

    // 2. Manual cancel clears timer and does not mark didTimeout()
    const cancelledReq = (latest as UseCancellableAiRequestResult).beginRequest(25);
    (latest as UseCancellableAiRequestResult).cancel();
    assert.equal(cancelledReq.signal.aborted, true);
    assert.equal(cancelledReq.didTimeout(), false);
    assert.equal(cancelledReq.isCurrent(), false);
    t.mock.timers.tick(40);
    assert.equal(cancelledReq.didTimeout(), false);

    // 3. finish() clears timer before expiry so settled requests never time out
    const settledReq = (latest as UseCancellableAiRequestResult).beginRequest(20);
    settledReq.finish();
    t.mock.timers.tick(40);
    assert.equal(settledReq.signal.aborted, false);
    assert.equal(settledReq.didTimeout(), false);
    assert.equal(settledReq.isCurrent(), true);

    unmount();
  });

  test('R894: createAiRequestTimeoutError returns the canonical retryable HTTP 408 ApiResponseError', () => {
    const err = createAiRequestTimeoutError();
    assert.ok(err instanceof ApiResponseError);
    assert.equal(err.message, 'The AI request timed out before finishing.');
    assert.equal(err.status, 408);
    assert.equal(err.kind, 'http');
    assert.equal(err.retryable, true);
    assert.equal(err.reason, 'Client request timeout');
  });

  test('R894: resolveFailure suppresses stale and non-timeout aborts while classifying timeouts and real failures', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let latest: UseCancellableAiRequestResult | null = null;

    function Probe() {
      latest = useCancellableAiRequest();
      return null;
    }

    const { unmount } = render(
      createElement(CurrencyProvider, {
        currencySymbol: '£',
        children: createElement(Probe),
      }),
    );

    assert.ok(latest);

    // 1. Standard HTTP or network error on active request returns error + classification
    const activeReq = (latest as UseCancellableAiRequestResult).beginRequest();
    const serverErr = new ApiResponseError('Gateway error', {
      status: 503,
      kind: 'http',
      retryable: true,
    });
    const resolvedServer = activeReq.resolveFailure(serverErr);
    assert.ok(resolvedServer);
    assert.equal(resolvedServer.error, serverErr);
    assert.equal(resolvedServer.classified.reason, 'server_error');
    assert.equal(resolvedServer.classified.httpStatus, 503);

    // 2. Non-timeout AbortError on active request is suppressed
    const abortErr = new Error('The operation was aborted.');
    abortErr.name = 'AbortError';
    assert.equal(activeReq.resolveFailure(abortErr), null);

    // 3. Stale (superseded) request suppresses all errors
    const newerReq = (latest as UseCancellableAiRequestResult).beginRequest();
    assert.equal(activeReq.resolveFailure(new Error('network boom')), null);

    // 4. Manual cancel suppresses all errors
    (latest as UseCancellableAiRequestResult).cancel();
    assert.equal(newerReq.resolveFailure(new Error('cancelled failure')), null);

    // 5. Client timeout with createTimeoutError factory returns canonical ApiResponseError 408
    const timedReq = (latest as UseCancellableAiRequestResult).beginRequest(15);
    t.mock.timers.tick(40);
    const resolvedTimeout = timedReq.resolveFailure(abortErr, createAiRequestTimeoutError);
    assert.ok(resolvedTimeout);
    assert.ok(resolvedTimeout.error instanceof ApiResponseError);
    assert.equal((resolvedTimeout.error as ApiResponseError).status, 408);
    assert.equal((resolvedTimeout.error as ApiResponseError).reason, 'Client request timeout');
    assert.equal(resolvedTimeout.classified.reason, 'timeout');
    assert.equal(resolvedTimeout.classified.httpStatus, 408);

    // 6. Client timeout without createTimeoutError factory falls back to structured HTTP 408 object
    const fallbackTimeout = timedReq.resolveFailure(abortErr);
    assert.ok(fallbackTimeout);
    assert.equal(fallbackTimeout.error instanceof ApiResponseError, false);
    assert.deepEqual(fallbackTimeout.error, {
      status: 408,
      kind: 'http',
      retryable: true,
      reason: 'Client request timeout',
      message: 'The AI request timed out before finishing.',
    });
    assert.equal(fallbackTimeout.classified.reason, 'timeout');
    assert.equal(fallbackTimeout.classified.httpStatus, 408);

    unmount();
  });

  test('R972: DEEP_AI_REQUEST_TIMEOUT_MS exceeds server DEEP_AI_TIMEOUT_MS, stays active past 55s, maps 70s expiry to HTTP 408, and cancels on contextKey switch or unmount', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    assert.equal(DEFAULT_AI_REQUEST_TIMEOUT_MS, 55_000);
    assert.equal(DEEP_AI_REQUEST_TIMEOUT_MS, 70_000);
    assert.ok(
      DEEP_AI_REQUEST_TIMEOUT_MS > DEEP_AI_TIMEOUT_MS,
      `Expected client deep timeout (${DEEP_AI_REQUEST_TIMEOUT_MS}ms) to exceed server DEEP_AI_TIMEOUT_MS (${DEEP_AI_TIMEOUT_MS}ms)`,
    );

    let latest: UseCancellableAiRequestResult | null = null;
    function Probe({ contextKey }: { contextKey: string }) {
      latest = useCancellableAiRequest({ contextKey });
      return null;
    }

    const { rerender, unmount } = render(
      createElement(CurrencyProvider, {
        currencySymbol: '£',
        children: createElement(Probe, { contextKey: 'pair-a' }),
      }),
    );

    assert.ok(latest);
    const deepReq = (latest as UseCancellableAiRequestResult).beginRequest(
      DEEP_AI_REQUEST_TIMEOUT_MS,
    );
    // Past 55s default timeout, deep request must still be active
    t.mock.timers.tick(DEFAULT_AI_REQUEST_TIMEOUT_MS + 1_000);
    assert.equal(deepReq.signal.aborted, false);
    assert.equal(deepReq.didTimeout(), false);
    assert.equal(deepReq.isCurrent(), true);

    // At 70s deep timeout, request aborts and maps to HTTP 408
    t.mock.timers.tick(DEEP_AI_REQUEST_TIMEOUT_MS - DEFAULT_AI_REQUEST_TIMEOUT_MS);
    assert.equal(deepReq.signal.aborted, true);
    assert.equal(deepReq.didTimeout(), true);
    const abortErr = new Error('The operation was aborted.');
    abortErr.name = 'AbortError';
    const resolved = deepReq.resolveFailure(abortErr, createAiRequestTimeoutError);
    assert.ok(resolved);
    assert.equal((resolved.error as ApiResponseError).status, 408);

    // Switching contextKey cancels an active deep request before expiry
    const pairSwitchReq = (latest as UseCancellableAiRequestResult).beginRequest(
      DEEP_AI_REQUEST_TIMEOUT_MS,
    );
    rerender(
      createElement(CurrencyProvider, {
        currencySymbol: '£',
        children: createElement(Probe, { contextKey: 'pair-b' }),
      }),
    );
    assert.equal(pairSwitchReq.signal.aborted, true);
    assert.equal(pairSwitchReq.didTimeout(), false);

    // Unmounting cancels an active deep request before expiry
    const unmountReq = (latest as UseCancellableAiRequestResult).beginRequest(
      DEEP_AI_REQUEST_TIMEOUT_MS,
    );
    unmount();
    assert.equal(unmountReq.signal.aborted, true);
    assert.equal(unmountReq.didTimeout(), false);
  });
});
