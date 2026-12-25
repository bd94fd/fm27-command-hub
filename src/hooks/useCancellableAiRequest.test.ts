/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createElement } from 'react';
import {
  act,
  createComponentTestHarness,
  render,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { CurrencyProvider } from '../context/CurrencyContext';
import {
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
    assert.equal(req3.signal.aborted, true);
    assert.equal(req3.isCurrent(), false);
    assert.equal(req3.didTimeout(), false);
  });

  test('R795: tracks client timeout aborts separately from manual cancel, supersede, and finish', async () => {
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
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(timedReq.signal.aborted, true);
    assert.equal(timedReq.didTimeout(), true);
    assert.equal(timedReq.isCurrent(), true);

    // 2. Manual cancel clears timer and does not mark didTimeout()
    const cancelledReq = (latest as UseCancellableAiRequestResult).beginRequest(25);
    (latest as UseCancellableAiRequestResult).cancel();
    assert.equal(cancelledReq.signal.aborted, true);
    assert.equal(cancelledReq.didTimeout(), false);
    assert.equal(cancelledReq.isCurrent(), false);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(cancelledReq.didTimeout(), false);

    // 3. finish() clears timer before expiry so settled requests never time out
    const settledReq = (latest as UseCancellableAiRequestResult).beginRequest(20);
    settledReq.finish();
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(settledReq.signal.aborted, false);
    assert.equal(settledReq.didTimeout(), false);
    assert.equal(settledReq.isCurrent(), true);

    unmount();
  });
});
