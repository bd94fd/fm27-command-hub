import assert from 'node:assert/strict';
import test, { afterEach, beforeEach, describe } from 'node:test';
import React from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness.ts';
import { ClearSavedDataModal } from './ClearSavedDataModal.tsx';
import { findProhibitedPlayerCopyTerms } from '../utils/playerCopyCatalog.ts';

describe('R581: ClearSavedDataModal', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders active club name, wipe summary categories, Export Backup First guardrail, and zero prohibited copy terms', () => {
    let exported = 0;
    let confirmed = 0;
    let cancelled = 0;

    render(
      <ClearSavedDataModal
        clubName="Arsenal FC"
        hasBackupableData={true}
        isDemoMode={false}
        isClearing={false}
        isExporting={false}
        onExportFirst={() => {
          exported += 1;
        }}
        onConfirm={() => {
          confirmed += 1;
        }}
        onCancel={() => {
          cancelled += 1;
        }}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: /Clear saved data\?/i });
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.match(dialog.className, /\bmax-h-\[90dvh\]/);
    assert.match(dialog.className, /\bshort-viewport:max-h-full\b/);
    assert.match(dialog.className, /\boverflow-y-auto\b/);
    assert.match(dialog.className, /\boverscroll-contain\b/);
    assert.doesNotMatch(dialog.className, /\boverflow-hidden\b/);

    const header = dialog.children[0] as HTMLElement;
    const scrollBody = dialog.children[1] as HTMLElement;
    const footer = dialog.children[2] as HTMLElement;
    assert.match(header.className, /\bshort-viewport:py-2\b/);
    assert.equal(scrollBody.getAttribute('data-scrollable-sheet-body'), 'true');
    assert.match(scrollBody.className, /\bflex-1\b/);
    assert.match(scrollBody.className, /\bmin-h-\[11rem\]/);
    assert.match(scrollBody.className, /\bdesktop-shell:min-h-0\b/);
    assert.match(scrollBody.className, /\bshort-viewport:py-2\b/);
    assert.match(scrollBody.className, /\boverflow-y-auto\b/);
    assert.match(scrollBody.className, /\boverscroll-contain\b/);
    assert.match(footer.className, /\bshort-viewport:py-2\b/);

    assert.equal(screen.getByTestId('clear-modal-club-name').textContent, 'Arsenal FC');

    const text = dialog.textContent ?? '';
    assert.match(text, /Active campaign/i);
    assert.match(text, /Save history & caches/i);
    assert.match(text, /Recruitment & plans/i);
    assert.match(text, /Analyst & preferences/i);
    assert.deepEqual(
      findProhibitedPlayerCopyTerms(text),
      [],
      'ClearSavedDataModal copy must contain zero prohibited terms',
    );
    assert.doesNotMatch(text, /saved memory|Reset Local Memory/i);

    fireEvent.click(screen.getByRole('button', { name: 'Export Backup First' }));
    assert.equal(exported, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Clear Saved Data' }));
    assert.equal(confirmed, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(cancelled, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Close clear saved data dialog' }));
    assert.equal(cancelled, 2);
  });

  test('hides Export Backup First in Demo Mode or when no backupable campaign data exists', () => {
    const first = render(
      <ClearSavedDataModal
        clubName="FC Northbridge"
        hasBackupableData={true}
        isDemoMode={true}
        isClearing={false}
        isExporting={false}
        onExportFirst={() => {}}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    assert.equal(screen.queryByRole('button', { name: 'Export Backup First' }), null);
    first.unmount();

    render(
      <ClearSavedDataModal
        clubName="Awaiting .fm Save"
        hasBackupableData={false}
        isDemoMode={false}
        isClearing={false}
        isExporting={false}
        onExportFirst={() => {}}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    assert.equal(screen.queryByRole('button', { name: 'Export Backup First' }), null);
    assert.equal(screen.getByTestId('clear-modal-club-name').textContent, 'Current Campaign');
  });

  test('traps focus, closes on Escape when idle, blocks Escape while clearing, and restores focus to trigger on cancel', () => {
    function ModalTriggerFixture({ clearing }: { clearing: boolean }) {
      const [open, setOpen] = React.useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open Clear Modal
          </button>
          {open && (
            <ClearSavedDataModal
              clubName="KVV Zelzate"
              hasBackupableData={true}
              isDemoMode={false}
              isClearing={clearing}
              isExporting={false}
              onExportFirst={() => {}}
              onConfirm={() => {}}
              onCancel={() => setOpen(false)}
            />
          )}
        </div>
      );
    }

    const view = render(<ModalTriggerFixture clearing={false} />);
    const trigger = screen.getByRole('button', { name: 'Open Clear Modal' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: /Clear saved data\?/i });
    const closeBtn = screen.getByRole('button', { name: 'Close clear saved data dialog' });
    const clearBtn = screen.getByRole('button', { name: 'Clear Saved Data' });
    assert.equal(harness.document.activeElement, dialog);

    // Shift+Tab from dialog surface wraps to last button
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    assert.equal(harness.document.activeElement, clearBtn);

    // Tab from last button wraps to first button
    fireEvent.keyDown(dialog, { key: 'Tab' });
    assert.equal(harness.document.activeElement, closeBtn);

    // Backdrop click closes when idle
    fireEvent.click(dialog.parentElement as HTMLElement);
    assert.equal(screen.queryByRole('dialog', { name: /Clear saved data\?/i }), null);
    assert.equal(harness.document.activeElement, trigger);

    // Re-open and verify Escape closes when idle and restores focus to trigger
    fireEvent.click(trigger);
    assert.ok(screen.getByRole('dialog', { name: /Clear saved data\?/i }));
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(screen.queryByRole('dialog', { name: /Clear saved data\?/i }), null);
    assert.equal(harness.document.activeElement, trigger);

    // Re-open in clearing state: Escape and backdrop click must be ignored and actions disabled
    view.rerender(<ModalTriggerFixture clearing={true} />);
    fireEvent.click(trigger);
    const busyDialog = screen.getByRole('dialog', { name: /Clear saved data\?/i });
    assert.ok(busyDialog);
    assert.equal(
      (screen.getByRole('button', { name: 'Close clear saved data dialog' }) as HTMLButtonElement)
        .disabled,
      true,
    );
    assert.equal(
      (screen.getByRole('button', { name: 'Clearing…' }) as HTMLButtonElement).disabled,
      true,
    );
    assert.equal(
      (screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled,
      true,
    );
    fireEvent.click(busyDialog.parentElement as HTMLElement);
    assert.ok(
      screen.getByRole('dialog', { name: /Clear saved data\?/i }),
      'Backdrop click must not close modal while clearing is in progress',
    );
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.ok(
      screen.getByRole('dialog', { name: /Clear saved data\?/i }),
      'Escape must not close modal while clearing is in progress',
    );
  });
});
