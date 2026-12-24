/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import type { ShortlistRecord } from '../../types/fm27';
import {
  EXPIRING_MARKET_LIST_ID,
  IN_GAME_SHORTLIST_ID,
  RELEASE_CLAUSES_MARKET_LIST_ID,
  SURPLUS_POOL_MARKET_LIST_ID,
  ShortlistSwitcherStrip,
} from './ShortlistSwitcherStrip';

const CUSTOM_LISTS: ShortlistRecord[] = [
  {
    id: 'sl-1',
    name: 'Summer Wingbacks',
    description: 'Left-footed depth',
    playerIds: ['101', '102'],
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'sl-2',
    name: 'U21 Prospects',
    description: '',
    playerIds: [],
    createdAt: '2026-01-02T00:00:00Z',
  },
];

describe('ShortlistSwitcherStrip interactive controls', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('switches between built-in market lists and custom shortlists, and deletes custom lists', () => {
    const selected: string[] = [];
    const deleted: string[] = [];

    render(
      <ShortlistSwitcherStrip
        inGameCount={14}
        expiringMarketCount={8}
        releaseClausesCount={3}
        surplusPoolCount={25}
        shortlists={CUSTOM_LISTS}
        activeListId={IN_GAME_SHORTLIST_ID}
        onSelectList={(id) => selected.push(id)}
        onDeleteShortlist={(id) => deleted.push(id)}
        embedded
      />,
    );

    const inGameBtn = screen.getByRole('button', { name: 'In-Game Shortlist (14)' });
    assert.equal(inGameBtn.getAttribute('aria-pressed'), 'true');

    fireEvent.click(inGameBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Expiring (8)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Release Clauses (3)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Surplus / League Pool (25)' }));
    fireEvent.click(screen.getByRole('button', { name: /^Summer Wingbacks/ }));

    assert.deepEqual(selected, [
      IN_GAME_SHORTLIST_ID,
      EXPIRING_MARKET_LIST_ID,
      RELEASE_CLAUSES_MARKET_LIST_ID,
      SURPLUS_POOL_MARKET_LIST_ID,
      'sl-1',
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Delete Summer Wingbacks' }));
    assert.deepEqual(deleted, ['sl-1']);
  });

  test('opens New List form, validates trimmed name, submits, and supports cancel reset', () => {
    const created: Array<{ name: string; note: string }> = [];

    render(
      <ShortlistSwitcherStrip
        inGameCount={5}
        shortlists={CUSTOM_LISTS}
        activeListId="sl-1"
        onSelectList={() => {}}
        onCreateShortlist={(name, note) => created.push({ name, note })}
      />,
    );

    const newListBtn = screen.getByRole('button', { name: 'New List' });
    assert.equal(newListBtn.getAttribute('aria-expanded'), 'false');

    // Open form
    fireEvent.click(newListBtn);
    assert.equal(newListBtn.getAttribute('aria-expanded'), 'true');

    const nameInput = screen.getByLabelText('Custom shortlist name') as HTMLInputElement;
    const noteInput = screen.getByLabelText('Custom shortlist note') as HTMLInputElement;
    const submitBtn = screen.getByRole('button', { name: 'Create List' }) as HTMLButtonElement;
    assert.equal(submitBtn.disabled, true);

    // Submitting whitespace-only does not call callback
    fireEvent.change(nameInput, { target: { value: '   ' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Create custom shortlist' }));
    assert.equal(created.length, 0);

    // Cancel closes form and resets draft values
    fireEvent.change(nameInput, { target: { value: 'Draft' } });
    fireEvent.change(noteInput, { target: { value: 'Note' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel creating shortlist' }));
    assert.equal(screen.queryByRole('form', { name: 'Create custom shortlist' }), null);

    // Reopen and submit valid trimmed values
    fireEvent.click(newListBtn);
    const freshName = screen.getByLabelText('Custom shortlist name') as HTMLInputElement;
    const freshNote = screen.getByLabelText('Custom shortlist note') as HTMLInputElement;
    assert.equal(freshName.value, '');
    assert.equal(freshNote.value, '');

    fireEvent.change(freshName, { target: { value: '  January Strikers  ' } });
    fireEvent.change(freshNote, { target: { value: '  Pace >= 15  ' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Create custom shortlist' }));

    assert.deepEqual(created, [{ name: 'January Strikers', note: 'Pace >= 15' }]);
    assert.equal(screen.queryByRole('form', { name: 'Create custom shortlist' }), null);
  });
});
