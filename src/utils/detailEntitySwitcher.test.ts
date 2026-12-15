import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterSwitchableEntities,
  resolveEntitySwitchNeighbors,
  shouldResetDetailTabOnPlayerChange,
} from './detailEntitySwitcher';

const SAMPLE = [
  { id: 'p1', name: 'Tom De Smet', pos: 'GK' },
  { id: 'p2', name: 'Bram Peeters', pos: 'DC' },
  { id: 'p3', name: 'Jelle Van Damme', pos: 'ST' },
];

test('R120: resolveEntitySwitchNeighbors steps prev/next and stops cleanly at both ends', () => {
  const first = resolveEntitySwitchNeighbors(SAMPLE, 'p1');
  assert.equal(first.index, 0);
  assert.equal(first.total, 3);
  assert.equal(first.prev, null);
  assert.equal(first.next?.id, 'p2');

  const middle = resolveEntitySwitchNeighbors(SAMPLE, 'p2');
  assert.equal(middle.index, 1);
  assert.equal(middle.prev?.id, 'p1');
  assert.equal(middle.next?.id, 'p3');

  const last = resolveEntitySwitchNeighbors(SAMPLE, 'p3');
  assert.equal(last.index, 2);
  assert.equal(last.prev?.id, 'p2');
  assert.equal(last.next, null);

  const missing = resolveEntitySwitchNeighbors(SAMPLE, 'unknown');
  assert.equal(missing.index, -1);
  assert.equal(missing.prev, null);
  assert.equal(missing.next, null);
});

test('R120: filterSwitchableEntities filters by name or subtitle case-insensitively', () => {
  assert.equal(filterSwitchableEntities(SAMPLE, '', (p) => p.pos).length, 3);
  assert.deepEqual(
    filterSwitchableEntities(SAMPLE, 'peet', (p) => p.pos).map((p) => p.id),
    ['p2'],
  );
  assert.deepEqual(
    filterSwitchableEntities(SAMPLE, 'st', (p) => p.pos).map((p) => p.id),
    ['p3'],
  );
  assert.deepEqual(
    filterSwitchableEntities(SAMPLE, 'zzz', (p) => p.pos),
    [],
  );
});

test('R120: shouldResetDetailTabOnPlayerChange preserves active tab when switching players in place', () => {
  // Opening fresh from closed -> reset to Overview
  assert.equal(shouldResetDetailTabOnPlayerChange(null, 'p1'), true);
  // Closing -> reset
  assert.equal(shouldResetDetailTabOnPlayerChange('p1', null), true);
  // Switching from p1 to p2 while open -> stay on current tab (e.g. Contract)
  assert.equal(shouldResetDetailTabOnPlayerChange('p1', 'p2'), false);
  // Same player re-rendered -> stay on current tab
  assert.equal(shouldResetDetailTabOnPlayerChange('p1', 'p1'), false);
});
