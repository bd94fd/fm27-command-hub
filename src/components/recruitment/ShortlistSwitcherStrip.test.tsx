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
} from '../../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../../test/focusPreservation';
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
    assert.ok(inGameBtn.className.split(/\s+/).includes('rounded-lg'));
    assert.ok(!inGameBtn.className.includes('rounded-full'));

    const expiringBtn = screen.getByRole('button', { name: 'Expiring (8)' });
    const releaseBtn = screen.getByRole('button', { name: 'Release Clauses (3)' });
    const surplusBtn = screen.getByRole('button', { name: 'Surplus / League Pool (25)' });
    const customBtn = screen.getByRole('button', { name: /^Summer Wingbacks/ });
    const deleteCustomBtn = screen.getByRole('button', { name: 'Delete Summer Wingbacks' });
    for (const btn of [expiringBtn, releaseBtn, surplusBtn]) {
      assert.ok(btn.className.split(/\s+/).includes('rounded-lg'));
      assert.ok(!btn.className.includes('rounded-full'));
    }
    assert.ok(customBtn.className.split(/\s+/).includes('rounded-l-lg'));
    assert.ok(deleteCustomBtn.className.split(/\s+/).includes('rounded-r-lg'));
    assert.ok(customBtn.parentElement?.className.split(/\s+/).includes('rounded-lg'));

    fireEvent.click(inGameBtn);
    fireEvent.click(expiringBtn);
    fireEvent.click(releaseBtn);
    fireEvent.click(surplusBtn);
    fireEvent.click(customBtn);

    assert.deepEqual(selected, [
      IN_GAME_SHORTLIST_ID,
      EXPIRING_MARKET_LIST_ID,
      RELEASE_CLAUSES_MARKET_LIST_ID,
      SURPLUS_POOL_MARKET_LIST_ID,
      'sl-1',
    ]);

    fireEvent.click(deleteCustomBtn);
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

  test('R880 WCAG 2.2 SC 2.4.3: deleting shortlists and submitting or canceling New List preserves focus', () => {
    function StatefulSwitcher() {
      const [lists, setLists] = useState<ShortlistRecord[]>(CUSTOM_LISTS);
      const [activeId, setActiveId] = useState<string>('sl-1');
      return (
        <ShortlistSwitcherStrip
          inGameCount={5}
          shortlists={lists}
          activeListId={activeId}
          onSelectList={setActiveId}
          onCreateShortlist={(name, description) =>
            setLists((prev) => [
              ...prev,
              {
                id: `sl-${prev.length + 10}`,
                name,
                description,
                playerIds: [],
                createdAt: '2026-01-03T00:00:00Z',
              },
            ])
          }
          onDeleteShortlist={(id) => {
            setLists((prev) => prev.filter((item) => item.id !== id));
            if (activeId === id) setActiveId(IN_GAME_SHORTLIST_ID);
          }}
        />
      );
    }

    render(<StatefulSwitcher />);

    // 1. Deleting first custom list focuses neighbor custom list chip
    const deleteFirst = screen.getByRole('button', { name: 'Delete Summer Wingbacks' });
    activateAndAssertFocusPreserved(deleteFirst, {
      label: 'deleting first custom shortlist',
      expectTarget: (el) => /^U21 Prospects/.test(el.textContent?.trim() ?? ''),
      expectedDescription: 'neighbor custom shortlist chip (U21 Prospects)',
    });

    // 2. Deleting last remaining custom list focuses In-Game Shortlist
    const deleteLast = screen.getByRole('button', { name: 'Delete U21 Prospects' });
    activateAndAssertFocusPreserved(deleteLast, {
      label: 'deleting last custom shortlist',
      expectTarget: (el) => /^In-Game Shortlist/.test(el.textContent?.trim() ?? ''),
      expectedDescription: 'In-Game Shortlist chip',
    });

    // 3. Canceling New List restores focus to New List button
    const newListBtn = screen.getByRole('button', { name: 'New List' });
    fireEvent.click(newListBtn);
    const cancelBtn = screen.getByRole('button', { name: 'Cancel creating shortlist' });
    activateAndAssertFocusPreserved(cancelBtn, {
      label: 'canceling New List form',
      expectTarget: (el) => el === newListBtn,
      expectedDescription: 'New List button',
    });

    // 4. Submitting Create List restores focus to New List button
    fireEvent.click(newListBtn);
    fireEvent.change(screen.getByLabelText('Custom shortlist name'), {
      target: { value: 'Winter Targets' },
    });
    const submitBtn = screen.getByRole('button', { name: 'Create List' });
    activateAndAssertFocusPreserved(submitBtn, {
      label: 'submitting Create List form',
      expectTarget: (el) => el === newListBtn,
      expectedDescription: 'New List button',
    });
  });
});
