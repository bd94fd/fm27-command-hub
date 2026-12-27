/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { createComponentTestHarness, fireEvent, render, screen } from '../../test/domTestHarness';
import {
  SaveLibraryDrawer,
  formatSaveFileSize,
  formatSaveLibraryOpenedAt,
} from './SaveLibraryDrawer';
import { AppHeader } from './AppHeader';
import type { SaveLibraryEntry } from '../../services/saveCache';

const SAMPLE_ENTRIES: SaveLibraryEntry[] = [
  {
    id: 'key-arsenal',
    cacheKey: 'key-arsenal',
    clubName: 'Arsenal FC',
    divisionName: 'Premier League',
    inGameDate: '14 Mar 2027',
    saveFileName: 'arsenal_s2_march.fm',
    fileSizeBytes: 88_400_000,
    syncMode: 'full',
    lastOpenedAt: '2027-03-14T11:45:00.000Z',
    cachedAt: '2027-03-14T11:00:00.000Z',
  },
  {
    id: 'key-wrexham',
    cacheKey: 'key-wrexham',
    clubName: 'Wrexham AFC',
    divisionName: 'Championship',
    inGameDate: '02 Nov 2026',
    saveFileName: 'wrexham_rtg.fm',
    fileSizeBytes: 64_200_000,
    syncMode: 'fast',
    lastOpenedAt: '2027-03-12T10:00:00.000Z',
    cachedAt: '2027-03-12T09:00:00.000Z',
  },
  {
    id: 'key-como',
    cacheKey: 'key-como',
    clubName: 'Como 1907',
    divisionName: 'Serie A',
    inGameDate: '18 Oct 2026',
    saveFileName: 'como_serie_a.fm',
    fileSizeBytes: 71_000_000,
    syncMode: 'full',
    lastOpenedAt: '2027-03-01T10:00:00.000Z',
    cachedAt: '2027-03-01T09:00:00.000Z',
  },
];

test('R604: SaveLibraryDrawer formatting helpers', () => {
  assert.equal(formatSaveFileSize(0), 'Size unavailable');
  assert.equal(formatSaveFileSize(512), '512 B');
  assert.equal(formatSaveFileSize(2048), '2 KB');
  assert.equal(formatSaveFileSize(88_400_000), '84.3 MB');

  const now = Date.parse('2027-03-14T12:00:00.000Z');
  assert.equal(formatSaveLibraryOpenedAt('invalid', now), 'Opened recently');
  assert.equal(formatSaveLibraryOpenedAt('2027-03-14T11:59:40.000Z', now), 'Opened just now');
  assert.equal(formatSaveLibraryOpenedAt('2027-03-14T11:45:00.000Z', now), 'Opened 15m ago');
  assert.equal(formatSaveLibraryOpenedAt('2027-03-14T09:00:00.000Z', now), 'Opened 3h ago');
  assert.equal(formatSaveLibraryOpenedAt('2027-03-10T12:00:00.000Z', now), 'Opened 4d ago');
});

