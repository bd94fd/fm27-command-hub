/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import {
  resetUsageSignalStateForTests,
  setUsageSignalsEnabled,
  USAGE_PREFERENCE_STORAGE_KEY,
} from '../utils/usageSignals';
import { GatedSpeedInsights, type SpeedInsightsComponent } from './GatedSpeedInsights';

function MockSpeedInsights() {
  return <div data-testid="mock-speed-insights">SpeedInsights Active</div>;
}

describe('R383 GatedSpeedInsights privacy gate', () => {
  let harness: ComponentTestHarness;
  let originalNavigator: PropertyDescriptor | undefined;

  beforeEach(() => {
    harness = createComponentTestHarness();
    originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    resetUsageSignalStateForTests();
    globalThis.localStorage.removeItem(USAGE_PREFERENCE_STORAGE_KEY);
  });

  afterEach(() => {
    resetUsageSignalStateForTests();
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
    harness.cleanup();
  });

  test('does not load or mount SpeedInsights when active is false (share-link mode)', async () => {
    let loadCalls = 0;
    const loader = async (): Promise<SpeedInsightsComponent> => {
      loadCalls += 1;
      return MockSpeedInsights;
    };

    render(<GatedSpeedInsights active={false} loadSpeedInsights={loader} />);
    await new Promise((resolve) => setTimeout(resolve, 30));

    assert.equal(loadCalls, 0);
    assert.equal(screen.queryByTestId('mock-speed-insights'), null);
  });

  test('does not load or mount SpeedInsights when usage signals are disabled or DNT/GPC is active', async () => {
    let loadCalls = 0;
    const loader = async (): Promise<SpeedInsightsComponent> => {
      loadCalls += 1;
      return MockSpeedInsights;
    };

    setUsageSignalsEnabled(false);
    const { unmount } = render(<GatedSpeedInsights active={true} loadSpeedInsights={loader} />);
    await new Promise((resolve) => setTimeout(resolve, 30));

    assert.equal(loadCalls, 0);
    assert.equal(screen.queryByTestId('mock-speed-insights'), null);
    unmount();

    // Re-enable preference, but activate browser GPC
    setUsageSignalsEnabled(true);
    Object.defineProperty(globalThis, 'navigator', {
      value: { globalPrivacyControl: true },
      configurable: true,
      writable: true,
    });

    render(<GatedSpeedInsights active={true} loadSpeedInsights={loader} />);
    await new Promise((resolve) => setTimeout(resolve, 30));

    assert.equal(loadCalls, 0);
    assert.equal(screen.queryByTestId('mock-speed-insights'), null);
  });

  test('dynamically loads and mounts when enabled, then unmounts immediately on opt-out without reload', async () => {
    let loadCalls = 0;
    const loader = async (): Promise<SpeedInsightsComponent> => {
      loadCalls += 1;
      return MockSpeedInsights;
    };

    render(<GatedSpeedInsights active={true} loadSpeedInsights={loader} />);

    await waitFor(() => {
      assert.ok(screen.getByTestId('mock-speed-insights'));
    });
    assert.equal(loadCalls, 1);

    // Toggle usage signals off -> unmounts immediately
    act(() => {
      setUsageSignalsEnabled(false);
    });
    assert.equal(screen.queryByTestId('mock-speed-insights'), null);

    // Toggle usage signals back on -> re-mounts without re-importing
    act(() => {
      setUsageSignalsEnabled(true);
    });
    await waitFor(() => {
      assert.ok(screen.getByTestId('mock-speed-insights'));
    });
    assert.equal(loadCalls, 1);
  });

  test('mounts when user opts back in during an active session after starting opted out', async () => {
    let loadCalls = 0;
    const loader = async (): Promise<SpeedInsightsComponent> => {
      loadCalls += 1;
      return MockSpeedInsights;
    };

    setUsageSignalsEnabled(false);
    render(<GatedSpeedInsights active={true} loadSpeedInsights={loader} />);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(loadCalls, 0);
    assert.equal(screen.queryByTestId('mock-speed-insights'), null);

    act(() => {
      setUsageSignalsEnabled(true);
    });
    await waitFor(() => {
      assert.ok(screen.getByTestId('mock-speed-insights'));
    });
    assert.equal(loadCalls, 1);
  });
});
