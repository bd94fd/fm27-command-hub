/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure helpers for R120 in-place Player & Staff switching inside detail sheets.
 * Switching from one player to another keeps the active tab (e.g. Contract or
 * Attributes) locked instead of bouncing back to Overview.
 */

export interface EntitySwitchNeighbors<T> {
  index: number;
  total: number;
  prev: T | null;
  next: T | null;
}

/**
 * Resolves the current index and immediate previous/next neighbours in an
 * ordered list, stopping cleanly at index `0` and `total - 1`.
 */
export function resolveEntitySwitchNeighbors<T extends { id: string }>(
  items: readonly T[],
  currentId: string,
): EntitySwitchNeighbors<T> {
  const total = items.length;
  const index = items.findIndex((item) => item.id === currentId);
  if (index === -1) {
    return { index: -1, total, prev: null, next: null };
  }
  return {
    index,
    total,
    prev: index > 0 ? items[index - 1] : null,
    next: index < total - 1 ? items[index + 1] : null,
  };
}

/**
 * Filters switchable players or staff by name or secondary label (e.g. position
 * or role), case-insensitively.
 */
export function filterSwitchableEntities<T extends { name: string }>(
  items: readonly T[],
  query: string,
  getSubtitle?: (item: T) => string,
): T[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [...items];
  return items.filter((item) => {
    if (item.name.toLowerCase().includes(trimmed)) return true;
    const sub = getSubtitle ? getSubtitle(item).toLowerCase() : '';
    return sub.includes(trimmed);
  });
}

/**
 * Returns true only when opening a detail sheet fresh (or closing it), and
 * false when switching directly from one player to another so the manager stays
 * locked on their current tab (e.g. Contract, Attributes, or Engine & Charts).
 */
export function shouldResetDetailTabOnPlayerChange(
  prevPlayerId: string | null,
  nextPlayerId: string | null,
): boolean {
  if (nextPlayerId === null) return true;
  if (prevPlayerId === null) return true;
  return false;
}
