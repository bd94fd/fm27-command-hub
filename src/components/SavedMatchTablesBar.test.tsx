/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { useState } from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../test/focusPreservation';
import { SavedMatchTablesBar } from './SavedMatchTablesBar';
import {
  SAVED_MATCH_TABLES_LIMIT,
  type SavedMatchTable,
  type SavedMatchTableFilters,
  type SavedMatchTableSummary,
} from '../utils/savedMatchTables';
import { buildMatchSplitRecord } from '../utils/matchScopeHelpers';
import { makeComponentMatch } from '../test/componentFixtures';

const DEFAULT_FILTERS: SavedMatchTableFilters = {
  season: '2026/27',
  competition: 'competitive',
  venue: 'all',
  formation: 'all',
  opponent: null,
};

function makeSummary(id: string, name: string): SavedMatchTableSummary {
  const table: SavedMatchTable = {
    id,
    name,
    ...DEFAULT_FILTERS,
    createdAt: 1_756_720_800_000,
  };
  return {
    table,
    record: buildMatchSplitRecord([
      makeComponentMatch({
        id: 'm-1',
        opponent: 'Chelsea',
        result: 'W',
        score: '2-1',
        xGFor: 2.1,
        xGAgainst: 0.9,
      }),
    ]),
  };
}

