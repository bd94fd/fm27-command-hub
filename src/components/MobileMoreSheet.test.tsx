/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React, { useState } from 'react';
import { createComponentTestHarness, fireEvent, render, screen } from '../test/domTestHarness';
import { MobileMoreSheet } from './MobileMoreSheet';
import { getFocusableElements } from '../utils/focusTrap';
import { getModalStackDepth, resetModalStackForTests } from '../hooks/useModalDialog';
import { CANONICAL_LABELS } from '../utils/sectionLabels';
import { PLAYER_COPY } from '../utils/playerCopyCatalog';
import { PRIVACY_COPY } from '../utils/privacyCopy';

function makeBaseProps(overrides: Partial<React.ComponentProps<typeof MobileMoreSheet>> = {}) {
  return {
    isOpen: true,
    onClose: () => {},
    activeTab: 'sync' as const,
    onSelectSecondaryTab: () => {},
    onOpenKnowledgeBase: () => {},
    matchesCount: 4,
    staffCount: 6,
    playersCount: 24,
    hasLoadedSave: true,
    hasBackupableData: true,
    isDemoMode: true,
    usageSignalsEnabled: false,
    onToggleUsageSignals: () => {},
    clubName: 'Arsenal FC',
    saveDate: '14 Mar 2027',
    isOnline: true,
    isRestoredFromMemory: false,
    isInstalled: false,
    canPromptInstall: false,
    isIosSafari: false,
    updateAvailable: false,
    onPromptInstall: () => {},
    onApplyUpdate: () => {},
    onExportBackup: () => {},
    onOpenShare: () => {},
    onRequestRestore: () => {},
    onResetMemory: () => {},
    ...overrides,
  };
}

function mockVisibleRects(container: HTMLElement): void {
  const nodes = [container, ...Array.from(container.querySelectorAll<HTMLElement>('*'))];
  for (const node of nodes) {
    Object.defineProperty(node, 'getClientRects', {
      configurable: true,
      value: () => [{ width: 44, height: 44 }],
    });
  }
}

test('R651: MobileMoreSheet uses non-focusable backdrop, traps Tab and Shift+Tab from surfaceRef, and restores focus on Escape', () => {
  const harness = createComponentTestHarness();
  resetModalStackForTests();
  try {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button
            type="button"
            aria-controls="mobile-more-sheet"
            aria-label="Open navigation menu"
            onClick={() => setOpen(true)}
          >
            More
          </button>
          <MobileMoreSheet {...makeBaseProps({ isOpen: open, onClose: () => setOpen(false) })} />
        </div>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Open navigation menu' });
    mockVisibleRects(document.body);
    trigger.focus();
    assert.equal(document.activeElement, trigger);

    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'More navigation and app tools' });
    mockVisibleRects(dialog);
    assert.equal(getModalStackDepth(), 1);

    // Backdrop is a non-focusable div[aria-hidden="true"] instead of a <button>
    const backdrop = dialog.querySelector('div[aria-hidden="true"]');
    assert.ok(backdrop, 'backdrop must render as <div aria-hidden="true">');
    assert.equal(
      dialog.querySelectorAll('button[aria-label="Close More menu"]').length,
      1,
      'only the header Close More menu button should exist (backdrop must not be a button)',
    );

    const surface = dialog.querySelector('[tabindex="-1"]') as HTMLElement | null;
    assert.ok(surface, 'sheet surface must carry tabIndex={-1}');
    const focusables = getFocusableElements(surface);
    assert.ok(focusables.length >= 2, 'sheet should expose multiple focusable controls');

    const first = focusables[0];
    const last = focusables[focusables.length - 1];

    // Shift+Tab from surfaceRef itself must wrap to the last control inside the sheet (never backdrop)
    surface.focus();
    assert.equal(document.activeElement, surface);
    fireEvent.keyDown(surface, { key: 'Tab', shiftKey: true });
    assert.equal(document.activeElement, last);

    // Tab from last control must wrap to first control
    fireEvent.keyDown(surface, { key: 'Tab', shiftKey: false });
    assert.equal(document.activeElement, first);

    // Shift+Tab from first control must wrap to last control
    fireEvent.keyDown(surface, { key: 'Tab', shiftKey: true });
    assert.equal(document.activeElement, last);

    // Pressing Escape closes the sheet, unwinds modal stack, and restores focus to trigger
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(screen.queryByRole('dialog', { name: 'More navigation and app tools' }), null);
    assert.equal(getModalStackDepth(), 0);
    assert.equal(document.activeElement, trigger);
  } finally {
    resetModalStackForTests();
    harness.cleanup();
  }
});

test('R651: MobileMoreSheet backdrop click still dismisses the sheet', () => {
  const harness = createComponentTestHarness();
  resetModalStackForTests();
  try {
    let closed = 0;
    render(
      <MobileMoreSheet
        {...makeBaseProps({
          isOpen: true,
          onClose: () => {
            closed += 1;
          },
        })}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: 'More navigation and app tools' });
    const backdrop = dialog.querySelector('div[aria-hidden="true"]') as HTMLElement | null;
    assert.ok(backdrop);
    fireEvent.click(backdrop);
    assert.equal(closed, 1);
  } finally {
    resetModalStackForTests();
    harness.cleanup();
  }
});

