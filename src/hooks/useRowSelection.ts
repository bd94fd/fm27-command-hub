/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared multi-row selection state for SquadDataTable and ShortlistView.
 * Pure set transitions are exported separately so unit tests can verify
 * every edge case directly without a DOM.
 */

import { useCallback, useState } from 'react';

export function toggleSelectionId(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
}

export function selectAllIds(selected: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  const next = new Set(selected);
  for (const id of ids) {
    if (id) next.add(id);
  }
  return next;
}

export function isEveryIdSelected(selected: ReadonlySet<string>, ids: readonly string[]): boolean {
  if (ids.length === 0) return false;
  return ids.every((id) => selected.has(id));
}

export function isSomeIdSelected(selected: ReadonlySet<string>, ids: readonly string[]): boolean {
  if (ids.length === 0) return false;
  let matched = 0;
  for (const id of ids) {
    if (selected.has(id)) matched += 1;
  }
  return matched > 0 && matched < ids.length;
}

export function toggleAllSelectionIds(
  selected: ReadonlySet<string>,
  ids: readonly string[],
): Set<string> {
  if (ids.length === 0) return new Set(selected);
  const next = new Set(selected);
  if (isEveryIdSelected(selected, ids)) {
    for (const id of ids) {
      next.delete(id);
    }
  } else {
    for (const id of ids) {
      if (id) next.add(id);
    }
  }
  return next;
}

export function pruneSelectionIds(
  selected: ReadonlySet<string>,
  validIds: ReadonlySet<string>,
): Set<string> {
  const next = new Set<string>();
  for (const id of selected) {
    if (validIds.has(id)) next.add(id);
  }
  return next;
}

export interface RowSelectionState {
  selectedIds: ReadonlySet<string>;
  selectedCount: number;
  isSelected: (id: string) => boolean;
  toggle: (id: string) => void;
  selectAll: (ids: readonly string[]) => void;
  toggleAll: (ids: readonly string[]) => void;
  clear: () => void;
  prune: (validIds: ReadonlySet<string>) => void;
  isAllSelected: (ids: readonly string[]) => boolean;
  isIndeterminate: (ids: readonly string[]) => boolean;
}

export function useRowSelection(): RowSelectionState {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const isSelected = useCallback((id: string) => selectedIds.has(id), [selectedIds]);

  const toggle = useCallback((id: string) => {
    setSelectedIds((prev) => toggleSelectionId(prev, id));
  }, []);

  const selectAll = useCallback((ids: readonly string[]) => {
    setSelectedIds((prev) => selectAllIds(prev, ids));
  }, []);

  const toggleAll = useCallback((ids: readonly string[]) => {
    setSelectedIds((prev) => toggleAllSelectionIds(prev, ids));
  }, []);

  const clear = useCallback(() => {
    setSelectedIds((prev) => (prev.size === 0 ? prev : new Set()));
  }, []);

  const prune = useCallback((validIds: ReadonlySet<string>) => {
    setSelectedIds((prev) => {
      const next = pruneSelectionIds(prev, validIds);
      return next.size === prev.size ? prev : next;
    });
  }, []);

  const isAllSelected = useCallback(
    (ids: readonly string[]) => isEveryIdSelected(selectedIds, ids),
    [selectedIds],
  );

  const isIndeterminate = useCallback(
    (ids: readonly string[]) => isSomeIdSelected(selectedIds, ids),
    [selectedIds],
  );

  return {
    selectedIds,
    selectedCount: selectedIds.size,
    isSelected,
    toggle,
    selectAll,
    toggleAll,
    clear,
    prune,
    isAllSelected,
    isIndeterminate,
  };
}
