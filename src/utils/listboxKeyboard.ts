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
  stopPropagation?: () => void;
}

export type VerticalNavRoleMode = 'menu' | 'listbox';

export interface NavigableItemLike {
  tabIndex: number;
  disabled?: boolean;
  getAttribute?: (name: string) => string | null;
  getClientRects?: () => ArrayLike<unknown>;
  closest?: (selector: string) => Element | null;
  focus: () => void;
}

export interface NavigableContainerLike {
  querySelectorAll: <E extends Element = Element>(selectors: string) => NodeListOf<E>;
}

export interface VerticalNavKeyDownOptions {
  event: ListboxKeyEvent;
  container: NavigableContainerLike | null;
  roleMode: VerticalNavRoleMode;
  activeElement: EventTarget | null;
}

export interface ListboxKeyDownOptions {
  event: ListboxKeyEvent;
  activeIndex: number;
  count: number;
  onActiveIndexChange: (nextIndex: number) => void;
  onSelect: (index: number) => void;
  focusOption?: (index: number) => void;
}

const ROLE_ITEM_SELECTORS: Record<VerticalNavRoleMode, string> = {
  menu: '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]',
  listbox: '[role="option"]',
};

export function isNavigableItemDisabled(item: NavigableItemLike): boolean {
  if (item.disabled === true) return true;
  if (typeof item.getAttribute === 'function') {
    if (item.getAttribute('disabled') !== null) return true;
    if (item.getAttribute('aria-disabled') === 'true') return true;
  }
  return false;
}

function isTextInputElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const tagName = (target as { tagName?: unknown }).tagName;
  if (typeof tagName !== 'string') return false;
  const upper = tagName.toUpperCase();
  return upper === 'INPUT' || upper === 'TEXTAREA';
}

/**
 * Returns visible role items inside `container` for the requested ARIA role mode,
 * excluding hidden (`getClientRects().length === 0`) and `aria-hidden="true"` nodes.
 */
export function getNavigableRoleItems(
  container: NavigableContainerLike | null,
  roleMode: VerticalNavRoleMode,
): NavigableItemLike[] {
  if (!container) return [];
  const raw = Array.from(
    container.querySelectorAll<Element>(ROLE_ITEM_SELECTORS[roleMode]),
  ) as unknown as NavigableItemLike[];
  return raw.filter((item) => {
    if (typeof item.getClientRects === 'function' && item.getClientRects().length === 0) {
      return false;
    }
    if (typeof item.closest === 'function' && item.closest('[aria-hidden="true"]')) {
      return false;
    }
    return true;
  });
}

/**
 * Computes the next enabled item index for ArrowDown, ArrowUp, Home, and End keys,
 * wrapping at list boundaries and skipping disabled / aria-disabled="true" items.
 */
export function getNextEnabledIndex(
  currentIndex: number,
  items: readonly NavigableItemLike[],
  key: string,
): number | null {
  const count = items.length;
  if (count === 0) return null;

  if (key === 'Home') {
    for (let i = 0; i < count; i += 1) {
      if (!isNavigableItemDisabled(items[i])) return i;
    }
    return null;
  }

  if (key === 'End') {
    for (let i = count - 1; i >= 0; i -= 1) {
      if (!isNavigableItemDisabled(items[i])) return i;
    }
    return null;
  }

  if (key === 'ArrowDown') {
    const start = currentIndex < 0 || currentIndex >= count ? -1 : currentIndex;
    for (let step = 1; step <= count; step += 1) {
      const candidate = (start + step) % count;
      if (!isNavigableItemDisabled(items[candidate])) return candidate;
    }
    return null;
  }

  if (key === 'ArrowUp') {
    const start = currentIndex < 0 || currentIndex >= count ? 0 : currentIndex;
    for (let step = 1; step <= count; step += 1) {
      const candidate = (start - step + count) % count;
      if (!isNavigableItemDisabled(items[candidate])) return candidate;
    }
    return null;
  }

  return null;
}

/**
 * Updates roving `tabIndex` so only the active enabled item has `tabIndex = 0`
 * and all other items (including disabled items) have `tabIndex = -1`.
 */
export function syncRovingTabIndex(
  items: readonly NavigableItemLike[],
  activeIndex: number,
): number {
  let resolvedIndex =
    activeIndex >= 0 && activeIndex < items.length && !isNavigableItemDisabled(items[activeIndex])
      ? activeIndex
      : -1;
  if (resolvedIndex === -1) {
    resolvedIndex = items.findIndex((item) => !isNavigableItemDisabled(item));
  }
  for (let i = 0; i < items.length; i += 1) {
    items[i].tabIndex = i === resolvedIndex ? 0 : -1;
  }
  return resolvedIndex;
}

/**
 * Shared vertical keyboard traversal for ARIA `role="menu"` and `role="listbox"`
 * popovers. Supports ArrowDown, ArrowUp, Home, and End (preserving Home/End text
 * caret movement inside `<input>` / `<textarea>`), skips disabled items and
 * non-item nodes such as `role="separator"`, and maintains roving `tabIndex`.
 */
export function handleVerticalNavKeyDown({
  event,
  container,
  roleMode,
  activeElement,
}: VerticalNavKeyDownOptions): boolean {
  if (
    event.key !== 'ArrowDown' &&
    event.key !== 'ArrowUp' &&
    event.key !== 'Home' &&
    event.key !== 'End'
  ) {
    return false;
  }

  if ((event.key === 'Home' || event.key === 'End') && isTextInputElement(activeElement)) {
    return false;
  }

  const items = getNavigableRoleItems(container, roleMode);
  if (items.length === 0) return false;

  const currentIndex = items.indexOf(activeElement as unknown as NavigableItemLike);
  const nextIndex = getNextEnabledIndex(currentIndex, items, event.key);
  if (nextIndex === null) return false;

  event.preventDefault();
  event.stopPropagation?.();
  syncRovingTabIndex(items, nextIndex);
  items[nextIndex].focus();
  return true;
}

/**
 * Computes the next option index for ArrowDown, ArrowUp, Home, and End keys,
 * wrapping cleanly at list boundaries. Returns `null` for other keys or empty lists.
 * Pass `{ includeHomeEnd: false }` for editable combobox inputs so Home/End keep
 * native text-caret movement.
 */
export function getNextListboxIndex(
  currentIndex: number,
  count: number,
  key: string,
  options?: { includeHomeEnd?: boolean },
): number | null {
  if (count <= 0) return null;
  const includeHomeEnd = options?.includeHomeEnd ?? true;
  if (key === 'ArrowDown') {
    return currentIndex < 0 ? 0 : (currentIndex + 1) % count;
  }
  if (key === 'ArrowUp') {
    return currentIndex < 0 ? count - 1 : (currentIndex - 1 + count) % count;
  }
  if (key === 'Home') {
    return includeHomeEnd ? 0 : null;
  }
  if (key === 'End') {
    return includeHomeEnd ? count - 1 : null;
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
