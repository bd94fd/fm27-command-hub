/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { getBalancedGridItemClass, getBalancedGridLayout } from './balancedGrid';

describe('balancedGrid', () => {
  test('viewport mode maps 1 through 6+ cards to balanced desktop grids without orphan rows', () => {
    const g1 = getBalancedGridLayout(1, 'viewport');
    assert.equal(g1.containerClass, 'grid grid-cols-1 gap-3');
    assert.equal(g1.getItemClass(0), '');

    const g2 = getBalancedGridLayout(2, 'viewport');
    assert.equal(g2.containerClass, 'grid grid-cols-1 sm:grid-cols-2 gap-3');
    assert.equal(g2.getItemClass(0), '');
    assert.equal(g2.getItemClass(1), '');

    const g3 = getBalancedGridLayout(3, 'viewport');
    assert.equal(g3.containerClass, 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3');
    assert.equal(g3.getItemClass(0), '');
    assert.equal(g3.getItemClass(1), '');
    assert.equal(g3.getItemClass(2), 'sm:col-span-2 lg:col-span-1');

    const g4 = getBalancedGridLayout(4, 'viewport');
    assert.equal(g4.containerClass, 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3');
    for (let i = 0; i < 4; i += 1) {
      assert.equal(g4.getItemClass(i), '');
    }

    const g5 = getBalancedGridLayout(5, 'viewport');
    assert.equal(g5.containerClass, 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3');
    assert.equal(g5.getItemClass(0), 'lg:col-span-2');
    assert.equal(g5.getItemClass(1), 'lg:col-span-2');
    assert.equal(g5.getItemClass(2), 'lg:col-span-2');
    assert.equal(g5.getItemClass(3), 'lg:col-span-3');
    assert.equal(g5.getItemClass(4), 'sm:col-span-2 lg:col-span-3');

    const g6 = getBalancedGridLayout(6, 'viewport');
    assert.equal(g6.containerClass, 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3');
    for (let i = 0; i < 6; i += 1) {
      assert.equal(g6.getItemClass(i), '');
    }

    const g7 = getBalancedGridLayout(7, 'viewport');
    assert.equal(g7.containerClass, 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3');
    assert.equal(g7.getItemClass(5), '');
    assert.equal(g7.getItemClass(6), 'sm:col-span-2 lg:col-span-1');
  });

  test('container mode uses strictly monotonic @container rules without mixing viewport grid-cols or col-span', () => {
    for (const count of [1, 2, 3, 4, 5, 6, 7]) {
      const layout = getBalancedGridLayout(count, 'container');
      assert.doesNotMatch(layout.containerClass, /\b(?:sm|md|lg|xl):grid-cols-/);
      assert.ok(layout.containerClass.includes('grid-cols-1'));
      for (let i = 0; i < count; i += 1) {
        const cls = layout.getItemClass(i);
        assert.doesNotMatch(cls, /\b(?:sm|md|lg|xl):col-span-/);
      }
    }

    const c3 = getBalancedGridLayout(3, 'container');
    assert.equal(
      c3.containerClass,
      'grid grid-cols-1 @[15em]:grid-cols-2 @[36em]:grid-cols-3 gap-2 sm:gap-3',
    );
    assert.equal(c3.getItemClass(2), '@[15em]:col-span-2 @[36em]:col-span-1');

    const c4 = getBalancedGridLayout(4, 'container');
    assert.equal(
      c4.containerClass,
      'grid grid-cols-1 @[15em]:grid-cols-2 @[48em]:grid-cols-4 gap-2 sm:gap-3',
    );
    assert.equal(c4.getItemClass(3), '');

    const c5 = getBalancedGridLayout(5, 'container');
    assert.equal(
      c5.containerClass,
      'grid grid-cols-1 @[15em]:grid-cols-2 @[48em]:grid-cols-6 gap-2 sm:gap-3',
    );
    assert.equal(c5.getItemClass(0), '@[48em]:col-span-2');
    assert.equal(c5.getItemClass(1), '@[48em]:col-span-2');
    assert.equal(c5.getItemClass(2), '@[48em]:col-span-2');
    assert.equal(c5.getItemClass(3), '@[48em]:col-span-3');
    assert.equal(c5.getItemClass(4), '@[15em]:col-span-2 @[48em]:col-span-3');

    const c7 = getBalancedGridLayout(7, 'container');
    assert.equal(c7.getItemClass(6), '@[15em]:col-span-2 @[36em]:col-span-1');
  });

  test('handles non-positive counts and out-of-range indices safely', () => {
    const g0 = getBalancedGridLayout(0);
    assert.equal(g0.containerClass, 'grid grid-cols-1 gap-3');
    assert.equal(getBalancedGridItemClass(0, 0), '');
    assert.equal(getBalancedGridItemClass(4, -1), '');
    assert.equal(getBalancedGridItemClass(4, 4), '');
  });
});
