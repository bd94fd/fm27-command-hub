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
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { AppHeader } from '../components/shell/AppHeader';
import { PwaStatusBanners } from '../components/PwaStatusBanners';

describe('R361: gate floating PWA install banner to mobile viewports and expose desktop overflow install', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  function renderHeader(options: {
    canPromptInstall?: boolean;
    isInstalled?: boolean;
    onPromptInstall?: () => void;
  }) {
    return render(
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
        confirmResetPending={false}
        canPromptInstall={options.canPromptInstall}
        isInstalled={options.isInstalled}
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
        onPromptInstall={options.onPromptInstall}
        onResetMemory={() => {}}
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
        confirmResetPending={false}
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
});
