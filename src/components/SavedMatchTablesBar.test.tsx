/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createComponentTestHarness, fireEvent, render, screen } from '../test/domTestHarness';
import {
  SAVED_MATCH_TABLES_LIMIT,
  type SavedMatchTable,
  type SavedMatchTableFilters,
  type SavedMatchTableSummary,
} from '../utils/savedMatchTables';
import { SavedMatchTablesBar, type SavedMatchTablesBarProps } from './SavedMatchTablesBar';

const DEFAULT_FILTERS: SavedMatchTableFilters = {
  season: '2027/28',
  competition: 'all',
  venue: 'all',
  formation: 'all',
  opponent: null,
};

function makeSummary(
  id: string,
  name: string,
  overrides: {
    filters?: Partial<SavedMatchTableFilters>;
    xgDiff?: number | null;
  } = {},
): SavedMatchTableSummary {
  const table: SavedMatchTable = {
    id,
    name,
    ...DEFAULT_FILTERS,
    ...(overrides.filters ?? {}),
    createdAt: Date.UTC(2027, 7, 1),
  };
  const xgDiff = overrides.xgDiff === undefined ? 2.4 : overrides.xgDiff;
  const xgFor = xgDiff === null ? null : 16.5;
  const xgAgainst = xgDiff === null ? null : 16.5 - xgDiff;
  return {
    table,
    record: {
      played: 10,
      won: 6,
      drawn: 2,
      lost: 2,
      goalsFor: 18,
      goalsAgainst: 10,
      points: 20,
      winPct: 60,
      ppg: 2.0,
      xgMatchesCount: xgDiff === null ? 0 : 10,
      xgFor,
      xgAgainst,
      xgDiff,
      xgForPerMatch: xgFor === null ? null : xgFor / 10,
      xgAgainstPerMatch: xgAgainst === null ? null : xgAgainst / 10,
      xgDiffPerMatch: xgDiff === null ? null : xgDiff / 10,
    },
  };
}

function makeProps(overrides: Partial<SavedMatchTablesBarProps> = {}): SavedMatchTablesBarProps {
  return {
    summaries: [],
    activeFilters: DEFAULT_FILTERS,
    activeOpponentLabel: null,
    onSaveCurrentView: () => ({ ok: true }),
    onApplyTable: () => {},
    onRenameTable: () => {},
    onDeleteTable: () => {},
    ...overrides,
  };
}

test('SavedMatchTablesBar toggles disclosure, shows empty copy, and enforces SAVED_MATCH_TABLES_LIMIT', () => {
  const harness = createComponentTestHarness();
  try {
    const { rerender } = render(<SavedMatchTablesBar {...makeProps()} />);

    // Collapsed by default when summaries is empty
    const disclosure = screen.getByRole('button', { name: /Saved Record Tables \(0\)/i });
    assert.equal(disclosure.getAttribute('aria-expanded'), 'false');

    fireEvent.click(disclosure);
    assert.equal(disclosure.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText(/updates automatically as new matches arrive/i));

    // Render at SAVED_MATCH_TABLES_LIMIT
    const fullSummaries = Array.from({ length: SAVED_MATCH_TABLES_LIMIT }, (_, idx) =>
      makeSummary(`tbl-${idx}`, `Table ${idx + 1}`, {
        xgDiff: idx === 0 ? 1.5 : idx === 1 ? -0.8 : null,
      }),
    );
    rerender(<SavedMatchTablesBar {...makeProps({ summaries: fullSummaries })} />);

    const saveBtn = screen.getByRole('button', {
      name: new RegExp(
        `Limit Reached \\(${SAVED_MATCH_TABLES_LIMIT}/${SAVED_MATCH_TABLES_LIMIT}\\)`,
      ),
    }) as HTMLButtonElement;
    assert.equal(saveBtn.disabled, true);
    assert.ok(screen.getByText(/xGD \+1\.50/));
    assert.ok(screen.getByText(/xGD -0\.80/));
    assert.ok(screen.getAllByText(/No xG/).length >= 1);
  } finally {
    harness.cleanup();
  }
});

