/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  COMPACT_SHELL_MEDIA_QUERY,
  MOBILE_MD_MEDIA_QUERY,
  MOBILE_SM_MEDIA_QUERY,
  REDUCED_MOTION_MEDIA_QUERY,
  isCompactTouchViewport,
  mediaQueryForBreakpoint,
  prefersReducedMotion,
} from './viewportBreakpoints';

describe('viewportBreakpoints (R954)', () => {
  test('prefersReducedMotion returns true when matchMedia matches REDUCED_MOTION_MEDIA_QUERY', () => {
    const queries: string[] = [];
    const result = prefersReducedMotion({
      matchMedia: (query) => {
        queries.push(query);
        return { matches: query === REDUCED_MOTION_MEDIA_QUERY };
      },
    });
    assert.equal(result, true);
    assert.deepEqual(queries, [REDUCED_MOTION_MEDIA_QUERY]);
  });

  test('prefersReducedMotion returns false when matchMedia does not match', () => {
    assert.equal(
      prefersReducedMotion({
        matchMedia: () => ({ matches: false }),
      }),
      false,
    );
  });

  test('prefersReducedMotion returns false when matchMedia is missing or win is null', () => {
    assert.equal(prefersReducedMotion({}), false);
    assert.equal(prefersReducedMotion(null), false);
  });

  test('prefersReducedMotion returns false without throwing when global window is undefined', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    try {
      Object.defineProperty(globalThis, 'window', {
        value: undefined,
        configurable: true,
        writable: true,
      });
      assert.equal(prefersReducedMotion(), false);
    } finally {
      if (descriptor) {
        Object.defineProperty(globalThis, 'window', descriptor);
      } else {
        delete (globalThis as { window?: unknown }).window;
      }
    }
  });

  test('prefersReducedMotion reads global window at call time when omitted', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    try {
      Object.defineProperty(globalThis, 'window', {
        value: {
          matchMedia: (query: string) => ({ matches: query === REDUCED_MOTION_MEDIA_QUERY }),
        },
        configurable: true,
        writable: true,
      });
      assert.equal(prefersReducedMotion(), true);
    } finally {
      if (descriptor) {
        Object.defineProperty(globalThis, 'window', descriptor);
      } else {
        delete (globalThis as { window?: unknown }).window;
      }
    }
  });

  test('mediaQueryForBreakpoint and isCompactTouchViewport preserve existing behavior', () => {
    assert.equal(mediaQueryForBreakpoint('sm'), MOBILE_SM_MEDIA_QUERY);
    assert.equal(mediaQueryForBreakpoint('md'), MOBILE_MD_MEDIA_QUERY);
    assert.equal(mediaQueryForBreakpoint('compact'), COMPACT_SHELL_MEDIA_QUERY);
    assert.equal(isCompactTouchViewport(null), false);
    assert.equal(isCompactTouchViewport({ innerWidth: 390 }), true);
    assert.equal(isCompactTouchViewport({ innerWidth: 1280 }), false);
  });
});