test('R604: SaveLibraryDrawer renders careers, switches saves, enforces two-step inline Remove, and triggers import', () => {
  const harness = createComponentTestHarness();
  try {
    const opened: SaveLibraryEntry[] = [];
    const deleted: SaveLibraryEntry[] = [];
    let importClicks = 0;
    let closeClicks = 0;

    render(
      React.createElement(SaveLibraryDrawer, {
        isOpen: true,
        entries: SAMPLE_ENTRIES,
        activeSaveKey: 'key-arsenal',
        onClose: () => {
          closeClicks += 1;
        },
        onOpenSave: (entry) => {
          opened.push(entry);
        },
        onDeleteSave: (entry) => {
          deleted.push(entry);
        },
        onImportNewSave: () => {
          importClicks += 1;
        },
      }),
    );

    const dialog = screen.getByRole('dialog', { name: /Save Library/i });
    assert.ok(dialog);
    assert.ok(screen.getByText(/3 of 5 cached careers/i));
    assert.ok(screen.getByText('Arsenal FC'));
    assert.ok(screen.getByText('Wrexham AFC'));
    assert.ok(screen.getByText('Como 1907'));
    assert.ok(screen.getByText('Active'));
    assert.ok(screen.getByText('Fast Sync'));
    // Zero raw CA/PA labels anywhere in drawer
    assert.equal(
      /\b(CA|PA|Current Ability|Potential Ability)\b/.test(dialog.textContent ?? ''),
      false,
    );

    // Clicking Open on Wrexham triggers onOpenSave
    const openWrexham = screen.getByRole('button', { name: /Open.*Wrexham AFC/i });
    fireEvent.click(openWrexham);
    assert.equal(opened.length, 1);
    assert.equal(opened[0].cacheKey, 'key-wrexham');

    // Two-step inline Remove: first click arms Cancel + Confirm Remove? without deleting
    const removeComo = screen.getByRole('button', { name: /Remove.*Como 1907/i });
    fireEvent.click(removeComo);
    assert.equal(deleted.length, 0);
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    const confirmBtn = screen.getByRole('button', { name: /Confirm Remove\?/i });
    assert.ok(cancelBtn);
    assert.ok(confirmBtn);

    // Cancel disarms without deleting
    fireEvent.click(cancelBtn);
    assert.equal(deleted.length, 0);
    assert.equal(screen.queryByRole('button', { name: /Confirm Remove\?/i }), null);

    // Re-arm and confirm deletes Como 1907
    fireEvent.click(screen.getByRole('button', { name: /Remove.*Como 1907/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Remove\?/i }));
    assert.equal(deleted.length, 1);
    assert.equal(deleted[0].cacheKey, 'key-como');

    // Import New .fm Save closes the drawer and triggers callback
    fireEvent.click(screen.getByRole('button', { name: /Import New \.fm Save/i }));
    assert.equal(importClicks, 1);
    assert.equal(closeClicks, 1);

    // Close button triggers onClose
    fireEvent.click(screen.getByRole('button', { name: /Close Save Library/i }));
    assert.equal(closeClicks, 2);
  } finally {
    harness.cleanup();
  }
});

test('R604: SaveLibraryDrawer enforces Demo Mode read-only isolation and empty state', () => {
  const harness = createComponentTestHarness();
  try {
    const opened: SaveLibraryEntry[] = [];
    const deleted: SaveLibraryEntry[] = [];
    let exitDemoClicks = 0;

    const { rerender } = render(
      React.createElement(SaveLibraryDrawer, {
        isOpen: true,
        entries: SAMPLE_ENTRIES.slice(0, 1),
        activeSaveKey: null,
        isDemoMode: true,
        onClose: () => {},
        onOpenSave: (entry) => opened.push(entry),
        onDeleteSave: (entry) => deleted.push(entry),
        onImportNewSave: () => {},
        onExitDemoMode: () => {
          exitDemoClicks += 1;
        },
      }),
    );

    assert.ok(screen.getByText(/Demo Mode is active/i));
    const openBtn = screen.getByRole('button', { name: /Open.*Arsenal FC/i }) as HTMLButtonElement;
    const removeBtn = screen.getByRole('button', {
      name: /Remove.*Arsenal FC/i,
    }) as HTMLButtonElement;
    assert.equal(openBtn.disabled, true);
    assert.equal(removeBtn.disabled, true);

    fireEvent.click(screen.getByRole('button', { name: /Exit Demo Mode/i }));
    assert.equal(exitDemoClicks, 1);
    assert.equal(opened.length, 0);
    assert.equal(deleted.length, 0);

    // Empty state
    rerender(
      React.createElement(SaveLibraryDrawer, {
        isOpen: true,
        entries: [],
        activeSaveKey: null,
        isDemoMode: false,
        onClose: () => {},
        onOpenSave: () => {},
        onDeleteSave: () => {},
        onImportNewSave: () => {},
      }),
    );
    assert.ok(screen.getByText(/No cached careers yet/i));
  } finally {
    harness.cleanup();
  }
});