describe('SavedMatchTablesBar accessibility live regions (WCAG 2.2 SC 4.1.3)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('stays quiet on mount and announces create, apply, rename, delete, and empty rename alert', () => {
    const initialSummary = makeSummary('tbl-1', 'Home League');
    const applied: string[] = [];
    const renamed: Array<{ id: string; nextName: string }> = [];
    const deleted: string[] = [];

    render(
      <SavedMatchTablesBar
        summaries={[initialSummary]}
        activeFilters={DEFAULT_FILTERS}
        onSaveCurrentView={(name) => ({ ok: Boolean(name.trim()), error: 'Name required' })}
        onApplyTable={(table) => applied.push(table.id)}
        onRenameTable={(id, nextName) => renamed.push({ id, nextName })}
        onDeleteTable={(id) => deleted.push(id)}
      />,
    );

    const actionStatus = screen.getByTestId('saved-match-tables-action-status');
    assert.equal(actionStatus.getAttribute('role'), 'status');
    assert.equal(actionStatus.getAttribute('aria-live'), 'polite');
    assert.equal(actionStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(actionStatus.textContent, '', 'Action status must be quiet on initial mount');
    assert.equal(actionStatus.querySelectorAll('button').length, 0);

    // 1. Apply table announces confirmation
    fireEvent.click(screen.getByRole('button', { name: /^Home League\b/i }));
    assert.deepEqual(applied, ['tbl-1']);
    const firstApply = actionStatus.textContent ?? '';
    assert.equal(firstApply.trim(), 'Applied saved record table "Home League".');

    // Repeated identical apply mutates text node so assistive tech re-announces
    fireEvent.click(screen.getByRole('button', { name: /^Home League\b/i }));
    const secondApply = actionStatus.textContent ?? '';
    assert.equal(secondApply.trim(), 'Applied saved record table "Home League".');
    assert.notEqual(secondApply, firstApply);

    // 2. Create saved table announces confirmation
    fireEvent.click(screen.getByRole('button', { name: /Save Current View/i }));
    const createInput = screen.getByLabelText('Saved record table name');
    fireEvent.change(createInput, { target: { value: 'Cup Run' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    assert.equal((actionStatus.textContent ?? '').trim(), 'Saved record table "Cup Run".');

    // 3. Empty rename emits role="alert" without announcing rename success
    fireEvent.click(screen.getByRole('button', { name: 'Rename Home League' }));
    const renameInput = screen.getByLabelText('Rename Home League');
    fireEvent.change(renameInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = screen.getByRole('alert');
    assert.equal(alert.textContent, 'Enter a name for this saved record table.');
    assert.equal(renamed.length, 0);

    // 4. Valid rename announces confirmation
    fireEvent.change(renameInput, { target: { value: 'Away Form' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    assert.deepEqual(renamed, [{ id: 'tbl-1', nextName: 'Away Form' }]);
    assert.equal(
      (actionStatus.textContent ?? '').trim(),
      'Renamed saved record table to "Away Form".',
    );

    // 5. Delete uses existing deleteConfirm status region without duplicating in actionStatus
    fireEvent.click(screen.getByRole('button', { name: 'Delete Home League' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    assert.deepEqual(deleted, ['tbl-1']);
    const deleteStatuses = screen
      .getAllByRole('status')
      .filter((el: HTMLElement) => el.textContent?.includes('Saved record table deleted.'));
    assert.equal(deleteStatuses.length, 1);
  });

  test('WCAG 2.2 SC 2.4.3: hands focus to a mounted fallback control when creating the final allowed saved table disables Save Current View', () => {
    function StatefulBar() {
      const [summaries, setSummaries] = useState<SavedMatchTableSummary[]>(() =>
        Array.from({ length: SAVED_MATCH_TABLES_LIMIT - 1 }, (_, i) =>
          makeSummary(`tbl-${i + 1}`, `Saved View ${i + 1}`),
        ),
      );
      return (
        <SavedMatchTablesBar
          summaries={summaries}
          activeFilters={DEFAULT_FILTERS}
          onSaveCurrentView={(name) => {
            const trimmed = name.trim();
            if (!trimmed) return { ok: false, error: 'Name required' };
            setSummaries((prev) => [...prev, makeSummary(`tbl-${prev.length + 1}`, trimmed)]);
            return { ok: true };
          }}
          onApplyTable={() => {}}
          onRenameTable={() => {}}
          onDeleteTable={() => {}}
        />
      );
    }

    render(<StatefulBar />);

    const saveCurrentBtn = screen.getByRole('button', { name: /Save Current View/i });
    assert.equal((saveCurrentBtn as HTMLButtonElement).disabled, false);
    fireEvent.click(saveCurrentBtn);

    const createInput = screen.getByLabelText('Saved record table name');
    fireEvent.change(createInput, { target: { value: 'Final Slot View' } });

    const submitBtn = screen.getByRole('button', { name: 'Save' });
    activateAndAssertFocusPreserved(submitBtn, {
      label: 'SavedMatchTablesBar submit at SAVED_MATCH_TABLES_LIMIT',
      expectTarget: (el) => el.tagName === 'BUTTON' && !(el as HTMLButtonElement).disabled,
      expectedDescription: 'enabled fallback button when Save Current View becomes disabled',
    });

    const disabledSaveCurrent = screen.getByRole('button', {
      name: new RegExp(
        `Limit Reached \\(${SAVED_MATCH_TABLES_LIMIT}/${SAVED_MATCH_TABLES_LIMIT}\\)`,
      ),
    }) as HTMLButtonElement;
    assert.equal(disabledSaveCurrent.disabled, true);
  });

  test('R909: defaults collapsed when empty, expands on Save Current View, and aligns inline rename Cancel button to 36px desktop height', () => {
    const emptyView = render(
      <SavedMatchTablesBar
        summaries={[]}
        activeFilters={DEFAULT_FILTERS}
        onSaveCurrentView={() => ({ ok: true })}
        onApplyTable={() => {}}
        onRenameTable={() => {}}
        onDeleteTable={() => {}}
      />,
    );

    const toggleBtn = screen.getByRole('button', { name: /Saved Record Tables \(0\)/i });
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByText(/Save your current Season, Competition/i), null);

    // Clicking Save Current View expands the bar and shows the create form
    fireEvent.click(screen.getByRole('button', { name: /Save Current View/i }));
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByLabelText('Saved record table name'));
    emptyView.unmount();

    // Non-empty summaries default expanded, and rename Cancel button matches 36px PrimaryButton height
    render(
      <SavedMatchTablesBar
        summaries={[makeSummary('tbl-1', 'Home League')]}
        activeFilters={DEFAULT_FILTERS}
        onSaveCurrentView={() => ({ ok: true })}
        onApplyTable={() => {}}
        onRenameTable={() => {}}
        onDeleteTable={() => {}}
      />,
    );

    const populatedToggle = screen.getByRole('button', { name: /Saved Record Tables \(1\)/i });
    assert.equal(populatedToggle.getAttribute('aria-expanded'), 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Rename Home League' }));
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    assert.match(cancelBtn.className, /\bmin-h-\[44px\]/);
    assert.match(cancelBtn.className, /\bdesktop-shell:min-h-\[36px\]/);
    assert.match(cancelBtn.className, /\brounded-lg\b/);
    assert.match(cancelBtn.className, /\bpx-3\b/);
    assert.match(cancelBtn.className, /\bpy-1\.5\b/);
  });
});
