/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createRef } from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { PersonalPlaybookManager } from '../components/playbook/PersonalPlaybookManager';
import { AppHeader } from '../components/shell/AppHeader';
import { MobileMoreSheet } from '../components/MobileMoreSheet';
import { useClearAllData } from '../hooks/useClearAllData';
import {
  BUILT_IN_PLAYBOOK_TEMPLATES,
  cloneTemplateToCustomPlaybook,
  writePersonalPlaybookStore,
} from './personalPlaybook';
import { groupAnalystMarkdownBlocks, parseAnalystMarkdownBlocks } from './analystMarkdown';

const readSrc = (relPath: string) => fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');

function ClearAllDataHeaderHarness() {
  const { confirmResetPending, isClearing, requestClear, cancelClear, resetStatusMessage } =
    useClearAllData({
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      onCleared: () => {},
      onResetNonce: () => {},
      showToast: () => {},
    });

  return (
    <AppHeader
      clubName="KVV Zelzate"
      activeTab="sync"
      mobileHomeOpen={false}
      hubPanel="analyst"
      squadCount={24}
      matchCount={12}
      staffCount={8}
      hasData
      isMenuOpen={false}
      backgroundSync={null}
      confirmResetPending={confirmResetPending}
      resetStatusMessage={resetStatusMessage}
      isClearingMemory={isClearing}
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
      onResetMemory={() => {
        void requestClear();
      }}
      onCancelResetMemory={cancelClear}
    />
  );
}

function ClearAllDataMobileSheetHarness({ onClose }: { onClose: () => void }) {
  const { confirmResetPending, requestClear, cancelClear, resetStatusMessage } = useClearAllData({
    pauseAutosave: () => {},
    cancelPendingRestore: () => {},
    resumeAutosave: () => {},
    onCleared: () => {},
    onResetNonce: () => {},
    showToast: () => {},
  });

  return (
    <MobileMoreSheet
      isOpen
      onClose={onClose}
      activeTab="sync"
      onSelectSecondaryTab={() => {}}
      onOpenKnowledgeBase={() => {}}
      matchesCount={12}
      staffCount={8}
      playersCount={24}
      hasLoadedSave
      hasBackupableData
      usageSignalsEnabled={false}
      onToggleUsageSignals={() => {}}
      clubName="KVV Zelzate"
      saveDate="15/12/2026"
      isOnline
      isRestoredFromMemory={false}
      isInstalled={false}
      canPromptInstall={false}
      isIosSafari={false}
      updateAvailable={false}
      onPromptInstall={() => {}}
      onApplyUpdate={() => {}}
      onExportBackup={() => {}}
      onOpenShare={() => {}}
      onRequestRestore={() => {}}
      confirmResetPending={confirmResetPending}
      resetStatusMessage={resetStatusMessage}
      onResetMemory={() => {
        void requestClear();
      }}
      onCancelResetMemory={cancelClear}
    />
  );
}

