/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
} from '../../test/domTestHarness';
import { PRIVACY_COPY } from '../../utils/privacyCopy';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../../utils/lazyModuleCache';
import { AppErrorBoundary } from '../AppErrorBoundary';
import { AppHeader } from './AppHeader';

type AppHeaderProps = React.ComponentProps<typeof AppHeader>;

function makeAppHeaderProps(overrides: Partial<AppHeaderProps> = {}): AppHeaderProps {
  return {
    clubName: 'Arsenal FC',
    saveDate: '14 Mar 2027',
    activeTab: 'sync',
    mobileHomeOpen: false,
    hubPanel: 'analyst',
    squadCount: 25,
    matchCount: 30,
    staffCount: 12,
    hasData: true,
    hasLocalData: true,
    isDemoMode: false,
    isOnline: true,
    isRestoredFromMemory: false,
    isMenuOpen: false,
    backgroundSync: null,
    usageSignalsEnabled: true,
    developerDiagnosticsEnabled: false,
    onToggleDeveloperDiagnostics: () => {},
    quickFmInputRef: React.createRef<HTMLInputElement>(),
    backupInputRef: React.createRef<HTMLInputElement>(),
    onSelectTab: () => {},
    onOpenHome: () => {},
    onOpenMobileSection: () => {},
    onToggleMenu: () => {},
    onQuickSync: () => {},
    onQuickFmPicked: () => {},
    onImportBackup: () => {},
    onOpenSearch: () => {},
    onOpenKnowledgeBase: () => {},
    onOpenShare: () => {},
    onExportBackup: () => {},
    onResetMemory: () => {},
    ...overrides,
  };
}

test('R756: AppHeader wraps DesktopPrivacyDiagnostics and mobile DemoModeBanner in local AppErrorBoundary cards', async () => {
  const harness = createComponentTestHarness({ width: 1280, height: 800 });
  try {
    const { container, unmount } = render(
      <AppHeader
        {...makeAppHeaderProps({
          isDemoMode: true,
          onExitDemoMode: () => {},
        })}
      />,
    );

    // 1. Mobile Demo Mode banner sits inside a desktop-shell:hidden wrapper
    const hiddenDemoWrappers = Array.from(
      container.querySelectorAll('header > div.desktop-shell\\:hidden'),
    );
    assert.ok(
      hiddenDemoWrappers.length >= 1,
      'Expected mobile DemoModeBanner error boundary container with desktop-shell:hidden',
    );
    await waitFor(
      () => {
        assert.ok(
          hiddenDemoWrappers.some((el) => /Demo Mode/i.test(el.textContent ?? '')),
          'Expected DemoModeBanner to mount inside desktop-shell:hidden container',
        );
      },
      { timeout: 5000 },
    );

    // 2. DesktopPrivacyDiagnostics mounts cleanly inside the privacy popover boundary
    fireEvent.click(screen.getByRole('button', { name: PRIVACY_COPY.title }));
    const popover = await waitFor(() => screen.getByRole('dialog', { name: PRIVACY_COPY.title }));
    assert.equal(popover.id, 'desktop-privacy-popover');
    await waitFor(
      () => {
        assert.ok(screen.getByRole('switch', { name: 'Developer diagnostics' }));
      },
      { timeout: 5000 },
    );

    unmount();
  } finally {
    harness.cleanup();
  }
});

test('R756: local AppErrorBoundary isolates chunk/render failures with headingLevel=2 and Reload View without unmounting sibling shell controls', async () => {
  const harness = createComponentTestHarness({ width: 1280, height: 800 });
  const origError = console.error;
  console.error = () => {};

  function ThrowingLazyPanel(): React.ReactElement {
    throw new Error('ChunkLoadError: simulated lazy header failure');
  }

  try {
    const { unmount } = render(
      <div>
        <button type="button">Sibling Header Control</button>
        <AppErrorBoundary scopeLabel="Privacy Diagnostics" headingLevel={2}>
          <ThrowingLazyPanel />
        </AppErrorBoundary>
      </div>,
    );

    // Sibling shell control remains mounted and interactive
    assert.ok(screen.getByRole('button', { name: 'Sibling Header Control' }));

    // Local boundary catches the error and renders an h2 recovery card
    const alertHeading = await waitFor(() =>
      screen.getByRole('heading', { level: 2, name: /Privacy Diagnostics/i }),
    );
    assert.ok(alertHeading);
    assert.ok(screen.getByRole('button', { name: /Reload View/i }));

    unmount();
  } finally {
    console.error = origError;
    harness.cleanup();
  }
});

