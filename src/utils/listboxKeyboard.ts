/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared keyboard navigation utility for ARIA `role="listbox"` controls with
 * roving `tabIndex` on `role="option"` items (WCAG 2.1.1 / 4.1.2).
 */

export interface ListboxKeyEvent {
  key: string;
  preventDefault: () => void;
}

export interface ListboxKeyDownOptions {
  event: ListboxKeyEvent;
  activeIndex: number;
  count: number;
  onActiveIndexChange: (nextIndex: number) => void;
  onSelect: (index: number) => void;
  focusOption?: (index: number) => void;
}

/**
 * Computes the next option index for ArrowDown, ArrowUp, Home, and End keys,
 * wrapping cleanly at list boundaries. Returns `null` for other keys or empty lists.
 */
export function getNextListboxIndex(
  currentIndex: number,
  count: number,
  key: string,
): number | null {
  if (count <= 0) return null;
  if (key === 'ArrowDown') {
    return currentIndex < 0 ? 0 : (currentIndex + 1) % count;
  }
  if (key === 'ArrowUp') {
    return currentIndex < 0 ? count - 1 : (currentIndex - 1 + count) % count;
  }
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return count - 1;
  }
  return null;
}

export function isListboxSelectionKey(key: string): boolean {
  return key === 'Enter' || key === ' ' || key === 'Spacebar';
}

export function getOptionTabIndex(index: number, activeIndex: number): 0 | -1 {
  return index === activeIndex ? 0 : -1;
}

/**
 * Handles ArrowDown, ArrowUp, Home, End, Enter, and Space on a `role="option"`
 * inside a `role="listbox"`. Returns `true` when the key was handled.
 */
export function handleListboxKeyDown({
  event,
  activeIndex,
  count,
  onActiveIndexChange,
  onSelect,
  focusOption,
}: ListboxKeyDownOptions): boolean {
  const nextIndex = getNextListboxIndex(activeIndex, count, event.key);
  if (nextIndex !== null) {
    event.preventDefault();
    onActiveIndexChange(nextIndex);
    focusOption?.(nextIndex);
    return true;
  }
  if (isListboxSelectionKey(event.key)) {
    event.preventDefault();
    if (activeIndex >= 0 && activeIndex < count) {
      onSelect(activeIndex);
    }
    return true;
  }
  return false;
}
