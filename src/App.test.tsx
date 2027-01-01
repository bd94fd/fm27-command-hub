/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from './test/domTestHarness';
import App, { preloadCommandHubApp, setCommandHubAppLoaderForTests } from './App';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { resetActivationFunnelStateForTests } from './utils/activationFunnel';
import { injectLazyModuleFault, resetLazyModuleFaults } from './utils/lazyModuleCache';
import { buildShareSummary, encodeShareSummary } from './utils/shareSummary';
import { initTelemetry, resetTelemetryStateForTests } from './utils/telemetry';
import { resetUsageSignalStateForTests, setUsageSignalsEnabled } from './utils/usageSignals';

describe('R359 root entry App router', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetActivationFunnelStateForTests();
  });

  afterEach(() => {
    setCommandHubAppLoaderForTests();
    harness.cleanup();
    resetActivationFunnelStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  test('renders SharedReportView directly for ?share= links without mounting CommandHubApp', async () => {
    const summary = buildShareSummary({
      clubName: 'KVV Zelzate',
      saveDate: '14 Feb 2027',
      players: [{ name: 'Alex Mercer', position: 'ST', rating: 7.45 }],
      staff: [{ id: 1 }],
      generatedAt: new Date('2026-12-15T10:00:00Z'),
    });
    const token = encodeShareSummary(summary);
    assert.ok(token, 'Expected encoded share token');

    harness.window.history.replaceState({}, '', `/?share=${encodeURIComponent(token)}`);
    render(<App />);

    const heading = await screen.findByText('KVV Zelzate');
    assert.ok(heading);
  });

  test('preloadCommandHubApp resolves the lazy CommandHubApp module', async () => {
    const mod = await preloadCommandHubApp();
    assert.equal(typeof mod.CommandHubApp, 'function');
    assert.equal(mod.default, mod.CommandHubApp);
  });

  test('R497: zero telemetry while viewing share link, and Try Sample Club leaves share mode, emits share_link_converted once when opted in, and loads Sample Club', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    let enterHubCalls = 0;

    const summary = buildShareSummary({
      clubName: 'KVV Zelzate',
      saveDate: '14 Feb 2027',
      players: [{ name: 'Alex Mercer', position: 'ST', rating: 7.45 }],
      staff: [{ id: 1 }],
      generatedAt: new Date('2026-12-15T10:00:00Z'),
    });
    const token = encodeShareSummary(summary);
    assert.ok(token);

    harness.window.history.replaceState({}, '', `/?share=${encodeURIComponent(token)}`);

    // Spy on localStorage/sessionStorage during share mode
    let storageReads = 0;
    let storageWrites = 0;
    const origGetItem = harness.window.localStorage.getItem.bind(harness.window.localStorage);
    const origSetItem = harness.window.localStorage.setItem.bind(harness.window.localStorage);
    harness.window.localStorage.getItem = (key: string) => {
      storageReads += 1;
      return origGetItem(key);
    };
    harness.window.localStorage.setItem = (key: string, value: string) => {
      storageWrites += 1;
      origSetItem(key, value);
    };

    render(
      <App
        onEnterHub={() => {
          enterHubCalls += 1;
          void initTelemetry(
            { posthogKey: 'phc_r497_share_conversion_key' },
            {
              loadPostHog: async () => ({
                init: () => {},
                capture: (event, properties) => {
                  captured.push({ event, properties });
                },
              }),
            },
          );
        }}
      />,
    );

    await screen.findByText('KVV Zelzate');
    assert.equal(enterHubCalls, 0);
    assert.equal(storageReads, 0);
    assert.equal(storageWrites, 0);
    assert.equal(harness.fetchStub.calls.length, 0);
    assert.equal(captured.length, 0);

    // Restore original storage methods and serve sample-club-fixture.json before leaving share mode
    harness.window.localStorage.getItem = origGetItem;
    harness.window.localStorage.setItem = origSetItem;
    const sampleClubJson = JSON.parse(
      readFileSync(new URL('../public/sample-club-fixture.json', import.meta.url), 'utf8'),
    );
    harness.fetchStub.setHandler(async (input) => {
      if (input.includes('sample-club-fixture.json')) {
        return new Response(JSON.stringify(sampleClubJson), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const sampleBtn = screen.getByRole('button', { name: /Try Sample Club/i });
    await act(async () => {
      fireEvent.click(sampleBtn);
      await harness.flushMicrotasks(8);
    });

    await waitFor(() => {
      assert.equal(enterHubCalls, 1);
      assert.equal(harness.window.location.search.includes('share='), false);
      const conversions = captured.filter((e) => e.event === 'share_link_converted');
      assert.equal(conversions.length, 1);
      assert.deepEqual(conversions[0].properties, {
        app_version: '1.0.0',
        mode: 'club',
        action: 'try_sample_club',
      });
    });

    // Sample Club auto-loads in Demo Mode
    await waitFor(() => {
      const sampleLoaded = captured.filter((e) => e.event === 'sample_club_loaded');
      assert.equal(sampleLoaded.length, 1);
    });
  });

  test('R497: share_link_converted never fires after leaving share mode when usage signals are disabled', async () => {
    setUsageSignalsEnabled(false);
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    let enterHubCalls = 0;

    const summary = buildShareSummary({
      clubName: 'Opt-Out FC',
      saveDate: '14 Feb 2027',
      players: [{ name: 'Alex Mercer', position: 'ST', rating: 7.45 }],
      staff: [{ id: 1 }],
      generatedAt: new Date('2026-12-15T10:00:00Z'),
    });
    const token = encodeShareSummary(summary);
    assert.ok(token);

    harness.window.history.replaceState({}, '', `/?share=${encodeURIComponent(token)}`);

    render(
      <App
        onEnterHub={() => {
          enterHubCalls += 1;
          void initTelemetry(
            { posthogKey: 'phc_r497_share_optout_key' },
            {
              loadPostHog: async () => ({
                init: () => {},
                capture: (event, properties) => {
                  captured.push({ event, properties });
                },
              }),
            },
          );
        }}
      />,
    );

    await screen.findByText('Opt-Out FC');
    const openHubBtn = screen.getByRole('button', { name: /Open FM27 Command Hub/i });
    await act(async () => {
      fireEvent.click(openHubBtn);
      await harness.flushMicrotasks(8);
    });

    await waitFor(() => {
      assert.equal(enterHubCalls, 1);
      assert.equal(harness.window.location.search.includes('share='), false);
    });
    await act(async () => {
      await harness.flushMicrotasks(6);
    });
    assert.equal(captured.filter((e) => e.event === 'share_link_converted').length, 0);
  });

  test('R627: clicking Reload View in AppErrorBoundary retries and recovers after a failed CommandHubApp chunk load', async () => {
    const originalConsoleError = console.error;
    console.error = () => {};
    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on('unhandledRejection', onUnhandledRejection);

    try {
      let loadAttempts = 0;
      const RecoveredHub = () => <div data-testid="recovered-command-hub">Hub recovered</div>;

      setCommandHubAppLoaderForTests(async () => {
        loadAttempts += 1;
        if (loadAttempts === 1) {
          throw new Error('Transient chunk load failure');
        }
        return {
          default: RecoveredHub,
          CommandHubApp: RecoveredHub,
        } as unknown as typeof import('./CommandHubApp');
      });

      // Fire-and-forget preload with .catch(() => {}) must not emit unhandled rejections
      void preloadCommandHubApp().catch(() => {});

      render(
        <AppErrorBoundary scopeLabel="FM27 Command Hub Shell" headingLevel={1}>
          <App />
        </AppErrorBoundary>,
      );

      // First load fails and triggers AppErrorBoundary fallback
      const reloadButton = await screen.findByRole('button', { name: 'Reload View' });
      assert.ok(reloadButton);
      assert.equal(loadAttempts, 1);

      // Clicking Reload View remounts App with a fresh lazy wrapper and retries the evicted loader
      fireEvent.click(reloadButton);

      const recovered = await screen.findByTestId('recovered-command-hub');
      assert.equal(recovered.textContent, 'Hub recovered');
      assert.equal(loadAttempts, 2);

      await harness.flushMicrotasks(4);
      assert.deepEqual(unhandledRejections, []);
    } finally {
      process.off('unhandledRejection', onUnhandledRejection);
      console.error = originalConsoleError;
    }
  });

  test('R959: injectLazyModuleFault catches App:SharedReportView in LazyBoundary and recovers via Reload View', async () => {
    const originalConsoleError = console.error;
    console.error = () => {};
    let unmount: (() => void) | null = null;

    try {
      const summary = buildShareSummary({
        clubName: 'KVV Zelzate',
        saveDate: '14 Feb 2027',
        players: [{ name: 'Alex Mercer', position: 'ST', rating: 7.45 }],
        staff: [{ id: 1 }],
        generatedAt: new Date('2026-12-15T10:00:00Z'),
      });
      const token = encodeShareSummary(summary);
      assert.ok(token);

      harness.window.history.replaceState({}, '', `/?share=${encodeURIComponent(token)}`);

      const disposeFault = injectLazyModuleFault({
        kind: 'component',
        key: 'App:SharedReportView',
        error: new Error('Simulated SharedReportView chunk failure'),
        times: Infinity,
      });

      const rendered = render(<App />);
      unmount = rendered.unmount;

      const alert = await screen.findByRole('alert', undefined, { timeout: 5000 });
      assert.match(alert.textContent ?? '', /Shared Report encountered an unexpected data issue/);

      disposeFault();

      const reloadBtn = await screen.findByRole('button', { name: /Reload View/i });
      await act(async () => {
        fireEvent.click(reloadBtn);
      });

      const heading = await screen.findByText('KVV Zelzate', undefined, { timeout: 5000 });
      assert.ok(heading);
      assert.equal(screen.queryByRole('alert'), null);
    } finally {
      if (unmount) {
        await act(async () => {
          unmount?.();
        });
      }
      resetLazyModuleFaults();
      console.error = originalConsoleError;
    }
  });

  test('R959: injectLazyModuleFault intercepts App:CommandHubApp preload and recovers on retry', async () => {
    try {
      injectLazyModuleFault({
        kind: 'module',
        key: 'App:CommandHubApp',
        error: new Error('Simulated CommandHubApp chunk failure'),
        times: 1,
      });

      await assert.rejects(() => preloadCommandHubApp(), /Simulated CommandHubApp chunk failure/);

      const mod = await preloadCommandHubApp();
      assert.equal(typeof mod.CommandHubApp, 'function');
      assert.equal(mod.default, mod.CommandHubApp);
    } finally {
      resetLazyModuleFaults();
    }
  });
});