test('SavedMatchTablesBar create flow handles error display, error clear, Escape cancel, and success', () => {
  const harness = createComponentTestHarness();
  try {
    let saveAttempts = 0;
    let lastSavedName = '';
    render(
      <SavedMatchTablesBar
        {...makeProps({
          onSaveCurrentView: (name) => {
            saveAttempts += 1;
            lastSavedName = name;
            if (saveAttempts === 1) return { ok: false, error: 'Duplicate table name.' };
            if (saveAttempts === 2) return { ok: false };
            return { ok: true };
          },
        })}
      />,
    );

    // Open create form
    fireEvent.click(screen.getByRole('button', { name: /Save Current View/i }));
    const input = screen.getByLabelText('Saved record table name') as HTMLInputElement;

    // Failed create with explicit error message
    fireEvent.change(input, { target: { value: 'Home League' } });
    fireEvent.submit(input.closest('form')!);
    assert.equal(screen.getByRole('alert').textContent, 'Duplicate table name.');

    // Typing clears error
    fireEvent.change(input, { target: { value: 'Away League' } });
    assert.equal(screen.queryByRole('alert'), null);

    // Failed create with fallback default error message
    fireEvent.submit(input.closest('form')!);
    assert.equal(screen.getByRole('alert').textContent, 'Could not save record table.');

    // Escape cancels create form
    fireEvent.keyDown(input, { key: 'Escape' });
    assert.equal(screen.queryByLabelText('Saved record table name'), null);

    // Reopen, cancel via Cancel button
    fireEvent.click(screen.getByRole('button', { name: /Save Current View/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(screen.queryByLabelText('Saved record table name'), null);

    // Reopen and succeed
    fireEvent.click(screen.getByRole('button', { name: /Save Current View/i }));
    const input2 = screen.getByLabelText('Saved record table name') as HTMLInputElement;
    fireEvent.change(input2, { target: { value: 'Home 4-3-3' } });
    fireEvent.submit(input2.closest('form')!);
    assert.equal(lastSavedName, 'Home 4-3-3');
    assert.equal(screen.queryByLabelText('Saved record table name'), null);
    assert.match(
      screen.getByTestId('saved-match-tables-action-status').textContent ?? '',
      /Saved record table "Home 4-3-3"/,
    );
  } finally {
    harness.cleanup();
  }
});

test('SavedMatchTablesBar supports apply, inline rename validation/Escape/submit, and delete arm/cancel/confirm', () => {
  const harness = createComponentTestHarness();
  try {
    const applied: string[] = [];
    const renamed: Array<{ id: string; nextName: string }> = [];
    const deleted: string[] = [];

    const summary1 = makeSummary('t1', 'Home Form', { filters: { venue: 'all' } });
    const summary2 = makeSummary('t2', 'Cup Runs', { filters: { competition: 'cup' } });

    render(
      <SavedMatchTablesBar
        {...makeProps({
          summaries: [summary1, summary2],
          onApplyTable: (table) => applied.push(table.id),
          onRenameTable: (id, nextName) => renamed.push({ id, nextName }),
          onDeleteTable: (id) => deleted.push(id),
        })}
      />,
    );

    // Apply table callback
    fireEvent.click(screen.getByRole('button', { name: /^Home Form/i }));
    assert.deepEqual(applied, ['t1']);
    assert.match(
      screen.getByTestId('saved-match-tables-action-status').textContent ?? '',
      /Applied saved record table "Home Form"/,
    );

    // Start rename -> blank validation error -> clear error -> Escape cancel
    fireEvent.click(screen.getByRole('button', { name: 'Rename Home Form' }));
    const renameInput = screen.getByLabelText('Rename Home Form') as HTMLInputElement;
    fireEvent.change(renameInput, { target: { value: '   ' } });
    fireEvent.submit(renameInput.closest('form')!);
    assert.equal(
      screen.getByRole('alert').textContent,
      'Enter a name for this saved record table.',
    );

    fireEvent.change(renameInput, { target: { value: 'Home Fortress' } });
    assert.equal(screen.queryByRole('alert'), null);

    fireEvent.keyDown(renameInput, { key: 'Escape' });
    assert.equal(screen.queryByRole('textbox', { name: 'Rename Home Form' }), null);

    // Start rename again -> Cancel button -> reopen and submit
    fireEvent.click(screen.getByRole('button', { name: 'Rename Home Form' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(screen.queryByRole('textbox', { name: 'Rename Home Form' }), null);

    fireEvent.click(screen.getByRole('button', { name: 'Rename Home Form' }));
    const renameInput2 = screen.getByLabelText('Rename Home Form') as HTMLInputElement;
    fireEvent.change(renameInput2, { target: { value: '  Home Fortress  ' } });
    fireEvent.submit(renameInput2.closest('form')!);
    assert.deepEqual(renamed, [{ id: 't1', nextName: 'Home Fortress' }]);

    // Arm delete -> cancel -> re-arm -> confirm
    fireEvent.click(screen.getByRole('button', { name: 'Delete Cup Runs' }));
    assert.ok(screen.getByRole('button', { name: 'Confirm Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(screen.queryByRole('button', { name: 'Confirm Delete' }), null);

    fireEvent.click(screen.getByRole('button', { name: 'Delete Cup Runs' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    assert.deepEqual(deleted, ['t2']);
  } finally {
    harness.cleanup();
  }
});

test('R948: SavedMatchTablesBar honors defaultExpanded={false} even when saved tables exist', () => {
  const harness = createComponentTestHarness();
  try {
    const summaries = [makeSummary('t1', 'Home Form'), makeSummary('t2', 'Cup Runs')];
    render(<SavedMatchTablesBar {...makeProps({ summaries, defaultExpanded: false })} />);

    const disclosure = screen.getByRole('button', { name: /Saved Record Tables \(2\)/i });
    assert.equal(disclosure.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByRole('button', { name: /^Home Form/i }), null);

    fireEvent.click(disclosure);
    assert.equal(disclosure.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByRole('button', { name: /^Home Form/i }));
    assert.ok(screen.getByRole('button', { name: /^Cup Runs/i }));
  } finally {
    harness.cleanup();
  }
});
