/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
} from '../../test/domTestHarness';
import { PRIVACY_COPY } from '../../utils/privacyCopy';
import { AppHeader } from './AppHeader';
import DesktopPrivacyDiagnostics, {
  type DesktopPrivacyDiagnosticsProps,
} from './DesktopPrivacyDiagnostics';

type AppHeaderProps = React.ComponentProps<typeof AppHeader>;

function makeDiagnosticsProps(
  overrides: Partial<DesktopPrivacyDiagnosticsProps> = {},
): DesktopPrivacyDiagnosticsProps {
  return {
    hasData: true,
    clubName: 'Arsenal FC',
    saveDate: '14 Mar 2027',
    squadCount: 25,
    matchCount: 30,
    staffCount: 12,
    isOnline: true,
    isRestoredFromMemory: false,
    isDemoMode: false,
    developerDiagnosticsEnabled: false,
    ...overrides,
  };
}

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

function withNavigatorStorageMock(
  storageMock: {
    estimate?: () => Promise<{ usage?: number; quota?: number }>;
    persisted?: () => Promise<boolean>;
  },
  fn: () => Promise<void> | void,
) {
  const original = Object.getOwnPropertyDescriptor(globalThis.navigator, 'storage');
  Object.defineProperty(globalThis.navigator, 'storage', {
    configurable: true,
    value: storageMock,
  });
  const restore = () => {
    if (original) {
      Object.defineProperty(globalThis.navigator, 'storage', original);
    } else {
      delete (globalThis.navigator as unknown as Record<string, unknown>).storage;
    }
  };
  return Promise.resolve().then(fn).finally(restore);
}

function withNavigatorPrivacySignal(
  signals: { doNotTrack?: string | null; globalPrivacyControl?: boolean | undefined },
  fn: () => Promise<void> | void,
) {
  const origDnt = Object.getOwnPropertyDescriptor(globalThis.navigator, 'doNotTrack');
  const origGpc = Object.getOwnPropertyDescriptor(globalThis.navigator, 'globalPrivacyControl');
  if ('doNotTrack' in signals) {
    Object.defineProperty(globalThis.navigator, 'doNotTrack', {
      configurable: true,
      value: signals.doNotTrack,
    });
  }
  if ('globalPrivacyControl' in signals) {
    Object.defineProperty(globalThis.navigator, 'globalPrivacyControl', {
      configurable: true,
      value: signals.globalPrivacyControl,
    });
  }
  const restore = () => {
    if (origDnt) {
      Object.defineProperty(globalThis.navigator, 'doNotTrack', origDnt);
    } else {
      delete (globalThis.navigator as unknown as Record<string, unknown>).doNotTrack;
    }
    if (origGpc) {
      Object.defineProperty(globalThis.navigator, 'globalPrivacyControl', origGpc);
    } else {
      delete (globalThis.navigator as unknown as Record<string, unknown>).globalPrivacyControl;
    }
  };
  return Promise.resolve().then(fn).finally(restore);
}

test('R724: DesktopPrivacyDiagnostics loads local cache diagnostics, renders persisted highlight and offline copy, and cancels cleanly on unmount', async () => {
  const harness = createComponentTestHarness();
  try {
    let resolvePersisted: ((value: boolean) => void) | null = null;
    await withNavigatorStorageMock(
      {
        estimate: async () => ({ usage: 4 * 1024 * 1024, quota: 256 * 1024 * 1024 }),
        persisted: () =>
          new Promise<boolean>((resolve) => {
            resolvePersisted = resolve;
          }),
      },
      async () => {
        const { unmount } = render(
          React.createElement(DesktopPrivacyDiagnostics, makeDiagnosticsProps({ isOnline: false })),
        );

        // Shows loading placeholders while diagnostics promise is in flight
        assert.ok(screen.getAllByText('Checking…').length >= 4);

        resolvePersisted?.(true);

        const protection = await waitFor(() => screen.getByText('Protected from browser cleanup'));
        assert.match(protection.className, /text-emerald-700/);
        assert.ok(screen.getByText(/4\.0 MB/));
        assert.ok(screen.getByText(/You are offline/i));
        assert.ok(screen.getByText(/25 players · 30 matches · 12 staff stored locally/));

        unmount();
      },
    );

    // Unmounting before async diagnostics resolve must not throw or leak
    let resolveLate: ((value: boolean) => void) | null = null;
    await withNavigatorStorageMock(
      {
        estimate: async () => ({ usage: 1024, quota: 1024 * 1024 }),
        persisted: () =>
          new Promise<boolean>((resolve) => {
            resolveLate = resolve;
          }),
      },
      async () => {
        const { unmount } = render(
          React.createElement(DesktopPrivacyDiagnostics, makeDiagnosticsProps()),
        );
        unmount();
        resolveLate?.(false);
        await new Promise((resolve) => setTimeout(resolve, 10));
      },
    );
  } finally {
    harness.cleanup();
  }
});