test('R604: AppHeader renders accessible career switcher button that opens Save Library', () => {
  const harness = createComponentTestHarness();
  try {
    let openedLibrary = 0;
    const quickFmInputRef = React.createRef<HTMLInputElement>();
    const backupInputRef = React.createRef<HTMLInputElement>();
    const headerRef = React.createRef<HTMLElement>();

    render(
      React.createElement(AppHeader, {
        clubName: 'Arsenal FC',
        activeTab: 'sync',
        mobileHomeOpen: false,
        hubPanel: 'analyst',
        squadCount: 25,
        matchCount: 12,
        staffCount: 14,
        hasData: true,
        isDemoMode: false,
        isMenuOpen: false,
        isSaveLibraryOpen: false,
        usageSignalsEnabled: false,
        canPromptInstall: false,
        isInstalled: false,
        headerHidden: false,
        headerRef,
        backgroundSync: null,
        quickFmInputRef,
        backupInputRef,
        onSelectTab: () => {},
        onOpenHome: () => {},
        onOpenMobileSection: () => {},
        onOpenSaveLibrary: () => {
          openedLibrary += 1;
        },
        onToggleMenu: () => {},
        onToggleUsageSignals: () => {},
        onQuickSync: () => {},
        onQuickFmPicked: () => {},
        onImportBackup: () => {},
        onOpenSearch: () => {},
        onOpenKnowledgeBase: () => {},
        onOpenShare: () => {},
        onExportBackup: () => {},
        onPromptInstall: () => {},
        onResetMemory: () => {},
        onRevealHeader: () => {},
      }),
    );

    const switcherBtn = screen.getByRole('button', { name: /Arsenal FC.*open Save Library/i });
    assert.equal(switcherBtn.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(switcherBtn.getAttribute('aria-expanded'), 'false');
    fireEvent.click(switcherBtn);
    assert.equal(openedLibrary, 1);
  } finally {
    harness.cleanup();
  }
});

test('R651: SaveLibraryDrawer hands focus cleanly across Remove, Cancel, Escape, and Confirm Remove without jumping to Close Save Library', async () => {
  const harness = createComponentTestHarness();
  try {
    function StatefulSaveLibrary() {
      const [entries, setEntries] = React.useState<SaveLibraryEntry[]>(SAMPLE_ENTRIES);
      return React.createElement(SaveLibraryDrawer, {
        isOpen: true,
        entries,
        activeSaveKey: 'key-arsenal',
        onClose: () => {},
        onOpenSave: () => {},
        onDeleteSave: (entry) => {
          setEntries((prev) => prev.filter((item) => item.cacheKey !== entry.cacheKey));
        },
        onImportNewSave: () => {},
      });
    }

    render(React.createElement(StatefulSaveLibrary));

    const closeBtn = screen.getByRole('button', { name: /Close Save Library/i });

    // 1. Arming Remove moves focus to inline Cancel (and survives useModalDialog focusout timer)
    const removeWrexham = screen.getByRole('button', { name: /Remove Wrexham AFC/i });
    removeWrexham.focus();
    fireEvent.click(removeWrexham);
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    assert.equal(document.activeElement, cancelBtn);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(document.activeElement, cancelBtn);
    assert.notEqual(document.activeElement, closeBtn);

    // 2. Clicking Cancel returns focus to that card's Remove button
    fireEvent.click(cancelBtn);
    assert.equal(
      document.activeElement,
      screen.getByRole('button', { name: /Remove Wrexham AFC/i }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.notEqual(document.activeElement, closeBtn);

    // 3. Pressing Escape while armed returns focus to that card's Remove button without closing drawer
    fireEvent.click(screen.getByRole('button', { name: /Remove Wrexham AFC/i }));
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(
      document.activeElement,
      screen.getByRole('button', { name: /Remove Wrexham AFC/i }),
    );

    // 4. Confirming removal of middle card (Wrexham) moves focus to next surviving card (Como)
    fireEvent.click(screen.getByRole('button', { name: /Remove Wrexham AFC/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Remove\?/i }));
    assert.equal(document.activeElement, screen.getByRole('button', { name: /Open Como 1907/i }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(document.activeElement, screen.getByRole('button', { name: /Open Como 1907/i }));

    // 5. Confirming removal of last card (Como) moves focus to previous surviving active card (Arsenal Remove)
    fireEvent.click(screen.getByRole('button', { name: /Remove Como 1907/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Remove\?/i }));
    assert.equal(
      document.activeElement,
      screen.getByRole('button', { name: /Remove Arsenal FC/i }),
    );

    // 6. Confirming removal of final remaining card moves focus to "Import New .fm Save"
    fireEvent.click(screen.getByRole('button', { name: /Remove Arsenal FC/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Remove\?/i }));
    assert.equal(
      document.activeElement,
      screen.getByRole('button', { name: /Import New \.fm Save/i }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(
      document.activeElement,
      screen.getByRole('button', { name: /Import New \.fm Save/i }),
    );
  } finally {
    harness.cleanup();
  }
});

test('R678: SaveLibraryDrawer places Demo Mode notice in scrollable body, unclips chrome, and compacts short viewports', () => {
  const harness = createComponentTestHarness();
  try {
    const { rerender } = render(
      React.createElement(SaveLibraryDrawer, {
        isOpen: true,
        entries: SAMPLE_ENTRIES,
        activeSaveKey: null,
        isDemoMode: true,
        onClose: () => {},
        onOpenSave: () => {},
        onDeleteSave: () => {},
        onImportNewSave: () => {},
        onExitDemoMode: () => {},
      }),
    );

    const aside = document.getElementById('save-library-drawer');
    assert.ok(aside, 'Expected #save-library-drawer aside element');
    const asideTokens = aside.className.split(/\s+/);
    assert.ok(asideTokens.includes('max-h-[92dvh]'));
    assert.ok(asideTokens.includes('short-viewport:max-h-full'));
    assert.ok(asideTokens.includes('overflow-y-auto'));
    assert.ok(asideTokens.includes('overscroll-contain'));
    assert.equal(asideTokens.includes('overflow-hidden'), false);

    const scrollBody = aside.querySelector(
      '[data-scrollable-sheet-body="true"]',
    ) as HTMLElement | null;
    assert.ok(scrollBody, 'Expected data-scrollable-sheet-body container');
    const scrollBodyTokens = scrollBody.className.split(/\s+/);
    assert.ok(scrollBodyTokens.includes('min-h-[11rem]'));
    assert.ok(scrollBodyTokens.includes('overflow-y-auto'));

    const demoNotice = screen.getByTestId('save-library-demo-notice');
    assert.equal(
      scrollBody.contains(demoNotice),
      true,
      'Demo Mode notice must render inside the scrollable body',
    );
    const noticeTokens = demoNotice.className.split(/\s+/);
    assert.equal(noticeTokens.includes('shrink-0'), false);
    assert.equal(noticeTokens.includes('mx-5'), false);

    // Grab handle hides on short viewports; header and footer compact padding on short viewports
    assert.ok(
      aside.querySelector('.short-viewport\\:hidden'),
      'Expected short-viewport:hidden on mobile grab handle',
    );
    const compactShortBars = aside.querySelectorAll('.short-viewport\\:py-2');
    assert.equal(compactShortBars.length, 2, 'Expected short-viewport:py-2 on header and footer');

    // Empty Demo Mode keeps both notice and empty-state card inside the scroll body
    rerender(
      React.createElement(SaveLibraryDrawer, {
        isOpen: true,
        entries: [],
        activeSaveKey: null,
        isDemoMode: true,
        onClose: () => {},
        onOpenSave: () => {},
        onDeleteSave: () => {},
        onImportNewSave: () => {},
        onExitDemoMode: () => {},
      }),
    );
    const emptyNotice = screen.getByTestId('save-library-demo-notice');
    const emptyHeading = screen.getByText(/No cached careers yet/i);
    assert.equal(scrollBody.contains(emptyNotice), true);
    assert.equal(scrollBody.contains(emptyHeading), true);
  } finally {
    harness.cleanup();
  }
});

test('R681: SaveLibraryDrawer shows clear status badges and inline removal-impact guidance', () => {
  const src = readFileSync(new URL('./SaveLibraryDrawer.tsx', import.meta.url), 'utf8');
  assert.match(src, /Paused \(Demo\)/);
  assert.match(src, />Cached</);
  assert.match(
    src,
    /Removing this active career deletes its cached copy and switches to your next most recent saved career\./,
  );
  assert.match(
    src,
    /Removing your only cached career deletes it from this browser and resets the workspace to Awaiting \.fm Save\./,
  );
  assert.match(
    src,
    /Removes this cached career from this browser only\. Your active career stays untouched\./,
  );
});

test('R795: SaveLibraryDrawer renders accessible error alert with Retry instead of empty state on loadError, and preserves entries on refresh error', () => {
  const harness = createComponentTestHarness();
  try {
    let retryClicks = 0;
    const { rerender } = render(
      React.createElement(SaveLibraryDrawer, {
        isOpen: true,
        entries: [],
        activeSaveKey: null,
        loading: false,
        loadError:
          'Could not load your Save Library right now. Check your connection and try again.',
        onClose: () => {},
        onRetry: () => {
          retryClicks += 1;
        },
        onOpenSave: () => {},
        onDeleteSave: () => {},
        onImportNewSave: () => {},
      }),
    );

    const alert = screen.getByRole('alert');
    assert.ok(alert);
    assert.ok(screen.getByText(/Could not load Save Library/i));
    assert.equal(screen.queryByText(/No cached careers yet/i), null);

    const retryBtn = screen.getByRole('button', { name: /Retry/i });
    fireEvent.click(retryBtn);
    assert.equal(retryClicks, 1);

    // If entries are already loaded and a background refresh fails, keep entries visible
    rerender(
      React.createElement(SaveLibraryDrawer, {
        isOpen: true,
        entries: SAMPLE_ENTRIES,
        activeSaveKey: 'key-arsenal',
        loading: false,
        loadError: 'Could not load your Save Library from local browser storage.',
        onClose: () => {},
        onRetry: () => {
          retryClicks += 1;
        },
        onOpenSave: () => {},
        onDeleteSave: () => {},
        onImportNewSave: () => {},
      }),
    );

    assert.equal(screen.queryByTestId('save-library-load-error'), null);
    assert.ok(screen.getByText('Arsenal FC'));
    assert.ok(screen.getByText('Wrexham AFC'));
  } finally {
    harness.cleanup();
  }
});

test('R877: SaveLibraryDrawer formats older opened dates as YYYY-MM-DD and keeps Import New .fm Save as the sole solid emerald CTA', () => {
  const nowMs = Date.parse('2027-05-01T12:00:00.000Z');
  assert.equal(formatSaveLibraryOpenedAt('2027-04-28T12:00:00.000Z', nowMs), 'Opened 3d ago');
  assert.equal(formatSaveLibraryOpenedAt('2026-12-27T12:00:00.000Z', nowMs), 'Opened 2026-12-27');

  const harness = createComponentTestHarness({ width: 1280, height: 800 });
  try {
    const { container, rerender } = render(
      React.createElement(SaveLibraryDrawer, {
        isOpen: true,
        entries: SAMPLE_ENTRIES,
        activeSaveKey: 'key-arsenal',
        onClose: () => {},
        onOpenSave: () => {},
        onDeleteSave: () => {},
        onImportNewSave: () => {},
      }),
    );

    const solidPrimaryBtns = Array.from(container.querySelectorAll('button')).filter((btn) =>
      /(?:^|\s)bg-emerald-500(?:\s|$)/.test(btn.className),
    );
    assert.equal(solidPrimaryBtns.length, 1);
    assert.match(solidPrimaryBtns[0].textContent ?? '', /Import New \.fm Save/i);

    const openWrexham = screen.getByRole('button', { name: /Open Wrexham AFC/i });
    assert.doesNotMatch(openWrexham.className, /(?:^|\s)bg-emerald-500(?:\s|$)/);
    assert.match(openWrexham.className, /\bmin-h-\[44px\]/);
    assert.match(openWrexham.className, /\bdesktop-shell:min-h-\[36px\]/);
    assert.match(openWrexham.className, /\bfocus-visible:ring-2\b/);

    // Error state also preserves a single solid emerald primary button
    rerender(
      React.createElement(SaveLibraryDrawer, {
        isOpen: true,
        entries: [],
        activeSaveKey: null,
        loadError: 'Storage read error',
        onRetry: () => {},
        onClose: () => {},
        onOpenSave: () => {},
        onDeleteSave: () => {},
        onImportNewSave: () => {},
      }),
    );
    const errorSolidPrimaryBtns = Array.from(container.querySelectorAll('button')).filter((btn) =>
      /(?:^|\s)bg-emerald-500(?:\s|$)/.test(btn.className),
    );
    assert.equal(errorSolidPrimaryBtns.length, 1);
    assert.match(errorSolidPrimaryBtns[0].textContent ?? '', /Import New \.fm Save/i);
  } finally {
    harness.cleanup();
  }
});
