/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import {
  activateAndAssertFocusPreserved,
  assertFocusNotDroppedToBody,
} from '../test/focusPreservation';
import { AppErrorBoundary } from './AppErrorBoundary';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';

function CrashingChild({
  shouldThrow,
  message = 'Render boom',
}: {
  shouldThrow: boolean;
  message?: string;
}) {
  if (shouldThrow) {
    throw new Error(message);
  }
  return <div data-testid="healthy-child">Healthy workspace content</div>;
}

describe('AppErrorBoundary interactive component tests', () => {
  let harness: ComponentTestHarness;
  let originalConsoleError: typeof console.error;

  beforeEach(() => {
    harness = createComponentTestHarness();
    originalConsoleError = console.error;
    console.error = () => {};
  });

  afterEach(() => {
    console.error = originalConsoleError;
    harness.cleanup();
  });

  test('inline mode catches thrown child errors, toggles technical details, copies error report, and retries', async () => {
    let shouldCrash = true;
    let resetTabCalls = 0;

    function ToggleableCrash() {
      return <CrashingChild shouldThrow={shouldCrash} message="Corrupted squad record" />;
    }

    render(
      <AppErrorBoundary
        scopeLabel="Squad Workspace"
        onResetTab={() => {
          resetTabCalls += 1;
        }}
      >
        <ToggleableCrash />
      </AppErrorBoundary>,
    );

    const alertRegion = screen.getByRole('alert');
    assert.ok(alertRegion);
    assert.ok(screen.getByText('Squad Workspace encountered an unexpected data issue'));

    // Technical details are collapsed by default and expand on click
    const detailsBtn = await screen.findByRole('button', { name: 'Technical details' });
    assert.equal(screen.queryByText('Corrupted squad record'), null);
    assert.equal(detailsBtn.getAttribute('aria-expanded'), 'false');
    fireEvent.click(detailsBtn);
    assert.ok(screen.getByText('Corrupted squad record'));
    assert.equal(
      screen.getByRole('button', { name: 'Hide technical details' }).getAttribute('aria-expanded'),
      'true',
    );

    // Persistent polite status live region starts empty and announces copy outcomes
    const inlineStatus = screen.getByTestId('inline-error-status');
    assert.equal(inlineStatus.getAttribute('role'), 'status');
    assert.equal(inlineStatus.getAttribute('aria-live'), 'polite');
    assert.equal(inlineStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(inlineStatus.textContent, '');

    // Copy Error Report succeeds with stubbed clipboard
    fireEvent.click(screen.getByRole('button', { name: 'Copy Error Report' }));
    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: 'Copied Error Report' }));
    });
    assert.match(inlineStatus.textContent ?? '', /copied to clipboard/i);
    assert.equal(harness.clipboard.writtenTexts.length, 1);
    assert.ok(harness.clipboard.writtenTexts[0].includes('Corrupted squad record'));

    // Copy Error Report failure updates button label and live status
    harness.clipboard.setFailNext(true);
    fireEvent.click(screen.getByRole('button', { name: 'Copied Error Report' }));
    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: 'Copy Failed — Try Again' }));
    });
    assert.match(inlineStatus.textContent ?? '', /could not copy error report/i);

    // Retry resets boundary state, increments key, calls onResetTab, and mounts recovered child
    shouldCrash = false;
    fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));
    assert.equal(resetTabCalls, 1);
    assert.ok(screen.getByTestId('healthy-child'));
    assert.equal(screen.queryByRole('alert'), null);
  });

  test('inline mode two-tap cache reset supports cancel and confirmed reset with callbacks', async () => {
    let pauseAutosaveCalls = 0;
    let cancelPendingRestoreCalls = 0;
    let reloadCalls = 0;

    // Seed a localStorage entry so we can verify storage teardown runs
    harness.window.localStorage.setItem('fm27_command_hub_state_v1', '{"seeded":true}');

    // Stub location.reload safely in happy-dom
    Object.defineProperty(harness.window.location, 'reload', {
      value: () => {
        reloadCalls += 1;
      },
      configurable: true,
      writable: true,
    });

    render(
      <AppErrorBoundary
        scopeLabel="Hub Workspace"
        onPauseAutosave={() => {
          pauseAutosaveCalls += 1;
        }}
        onCancelPendingRestore={() => {
          cancelPendingRestoreCalls += 1;
        }}
      >
        <CrashingChild shouldThrow message="Broken cache entry" />
      </AppErrorBoundary>,
    );

    // First tap enters confirmation state without clearing storage yet
    fireEvent.click(await screen.findByRole('button', { name: 'Reset Local Cache & Reload' }));
    assert.ok(screen.getByRole('button', { name: 'Tap Again to Confirm Reset' }));
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    assert.equal(pauseAutosaveCalls, 0);

    // Cancel exits confirmation state
    fireEvent.click(cancelBtn);
    assert.ok(screen.getByRole('button', { name: 'Reset Local Cache & Reload' }));
    assert.equal(screen.queryByRole('button', { name: 'Cancel' }), null);

    // Confirm two-tap reset clears browser storage, invokes callbacks, and reloads
    fireEvent.click(screen.getByRole('button', { name: 'Reset Local Cache & Reload' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tap Again to Confirm Reset' }));

    await waitFor(() => {
      assert.equal(reloadCalls, 1);
    });
    assert.equal(pauseAutosaveCalls, 1);
    assert.equal(cancelPendingRestoreCalls, 1);
    assert.equal(harness.window.localStorage.getItem('fm27_command_hub_state_v1'), null);
  });

  test('overlay mode renders OverlayErrorDialog with Tab/Shift+Tab focus trap, Escape close, and backdrop close', async () => {
    let closeCalls = 0;

    render(
      <AppErrorBoundary
        scopeLabel="Player Detail"
        mode="overlay"
        onClose={() => {
          closeCalls += 1;
        }}
      >
        <CrashingChild shouldThrow message="Overlay render crash" />
      </AppErrorBoundary>,
    );

    const closeIconBtn = await screen.findByRole('button', { name: 'Close Player Detail' });
    const dialog = screen.getByRole('dialog');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.ok(screen.getByText('Player Detail could not load'));
    assert.equal(harness.document.body.style.overflow, 'hidden');

    // Flush rAF focus guard and verify initial focus landed on first focusable control
    harness.animationFrame.flush();
    const closeOverlayBtn = screen.getByRole('button', { name: 'Close Overlay' });
    assert.equal(harness.document.activeElement, closeIconBtn);

    // Shift+Tab from first focusable wraps to last focusable control
    fireEvent.keyDown(closeIconBtn, { key: 'Tab', shiftKey: true });
    assert.equal(harness.document.activeElement, closeOverlayBtn);

    // Tab from last focusable wraps back to first focusable control
    fireEvent.keyDown(closeOverlayBtn, { key: 'Tab', shiftKey: false });
    assert.equal(harness.document.activeElement, closeIconBtn);

    // Clicking inside dialog surface does not close overlay
    fireEvent.click(screen.getByText('Player Detail could not load'));
    assert.equal(closeCalls, 0);

    // Copy report inside overlay updates persistent polite live region on success and failure
    const overlayStatus = screen.getByTestId('overlay-error-status');
    assert.equal(overlayStatus.getAttribute('role'), 'status');
    assert.equal(overlayStatus.getAttribute('aria-live'), 'polite');
    assert.equal(overlayStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(overlayStatus.textContent, '');

    fireEvent.click(screen.getByRole('button', { name: 'Copy Error Report' }));
    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: 'Copied Error Report' }));
    });
    assert.match(overlayStatus.textContent ?? '', /copied to clipboard/i);

    harness.clipboard.setFailNext(true);
    fireEvent.click(screen.getByRole('button', { name: 'Copied Error Report' }));
    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: 'Copy Failed — Try Again' }));
    });
    assert.match(overlayStatus.textContent ?? '', /could not copy error report/i);

    // Pressing Escape invokes onClose
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(closeCalls, 1);
  });

  test('inline mode renders h1 when headingLevel={1} and h2 by default', () => {
    const { unmount } = render(
      <AppErrorBoundary scopeLabel="Tactical War Room" headingLevel={1}>
        <CrashingChild shouldThrow message="Top-level tab crash" />
      </AppErrorBoundary>,
    );

    const h1 = screen.getByRole('heading', { level: 1 });
    assert.equal(h1.textContent, 'Tactical War Room encountered an unexpected data issue');
    assert.equal(screen.queryByRole('heading', { level: 2 }), null);
    unmount();

    render(
      <AppErrorBoundary scopeLabel="Nested Widget">
        <CrashingChild shouldThrow message="Nested panel crash" />
      </AppErrorBoundary>,
    );

    const h2 = screen.getByRole('heading', { level: 2 });
    assert.equal(h2.textContent, 'Nested Widget encountered an unexpected data issue');
    assert.equal(screen.queryByRole('heading', { level: 1 }), null);
  });

  test('R375: MinimalErrorFallback overlay manages initial focus, Tab/Shift+Tab wrap, Escape close, focus restoration, and scroll-lock cleanup', () => {
    const OfflineChunkFailure: React.ComponentType<
      import('./AppErrorBoundaryFallback').AppErrorBoundaryFallbackProps
    > = () => {
      throw new Error('Offline chunk unavailable');
    };

    function OverlayHarness() {
      const [open, setOpen] = React.useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open Overlay
          </button>
          {open && (
            <AppErrorBoundary
              scopeLabel="Scout Target"
              mode="overlay"
              onClose={() => setOpen(false)}
              fallbackComponent={OfflineChunkFailure}
            >
              <CrashingChild shouldThrow message="Offline overlay crash" />
            </AppErrorBoundary>
          )}
        </div>
      );
    }

    render(<OverlayHarness />);

    const openerBtn = screen.getByRole('button', { name: 'Open Overlay' });
    openerBtn.focus();
    assert.equal(harness.document.activeElement, openerBtn);

    fireEvent.click(openerBtn);

    const dialog = screen.getByRole('dialog');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    const heading = screen.getByRole('heading', { level: 2 });
    assert.equal(heading.textContent, 'Scout Target could not load');
    assert.ok(heading.id, 'Expected MinimalErrorFallback heading to carry a generated id');
    assert.equal(dialog.getAttribute('aria-labelledby'), heading.id);
    assert.equal(harness.document.body.style.overflow, 'hidden');

    // Initial focus moves to the first focusable control inside the overlay fallback
    const reloadViewBtn = screen.getByRole('button', { name: 'Reload View' });
    const closeOverlayBtn = screen.getByRole('button', { name: 'Close Overlay' });
    harness.animationFrame.flush();
    assert.equal(harness.document.activeElement, reloadViewBtn);

    // Shift+Tab from first control wraps to last control
    fireEvent.keyDown(reloadViewBtn, { key: 'Tab', shiftKey: true });
    assert.equal(harness.document.activeElement, closeOverlayBtn);

    // Tab from last control wraps back to first control
    fireEvent.keyDown(closeOverlayBtn, { key: 'Tab', shiftKey: false });
    assert.equal(harness.document.activeElement, reloadViewBtn);

    // Escape closes the overlay, releases body scroll lock, and restores focus to the opener
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(screen.queryByRole('dialog'), null);
    assert.equal(harness.document.body.style.overflow, '');
    assert.equal(harness.document.activeElement, openerBtn);
  });

  test('R375: MinimalErrorFallback overlay without onClose traps Tab and cleans up scroll lock/focus without swallowing Escape', () => {
    const OfflineChunkFailure: React.ComponentType<
      import('./AppErrorBoundaryFallback').AppErrorBoundaryFallbackProps
    > = () => {
      throw new Error('Offline chunk unavailable');
    };

    const opener = harness.document.createElement('button');
    opener.textContent = 'Trigger';
    harness.document.body.appendChild(opener);
    opener.focus();
    assert.equal(harness.document.activeElement, opener);

    const { unmount } = render(
      <AppErrorBoundary
        scopeLabel="Share Report"
        mode="overlay"
        fallbackComponent={OfflineChunkFailure}
      >
        <CrashingChild shouldThrow message="Offline overlay crash" />
      </AppErrorBoundary>,
    );

    const dialog = screen.getByRole('dialog');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(harness.document.body.style.overflow, 'hidden');

    const reloadViewBtn = screen.getByRole('button', { name: 'Reload View' });
    const reloadPageBtn = screen.getByRole('button', { name: 'Reload Page' });
    harness.animationFrame.flush();
    assert.equal(harness.document.activeElement, reloadViewBtn);

    // Escape is not swallowed when onClose is omitted
    const escapeEvent = new harness.window.KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
    });
    harness.window.dispatchEvent(escapeEvent);
    assert.equal(escapeEvent.defaultPrevented, false);

    // Tab/Shift+Tab still wraps inside the fallback surface
    fireEvent.keyDown(reloadViewBtn, { key: 'Tab', shiftKey: true });
    assert.equal(harness.document.activeElement, reloadPageBtn);
    fireEvent.keyDown(reloadPageBtn, { key: 'Tab', shiftKey: false });
    assert.equal(harness.document.activeElement, reloadViewBtn);

    // Unmounting releases body scroll lock and restores focus to opener
    unmount();
    assert.equal(harness.document.body.style.overflow, '');
    assert.equal(harness.document.activeElement, opener);
  });

  test('R575: AppErrorBoundaryFallback uses zero-import core fallback instead of dynamic companionStores import', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const source = fs.readFileSync(
      path.resolve(import.meta.dirname, 'AppErrorBoundaryFallback.tsx'),
      'utf8',
    );
    assert.equal(
      source.includes("import('../services/companionStores')"),
      false,
      'AppErrorBoundaryFallback must not perform a secondary dynamic import of companionStores on reset fallback',
    );
    assert.equal(
      source.includes('clearCoreLocalStorageFallback('),
      true,
      'AppErrorBoundaryFallback must invoke zero-import clearCoreLocalStorageFallback() in its catch block',
    );
    assert.equal(
      source.includes('clearPersistedFmStateFromIndexedDb()'),
      true,
      'AppErrorBoundaryFallback must await clearPersistedFmStateFromIndexedDb() in its catch block',
    );
  });

  test('R653: Reload View retries transient lazy chunk failure via createRetryableLazy and recovers cleanly', async () => {
    const { Suspense, useState } = await import('react');
    const { waitFor } = await import('../test/domTestHarness');
    const { createRetryableLazy } = await import('../utils/lazyModuleCache');

    let attempts = 0;
    let shouldFail = true;
    const RecoveredView: React.FC<{ label: string }> = ({ label }) => (
      <div data-testid="recovered-view">{label}</div>
    );
    const RetryableView = createRetryableLazy(() => {
      attempts += 1;
      if (shouldFail) {
        return Promise.reject(new Error('Transient chunk 404'));
      }
      return Promise.resolve({ default: RecoveredView });
    }, 'AppErrorBoundaryTest:RetryableView');

    render(
      <AppErrorBoundary scopeLabel="Transient Chunk View">
        <Suspense fallback={<div>Loading chunk…</div>}>
          <RetryableView label="Recovered cleanly" />
        </Suspense>
      </AppErrorBoundary>,
    );

    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: 'Reload View' }));
    });
    const attemptsBeforeClick = attempts;
    assert.ok(attemptsBeforeClick >= 1);

    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

    await waitFor(() => {
      assert.equal(screen.getByTestId('recovered-view').textContent, 'Recovered cleanly');
    });
    assert.ok(attempts > attemptsBeforeClick);

    // Re-rendering with new props must NOT re-invoke loader() or remount the component.
    let mountCount = 0;
    const StableChild: React.FC<{ value: string }> = ({ value }) => {
      const [initial] = useState(() => {
        mountCount += 1;
        return mountCount;
      });
      return (
        <div data-testid="stable-child">
          {value}:{initial}
        </div>
      );
    };
    let stableLoads = 0;
    const RetryableStable = createRetryableLazy(() => {
      stableLoads += 1;
      return Promise.resolve({ default: StableChild });
    }, 'AppErrorBoundaryTest:RetryableStable');

    const view = render(
      <Suspense fallback={<div>Loading…</div>}>
        <RetryableStable value="first" />
      </Suspense>,
    );
    await waitFor(() => {
      assert.equal(screen.getByTestId('stable-child').textContent, 'first:1');
    });
    view.rerender(
      <Suspense fallback={<div>Loading…</div>}>
        <RetryableStable value="second" />
      </Suspense>,
    );
    await waitFor(() => {
      assert.equal(screen.getByTestId('stable-child').textContent, 'second:1');
    });
    assert.equal(stableLoads, 1);
    assert.equal(mountCount, 1);
  });

  test('R761: OverlayErrorDialog caps height to viewport and enables vertical scrolling on mobile and short viewports', async () => {
    render(
      <AppErrorBoundary scopeLabel="FM27 Knowledge Base" mode="overlay" onClose={() => {}}>
        <CrashingChild
          shouldThrow
          message="Long overlay stack trace details for mobile zoom check"
        />
      </AppErrorBoundary>,
    );

    const dialog = await screen.findByRole('dialog');
    const backdropTokens = dialog.className.split(/\s+/);
    assert.ok(backdropTokens.includes('short-viewport:py-2'));
    assert.ok(dialog.style.paddingTop.includes('env(safe-area-inset-top'));
    assert.ok(dialog.style.paddingBottom.includes('env(safe-area-inset-bottom'));

    const surface = dialog.firstElementChild as HTMLElement | null;
    assert.ok(surface, 'Expected overlay modal surface');
    const surfaceTokens = surface.className.split(/\s+/);
    assert.ok(surfaceTokens.includes('flex'));
    assert.ok(surfaceTokens.includes('flex-col'));
    assert.ok(surfaceTokens.includes('max-h-[90dvh]'));
    assert.ok(surfaceTokens.includes('short-viewport:max-h-full'));
    assert.ok(surfaceTokens.includes('overflow-y-auto'));
    assert.ok(surfaceTokens.includes('overscroll-contain'));
    assert.equal(surfaceTokens.includes('overflow-hidden'), false);

    const [header, body, footer] = Array.from(surface.children) as HTMLElement[];
    assert.ok(header && body && footer);
    assert.ok(header.className.split(/\s+/).includes('shrink-0'));
    assert.ok(footer.className.split(/\s+/).includes('shrink-0'));
    const bodyTokens = body.className.split(/\s+/);
    assert.ok(bodyTokens.includes('flex-1'));
    assert.ok(bodyTokens.includes('min-h-0'));
    assert.ok(bodyTokens.includes('overflow-y-auto'));
    assert.ok(bodyTokens.includes('overscroll-contain'));

    // Recovery controls remain reachable and technical details still expand cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Technical details' }));
    assert.ok(screen.getByText('Long overlay stack trace details for mobile zoom check'));
    assert.ok(screen.getByRole('button', { name: 'Reload View' }));
    assert.ok(screen.getByRole('button', { name: 'Copy Error Report' }));
    assert.ok(screen.getByRole('button', { name: 'Close Overlay' }));
  });

  test('R828: Copy Error Report sets failed state without unhandled rejection when clipboard copy throws', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    Object.defineProperty(harness.window.navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error('Clipboard denied');
        },
      },
    });
    harness.document.execCommand = () => false;

    try {
      render(
        <AppErrorBoundary scopeLabel="Journey" mode="inline">
          <CrashingChild shouldThrow message="Chunk failure" />
        </AppErrorBoundary>,
      );

      fireEvent.click(await screen.findByRole('button', { name: 'Copy Error Report' }));
      await waitFor(() => {
        assert.ok(screen.getByRole('button', { name: 'Copy Failed — Try Again' }));
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(unhandled.length, 0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  test('R880 WCAG 2.2 SC 2.4.3: Reset Local Cache keeps a stable button node on arm and restores focus on Cancel and Escape', async () => {
    render(
      <AppErrorBoundary scopeLabel="Squad Workspace" mode="inline">
        <CrashingChild shouldThrow message="Corrupted cache state" />
      </AppErrorBoundary>,
    );

    const resetBtn = await screen.findByRole('button', { name: 'Reset Local Cache & Reload' });
    const inlineStatus = screen.getByTestId('inline-error-status');
    assert.equal(inlineStatus.getAttribute('role'), 'status');
    assert.equal(inlineStatus.getAttribute('aria-live'), 'polite');

    // 1. First activation keeps the exact same DOM node focused (no button unmount)
    const activeAfterArm = activateAndAssertFocusPreserved(resetBtn, {
      label: 'arming Reset Local Cache & Reload',
      expectTarget: (el) => el === resetBtn,
      expectedDescription: 'same unified Reset Local Cache button node',
    });
    assert.equal(activeAfterArm, resetBtn);
    assert.match(resetBtn.textContent ?? '', /Tap Again to Confirm Reset/);

    // 2. Clicking Cancel unmounts Cancel and restores focus to the reset button
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    activateAndAssertFocusPreserved(cancelBtn, {
      label: 'canceling cache reset confirmation',
      expectTarget: (el) => el === resetBtn,
      expectedDescription: 'Reset Local Cache & Reload button',
    });
    assert.equal(screen.queryByRole('button', { name: 'Cancel' }), null);

    // 3. Re-arm and press Escape -> restores focus to the reset button
    activateAndAssertFocusPreserved(resetBtn, {
      label: 're-arming Reset Local Cache & Reload',
      expectTarget: (el) => el === resetBtn,
      expectedDescription: 'same unified Reset Local Cache button node',
    });
    const cancelBtnAgain = screen.getByRole('button', { name: 'Cancel' });
    cancelBtnAgain.focus();
    fireEvent.keyDown(window, { key: 'Escape' });
    assertFocusNotDroppedToBody({
      label: 'pressing Escape during cache reset confirmation',
      expectTarget: (el) => el === resetBtn,
      expectedDescription: 'Reset Local Cache & Reload button',
    });
    assert.equal(screen.queryByRole('button', { name: 'Cancel' }), null);
  });

  test('shell render error in Demo Mode snapshots isDemoMode before WorkspaceSessionProvider unmount and preserves real saved keys on Exit Demo Mode & Reload', async () => {
    const { WorkspaceSessionProvider } = await import('../context/WorkspaceSessionContext');
    const { isDemoSessionStorageActive } = await import('../utils/browserStorage');

    let reloadCalls = 0;
    let pauseAutosaveCalls = 0;
    let cancelPendingRestoreCalls = 0;

    harness.window.localStorage.setItem(
      'fm27_command_hub_state_v1',
      JSON.stringify({ clubName: 'Real Saved Club' }),
    );
    harness.window.localStorage.setItem(
      'fm27_command_hub_tracked_targets_v1',
      JSON.stringify([{ name: 'Real Target' }]),
    );

    Object.defineProperty(harness.window.location, 'reload', {
      value: () => {
        reloadCalls += 1;
      },
      configurable: true,
      writable: true,
    });

    let triggerCrash!: () => void;
    function DemoShellFixture() {
      const [shouldCrash, setShouldCrash] = React.useState(false);
      triggerCrash = () => setShouldCrash(true);
      return (
        <WorkspaceSessionProvider isDemoMode clubKey="club:demo-club" sessionResetNonce={1}>
          <CrashingChild shouldThrow={shouldCrash} message="Demo shell crash" />
        </WorkspaceSessionProvider>
      );
    }

    render(
      <AppErrorBoundary
        scopeLabel="FM27 Command Hub"
        onPauseAutosave={() => {
          pauseAutosaveCalls += 1;
        }}
        onCancelPendingRestore={() => {
          cancelPendingRestoreCalls += 1;
        }}
      >
        <DemoShellFixture />
      </AppErrorBoundary>,
    );

    assert.ok(screen.getByTestId('healthy-child'));
    assert.equal(isDemoSessionStorageActive(), true);

    // Trigger a shell render error while Demo Mode is active.
    const { act } = await import('../test/domTestHarness');
    act(() => {
      triggerCrash();
    });

    // WorkspaceSessionProvider has unmounted, deactivating live Demo Mode storage scope.
    const exitDemoBtn = await screen.findByRole('button', { name: 'Exit Demo Mode & Reload' });
    assert.equal(isDemoSessionStorageActive(), false);
    assert.equal(screen.queryByRole('button', { name: 'Reset Local Cache & Reload' }), null);
    assert.match(screen.getByRole('alert').textContent ?? '', /real saved data.*untouched/i);

    // Activating Exit Demo Mode & Reload skips destructive storage clears and preserves real keys.
    fireEvent.click(exitDemoBtn);
    await waitFor(() => {
      assert.equal(reloadCalls, 1);
    });
    assert.equal(pauseAutosaveCalls, 0);
    assert.equal(cancelPendingRestoreCalls, 0);
    assert.equal(
      harness.window.localStorage.getItem('fm27_command_hub_state_v1'),
      JSON.stringify({ clubName: 'Real Saved Club' }),
    );
    assert.equal(
      harness.window.localStorage.getItem('fm27_command_hub_tracked_targets_v1'),
      JSON.stringify([{ name: 'Real Target' }]),
    );
  });

  test('non-Demo fallback catch path clears localStorage and awaits IndexedDB wipe before reloading', async () => {
    let reloadCalls = 0;
    const deletedIdbKeys: string[] = [];

    harness.window.localStorage.setItem('fm27_command_hub_state_v1', '{"seeded":true}');
    harness.window.localStorage.setItem('fm27_view_prefs_v1', '{"squadView":"analytics"}');

    const fakeDb = {
      objectStoreNames: { contains: () => true },
      transaction: () => {
        const tx: {
          objectStore: () => { delete: (k: string) => void };
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
        } = {
          objectStore: () => ({
            delete: (key: string) => {
              deletedIdbKeys.push(key);
            },
          }),
          oncomplete: null,
          onerror: null,
          onabort: null,
        };
        queueMicrotask(() => tx.oncomplete?.());
        return tx;
      },
      close: () => {},
    };
    const fakeIdb = {
      open: () => {
        const req: {
          result: typeof fakeDb;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          onupgradeneeded: (() => void) | null;
          onblocked: (() => void) | null;
        } = {
          result: fakeDb,
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
          onblocked: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    };
    Object.defineProperty(harness.window, 'indexedDB', {
      configurable: true,
      writable: true,
      value: fakeIdb,
    });
    Object.defineProperty(harness.window.location, 'reload', {
      value: () => {
        reloadCalls += 1;
      },
      configurable: true,
      writable: true,
    });

    render(
      <AppErrorBoundary
        scopeLabel="Hub Workspace"
        onPauseAutosave={() => {
          throw new Error('Force clearAllBrowserStorage into catch fallback');
        }}
      >
        <CrashingChild shouldThrow message="Broken cache entry" />
      </AppErrorBoundary>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Reset Local Cache & Reload' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tap Again to Confirm Reset' }));

    await waitFor(() => {
      assert.equal(reloadCalls, 1);
    });
    assert.equal(harness.window.localStorage.getItem('fm27_command_hub_state_v1'), null);
    assert.equal(harness.window.localStorage.getItem('fm27_view_prefs_v1'), null);
    assert.ok(deletedIdbKeys.includes('fm27_command_hub_state_v1'));
    assert.ok(deletedIdbKeys.includes('fm27_command_hub_hydrated_save_v1'));
  });

  test('R912 error boundary CTA hierarchy: Reload View uses PrimaryButton and Reset transitions classes on one button node', async () => {
    const { unmount } = render(
      <AppErrorBoundary scopeLabel="Squad Workspace" mode="inline">
        <CrashingChild shouldThrow message="Inline render error" />
      </AppErrorBoundary>,
    );

    const inlineReloadBtn = await screen.findByRole('button', { name: 'Reload View' });
    assert.match(inlineReloadBtn.className, /\bbg-emerald-500\b/);
    assert.match(inlineReloadBtn.className, /\btext-slate-950\b/);

    const resetBtn = screen.getByRole('button', { name: 'Reset Local Cache & Reload' });
    assert.match(resetBtn.className, /\bbg-rose-500\/15\b/);
    assert.doesNotMatch(resetBtn.className, /\bbg-rose-600\b/);
    assert.doesNotMatch(resetBtn.className, /\btext-white\b/);

    // Arming keeps the exact same <button> DOM node and switches to solid danger fill
    fireEvent.click(resetBtn);
    const armedBtn = screen.getByRole('button', { name: 'Tap Again to Confirm Reset' });
    assert.equal(armedBtn, resetBtn);
    assert.match(armedBtn.className, /\bbg-rose-600\b/);
    assert.match(armedBtn.className, /\btext-white\b/);
    assert.doesNotMatch(armedBtn.className, /\bbg-rose-500\/15\b/);

    // Canceling returns to unarmed muted rose styling on the same node
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.match(resetBtn.className, /\bbg-rose-500\/15\b/);
    assert.doesNotMatch(resetBtn.className, /\bbg-rose-600\b/);

    unmount();

    render(
      <AppErrorBoundary scopeLabel="Player Modal" mode="overlay" onClose={() => {}}>
        <CrashingChild shouldThrow message="Overlay render error" />
      </AppErrorBoundary>,
    );

    const overlayReloadBtn = await screen.findByRole('button', { name: 'Reload View' });
    assert.match(overlayReloadBtn.className, /\bbg-emerald-500\b/);
    assert.match(overlayReloadBtn.className, /\btext-slate-950\b/);
  });

  test('injectLazyModuleFault on LazyAppErrorBoundaryFallback renders offline MinimalErrorFallback and recovers cleanly on Reload View', async () => {
    let shouldCrash = true;

    function ToggleableChild() {
      return <CrashingChild shouldThrow={shouldCrash} message="Primary view crash" />;
    }

    try {
      const disposeFault = injectLazyModuleFault({
        kind: 'component',
        key: 'AppErrorBoundary:AppErrorBoundaryFallback',
        error: new Error('Offline recovery chunk unavailable'),
        times: Infinity,
      });

      render(
        <AppErrorBoundary scopeLabel="Offline Recovery View" mode="inline">
          <ToggleableChild />
        </AppErrorBoundary>,
      );

      // FallbackChunkErrorBoundary catches the rejected lazy fallback chunk and renders offline MinimalErrorFallback
      await waitFor(() => {
        assert.ok(screen.getByText(/Recovery tools could not load while offline/i));
      });
      assert.ok(screen.getByText('Offline Recovery View encountered an unexpected data issue'));
      assert.ok(screen.getByText('Primary view crash'));
      assert.ok(screen.getByRole('button', { name: 'Reload Page' }));

      // Restore connectivity and click Reload View -> healthy child mounts cleanly
      disposeFault();
      shouldCrash = false;
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(() => {
        assert.ok(screen.getByTestId('healthy-child'));
      });
      assert.equal(screen.queryByRole('alert') === null, true);
    } finally {
      resetLazyModuleFaults();
    }
  });

  test('R923: crashed child boundary inside PersistenceResetControlProvider pauses useSavePersistence before pagehide and does not re-mount crashed child before reload', async () => {
    const { PersistenceResetControlProvider } =
      await import('../context/PersistenceResetControlContext');
    const { useSavePersistence } = await import('../hooks/useSavePersistence');
    const { FM27_STORAGE_KEY } = await import('../services/fmStorage');
    const { act } = await import('../test/domTestHarness');

    let reloadCalls = 0;
    let crashedChildRenderCount = 0;
    let triggerCrash!: () => void;
    let triggerEdit!: () => void;

    Object.defineProperty(harness.window.location, 'reload', {
      value: () => {
        reloadCalls += 1;
        // Simulate real browser navigation firing pagehide right as reload begins.
        harness.window.dispatchEvent(new harness.window.Event('pagehide'));
      },
      configurable: true,
      writable: true,
    });

    function TrackedCrashingChild({ shouldThrow }: { shouldThrow: boolean }) {
      crashedChildRenderCount += 1;
      if (shouldThrow) {
        throw new Error('Child tab crashed with dirty state');
      }
      return <div data-testid="healthy-child">Healthy tab</div>;
    }

    function SimulatedCommandHubShell() {
      const [clubName, setClubName] = React.useState('Initial Club');
      const [shouldCrash, setShouldCrash] = React.useState(false);

      triggerEdit = () => setClubName('Corrupted Unsaved Club');
      triggerCrash = () => setShouldCrash(true);

      const snapshot = React.useMemo(
        () => ({
          clubName,
          players: [],
          staff: [],
          matches: [],
          recruitmentCases: [],
          shortlist: [],
        }),
        [clubName],
      );

      const persistence = useSavePersistence({
        snapshot: snapshot as unknown as Parameters<typeof useSavePersistence>[0]['snapshot'],
        isDemoMode: false,
        onRestore: () => {},
      });

      return (
        <PersistenceResetControlProvider
          pauseAutosave={persistence.pauseAutosave}
          cancelPendingRestore={persistence.cancelPendingRestore}
        >
          {/* Intentionally omit onPauseAutosave and onCancelPendingRestore like production call sites */}
          <AppErrorBoundary scopeLabel="Squad Workspace">
            <TrackedCrashingChild shouldThrow={shouldCrash} />
          </AppErrorBoundary>
        </PersistenceResetControlProvider>
      );
    }

    render(<SimulatedCommandHubShell />);
    assert.ok(screen.getByTestId('healthy-child'));

    // Seed localStorage and create a pending unsaved edit so useSavePersistence arms its 180ms timer + pagehide listener.
    harness.window.localStorage.setItem(
      FM27_STORAGE_KEY,
      JSON.stringify({ clubName: 'Corrupted Saved Club', syncRevision: 2 }),
    );
    act(() => {
      triggerEdit();
    });
    act(() => {
      triggerCrash();
    });

    const resetBtn = await screen.findByRole('button', { name: 'Reset Local Cache & Reload' });
    const renderCountAtCrash = crashedChildRenderCount;

    fireEvent.click(resetBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Tap Again to Confirm Reset' }));

    await waitFor(() => {
      assert.equal(reloadCalls, 1);
    });

    // Boundary remained in error state until reload — crashed child was never re-mounted.
    assert.equal(crashedChildRenderCount, renderCountAtCrash);
    assert.ok(screen.getByRole('alert'));

    // pagehide fired during reload, and autosave was already paused so localStorage stayed empty.
    assert.equal(harness.window.localStorage.getItem(FM27_STORAGE_KEY), null);
  });

  test('R923: top-level AppErrorBoundary falls back to module registry and explicit props still override context', async () => {
    const {
      PersistenceResetControlProvider,
      registerPersistenceResetControls,
      unregisterPersistenceResetControls,
    } = await import('../context/PersistenceResetControlContext');

    let reloadCalls = 0;
    Object.defineProperty(harness.window.location, 'reload', {
      value: () => {
        reloadCalls += 1;
      },
      configurable: true,
      writable: true,
    });

    // Case 1: Shell boundary above provider uses module-level registry fallback.
    const calls: string[] = [];
    const token = Symbol('shell-registry');
    registerPersistenceResetControls(token, {
      pauseAutosave: () => calls.push('registry-pause'),
      cancelPendingRestore: () => calls.push('registry-cancel'),
    });

    try {
      const view1 = render(
        <AppErrorBoundary scopeLabel="FM27 Command Hub Shell" headingLevel={1}>
          <CrashingChild shouldThrow message="Shell crash" />
        </AppErrorBoundary>,
      );

      fireEvent.click(await screen.findByRole('button', { name: 'Reset Local Cache & Reload' }));
      fireEvent.click(screen.getByRole('button', { name: 'Tap Again to Confirm Reset' }));
      await waitFor(() => {
        assert.equal(reloadCalls, 1);
      });
      assert.deepEqual(calls, ['registry-pause', 'registry-cancel']);
      view1.unmount();

      // Case 2: Explicit props override both context and registry.
      calls.length = 0;
      const view2 = render(
        <PersistenceResetControlProvider
          pauseAutosave={() => calls.push('context-pause')}
          cancelPendingRestore={() => calls.push('context-cancel')}
        >
          <AppErrorBoundary
            scopeLabel="Override Test"
            onPauseAutosave={() => calls.push('prop-pause')}
            onCancelPendingRestore={() => calls.push('prop-cancel')}
          >
            <CrashingChild shouldThrow message="Override crash" />
          </AppErrorBoundary>
        </PersistenceResetControlProvider>,
      );

      fireEvent.click(await screen.findByRole('button', { name: 'Reset Local Cache & Reload' }));
      fireEvent.click(screen.getByRole('button', { name: 'Tap Again to Confirm Reset' }));
      await waitFor(() => {
        assert.equal(reloadCalls, 2);
      });
      assert.deepEqual(calls, ['prop-pause', 'prop-cancel']);
      view2.unmount();
    } finally {
      unregisterPersistenceResetControls(token);
    }
  });

  test('R923: offline catch path deletes fm27_command_hub_save_cache_v1, emits cross-tab clear beacons, and calls onCancelPendingRestore on early failure', async () => {
    const { CROSS_TAB_IDB_BEACON_KEYS, SAVE_CACHE_DB_NAME } =
      await import('../services/storageKeyRegistry');

    let reloadCalls = 0;
    let cancelCalls = 0;
    const deletedDatabases: string[] = [];
    const writtenBeacons: Array<{ key: string; value: string }> = [];

    const baseStorage = harness.window.localStorage;
    Object.defineProperty(harness.window, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: (key: string) => baseStorage.getItem(key),
        setItem: (key: string, value: string) => {
          if (Object.values(CROSS_TAB_IDB_BEACON_KEYS).includes(key as never)) {
            writtenBeacons.push({ key, value: String(value) });
          }
          baseStorage.setItem(key, value);
        },
        removeItem: (key: string) => baseStorage.removeItem(key),
        clear: () => baseStorage.clear(),
        key: (index: number) => baseStorage.key(index),
        get length() {
          return baseStorage.length;
        },
      },
    });

    const fakeDb = {
      objectStoreNames: { contains: () => true },
      transaction: () => {
        const tx: {
          objectStore: () => { delete: (k: string) => void };
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
        } = {
          objectStore: () => ({ delete: () => {} }),
          oncomplete: null,
          onerror: null,
          onabort: null,
        };
        queueMicrotask(() => tx.oncomplete?.());
        return tx;
      },
      close: () => {},
    };
    const fakeIdb = {
      open: () => {
        const req: {
          result: typeof fakeDb;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          onupgradeneeded: (() => void) | null;
          onblocked: (() => void) | null;
        } = {
          result: fakeDb,
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
          onblocked: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
      deleteDatabase: (name: string) => {
        deletedDatabases.push(name);
        const req: {
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          onblocked: (() => void) | null;
        } = {
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    };
    Object.defineProperty(harness.window, 'indexedDB', {
      configurable: true,
      writable: true,
      value: fakeIdb,
    });
    Object.defineProperty(harness.window.location, 'reload', {
      value: () => {
        reloadCalls += 1;
      },
      configurable: true,
      writable: true,
    });

    render(
      <AppErrorBoundary
        scopeLabel="Offline Fallback Test"
        onPauseAutosave={() => {
          throw new Error('Force early failure into offline catch path');
        }}
        onCancelPendingRestore={() => {
          cancelCalls += 1;
        }}
      >
        <CrashingChild shouldThrow message="Offline crash" />
      </AppErrorBoundary>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Reset Local Cache & Reload' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tap Again to Confirm Reset' }));

    await waitFor(() => {
      assert.equal(reloadCalls, 1);
    });

    assert.equal(cancelCalls, 1);
    assert.deepEqual(deletedDatabases, [SAVE_CACHE_DB_NAME]);
    assert.equal(writtenBeacons.length, Object.keys(CROSS_TAB_IDB_BEACON_KEYS).length);
    for (const [storeId, beaconKey] of Object.entries(CROSS_TAB_IDB_BEACON_KEYS)) {
      const match = writtenBeacons.find((entry) => entry.key === beaconKey);
      assert.ok(match, `expected offline clear beacon for ${storeId}`);
      const parsed = JSON.parse(match.value) as {
        storeId: string;
        revision: number;
        sourceTabId: string;
        action: string;
      };
      assert.equal(parsed.storeId, storeId);
      assert.equal(parsed.revision, 0);
      assert.equal(parsed.action, 'clear');
      assert.ok(parsed.sourceTabId.length > 0);
      // Beacon key is cleaned up after broadcasting so no stale keys remain.
      assert.equal(harness.window.localStorage.getItem(beaconKey), null);
    }
  });

  test('reportBoundaryCrash emits enum-only client_crash_boundary_hit when enabled and emits nothing when opted out or in ?share= mode', async () => {
    const { reportBoundaryCrash } = await import('./AppErrorBoundaryFallback');
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests, setUsageSignalsEnabled, trackSectionView } =
      await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    trackSectionView('hub');

    try {
      await initTelemetry(
        { posthogKey: 'phc_boundary_crash_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      reportBoundaryCrash(
        new TypeError(
          'Failed to fetch dynamically imported module: https://hub.example.com/assets/lazy-analyst-panels-DH4MLNep.js',
        ),
        { componentStack: '\n    at SecretPanel' },
        { scopeLabel: 'Analyst Level', mode: 'inline' },
      );
      reportBoundaryCrash(
        new Error('Minified React error #520'),
        { componentStack: '' },
        { scopeLabel: 'Player Detail', mode: 'overlay' },
      );

      const crashEvents = captured.filter((entry) => entry.event === 'client_crash_boundary_hit');
      assert.equal(crashEvents.length, 2);
      assert.equal(crashEvents[0].properties?.error_kind, 'chunk_load_error');
      assert.equal(crashEvents[0].properties?.boundary_mode, 'inline');
      assert.equal(crashEvents[0].properties?.section, 'hub');
      assert.equal(crashEvents[1].properties?.error_kind, 'react_render_error');
      assert.equal(crashEvents[1].properties?.boundary_mode, 'overlay');
      assert.equal(crashEvents[1].properties?.section, 'hub');
      assert.equal(JSON.stringify(crashEvents).includes('lazy-analyst-panels'), false);
      assert.equal(JSON.stringify(crashEvents).includes('SecretPanel'), false);

      // Opt-out blocks crash events
      setUsageSignalsEnabled(false, harness.window.localStorage);
      reportBoundaryCrash(new Error('Opted out crash'), { componentStack: '' }, { mode: 'inline' });
      assert.equal(
        captured.filter((entry) => entry.event === 'client_crash_boundary_hit').length,
        2,
      );

      // ?share= mode blocks crash events even when usage signals are enabled
      setUsageSignalsEnabled(true, harness.window.localStorage);
      harness.window.history.replaceState({}, '', '/?share=readonlyToken123');
      reportBoundaryCrash(
        new Error('Share link crash'),
        { componentStack: '' },
        { mode: 'inline' },
      );
      assert.equal(
        captured.filter((entry) => entry.event === 'client_crash_boundary_hit').length,
        2,
      );
    } finally {
      harness.window.history.replaceState({}, '', '/');
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('inline chunk-failure fallback posts redacted report without userAgent/createdAtIso when fallback import rejects and respects opt-out, DNT, GPC, and ?share= gates', async () => {
    const OfflineChunkFailure: React.ComponentType<
      import('./AppErrorBoundaryFallback').AppErrorBoundaryFallbackProps
    > = () => {
      throw new Error('Chunk unavailable');
    };
    const rejectFallback = () =>
      Promise.reject(new TypeError('Failed to fetch dynamically imported module'));

    harness.window.history.replaceState({}, '', '/tactics?player=John');
    const view1 = render(
      <AppErrorBoundary
        scopeLabel="Analyst Level"
        mode="inline"
        fallbackComponent={OfflineChunkFailure}
        loadErrorFallback={rejectFallback}
      >
        <CrashingChild
          shouldThrow
          message="GEMINI_API_KEY=AIzaSyDummyKeyThatShouldNeverAppear123456 failed reading auto_save.fm"
        />
      </AppErrorBoundary>,
    );

    await waitFor(() => {
      assert.equal(harness.fetchStub.calls.length, 1);
    });
    const [call] = harness.fetchStub.calls;
    assert.equal(call.url, '/api/fm27/client-error');
    assert.equal(call.init?.method, 'POST');
    assert.equal(call.init?.keepalive, true);
    const headersNoToken = (call.init?.headers ?? {}) as Record<string, string>;
    assert.equal('x-hub-access-token' in headersNoToken, false);
    const parsed = JSON.parse(String(call.init?.body ?? '{}')) as {
      report: Record<string, unknown>;
    };
    assert.equal('userAgent' in parsed.report, false);
    assert.equal('createdAtIso' in parsed.report, false);
    assert.equal(parsed.report.scope, 'Analyst Level');
    assert.equal(parsed.report.route, '/tactics');
    const errObj = parsed.report.error as { name: string; message: string };
    assert.equal(errObj.message.includes('AIzaSy'), false);
    assert.equal(errObj.message.includes('auto_save.fm'), false);
    assert.match(errObj.message, /\[redacted\]/);
    view1.unmount();

    // 0b. Blank/whitespace-only hub token omits x-hub-access-token
    harness.fetchStub.calls.length = 0;
    harness.window.localStorage.setItem('fm27_hub_access_token_v1', '   \t\n  ');
    const viewBlankToken = render(
      <AppErrorBoundary
        scopeLabel="Blank Token"
        mode="inline"
        fallbackComponent={OfflineChunkFailure}
        loadErrorFallback={rejectFallback}
      >
        <CrashingChild shouldThrow message="Blank token chunk failure" />
      </AppErrorBoundary>,
    );
    await waitFor(() => {
      assert.equal(harness.fetchStub.calls.length, 1);
    });
    const headersBlankToken = (harness.fetchStub.calls[0].init?.headers ?? {}) as Record<
      string,
      string
    >;
    assert.equal('x-hub-access-token' in headersBlankToken, false);
    viewBlankToken.unmount();

    // 0c. Stored hub token is trimmed and sent in x-hub-access-token
    harness.fetchStub.calls.length = 0;
    harness.window.localStorage.setItem('fm27_hub_access_token_v1', '  hub-secret-token-789  ');
    const viewWithToken = render(
      <AppErrorBoundary
        scopeLabel="Protected Hub"
        mode="inline"
        fallbackComponent={OfflineChunkFailure}
        loadErrorFallback={rejectFallback}
      >
        <CrashingChild shouldThrow message="Protected hub chunk failure" />
      </AppErrorBoundary>,
    );
    await waitFor(() => {
      assert.equal(harness.fetchStub.calls.length, 1);
    });
    const headersWithToken = (harness.fetchStub.calls[0].init?.headers ?? {}) as Record<
      string,
      string
    >;
    assert.equal(headersWithToken['x-hub-access-token'], 'hub-secret-token-789');
    viewWithToken.unmount();
    harness.window.localStorage.removeItem('fm27_hub_access_token_v1');

    // 1. Usage signals opted out -> 0 fetch calls
    harness.fetchStub.calls.length = 0;
    harness.window.localStorage.setItem('fm27_usage_signals_v1', 'off');
    const view2 = render(
      <AppErrorBoundary
        scopeLabel="Opted Out"
        fallbackComponent={OfflineChunkFailure}
        loadErrorFallback={rejectFallback}
      >
        <CrashingChild shouldThrow message="Opted out chunk failure" />
      </AppErrorBoundary>,
    );
    await harness.flushMicrotasks(6);
    assert.equal(harness.fetchStub.calls.length, 0);
    view2.unmount();

    // 2. GPC active -> 0 fetch calls
    harness.window.localStorage.setItem('fm27_usage_signals_v1', 'on');
    const origGpc = Object.getOwnPropertyDescriptor(globalThis.navigator, 'globalPrivacyControl');
    const origDnt = Object.getOwnPropertyDescriptor(globalThis.navigator, 'doNotTrack');
    try {
      Object.defineProperty(globalThis.navigator, 'globalPrivacyControl', {
        value: true,
        configurable: true,
      });
      const view3 = render(
        <AppErrorBoundary
          scopeLabel="GPC Active"
          fallbackComponent={OfflineChunkFailure}
          loadErrorFallback={rejectFallback}
        >
          <CrashingChild shouldThrow message="GPC chunk failure" />
        </AppErrorBoundary>,
      );
      await harness.flushMicrotasks(6);
      assert.equal(harness.fetchStub.calls.length, 0);
      view3.unmount();

      // 3. DNT active -> 0 fetch calls
      Object.defineProperty(globalThis.navigator, 'globalPrivacyControl', {
        value: false,
        configurable: true,
      });
      Object.defineProperty(globalThis.navigator, 'doNotTrack', {
        value: '1',
        configurable: true,
      });
      const view4 = render(
        <AppErrorBoundary
          scopeLabel="DNT Active"
          fallbackComponent={OfflineChunkFailure}
          loadErrorFallback={rejectFallback}
        >
          <CrashingChild shouldThrow message="DNT chunk failure" />
        </AppErrorBoundary>,
      );
      await harness.flushMicrotasks(6);
      assert.equal(harness.fetchStub.calls.length, 0);
      view4.unmount();

      // 4. ?share= mode active -> 0 fetch calls
      Object.defineProperty(globalThis.navigator, 'doNotTrack', {
        value: '0',
        configurable: true,
      });
      harness.window.history.replaceState({}, '', '/?share=readonlyToken123');
      const view5 = render(
        <AppErrorBoundary
          scopeLabel="Share Mode"
          fallbackComponent={OfflineChunkFailure}
          loadErrorFallback={rejectFallback}
        >
          <CrashingChild shouldThrow message="Share chunk failure" />
        </AppErrorBoundary>,
      );
      await harness.flushMicrotasks(6);
      assert.equal(harness.fetchStub.calls.length, 0);
      view5.unmount();
    } finally {
      if (origGpc) {
        Object.defineProperty(globalThis.navigator, 'globalPrivacyControl', origGpc);
      } else {
        Reflect.deleteProperty(globalThis.navigator, 'globalPrivacyControl');
      }
      if (origDnt) {
        Object.defineProperty(globalThis.navigator, 'doNotTrack', origDnt);
      } else {
        Reflect.deleteProperty(globalThis.navigator, 'doNotTrack');
      }
      harness.window.history.replaceState({}, '', '/');
    }
  });

  test('R939: AppErrorBoundaryFallback emits enum-only client_crash_recovery_action across inline and overlay controls and respects opt-out and ?share= gates', async () => {
    const { AppErrorBoundaryFallback } = await import('./AppErrorBoundaryFallback');
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests, setUsageSignalsEnabled, trackSectionView } =
      await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const sequence: string[] = [];
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    trackSectionView('tactics');

    const origLocation = harness.window.location;
    let reloadCount = 0;
    Object.defineProperty(harness.window, 'location', {
      configurable: true,
      value: {
        ...origLocation,
        pathname: origLocation.pathname,
        search: '',
        reload: () => {
          reloadCount += 1;
          sequence.push('reload');
        },
      },
    });

    const origClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard');
    let clipboardShouldFail = false;
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          if (clipboardShouldFail) throw new Error('clipboard denied');
        },
      },
    });

    try {
      await initTelemetry(
        { posthogKey: 'phc_r939_recovery_controls' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
              if (event === 'client_crash_recovery_action') {
                sequence.push(`event:${String(properties?.action)}`);
              }
            },
          }),
        },
      );

      // 1. Inline mode (non-demo): toggle_details, reload_view, copy_report (success + failure),
      //    reset_cache_armed, reset_cache_cancelled (Cancel + Escape), reset_cache_confirmed before pause/reload
      let retryCalls = 0;
      const inlineView = render(
        <AppErrorBoundaryFallback
          label="Tactics Workspace"
          mode="inline"
          headingLevel={2}
          errorMessage="SecretClub.fm crashed at line 42"
          lastReport={null}
          isDemoMode={false}
          onRetry={() => {
            retryCalls += 1;
          }}
          onPauseAutosave={() => {
            sequence.push('pause_autosave');
          }}
          onResetComplete={() => {}}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Technical details' }));
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));
      assert.equal(retryCalls, 1);

      fireEvent.click(screen.getByRole('button', { name: 'Copy Error Report' }));
      await waitFor(() => {
        assert.ok(
          captured.some(
            (e) =>
              e.event === 'client_crash_recovery_action' &&
              e.properties?.action === 'copy_report' &&
              e.properties?.copy_succeeded === true,
          ),
        );
      });

      clipboardShouldFail = true;
      fireEvent.click(screen.getByRole('button', { name: 'Copied Error Report' }));
      await waitFor(() => {
        assert.ok(
          captured.some(
            (e) =>
              e.event === 'client_crash_recovery_action' &&
              e.properties?.action === 'copy_report' &&
              e.properties?.copy_succeeded === false,
          ),
        );
      });
      clipboardShouldFail = false;

      // Arm -> Cancel via Cancel button
      fireEvent.click(screen.getByRole('button', { name: 'Reset Local Cache & Reload' }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      // Arm -> Cancel via Escape key
      fireEvent.click(screen.getByRole('button', { name: 'Reset Local Cache & Reload' }));
      fireEvent.keyDown(harness.window, { key: 'Escape' });

      // Arm -> Confirm reset (must emit reset_cache_confirmed before storage teardown / reload)
      sequence.length = 0;
      fireEvent.click(screen.getByRole('button', { name: 'Reset Local Cache & Reload' }));
      fireEvent.click(screen.getByRole('button', { name: 'Tap Again to Confirm Reset' }));
      await waitFor(() => {
        assert.ok(reloadCount >= 1);
      });
      const confirmIdx = sequence.indexOf('event:reset_cache_confirmed');
      const teardownIdx = sequence.indexOf('pause_autosave');
      const reloadIdx = sequence.indexOf('reload');
      assert.ok(confirmIdx >= 0, 'Expected reset_cache_confirmed event');
      assert.ok(
        teardownIdx === -1 || confirmIdx < teardownIdx,
        'reset_cache_confirmed must fire before storage teardown',
      );
      assert.ok(confirmIdx < reloadIdx, 'reset_cache_confirmed must fire before reload');
      inlineView.unmount();

      // 2. Inline demo mode: exit_demo_reload fires before onResetComplete and reload
      sequence.length = 0;
      const demoView = render(
        <AppErrorBoundaryFallback
          label="Demo Workspace"
          mode="inline"
          headingLevel={2}
          errorMessage="Demo boom"
          lastReport={null}
          isDemoMode
          onRetry={() => {}}
          onResetComplete={() => {
            sequence.push('reset_complete');
          }}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Exit Demo Mode & Reload' }));
      const exitIdx = sequence.indexOf('event:exit_demo_reload');
      const resetCompleteIdx = sequence.indexOf('reset_complete');
      const demoReloadIdx = sequence.indexOf('reload');
      assert.ok(exitIdx >= 0 && exitIdx < resetCompleteIdx && resetCompleteIdx < demoReloadIdx);
      demoView.unmount();

      // 3. Overlay mode: toggle_details, reload_view, copy_report, close_overlay
      let overlayClosed = 0;
      const overlayView = render(
        <AppErrorBoundaryFallback
          label="Player Detail"
          mode="overlay"
          headingLevel={2}
          errorMessage="Overlay boom"
          lastReport={null}
          isDemoMode={false}
          onRetry={() => {}}
          onClose={() => {
            overlayClosed += 1;
          }}
          onResetComplete={() => {}}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Technical details' }));
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));
      fireEvent.click(screen.getByRole('button', { name: 'Copy Error Report' }));
      await waitFor(() => {
        assert.ok(
          captured.some(
            (e) =>
              e.event === 'client_crash_recovery_action' &&
              e.properties?.boundary_mode === 'overlay' &&
              e.properties?.action === 'copy_report',
          ),
        );
      });
      fireEvent.click(screen.getByRole('button', { name: 'Close Overlay' }));
      assert.equal(overlayClosed, 1);
      overlayView.unmount();

      const recoveryEvents = captured.filter((e) => e.event === 'client_crash_recovery_action');
      assert.equal(JSON.stringify(recoveryEvents).includes('SecretClub.fm'), false);
      assert.equal(JSON.stringify(recoveryEvents).includes('Overlay boom'), false);

      assert.ok(
        recoveryEvents.some(
          (e) =>
            e.properties?.boundary_mode === 'inline' &&
            e.properties?.action === 'toggle_details' &&
            e.properties?.is_demo_mode === false &&
            e.properties?.section === 'tactics',
        ),
      );
      assert.ok(
        recoveryEvents.some(
          (e) => e.properties?.boundary_mode === 'inline' && e.properties?.action === 'reload_view',
        ),
      );
      assert.ok(
        recoveryEvents.some(
          (e) =>
            e.properties?.boundary_mode === 'inline' &&
            e.properties?.action === 'reset_cache_armed',
        ),
      );
      assert.equal(
        recoveryEvents.filter(
          (e) =>
            e.properties?.boundary_mode === 'inline' &&
            e.properties?.action === 'reset_cache_cancelled',
        ).length,
        2,
      );
      assert.ok(
        recoveryEvents.some(
          (e) =>
            e.properties?.boundary_mode === 'inline' &&
            e.properties?.action === 'exit_demo_reload' &&
            e.properties?.is_demo_mode === true,
        ),
      );
      assert.ok(
        recoveryEvents.some(
          (e) =>
            e.properties?.boundary_mode === 'overlay' && e.properties?.action === 'close_overlay',
        ),
      );

      // 4. Opt-out suppresses all recovery events
      const countBeforeOptOut = recoveryEvents.length;
      setUsageSignalsEnabled(false, harness.window.localStorage);
      const optOutView = render(
        <AppErrorBoundaryFallback
          label="Opted Out"
          mode="overlay"
          headingLevel={2}
          errorMessage="Opted out error"
          lastReport={null}
          onRetry={() => {}}
          onClose={() => {}}
          onResetComplete={() => {}}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Technical details' }));
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));
      fireEvent.click(screen.getByRole('button', { name: 'Close Overlay' }));
      optOutView.unmount();
      assert.equal(
        captured.filter((e) => e.event === 'client_crash_recovery_action').length,
        countBeforeOptOut,
      );

      // 5. ?share= mode suppresses all recovery events even when usage signals are enabled
      setUsageSignalsEnabled(true, harness.window.localStorage);
      Object.defineProperty(harness.window, 'location', {
        configurable: true,
        value: {
          ...origLocation,
          pathname: origLocation.pathname,
          search: '?share=readonlyToken123',
          reload: () => {},
        },
      });
      const shareView = render(
        <AppErrorBoundaryFallback
          label="Shared View"
          mode="inline"
          headingLevel={2}
          errorMessage="Share error"
          lastReport={null}
          onRetry={() => {}}
          onResetComplete={() => {}}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Technical details' }));
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));
      shareView.unmount();
      assert.equal(
        captured.filter((e) => e.event === 'client_crash_recovery_action').length,
        countBeforeOptOut,
      );
    } finally {
      Object.defineProperty(harness.window, 'location', {
        configurable: true,
        value: origLocation,
      });
      if (origClipboard) {
        Object.defineProperty(globalThis.navigator, 'clipboard', origClipboard);
      } else {
        Reflect.deleteProperty(globalThis.navigator, 'clipboard');
      }
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