test('R724: DesktopPrivacyDiagnostics resets state in Demo Mode and guards Clear Saved Data states', async () => {
  const harness = createComponentTestHarness();
  try {
    let resetClicks = 0;
    await withNavigatorStorageMock(
      {
        estimate: async () => ({ usage: 2 * 1024 * 1024, quota: 100 * 1024 * 1024 }),
        persisted: async () => false,
      },
      async () => {
        const { rerender } = render(
          React.createElement(
            DesktopPrivacyDiagnostics,
            makeDiagnosticsProps({
              onResetMemory: () => {
                resetClicks += 1;
              },
            }),
          ),
        );

        await waitFor(() => screen.getByText('Standard browser storage'));

        // Clear Saved Data button renders and triggers callback in normal mode
        const clearBtn = screen.getByRole('button', { name: 'Clear Saved Data' });
        assert.equal((clearBtn as HTMLButtonElement).disabled, false);
        fireEvent.click(clearBtn);
        assert.equal(resetClicks, 1);

        // Clearing state disables button and sets aria-busy
        rerender(
          React.createElement(
            DesktopPrivacyDiagnostics,
            makeDiagnosticsProps({
              isClearingMemory: true,
              onResetMemory: () => {
                resetClicks += 1;
              },
            }),
          ),
        );
        const clearingBtn = screen.getByRole('button', { name: 'Clearing saved data…' });
        assert.equal((clearingBtn as HTMLButtonElement).disabled, true);
        assert.equal(clearingBtn.getAttribute('aria-busy'), 'true');
        assert.ok(screen.getByText('Clearing…'));

        // Transitioning into Demo Mode resets diagnostics to temporary placeholders and hides Clear Saved Data
        rerender(
          React.createElement(
            DesktopPrivacyDiagnostics,
            makeDiagnosticsProps({
              isDemoMode: true,
              isClearingMemory: false,
              onResetMemory: () => {
                resetClicks += 1;
              },
            }),
          ),
        );
        assert.ok(screen.getByText('Demo Mode · Temporary session'));
        assert.ok(screen.getByText('Demo Mode — real saves untouched'));
        assert.ok(screen.getByText('0 demo snapshots'));
        assert.ok(screen.getByText('Temporary session'));
        assert.equal(screen.queryByRole('button', { name: 'Clear Saved Data' }), null);
      },
    );
  } finally {
    harness.cleanup();
  }
});

