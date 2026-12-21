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
