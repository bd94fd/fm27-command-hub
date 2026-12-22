/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createRef, useState } from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { PersonalPlaybookManager } from '../components/playbook/PersonalPlaybookManager';
import { AppHeader } from '../components/shell/AppHeader';
import { ClearSavedDataModal } from '../components/ClearSavedDataModal';
import { MobileMoreSheet } from '../components/MobileMoreSheet';
import { useClearAllData } from '../hooks/useClearAllData';
import {
  BUILT_IN_PLAYBOOK_TEMPLATES,
  cloneTemplateToCustomPlaybook,
  writePersonalPlaybookStore,
} from './personalPlaybook';
import { groupAnalystMarkdownBlocks, parseAnalystMarkdownBlocks } from './analystMarkdown';
import { PRIVACY_COPY } from './privacyCopy';

const readSrc = (relPath: string) => fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');

function ClearAllDataHeaderHarness({
  hasData = true,
  hasLocalData = false,
  isDemoMode = false,
}: {
  hasData?: boolean;
  hasLocalData?: boolean;
  isDemoMode?: boolean;
} = {}) {
  const {
    confirmResetPending,
    isClearing,
    requestClear,
    confirmClear,
    cancelClear,
    resetStatusMessage,
  } = useClearAllData({
    pauseAutosave: () => {},
    cancelPendingRestore: () => {},
    resumeAutosave: () => {},
    onCleared: () => {},
    onResetNonce: () => {},
    showToast: () => {},
  });

  return (
    <>
      <AppHeader
        clubName="KVV Zelzate"
        activeTab="sync"
        mobileHomeOpen={false}
        hubPanel="analyst"
        squadCount={hasData ? 24 : 0}
        matchCount={hasData ? 12 : 0}
        staffCount={hasData ? 8 : 0}
        hasData={hasData}
        hasLocalData={hasLocalData}
        isDemoMode={isDemoMode}
        isMenuOpen={false}
        backgroundSync={null}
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
      />
      {confirmResetPending && (
        <ClearSavedDataModal
          clubName="KVV Zelzate"
          hasBackupableData={hasData}
          isClearing={isClearing}
          isExporting={false}
          onConfirm={() => {
            void confirmClear();
          }}
          onExportFirst={() => {}}
          onCancel={() => cancelClear()}
        />
      )}
    </>
  );
}

function ClearAllDataMobileSheetHarness({ onClose }: { onClose: () => void }) {
  const [sheetOpen, setSheetOpen] = useState(true);
  const {
    confirmResetPending,
    isClearing,
    requestClear,
    confirmClear,
    cancelClear,
    resetStatusMessage,
  } = useClearAllData({
    pauseAutosave: () => {},
    cancelPendingRestore: () => {},
    resumeAutosave: () => {},
    onCleared: () => {},
    onResetNonce: () => {},
    showToast: () => {},
  });

  return (
    <>
      <MobileMoreSheet
        isOpen={sheetOpen}
        onClose={() => {
          setSheetOpen(false);
          onClose();
        }}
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
        onResetMemory={() => {
          void requestClear();
        }}
      />
      {confirmResetPending && (
        <ClearSavedDataModal
          clubName="KVV Zelzate"
          hasBackupableData
          isClearing={isClearing}
          isExporting={false}
          onConfirm={() => {
            void confirmClear();
          }}
          onExportFirst={() => {}}
          onCancel={() => cancelClear()}
        />
      )}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {resetStatusMessage}
      </div>
    </>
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

  test('AppHeader overflow Clear Saved Data opens unified confirmation modal, stays open beyond 5s, restores focus on Cancel, and announces via persistent role="status"', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    render(<ClearAllDataHeaderHarness />);

    // Persistent status region is mounted before opening the overflow menu
    const status = screen.getByRole('status');
    assert.equal(status.getAttribute('aria-live'), 'polite');
    assert.equal(status.getAttribute('aria-atomic'), 'true');

    // Open overflow menu and click Clear Saved Data
    const moreActionsButton = screen.getByRole('button', { name: 'More actions' });
    fireEvent.click(moreActionsButton);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear Saved Data' }));

    assert.ok(screen.getByRole('dialog', { name: /Clear saved data\?/i }));
    assert.ok(screen.getByRole('button', { name: 'Export Backup First' }));
    assert.ok(screen.getByRole('button', { name: 'Cancel' }));
    assert.match(status.textContent ?? '', /Confirm clearing all saved data/i);

    // Remains open beyond 5 seconds
    t.mock.timers.tick(15_000);
    assert.ok(screen.getByRole('dialog', { name: /Clear saved data\?/i }));

    // Clicking Cancel closes the modal and returns focus to the More actions trigger
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(screen.queryByRole('dialog', { name: /Clear saved data\?/i }), null);
    assert.match(status.textContent ?? '', /Clear saved data cancelled/i);
    assert.equal(harness.document.activeElement, moreActionsButton);
  });

  test('MobileMoreSheet Clear Saved Data closes sheet, opens unified modal, stays open beyond 5s, closes on Escape, and announces in role="status"', (t) => {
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
    assert.equal(sheetCloses, 1);
    assert.ok(screen.getByRole('dialog', { name: /Clear saved data\?/i }));
    assert.ok(screen.getByRole('button', { name: 'Export Backup First' }));
    assert.ok(screen.getByRole('button', { name: 'Cancel' }));
    assert.match(status.textContent ?? '', /Confirm clearing all saved data/i);

    t.mock.timers.tick(15_000);
    assert.ok(screen.getByRole('dialog', { name: /Clear saved data\?/i }));

    // Escape closes the confirmation modal cleanly
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(screen.queryByRole('dialog', { name: /Clear saved data\?/i }), null);
    assert.match(status.textContent ?? '', /Clear saved data cancelled/i);
  });

  test('R694: AppHeader exposes Clear Saved Data when hasData is false but hasLocalData is true, hides Backup, and omits Export Backup First in the modal', () => {
    render(<ClearAllDataHeaderHarness hasData={false} hasLocalData={true} />);

    const moreActionsButton = screen.getByRole('button', { name: 'More actions' });
    assert.equal(
      moreActionsButton.getAttribute('title'),
      'More actions: Share, Restore, Clear Saved Data',
    );
    fireEvent.click(moreActionsButton);

    assert.equal(screen.queryByRole('menuitem', { name: /^Backup/i }), null);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear Saved Data' }));

    assert.ok(screen.getByRole('dialog', { name: /Clear saved data\?/i }));
    assert.equal(screen.queryByRole('button', { name: 'Export Backup First' }), null);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(screen.queryByRole('dialog', { name: /Clear saved data\?/i }), null);
    assert.equal(harness.document.activeElement, moreActionsButton);
  });

  test('R694: Desktop Privacy popover renders Clear Saved Data when local data exists, closes popover, focuses Privacy trigger, and opens confirmation modal', async () => {
    await import('../components/shell/DesktopPrivacyDiagnostics');
    render(<ClearAllDataHeaderHarness hasData={true} hasLocalData={true} />);

    const privacyButton = screen.getByRole('button', { name: PRIVACY_COPY.title });
    fireEvent.click(privacyButton);

    const clearBtn = await waitFor(() => screen.getByRole('button', { name: 'Clear Saved Data' }));
    fireEvent.click(clearBtn);

    assert.equal(screen.queryByRole('dialog', { name: PRIVACY_COPY.title }), null);
    assert.ok(screen.getByRole('dialog', { name: /Clear saved data\?/i }));

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(screen.queryByRole('dialog', { name: /Clear saved data\?/i }), null);
    assert.equal(harness.document.activeElement, privacyButton);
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
