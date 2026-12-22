/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createRef } from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { AppHeader } from '../components/shell/AppHeader';
import { PwaStatusBanners } from '../components/PwaStatusBanners';

describe('R361/R669: desktop PWA install gate, overflow menu parity, and privacy popover diagnostics', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  function renderHeader(options: {
    hasData?: boolean;
    isDemoMode?: boolean;
    isOnline?: boolean;
    saveDate?: string;
    canPromptInstall?: boolean;
    isInstalled?: boolean;
    updateAvailable?: boolean;
    isCheckingForUpdate?: boolean;
    developerDiagnosticsEnabled?: boolean;
    onPromptInstall?: () => void;
    onApplyUpdate?: () => void;
    onCheckForUpdate?: () => void;
    onOpenShare?: () => void;
    onExportBackup?: () => void;
    onResetMemory?: () => void;
    onToggleDeveloperDiagnostics?: () => void;
  }) {
    const hasData = options.hasData ?? true;
    return render(
      <AppHeader
        clubName={hasData ? 'Arsenal' : 'Awaiting .fm Save'}
        saveDate={options.saveDate ?? (hasData ? '14/03/2027' : '--')}
        activeTab="sync"
        mobileHomeOpen={false}
        hubPanel="analyst"
        squadCount={hasData ? 14 : 0}
        matchCount={hasData ? 8 : 0}
        staffCount={hasData ? 6 : 0}
        hasData={hasData}
        isDemoMode={options.isDemoMode ?? false}
        isOnline={options.isOnline ?? true}
        isMenuOpen={false}
        backgroundSync={null}
        canPromptInstall={options.canPromptInstall}
        isInstalled={options.isInstalled}
        updateAvailable={options.updateAvailable}
        isCheckingForUpdate={options.isCheckingForUpdate}
        developerDiagnosticsEnabled={options.developerDiagnosticsEnabled}
        quickFmInputRef={createRef<HTMLInputElement>()}
        backupInputRef={createRef<HTMLInputElement>()}
        onSelectTab={() => {}}
        onOpenHome={() => {}}
        onOpenMobileSection={() => {}}
        onToggleMenu={() => {}}
        onToggleDeveloperDiagnostics={options.onToggleDeveloperDiagnostics}
        onQuickSync={() => {}}
        onQuickFmPicked={() => {}}
        onImportBackup={() => {}}
        onOpenSearch={() => {}}
        onOpenKnowledgeBase={() => {}}
        onOpenShare={options.onOpenShare ?? (() => {})}
        onExportBackup={options.onExportBackup ?? (() => {})}
        onPromptInstall={options.onPromptInstall}
        onApplyUpdate={options.onApplyUpdate}
        onCheckForUpdate={options.onCheckForUpdate}
        onResetMemory={options.onResetMemory ?? (() => {})}
      />,
    );
  }

  test('AppHeader overflow menu shows Install App menuitem when canPromptInstall is true and not installed, and invokes onPromptInstall on click', () => {
    let installClicks = 0;
    renderHeader({
      canPromptInstall: true,
      isInstalled: false,
      onPromptInstall: () => {
        installClicks += 1;
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));

    const menu = document.getElementById('desktop-header-overflow-menu');
    assert.ok(menu, 'Expected #desktop-header-overflow-menu to open');

    const installItem = screen.getByRole('menuitem', { name: /Install App/i });
    assert.equal(installItem.textContent?.trim(), 'Install App');

    fireEvent.click(installItem);
    assert.equal(installClicks, 1);
    assert.equal(
      document.getElementById('desktop-header-overflow-menu'),
      null,
      'Clicking Install App should close the desktop overflow menu',
    );
  });

  test('AppHeader overflow menu omits Install App when installed or when canPromptInstall is false', () => {
    const { rerender } = renderHeader({
      canPromptInstall: true,
      isInstalled: true,
      onPromptInstall: () => {},
    });

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    assert.equal(screen.queryByRole('menuitem', { name: /Install App/i }), null);

    rerender(
      <AppHeader
        clubName="Arsenal"
        activeTab="sync"
        mobileHomeOpen={false}
        hubPanel="analyst"
        squadCount={14}
        matchCount={8}
        staffCount={6}
        hasData
        isMenuOpen={false}
        backgroundSync={null}
        canPromptInstall={false}
        isInstalled={false}
        quickFmInputRef={createRef<HTMLInputElement>()}
        backupInputRef={createRef<HTMLInputElement>()}
        onSelectTab={() => {}}
        onOpenHome={() => {}}
        onOpenMobileSection={() => {}}
        onToggleMenu={() => {}}
        onQuickSync={() => {}}
        onQuickFmPicked={() => {}}
        onImportBackup={() => {}}
        onOpenSearch={() => {}}
        onOpenKnowledgeBase={() => {}}
        onOpenShare={() => {}}
        onExportBackup={() => {}}
        onPromptInstall={() => {}}
        onResetMemory={() => {}}
      />,
    );
    assert.equal(screen.queryByRole('menuitem', { name: /Install App/i }), null);
  });

  test('PwaStatusBanners hides the floating install card on desktop-shell while keeping desktop top status banners active', () => {
    render(
      <PwaStatusBanners
        isOnline={false}
        clubName="Arsenal"
        saveDate="14/03/2027"
        hasLoadedSave
        showStorageWarning
        onExportBackup={() => {}}
        onDismissStorageWarning={() => {}}
        showCrossTabConflict
        onLoadLatestTabState={() => {}}
        onKeepLocalTabState={() => {}}
        showUpdateBanner
        onApplyUpdate={() => {}}
        onDismissUpdate={() => {}}
        showInstallBanner
        canPromptInstall
        isIosSafari={false}
        onPromptInstall={() => {}}
        onDismissInstall={() => {}}
      />,
    );

    const installRegion = screen.getByRole('region', { name: 'Install FM27 Command Hub' });
    const overlayWrapper = installRegion.parentElement;
    assert.ok(overlayWrapper, 'Expected fixed overlay wrapper around install banner');
    assert.match(overlayWrapper.className, /\bdesktop-shell:hidden\b/);
    assert.match(overlayWrapper.className, /\bfixed\b/);

    // Top banners stay visible on desktop without desktop-shell:hidden
    const conflictBanner = screen.getByTestId('cross-tab-conflict-banner');
    const storageBanner = screen.getByTestId('storage-warning-banner');
    const topWrapper = conflictBanner.parentElement;
    assert.ok(topWrapper);
    assert.doesNotMatch(topWrapper.className, /\bdesktop-shell:hidden\b/);
    assert.ok(storageBanner);
    assert.ok(screen.getByText(/Offline mode/i));
    assert.ok(screen.getByText(/New version ready/i));
  });

  test('R669: empty-state desktop header renders More actions overflow menu with Share, Restore, Check for Updates, and Install App while hiding Backup and Clear Saved Data', () => {
    let shareClicks = 0;
    let checkClicks = 0;
    renderHeader({
      hasData: false,
      canPromptInstall: true,
      isInstalled: false,
      onPromptInstall: () => {},
      onOpenShare: () => {
        shareClicks += 1;
      },
      onCheckForUpdate: () => {
        checkClicks += 1;
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));

    const menu = document.getElementById('desktop-header-overflow-menu');
    assert.ok(menu, 'Expected #desktop-header-overflow-menu to open in empty state');

    assert.ok(screen.getByRole('menuitem', { name: /Share and export/i }));
    assert.ok(screen.getByRole('menuitem', { name: /Restore previous campaign/i }));
    assert.ok(screen.getByRole('menuitem', { name: 'Check for Updates' }));
    assert.ok(screen.getByRole('menuitem', { name: /Install App/i }));
    assert.equal(screen.queryByRole('menuitem', { name: /Backup:/i }), null);
    assert.equal(screen.queryByRole('menuitem', { name: /Clear Saved Data/i }), null);

    fireEvent.click(screen.getByRole('menuitem', { name: /Share and export/i }));
    assert.equal(shareClicks, 1);
    assert.equal(document.getElementById('desktop-header-overflow-menu'), null);

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Check for Updates' }));
    assert.equal(checkClicks, 1);
  });

  test('R669: loaded desktop overflow menu gates Backup and Clear Saved Data on !isDemoMode and switches Check for Updates to Apply App Update when updateAvailable is true', () => {
    let applyClicks = 0;
    const { rerender } = renderHeader({
      hasData: true,
      isDemoMode: false,
      updateAvailable: false,
      isCheckingForUpdate: true,
      onCheckForUpdate: () => {},
      onApplyUpdate: () => {
        applyClicks += 1;
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    assert.ok(screen.getByRole('menuitem', { name: /Backup:/i }));
    assert.ok(screen.getByRole('menuitem', { name: 'Clear Saved Data' }));

    const checkingItem = screen.getByRole('menuitem', {
      name: 'Checking for app updates…',
    }) as HTMLButtonElement;
    assert.equal(checkingItem.disabled, true);
    assert.equal(checkingItem.textContent?.trim(), 'Checking…');

    rerender(
      <AppHeader
        clubName="Arsenal"
        saveDate="14/03/2027"
        activeTab="sync"
        mobileHomeOpen={false}
        hubPanel="analyst"
        squadCount={14}
        matchCount={8}
        staffCount={6}
        hasData
        isDemoMode
        isMenuOpen={false}
        backgroundSync={null}
        updateAvailable
        onApplyUpdate={() => {
          applyClicks += 1;
        }}
        onCheckForUpdate={() => {}}
        quickFmInputRef={createRef<HTMLInputElement>()}
        backupInputRef={createRef<HTMLInputElement>()}
        onSelectTab={() => {}}
        onOpenHome={() => {}}
        onOpenMobileSection={() => {}}
        onToggleMenu={() => {}}
        onQuickSync={() => {}}
        onQuickFmPicked={() => {}}
        onImportBackup={() => {}}
        onOpenSearch={() => {}}
        onOpenKnowledgeBase={() => {}}
        onOpenShare={() => {}}
        onExportBackup={() => {}}
        onResetMemory={() => {}}
      />,
    );

    assert.equal(screen.queryByRole('menuitem', { name: /Backup:/i }), null);
    assert.equal(screen.queryByRole('menuitem', { name: /Clear Saved Data/i }), null);

    const applyItem = screen.getByRole('menuitem', { name: /Apply App Update/i });
    fireEvent.click(applyItem);
    assert.equal(applyClicks, 1);
    assert.equal(document.getElementById('desktop-header-overflow-menu'), null);
  });

  test('R669: desktop Privacy popover displays local storage diagnostics, Demo Mode placeholders, and toggles Developer diagnostics switch', async () => {
    let devToggleCalls = 0;
    const { rerender } = renderHeader({
      hasData: true,
      isDemoMode: false,
      developerDiagnosticsEnabled: false,
      onToggleDeveloperDiagnostics: () => {
        devToggleCalls += 1;
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Privacy & usage signals' }));

    const popover = document.getElementById('desktop-privacy-popover');
    assert.ok(popover, 'Expected #desktop-privacy-popover to open');
    assert.equal(
      popover.parentElement,
      document.body,
      'Expected #desktop-privacy-popover to render via React portal directly in document.body',
    );
    assert.match(popover.className, /\bfixed\b/);
    assert.match(popover.className, /(?:^|\s)z-\[80\](?:\s|$)/);
    assert.match(popover.className, /\bmax-w-2xl\b/);
    assert.match(popover.className, /\boverflow-y-auto\b/);

    await waitFor(() => {
      assert.ok(screen.getByText('Cached Saves'));
      assert.ok(screen.getByText('Save Journey'));
      assert.ok(screen.getByText('Storage Protection'));
      assert.ok(screen.getByText(/0 cached \.fm saves/i));
      assert.ok(screen.getByText(/0 journey snapshots/i));
      assert.ok(screen.getByText(/14 players · 8 matches · 6 staff stored locally/i));
    });

    const devSwitch = screen.getByRole('switch', { name: 'Developer diagnostics' });
    assert.equal(devSwitch.getAttribute('aria-checked'), 'false');
    fireEvent.click(devSwitch);
    assert.equal(devToggleCalls, 1);

    rerender(
      <AppHeader
        clubName="Demo Club"
        saveDate="14/03/2027"
        activeTab="sync"
        mobileHomeOpen={false}
        hubPanel="analyst"
        squadCount={14}
        matchCount={8}
        staffCount={6}
        hasData
        isDemoMode
        isMenuOpen={false}
        backgroundSync={null}
        developerDiagnosticsEnabled
        onToggleDeveloperDiagnostics={() => {
          devToggleCalls += 1;
        }}
        quickFmInputRef={createRef<HTMLInputElement>()}
        backupInputRef={createRef<HTMLInputElement>()}
        onSelectTab={() => {}}
        onOpenHome={() => {}}
        onOpenMobileSection={() => {}}
        onToggleMenu={() => {}}
        onQuickSync={() => {}}
        onQuickFmPicked={() => {}}
        onImportBackup={() => {}}
        onOpenSearch={() => {}}
        onOpenKnowledgeBase={() => {}}
        onOpenShare={() => {}}
        onExportBackup={() => {}}
        onResetMemory={() => {}}
      />,
    );

    await waitFor(() => {
      const demoSavesEl = screen.getByText(/Demo Mode — real saves untouched/i);
      assert.equal(demoSavesEl.getAttribute('title'), 'Demo Mode — real saves untouched');
      assert.doesNotMatch(demoSavesEl.className, /\btruncate\b/);
      const demoSnapshotsEl = screen.getByText(/0 demo snapshots/i);
      assert.equal(demoSnapshotsEl.getAttribute('title'), '0 demo snapshots');
      assert.doesNotMatch(demoSnapshotsEl.className, /\btruncate\b/);
      assert.ok(screen.getByText('Temporary session'));
    });
    assert.equal(
      screen.getByRole('switch', { name: 'Developer diagnostics' }).getAttribute('aria-checked'),
      'true',
    );
  });
});