describe('R320: untimed inline confirmations, live regions, and semantic chat lists', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('groupAnalystMarkdownBlocks groups nested bullets and numbered runs cleanly', () => {
    const blocks = parseAnalystMarkdownBlocks(
      [
        '- Top bullet A',
        '  - Child A1',
        '    - Grandchild A1a',
        '- Top bullet B',
        'Paragraph between lists',
        '3. Third step',
        '4. Fourth step',
      ].join('\n'),
    );
    const grouped = groupAnalystMarkdownBlocks(blocks);
    assert.equal(grouped.length, 3);
    assert.equal(grouped[0].type, 'bullet-list');
    if (grouped[0].type === 'bullet-list') {
      assert.equal(grouped[0].items.length, 2);
      assert.equal(grouped[0].items[0].children.length, 1);
      assert.equal(grouped[0].items[0].children[0].children.length, 1);
    }
    assert.equal(grouped[1].type, 'paragraph');
    assert.equal(grouped[2].type, 'numbered-list');
    if (grouped[2].type === 'numbered-list') {
      assert.equal(grouped[2].start, 3);
      assert.equal(grouped[2].items.length, 2);
    }
  });

  test('PersonalPlaybookManager delete confirmation stays armed beyond 5s, announces in role="status", and dismisses via Escape or Cancel', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const custom = cloneTemplateToCustomPlaybook(
      BUILT_IN_PLAYBOOK_TEMPLATES[0],
      'Zelzate Pressing Blueprint',
    );
    writePersonalPlaybookStore({ activePlaybookId: custom.id, customPlaybooks: [custom] });

    render(<PersonalPlaybookManager />);

    const status = screen.getByRole('status');
    assert.equal(status.getAttribute('aria-live'), 'polite');
    assert.equal(status.getAttribute('aria-atomic'), 'true');
    assert.equal(status.textContent, '');

    const deleteBtn = screen.getByRole('button', { name: 'Delete' });
    fireEvent.click(deleteBtn);

    assert.ok(screen.getByRole('button', { name: 'Tap Again to Delete' }));
    assert.ok(screen.getByRole('button', { name: 'Cancel' }));
    assert.match(status.textContent ?? '', /Confirm deleting custom playbook/i);

    // Must remain armed beyond the old 5000ms timer
    t.mock.timers.tick(15_000);
    assert.ok(screen.getByRole('button', { name: 'Tap Again to Delete' }));

    // Escape disarms and announces cancellation
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.ok(screen.getByRole('button', { name: 'Delete' }));
    assert.equal(screen.queryByRole('button', { name: 'Cancel' }), null);
    assert.match(status.textContent ?? '', /Delete playbook cancelled/i);
    assert.equal(harness.document.activeElement, screen.getByRole('button', { name: 'Delete' }));

    // Re-arm and confirm deletion
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tap Again to Delete' }));
    assert.match(status.textContent ?? '', /Custom playbook deleted/i);
  });

  test('AppHeader overflow Reset stays armed beyond 5s, offers Cancel Reset, and announces via persistent role="status"', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    render(<ClearAllDataHeaderHarness />);

    // Persistent status region is mounted before opening the overflow menu
    const status = screen.getByRole('status');
    assert.equal(status.getAttribute('aria-live'), 'polite');
    assert.equal(status.getAttribute('aria-atomic'), 'true');

    // Open overflow menu and click Reset
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Reset: clear saved memory/i }));

    assert.ok(screen.getByRole('menuitem', { name: /Confirm Reset\?/i }));
    assert.ok(screen.getByRole('menuitem', { name: 'Cancel Reset' }));
    assert.match(status.textContent ?? '', /Confirm clearing all saved data/i);

    // Remains armed beyond 5 seconds
    t.mock.timers.tick(15_000);
    assert.ok(screen.getByRole('menuitem', { name: /Confirm Reset\?/i }));

    // Clicking Cancel Reset disarms and returns focus to Reset menuitem
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cancel Reset' }));
    const resetItem = screen.getByRole('menuitem', { name: /Reset: clear saved memory/i });
    assert.ok(resetItem);
    assert.equal(screen.queryByRole('menuitem', { name: 'Cancel Reset' }), null);
    assert.match(status.textContent ?? '', /Clear saved data cancelled/i);
    assert.equal(harness.document.activeElement, resetItem);
  });

  test('MobileMoreSheet Clear Saved Data stays armed beyond 5s, disarms on Escape before closing sheet, and announces in role="status"', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let sheetCloses = 0;
    render(
      <ClearAllDataMobileSheetHarness
        onClose={() => {
          sheetCloses += 1;
        }}
      />,
    );

    const status = screen.getByRole('status');
    assert.equal(status.getAttribute('aria-live'), 'polite');
    assert.equal(status.getAttribute('aria-atomic'), 'true');

    fireEvent.click(screen.getByRole('button', { name: /Clear Saved Data/i }));
    assert.ok(screen.getByRole('button', { name: /Tap Again to Confirm Clear/i }));
    assert.ok(screen.getByRole('button', { name: 'Cancel' }));
    assert.match(status.textContent ?? '', /Confirm clearing all saved data/i);

    t.mock.timers.tick(15_000);
    assert.ok(screen.getByRole('button', { name: /Tap Again to Confirm Clear/i }));

    // First Escape disarms confirmation without closing the sheet
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(sheetCloses, 0);
    assert.equal(screen.queryByRole('button', { name: 'Cancel' }), null);
    assert.match(status.textContent ?? '', /Clear saved data cancelled/i);

    // Second Escape closes the sheet
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(sheetCloses, 1);
  });

  test('R512: AppHeader does not cancel confirmResetPending while MobileMoreSheet (isMenuOpen) is open', () => {
    let cancels = 0;
    const quickFmInputRef = { current: null };
    const backupInputRef = { current: null };
    render(
      <AppHeader
        activeTab="sync"
        hubPanel="analyst"
        mobileHomeOpen={false}
        clubName="Arsenal"
        squadCount={14}
        matchCount={6}
        staffCount={6}
        hasData={true}
        isMenuOpen={true}
        backgroundSync={null}
        confirmResetPending={true}
        resetStatusMessage="Confirm clearing all saved data."
        quickFmInputRef={quickFmInputRef}
        backupInputRef={backupInputRef}
        onSelectTab={() => {}}
        onOpenHome={() => {}}
        onOpenMobileSection={() => {}}
        onRevealHeader={() => {}}
        onToggleMenu={() => {}}
        onQuickSync={() => {}}
        onQuickFmPicked={() => {}}
        onImportBackup={() => {}}
        onOpenSearch={() => {}}
        onOpenKnowledgeBase={() => {}}
        onOpenShare={() => {}}
        onExportBackup={() => {}}
        onResetMemory={() => {}}
        onCancelResetMemory={() => {
          cancels += 1;
        }}
      />,
    );
    assert.equal(
      cancels,
      0,
      'AppHeader must not cancel confirmResetPending when MobileMoreSheet is open',
    );
  });

  test('AutoSyncWorkspace Clear Chat uses useInlineConfirm without 5-second auto-cancel timeout', () => {
    const src = readSrc('src/components/AutoSyncWorkspace.tsx');
    assert.match(src, /useInlineConfirm\(/);
    assert.match(src, /ref=\{clearChatConfirm\.confirmRef\}/);
    assert.match(src, /ref=\{clearChatConfirm\.triggerRef\}/);
    assert.match(src, /clearChatConfirm\.statusRegionProps/);
    assert.doesNotMatch(src, /clearChatTimerRef/);
  });
});