test('R651: MobileMoreSheet executes Jump To, Tools & Data, Storage & Privacy, and Clear Saved Data actions', () => {
  const harness = createComponentTestHarness();
  resetModalStackForTests();
  try {
    const calls: string[] = [];
    const { rerender } = render(
      <div>
        <button type="button" aria-controls="mobile-more-sheet">
          More
        </button>
        <MobileMoreSheet
          {...makeBaseProps({
            isOpen: true,
            isDemoMode: false,
            isOnline: false,
            hasLoadedSave: false,
            hasBackupableData: true,
            isInstalled: false,
            canPromptInstall: true,
            updateAvailable: true,
            onClose: () => calls.push('close'),
            onOpenHome: () => calls.push('home'),
            onOpenMobileSection: (tab, panel) => calls.push(`section:${tab}:${panel ?? ''}`),
            onSelectSecondaryTab: (tab) => calls.push(`secondary:${tab}`),
            onSelectAnyTab: (tab) => calls.push(`any:${tab}`),
            onOpenSaveLibrary: () => calls.push('saveLibrary'),
            onOpenKnowledgeBase: () => calls.push('kb'),
            onOpenShare: () => calls.push('share'),
            onExportBackup: () => calls.push('export'),
            onRequestRestore: () => calls.push('restore'),
            onApplyUpdate: () => calls.push('applyUpdate'),
            onPromptInstall: () => calls.push('install'),
            onToggleUsageSignals: () => calls.push('usageSignals'),
            onResetHubAccessToken: () => calls.push('resetToken'),
            onToggleDeveloperDiagnostics: () => calls.push('devDiag'),
            onResetMemory: () => calls.push('resetMemory'),
          })}
        />
      </div>,
    );

    // Jump To buttons
    fireEvent.click(screen.getByRole('button', { name: /^Hub$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Squad/i }));
    assert.ok(calls.includes('home'));
    assert.ok(calls.some((entry) => entry.startsWith('section:')));

    // Tools & Data buttons
    fireEvent.click(screen.getByRole('button', { name: /Save Library/i }));
    fireEvent.click(screen.getByRole('button', { name: CANONICAL_LABELS.knowledgeBase }));
    fireEvent.click(screen.getByRole('button', { name: /Share & Export/i }));
    fireEvent.click(screen.getByRole('button', { name: PLAYER_COPY.mobileMore.exportClubBackup }));
    fireEvent.click(screen.getByRole('button', { name: /Restore from Backup/i }));
    fireEvent.click(screen.getByRole('button', { name: /Apply App Update/i }));
    fireEvent.click(screen.getByRole('button', { name: /Install App/i }));

    assert.ok(calls.includes('saveLibrary'));
    assert.ok(calls.includes('kb'));
    assert.ok(calls.includes('share'));
    assert.ok(calls.includes('export'));
    assert.ok(calls.includes('restore'));
    assert.ok(calls.includes('applyUpdate'));
    assert.ok(calls.includes('install'));

    // Storage & Privacy toggle, usage signals, reset access token, developer diagnostics
    const storageToggle = screen.getByRole('button', { name: /Storage & Privacy/i });
    fireEvent.click(storageToggle);
    assert.equal(storageToggle.getAttribute('aria-expanded'), 'true');
    fireEvent.click(
      screen.getByRole('switch', { name: new RegExp(PRIVACY_COPY.usageSignalsLabel, 'i') }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Reset Access Token/i }));
    fireEvent.click(screen.getByRole('switch', { name: /Developer diagnostics/i }));
    assert.ok(calls.includes('usageSignals'));
    assert.ok(calls.includes('resetToken'));
    assert.ok(calls.includes('devDiag'));

    // Clear Saved Data focuses More trigger, closes sheet, and calls onResetMemory
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(PLAYER_COPY.mobileMore.clearSavedData, 'i') }),
    );
    assert.ok(calls.includes('resetMemory'));

    // Re-render fallback navigation & alternate PWA/update states (without onOpenMobileSection)
    rerender(
      <MobileMoreSheet
        {...makeBaseProps({
          isOpen: true,
          isDemoMode: true,
          isOnline: true,
          isInstalled: false,
          canPromptInstall: false,
          isIosSafari: true,
          updateAvailable: false,
          isCheckingForUpdate: true,
          isImportingBackup: true,
          onCheckForUpdate: () => calls.push('checkUpdate'),
          onSelectSecondaryTab: (tab) => calls.push(`secondary:${tab}`),
          onSelectAnyTab: (tab) => calls.push(`any:${tab}`),
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Matches/i }));
    fireEvent.click(screen.getByRole('button', { name: /Squad/i }));
    assert.ok(calls.includes('secondary:matches'));
    assert.ok(calls.includes('any:squad'));
    assert.ok(screen.getByText(/Add to Home Screen/i));
    assert.ok(screen.getByText(/Checking…/i));
    assert.ok(screen.getByText(/Restoring…/i));

    // Re-render installed state with enabled Check for Updates, zero counts, and active toggles
    rerender(
      <MobileMoreSheet
        {...makeBaseProps({
          isOpen: true,
          isInstalled: true,
          saveDate: '--',
          playersCount: 0,
          matchesCount: 0,
          staffCount: 0,
          updateAvailable: false,
          isCheckingForUpdate: false,
          onCheckForUpdate: () => calls.push('checkUpdate'),
          usageSignalsEnabled: true,
          developerDiagnosticsEnabled: true,
          onToggleDeveloperDiagnostics: () => calls.push('devDiag'),
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Check for Updates/i }));
    assert.ok(calls.includes('checkUpdate'));
    assert.ok(screen.getByText(/Installed as App/i));
  } finally {
    resetModalStackForTests();
    harness.cleanup();
  }
});