test('R724: DesktopPrivacyDiagnostics conditionally renders Developer diagnostics switch and fires toggle callback', async () => {
  const harness = createComponentTestHarness();
  try {
    let toggleClicks = 0;

    // Without callback, Developer diagnostics switch is omitted
    const { rerender } = render(
      React.createElement(
        DesktopPrivacyDiagnostics,
        makeDiagnosticsProps({
          isDemoMode: true,
          onToggleDeveloperDiagnostics: undefined,
        }),
      ),
    );
    assert.equal(screen.queryByRole('switch', { name: 'Developer diagnostics' }), null);

    // With callback (off -> on), switch renders and invokes callback
    rerender(
      React.createElement(
        DesktopPrivacyDiagnostics,
        makeDiagnosticsProps({
          isDemoMode: true,
          developerDiagnosticsEnabled: false,
          onToggleDeveloperDiagnostics: () => {
            toggleClicks += 1;
          },
        }),
      ),
    );
    const devSwitch = screen.getByRole('switch', { name: 'Developer diagnostics' });
    assert.equal(devSwitch.getAttribute('aria-checked'), 'false');
    assert.equal(devSwitch.getAttribute('aria-describedby'), 'desktop-developer-diagnostics-note');
    fireEvent.click(devSwitch);
    assert.equal(toggleClicks, 1);

    rerender(
      React.createElement(
        DesktopPrivacyDiagnostics,
        makeDiagnosticsProps({
          isDemoMode: true,
          developerDiagnosticsEnabled: true,
          onToggleDeveloperDiagnostics: () => {
            toggleClicks += 1;
          },
        }),
      ),
    );
    assert.equal(
      screen.getByRole('switch', { name: 'Developer diagnostics' }).getAttribute('aria-checked'),
      'true',
    );
  } finally {
    harness.cleanup();
  }
});

test('R724: desktop Privacy popover handles browserPrivacyOptOut disabled switch, Usage Signals toggle, and Developer diagnostics switch', async () => {
  const harness = createComponentTestHarness();
  try {
    let usageClicks = 0;
    let devClicks = 0;

    // 1. Browser privacy opt-out active (DNT = '1') disables Usage Signals switch and renders status note
    await withNavigatorPrivacySignal({ doNotTrack: '1', globalPrivacyControl: false }, async () => {
      const { unmount } = render(
        React.createElement(
          AppHeader,
          makeAppHeaderProps({
            usageSignalsEnabled: true,
            onToggleUsageSignals: () => {
              usageClicks += 1;
            },
            onToggleDeveloperDiagnostics: () => {
              devClicks += 1;
            },
          }),
        ),
      );

      fireEvent.click(screen.getByRole('button', { name: PRIVACY_COPY.title }));
      const popover = await waitFor(() => screen.getByRole('dialog', { name: PRIVACY_COPY.title }));
      assert.equal(popover.id, 'desktop-privacy-popover');

      const usageSwitch = screen.getByRole('switch', { name: PRIVACY_COPY.usageSignalsLabel });
      assert.equal((usageSwitch as HTMLButtonElement).disabled, true);
      assert.equal(usageSwitch.getAttribute('aria-checked'), 'false');
      fireEvent.click(usageSwitch);
      assert.equal(usageClicks, 0);

      const statusNote = popover.querySelector('[role="status"]');
      assert.ok(statusNote);
      assert.equal(statusNote.textContent, PRIVACY_COPY.browserOptOutActiveNote);

      const devSwitch = await waitFor(() =>
        screen.getByRole('switch', { name: 'Developer diagnostics' }),
      );
      fireEvent.click(devSwitch);
      assert.equal(devClicks, 1);

      unmount();
    });

    // 2. Without browser opt-out, Usage Signals switch is interactive and fires callback
    await withNavigatorPrivacySignal({ doNotTrack: '0', globalPrivacyControl: false }, async () => {
      const { unmount } = render(
        React.createElement(
          AppHeader,
          makeAppHeaderProps({
            usageSignalsEnabled: true,
            onToggleUsageSignals: () => {
              usageClicks += 1;
            },
            onToggleDeveloperDiagnostics: () => {
              devClicks += 1;
            },
          }),
        ),
      );

      fireEvent.click(screen.getByRole('button', { name: PRIVACY_COPY.title }));
      await waitFor(() => screen.getByRole('dialog', { name: PRIVACY_COPY.title }));

      const usageSwitch = screen.getByRole('switch', { name: PRIVACY_COPY.usageSignalsLabel });
      assert.equal((usageSwitch as HTMLButtonElement).disabled, false);
      assert.equal(usageSwitch.getAttribute('aria-checked'), 'true');
      fireEvent.click(usageSwitch);
      assert.equal(usageClicks, 1);
      assert.ok(screen.getByText(PRIVACY_COPY.browserOptOutPassiveNote));

      unmount();
    });
  } finally {
    harness.cleanup();
  }
});
