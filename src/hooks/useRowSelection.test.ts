import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  isEveryIdSelected,
  isSomeIdSelected,
  pruneSelectionIds,
  selectAllIds,
  toggleAllSelectionIds,
  toggleSelectionId,
  useRowSelection,
} from './useRowSelection.ts';

test('toggleSelectionId adds an absent id and removes a present id without mutating input', () => {
  const initial = new Set<string>(['p1']);
  const added = toggleSelectionId(initial, 'p2');
  assert.deepEqual([...added], ['p1', 'p2']);
  assert.deepEqual([...initial], ['p1']);

  const removed = toggleSelectionId(added, 'p1');
  assert.deepEqual([...removed], ['p2']);
});

test('selectAllIds merges non-empty ids into the selection set', () => {
  const next = selectAllIds(new Set(['p1']), ['p1', 'p2', '', 'p3']);
  assert.deepEqual([...next], ['p1', 'p2', 'p3']);
});

test('isEveryIdSelected and isSomeIdSelected distinguish empty, partial, and full selection', () => {
  const empty = new Set<string>();
  assert.equal(isEveryIdSelected(empty, []), false);
  assert.equal(isSomeIdSelected(empty, []), false);

  const partial = new Set<string>(['p1']);
  assert.equal(isEveryIdSelected(partial, ['p1', 'p2']), false);
  assert.equal(isSomeIdSelected(partial, ['p1', 'p2']), true);

  const full = new Set<string>(['p1', 'p2']);
  assert.equal(isEveryIdSelected(full, ['p1', 'p2']), true);
  assert.equal(isSomeIdSelected(full, ['p1', 'p2']), false);
});

test('toggleAllSelectionIds selects all visible ids or clears only visible ids when all are selected', () => {
  // Empty ids returns a shallow copy unchanged
  const unchanged = toggleAllSelectionIds(new Set(['p9']), []);
  assert.deepEqual([...unchanged], ['p9']);

  // Partial -> selects all visible ids while preserving off-filter selection
  const selectedAll = toggleAllSelectionIds(new Set(['p9', 'p1']), ['p1', 'p2', '']);
  assert.deepEqual([...selectedAll], ['p9', 'p1', 'p2']);

  // Full visible -> unselects only visible ids, preserving p9
  const clearedVisible = toggleAllSelectionIds(selectedAll, ['p1', 'p2']);
  assert.deepEqual([...clearedVisible], ['p9']);
});

test('pruneSelectionIds drops ids no longer in the valid universe', () => {
  const pruned = pruneSelectionIds(new Set(['p1', 'p2', 'p3']), new Set(['p2', 'p4']));
  assert.deepEqual([...pruned], ['p2']);
});

test('useRowSelection initializes empty with working predicates', () => {
  const holder: { current: ReturnType<typeof useRowSelection> | null } = { current: null };
  function Probe() {
    holder.current = useRowSelection();
    return React.createElement('span', null, String(holder.current.selectedCount));
  }
  const html = renderToStaticMarkup(React.createElement(Probe));
  assert.equal(html, '<span>0</span>');
  const snapshot = holder.current;
  assert.ok(snapshot);
  assert.equal(snapshot.selectedCount, 0);
  assert.equal(snapshot.isSelected('p1'), false);
  assert.equal(snapshot.isAllSelected(['p1']), false);
  assert.equal(snapshot.isIndeterminate(['p1']), false);
});