test('R828: AppHeader disables Apply App Update with waiting label while isUpdateDeferred is true and re-enables once idle', async () => {
  const harness = createComponentTestHarness({ width: 1280, height: 800 });
  try {
    let applyCalls = 0;
    const { rerender, unmount } = render(
      <AppHeader
        {...makeAppHeaderProps({
          updateAvailable: true,
          isUpdateDeferred: true,
          onApplyUpdate: () => {
            applyCalls += 1;
          },
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const deferredItem = await waitFor(() =>
      screen.getByRole('menuitem', { name: /Update Waiting/i }),
    );
    assert.equal((deferredItem as HTMLButtonElement).disabled, true);
    fireEvent.click(deferredItem);
    assert.equal(applyCalls, 0);

    rerender(
      <AppHeader
        {...makeAppHeaderProps({
          updateAvailable: true,
          isUpdateDeferred: false,
          onApplyUpdate: () => {
            applyCalls += 1;
          },
        })}
      />,
    );

    const readyItem = await waitFor(() =>
      screen.getByRole('menuitem', { name: /Apply App Update/i }),
    );
    assert.equal((readyItem as HTMLButtonElement).disabled, false);
    fireEvent.click(readyItem);
    assert.equal(applyCalls, 1);

    unmount();
  } finally {
    harness.cleanup();
  }
});

test('R888: AppHeader catches usePopoverDialog dynamic import rejection silently without breaking popover menu', async () => {
  const harness = createComponentTestHarness({ width: 1280, height: 800 });
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    injectLazyModuleFault({
      kind: 'module',
      key: 'AppHeader:usePopoverDialog',
      error: new Error('Offline usePopoverDialog chunk failure'),
      times: 1,
    });

    const { unmount } = render(<AppHeader {...makeAppHeaderProps()} />);
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));

    await waitFor(() => {
      assert.ok(screen.getByRole('menu'));
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.deepEqual(unhandled, []);
    unmount();
  } finally {
    process.off('unhandledRejection', onUnhandled);
    resetLazyModuleFaults();
    harness.cleanup();
  }
});

test('R959: injectLazyModuleFault catches AppHeader:DemoModeBanner and AppHeader:DesktopPrivacyDiagnostics in LazyBoundary (h2) and recovers via Reload View', async () => {
  const harness = createComponentTestHarness({ width: 1280, height: 800 });
  const originalConsoleError = console.error;
  console.error = () => {};
  let unmount: (() => void) | null = null;

  try {
    // 1. AppHeader:DemoModeBanner fault + Reload View recovery
    const disposeDemoFault = injectLazyModuleFault({
      kind: 'component',
      key: 'AppHeader:DemoModeBanner',
      error: new Error('Simulated DemoModeBanner chunk failure'),
      times: Infinity,
    });

    const rendered = render(
      <AppHeader
        {...makeAppHeaderProps({
          isDemoMode: true,
          onExitDemoMode: () => {},
        })}
      />,
    );
    unmount = rendered.unmount;

    const demoAlert = await screen.findByRole('alert', undefined, { timeout: 5000 });
    assert.match(
      demoAlert.textContent ?? '',
      /Demo Mode Banner encountered an unexpected data issue/,
    );
    assert.ok(
      demoAlert.querySelector('h2'),
      'Expected headingLevel={2} in LazyBoundary for DemoModeBanner',
    );

    disposeDemoFault();

    const demoReload = await screen.findByRole('button', { name: /Reload View/i });
    await act(async () => {
      fireEvent.click(demoReload);
    });

    await waitFor(
      () => {
        assert.equal(screen.queryByRole('alert'), null);
      },
      { timeout: 5000 },
    );

    // 2. AppHeader:DesktopPrivacyDiagnostics fault + Reload View recovery
    const disposePrivacyFault = injectLazyModuleFault({
      kind: 'component',
      key: 'AppHeader:DesktopPrivacyDiagnostics',
      error: new Error('Simulated DesktopPrivacyDiagnostics chunk failure'),
      times: Infinity,
    });

    const privacyBtn = screen.getByRole('button', { name: PRIVACY_COPY.title });
    fireEvent.click(privacyBtn);

    const privacyAlert = await screen.findByRole('alert', undefined, { timeout: 5000 });
    assert.match(
      privacyAlert.textContent ?? '',
      /Privacy Diagnostics encountered an unexpected data issue/,
    );
    assert.ok(
      privacyAlert.querySelector('h2'),
      'Expected headingLevel={2} in LazyBoundary for DesktopPrivacyDiagnostics',
    );

    disposePrivacyFault();

    const privacyReload = await screen.findByRole('button', { name: /Reload View/i });
    await act(async () => {
      fireEvent.click(privacyReload);
    });

    await waitFor(
      () => {
        assert.equal(screen.queryByRole('alert'), null);
      },
      { timeout: 5000 },
    );
  } finally {
    if (unmount) {
      await act(async () => {
        unmount?.();
      });
    }
    resetLazyModuleFaults();
    console.error = originalConsoleError;
    harness.cleanup();
  }
});