test('R671: MobileMoreSheet gates Developer Diagnostics actions and invokes Data & Save and Binary Calibration Lab when enabled', () => {
  const harness = createComponentTestHarness({ width: 390, height: 844 });
  resetModalStackForTests();
  try {
    const calls: string[] = [];

    const { rerender } = render(
      <MobileMoreSheet
        {...makeBaseProps({
          isOpen: true,
          developerDiagnosticsEnabled: false,
          onClose: () => calls.push('close'),
          onOpenMobileSection: (tab, panel) => calls.push(`section:${tab}:${panel ?? ''}`),
          onOpenCalibrationLab: (tab) => calls.push(`calibration:${tab ?? ''}`),
        })}
      />,
    );

    // Hidden when Developer Diagnostics is off
    assert.equal(screen.queryByText('Developer Diagnostics'), null);
    assert.equal(screen.queryByRole('button', { name: /Data & Save/i }), null);
    assert.equal(screen.queryByRole('button', { name: /Binary Calibration Lab/i }), null);

    // Visible even with Storage & Privacy details collapsed when Developer Diagnostics is on
    rerender(
      <MobileMoreSheet
        {...makeBaseProps({
          isOpen: true,
          developerDiagnosticsEnabled: true,
          onClose: () => calls.push('close'),
          onOpenMobileSection: (tab, panel) => calls.push(`section:${tab}:${panel ?? ''}`),
          onOpenCalibrationLab: (tab) => calls.push(`calibration:${tab ?? ''}`),
        })}
      />,
    );

    assert.ok(screen.getByText('Developer Diagnostics'));
    const dataSaveBtn = screen.getByRole('button', { name: /Data & Save/i });
    const calibrationBtn = screen.getByRole('button', { name: /Binary Calibration Lab/i });
    assert.match(dataSaveBtn.className, /min-h-\[44px\]/);
    assert.match(dataSaveBtn.className, /focus-visible:ring-2/);
    assert.match(calibrationBtn.className, /min-h-\[44px\]/);
    assert.match(calibrationBtn.className, /focus-visible:ring-2/);

    fireEvent.click(dataSaveBtn);
    assert.deepEqual(calls, ['section:sync:quality', 'close']);

    calls.length = 0;
    fireEvent.click(calibrationBtn);
    assert.deepEqual(calls, ['close', 'calibration:roles']);
  } finally {
    resetModalStackForTests();
    harness.cleanup();
  }
});

test('R828: MobileMoreSheet disables Apply App Update with waiting copy when isUpdateDeferred is true and re-enables once idle', () => {
  const harness = createComponentTestHarness();
  resetModalStackForTests();
  try {
    const calls: string[] = [];
    const { rerender } = render(
      <MobileMoreSheet
        {...makeBaseProps({
          isOpen: true,
          updateAvailable: true,
          isUpdateDeferred: true,
          onClose: () => calls.push('close'),
          onApplyUpdate: () => calls.push('apply'),
        })}
      />,
    );

    const deferredBtn = screen.getByRole('button', {
      name: /Update Waiting/i,
    }) as HTMLButtonElement;
    assert.equal(deferredBtn.disabled, true);
    assert.match(deferredBtn.textContent ?? '', /Waiting for active task to finish/i);
    fireEvent.click(deferredBtn);
    assert.equal(calls.length, 0);

    rerender(
      <MobileMoreSheet
        {...makeBaseProps({
          isOpen: true,
          updateAvailable: true,
          isUpdateDeferred: false,
          onClose: () => calls.push('close'),
          onApplyUpdate: () => calls.push('apply'),
        })}
      />,
    );

    const readyBtn = screen.getByRole('button', { name: /Apply App Update/i }) as HTMLButtonElement;
    assert.equal(readyBtn.disabled, false);
    fireEvent.click(readyBtn);
    assert.deepEqual(calls, ['close', 'apply']);
  } finally {
    resetModalStackForTests();
    harness.cleanup();
  }
});
