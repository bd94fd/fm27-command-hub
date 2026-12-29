/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type BalancedGridMode = 'viewport' | 'container';

export interface BalancedGridLayout {
  readonly containerClass: string;
  readonly getItemClass: (index: number) => string;
}

const VIEWPORT_CONTAINERS = {
  1: 'grid grid-cols-1 gap-3',
  2: 'grid grid-cols-1 sm:grid-cols-2 gap-3',
  3: 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3',
  4: 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3',
  5: 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3',
  6: 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3',
} as const;

const CONTAINER_GRIDS = {
  1: 'grid grid-cols-1 gap-2 sm:gap-3',
  2: 'grid grid-cols-1 @[15em]:grid-cols-2 gap-2 sm:gap-3',
  3: 'grid grid-cols-1 @[15em]:grid-cols-2 @[36em]:grid-cols-3 gap-2 sm:gap-3',
  4: 'grid grid-cols-1 @[15em]:grid-cols-2 @[48em]:grid-cols-4 gap-2 sm:gap-3',
  5: 'grid grid-cols-1 @[15em]:grid-cols-2 @[48em]:grid-cols-6 gap-2 sm:gap-3',
  6: 'grid grid-cols-1 @[15em]:grid-cols-2 @[36em]:grid-cols-3 gap-2 sm:gap-3',
} as const;

/**
 * Returns static Tailwind v4 item span classes for a given item index inside a
 * balanced grid so neither narrow 2-column rows nor wide desktop rows leave
 * trailing orphan voids.
 */
export function getBalancedGridItemClass(
  count: number,
  index: number,
  mode: BalancedGridMode = 'viewport',
): string {
  const safeCount = Math.max(0, Math.floor(count));
  if (safeCount <= 1 || index < 0 || index >= safeCount) {
    return '';
  }

  if (mode === 'container') {
    if (safeCount === 3) {
      return index === 2 ? '@[15em]:col-span-2 @[36em]:col-span-1' : '';
    }
    if (safeCount === 5) {
      if (index < 3) return '@[48em]:col-span-2';
      if (index === 3) return '@[48em]:col-span-3';
      return '@[15em]:col-span-2 @[48em]:col-span-3';
    }
    if (safeCount >= 6 && safeCount % 2 === 1 && index === safeCount - 1) {
      return '@[15em]:col-span-2 @[36em]:col-span-1';
    }
    return '';
  }

  if (safeCount === 3) {
    return index === 2 ? 'sm:col-span-2 lg:col-span-1' : '';
  }
  if (safeCount === 5) {
    if (index < 3) return 'lg:col-span-2';
    if (index === 3) return 'lg:col-span-3';
    return 'sm:col-span-2 lg:col-span-3';
  }
  if (safeCount >= 6 && safeCount % 2 === 1 && index === safeCount - 1) {
    return 'sm:col-span-2 lg:col-span-1';
  }
  return '';
}

/**
 * Returns static Tailwind v4 container and item span helpers for dynamic card
 * counts from 1 to 6+ in either viewport (`sm:` / `lg:`) or `@container`
 * (`@[15em]` / `@[36em]` / `@[48em]`) mode.
 */
export function getBalancedGridLayout(
  count: number,
  mode: BalancedGridMode = 'viewport',
): BalancedGridLayout {
  const safeCount = Math.max(1, Math.floor(count));
  const key: 1 | 2 | 3 | 4 | 5 | 6 =
    safeCount === 1
      ? 1
      : safeCount === 2
        ? 2
        : safeCount === 3
          ? 3
          : safeCount === 4
            ? 4
            : safeCount === 5
              ? 5
              : 6;

  const containerClass = mode === 'container' ? CONTAINER_GRIDS[key] : VIEWPORT_CONTAINERS[key];

  return {
    containerClass,
    getItemClass: (index: number) => getBalancedGridItemClass(safeCount, index, mode),
  };
}
