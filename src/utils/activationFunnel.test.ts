/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasTrackedOnboardingViewedInSession,
  resetActivationFunnelStateForTests,
  resolveImportEntryPoint,
  trackImportStarted,
  trackOnboardingViewed,
} from './activationFunnel.ts';
import { initTelemetry, resetTelemetryStateForTests } from './telemetry.ts';
import {
  resetUsageSignalStateForTests,
  setUsageSignalsEnabled,
  type UsageStorage,
} from './usageSignals.ts';

class FakeStorage implements UsageStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

describe('activationFunnel (R438)', () => {
  let originalLocalStorage: PropertyDescriptor | undefined;
  let originalNavigator: PropertyDescriptor | undefined;
  let captured: Array<{ event: string; properties?: Record<string, unknown> }>;

  beforeEach(async () => {
    originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'localStorage', {
      value: new FakeStorage(),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: {},
      configurable: true,
      writable: true,
    });
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetActivationFunnelStateForTests();
    captured = [];
    await initTelemetry(
      { posthogKey: 'phc_r438_funnel_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );
  });

  afterEach(() => {
    resetActivationFunnelStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  });

  test('resolveImportEntryPoint validates allow-listed entry points and defaults unknown values to file_ingest', () => {
    assert.equal(resolveImportEntryPoint('onboarding'), 'onboarding');
    assert.equal(resolveImportEntryPoint('quick_sync'), 'quick_sync');
    assert.equal(resolveImportEntryPoint('finances_empty_state'), 'finances_empty_state');
    assert.equal(resolveImportEntryPoint('KVV_Zelzate.fm'), 'file_ingest');
    assert.equal(resolveImportEntryPoint(undefined), 'file_ingest');
    assert.equal(resolveImportEntryPoint(42), 'file_ingest');
  });

  test('trackImportStarted emits only for fm_save and squad_view with allow-listed properties', () => {
    assert.equal(
      trackImportStarted({ fileKind: 'fm_save', entryPoint: 'onboarding', isRetry: false }),
      true,
    );
    assert.equal(
      trackImportStarted({ fileKind: 'squad_view', entryPoint: 'quick_sync', isRetry: true }),
      true,
    );
    assert.equal(trackImportStarted({ fileKind: 'image', entryPoint: 'paste' }), false);
    assert.equal(trackImportStarted({ fileKind: 'unsupported', entryPoint: 'drag_drop' }), false);

    assert.deepEqual(captured, [
      {
        event: 'import_started',
        properties: { entry_point: 'onboarding', file_kind: 'fm_save', is_retry: false },
      },
      {
        event: 'import_started',
        properties: { entry_point: 'quick_sync', file_kind: 'squad_view', is_retry: true },
      },
    ]);
  });

  test('trackOnboardingViewed deduplicates once per memory session and resets immediately on opt-out', () => {
    assert.equal(hasTrackedOnboardingViewedInSession(), false);
    assert.equal(
      trackOnboardingViewed({
        surface: 'hub_onboarding_card',
        viewportClass: 'desktop',
        decodeTarget: 'local',
      }),
      true,
    );
    assert.equal(hasTrackedOnboardingViewedInSession(), true);

    // Subsequent calls in the same session are suppressed
    assert.equal(
      trackOnboardingViewed({
        surface: 'non_hub_empty_state',
        viewportClass: 'desktop',
      }),
      false,
    );
    assert.equal(captured.length, 1);
    assert.deepEqual(captured[0], {
      event: 'onboarding_viewed',
      properties: {
        surface: 'hub_onboarding_card',
        viewport_class: 'desktop',
        decode_target: 'local',
      },
    });

    // Toggling usage signals off resets session deduplication immediately
    setUsageSignalsEnabled(false);
    assert.equal(hasTrackedOnboardingViewedInSession(), false);
    assert.equal(
      trackOnboardingViewed({
        surface: 'mobile_club_home',
        viewportClass: 'mobile',
      }),
      false,
    );
    assert.equal(captured.length, 1);

    // Re-enabling allows a fresh onboarding_viewed emission
    setUsageSignalsEnabled(true);
    assert.equal(
      trackOnboardingViewed({
        surface: 'mobile_club_home',
        viewportClass: 'mobile',
      }),
      true,
    );
    assert.equal(captured.length, 2);
    assert.deepEqual(captured[1], {
      event: 'onboarding_viewed',
      properties: {
        surface: 'mobile_club_home',
        viewport_class: 'mobile',
      },
    });
  });

  test('rejects invalid runtime surface/viewport enums and honours DNT/GPC', () => {
    assert.equal(
      trackOnboardingViewed({
        surface: 'secret_club_screen' as unknown as 'hub_onboarding_card',
        viewportClass: 'desktop',
      }),
      false,
    );
    assert.equal(
      trackOnboardingViewed({
        surface: 'hub_onboarding_card',
        viewportClass: 'tablet' as unknown as 'desktop',
      }),
      false,
    );

    Object.defineProperty(globalThis, 'navigator', {
      value: { globalPrivacyControl: true },
      configurable: true,
      writable: true,
    });
    assert.equal(
      trackOnboardingViewed({ surface: 'hub_onboarding_card', viewportClass: 'desktop' }),
      false,
    );
    assert.equal(trackImportStarted({ fileKind: 'fm_save', entryPoint: 'onboarding' }), false);
    assert.deepEqual(captured, []);
  });
});
