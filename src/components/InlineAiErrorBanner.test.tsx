/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import {
  resetUsageSignalStateForTests,
  setUsageSignalsEnabled,
  trackSectionView,
} from '../utils/usageSignals';
import { InlineAiErrorBanner } from './InlineAiErrorBanner';

describe('R939: InlineAiErrorBanner telemetry and recovery controls', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
  });

  afterEach(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.window.history.replaceState({}, '', '/');
    harness.cleanup();
  });

  test('emits inline_error_banner_action for Retry, Dismiss, and Technical details with explicit surface or "other" fallback', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    trackSectionView('hub');

    await initTelemetry(
      { posthogKey: 'phc_r939_inline_banner_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    let retries = 0;
    let dismissals = 0;

    // 1. Default surface ('other') without technical details
    const defaultView = render(
      <InlineAiErrorBanner
        message="Could not reach the Analyst right now."
        onRetry={() => {
          retries += 1;
        }}
        onDismiss={() => {
          dismissals += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss alert' }));
    assert.equal(retries, 1);
    assert.equal(dismissals, 1);
    defaultView.unmount();

    // 2. Explicit surface ('onboarding_import') with technical details
    const explicitView = render(
      <InlineAiErrorBanner
        message="Import failed for club save."
        technicalDetail="ZstdError: corrupted frame in Kvv_Zelzate.fm"
        telemetrySurface="onboarding_import"
        onRetry={() => {
          retries += 1;
        }}
        onDismiss={() => {
          dismissals += 1;
        }}
      />,
    );

    const detailsBtn = screen.getByRole('button', { name: 'Technical details' });
    fireEvent.click(detailsBtn);
    assert.equal(detailsBtn.getAttribute('aria-expanded'), 'true');
    fireEvent.click(detailsBtn);
    assert.equal(detailsBtn.getAttribute('aria-expanded'), 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss alert' }));
    explicitView.unmount();

    const bannerEvents = captured.filter((e) => e.event === 'inline_error_banner_action');
    assert.deepEqual(
      bannerEvents.map((e) => {
        const { app_version: _appVersion, ...rest } = e.properties ?? {};
        return rest;
      }),
      [
        {
          action: 'retry',
          surface: 'other',
          has_technical_details: false,
          section: 'hub',
        },
        {
          action: 'dismiss',
          surface: 'other',
          has_technical_details: false,
          section: 'hub',
        },
        {
          action: 'toggle_details',
          surface: 'onboarding_import',
          has_technical_details: true,
          expanded: true,
          section: 'hub',
        },
        {
          action: 'toggle_details',
          surface: 'onboarding_import',
          has_technical_details: true,
          expanded: false,
          section: 'hub',
        },
        {
          action: 'retry',
          surface: 'onboarding_import',
          has_technical_details: true,
          section: 'hub',
        },
        {
          action: 'dismiss',
          surface: 'onboarding_import',
          has_technical_details: true,
          section: 'hub',
        },
      ],
    );
    assert.equal(JSON.stringify(bannerEvents).includes('Kvv_Zelzate.fm'), false);
    assert.equal(JSON.stringify(bannerEvents).includes('ZstdError'), false);
  });

  test('suppresses inline_error_banner_action when opted out or in ?share= mode while still invoking handlers', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    await initTelemetry(
      { posthogKey: 'phc_r939_inline_banner_gate_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    let retries = 0;
    let dismissals = 0;

    // Opt-out gate
    setUsageSignalsEnabled(false, harness.window.localStorage);
    const optOutView = render(
      <InlineAiErrorBanner
        message="Debrief request failed."
        technicalDetail="HTTP 503"
        telemetrySurface="match_debrief"
        onRetry={() => {
          retries += 1;
        }}
        onDismiss={() => {
          dismissals += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Technical details' }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss alert' }));
    optOutView.unmount();

    // ?share= gate
    setUsageSignalsEnabled(true, harness.window.localStorage);
    harness.window.history.replaceState({}, '', '/?share=readonlyToken123');
    const shareView = render(
      <InlineAiErrorBanner
        message="Journey briefing failed."
        technicalDetail="HTTP 500"
        telemetrySurface="journey_briefing"
        onRetry={() => {
          retries += 1;
        }}
        onDismiss={() => {
          dismissals += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Technical details' }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss alert' }));
    shareView.unmount();

    assert.equal(retries, 2);
    assert.equal(dismissals, 2);
    assert.equal(captured.filter((e) => e.event === 'inline_error_banner_action').length, 0);
  });

  test('R958: renders alert role, respects retryDisabled state, and resets expanded technical details on new error', () => {
    let retries = 0;
    let dismissals = 0;

    const view = render(
      <InlineAiErrorBanner
        message="Analyst request timed out."
        technicalDetail="AbortError: timeout after 30s"
        retryLabel="Try again"
        retryDisabled={true}
        onRetry={() => {
          retries += 1;
        }}
        onDismiss={() => {
          dismissals += 1;
        }}
      />,
    );

    const alert = screen.getByRole('alert');
    assert.equal(alert.getAttribute('aria-live'), 'assertive');
    assert.match(alert.textContent ?? '', /Analyst request timed out\./);

    const retryBtn = screen.getByRole('button', { name: 'Try again' }) as HTMLButtonElement;
    assert.equal(retryBtn.disabled, true);
    fireEvent.click(retryBtn);
    assert.equal(retries, 0);

    // Technical details start collapsed, expand on click, and collapse again when message changes
    const detailsBtn = screen.getByRole('button', { name: 'Technical details' });
    assert.equal(detailsBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByText('AbortError: timeout after 30s'), null);

    fireEvent.click(detailsBtn);
    assert.equal(detailsBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText('AbortError: timeout after 30s'));

    view.rerender(
      <InlineAiErrorBanner
        message="New error message."
        technicalDetail="HTTP 502"
        retryDisabled={false}
        onRetry={() => {
          retries += 1;
        }}
        onDismiss={() => {
          dismissals += 1;
        }}
      />,
    );
    assert.equal(
      screen.getByRole('button', { name: 'Technical details' }).getAttribute('aria-expanded'),
      'false',
    );
    assert.equal(screen.queryByText('HTTP 502'), null);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss alert' }));
    assert.equal(retries, 1);
    assert.equal(dismissals, 1);
    view.unmount();
  });
});
