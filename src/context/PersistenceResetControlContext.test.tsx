/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React, { useContext } from 'react';
import {
  createComponentTestHarness,
  render,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import {
  getActivePersistenceResetControls,
  PersistenceResetControlContext,
  PersistenceResetControlProvider,
  registerPersistenceResetControls,
  unregisterPersistenceResetControls,
} from './PersistenceResetControlContext';

describe('PersistenceResetControlContext', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('provides controls via context and registers/unregisters in the module registry across mount, update, and unmount', () => {
    assert.equal(getActivePersistenceResetControls(), null);

    let pauseCalls = 0;
    let cancelCalls = 0;
    const observed: { value: React.ContextType<typeof PersistenceResetControlContext> } = {
      value: null,
    };

    function Consumer() {
      observed.value = useContext(PersistenceResetControlContext);
      return null;
    }

    const pause1 = () => {
      pauseCalls += 1;
    };
    const cancel1 = () => {
      cancelCalls += 1;
    };

    const view = render(
      <PersistenceResetControlProvider pauseAutosave={pause1} cancelPendingRestore={cancel1}>
        <Consumer />
      </PersistenceResetControlProvider>,
    );

    assert.ok(observed.value);
    assert.equal(observed.value.pauseAutosave, pause1);
    assert.equal(observed.value.cancelPendingRestore, cancel1);
    assert.equal(getActivePersistenceResetControls()?.pauseAutosave, pause1);
    assert.equal(getActivePersistenceResetControls()?.cancelPendingRestore, cancel1);

    // Updating callbacks replaces the existing registration in-place without leaking stack entries.
    const pause2 = () => {
      pauseCalls += 10;
    };
    const cancel2 = () => {
      cancelCalls += 10;
    };
    view.rerender(
      <PersistenceResetControlProvider pauseAutosave={pause2} cancelPendingRestore={cancel2}>
        <Consumer />
      </PersistenceResetControlProvider>,
    );

    getActivePersistenceResetControls()?.pauseAutosave();
    getActivePersistenceResetControls()?.cancelPendingRestore();
    assert.equal(pauseCalls, 10);
    assert.equal(cancelCalls, 10);

    view.unmount();
    assert.equal(getActivePersistenceResetControls(), null);
  });

  test('registry stack restores previous controller when newer token unregisters and ignores unknown tokens', () => {
    const tokenA = Symbol('a');
    const tokenB = Symbol('b');
    const unknown = Symbol('unknown');
    const calls: string[] = [];

    registerPersistenceResetControls(tokenA, {
      pauseAutosave: () => calls.push('pauseA'),
      cancelPendingRestore: () => calls.push('cancelA'),
    });
    registerPersistenceResetControls(tokenB, {
      pauseAutosave: () => calls.push('pauseB'),
      cancelPendingRestore: () => calls.push('cancelB'),
    });

    getActivePersistenceResetControls()?.pauseAutosave();
    assert.deepEqual(calls, ['pauseB']);

    // Unregistering an unknown token is a safe no-op.
    unregisterPersistenceResetControls(unknown);
    assert.ok(getActivePersistenceResetControls());

    // Unregistering tokenB restores tokenA as active.
    unregisterPersistenceResetControls(tokenB);
    getActivePersistenceResetControls()?.cancelPendingRestore();
    assert.deepEqual(calls, ['pauseB', 'cancelA']);

    unregisterPersistenceResetControls(tokenA);
    assert.equal(getActivePersistenceResetControls(), null);
  });
});
