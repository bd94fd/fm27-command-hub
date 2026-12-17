/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared focus management for portalled popover dialogs (WCAG 2.2 2.4.3 & 4.1.2):
 * moves focus into the dialog on open, traps Tab and focus inside when rendered
 * as a narrow-viewport modal backdrop, closes on Escape / outside pointer, and
 * restores focus to the trigger when closed via Close, Escape, or selection.
 */

import { useEffect, useRef } from 'react';
import {
  acquireBodyScrollLock,
  findFocusAnchor,
  getFocusableElements,
  releaseBodyScrollLock,
  trapTabKey,
  type TabKeyEvent,
} from '../utils/focusTrap';
import {
  getNavigableRoleItems,
  handleVerticalNavKeyDown,
  isNavigableItemDisabled,
  syncRovingTabIndex,
  type NavigableItemLike,
  type VerticalNavRoleMode,
} from '../utils/listboxKeyboard';
import { isTopModalLayer, pushModalLayer, removeModalLayer } from './useModalDialog';

export interface PopoverElementLike {
  contains: (node: Node | null) => boolean;
  focus: () => void;
  querySelectorAll: <E extends Element = Element>(selectors: string) => NodeListOf<E>;
  getClientRects?: () => ArrayLike<unknown>;
}

export interface PopoverKeyEventLike extends TabKeyEvent {
  stopPropagation: () => void;
}

export interface PopoverPointerEventLike {
  target: EventTarget | null;
}

export interface PopoverFocusEventLike {
  target: EventTarget | null;
}

export interface PopoverWindowLike {
  addEventListener: (
    type: 'keydown',
    listener: (event: PopoverKeyEventLike) => void,
    options?: boolean | AddEventListenerOptions,
  ) => void;
  removeEventListener: (
    type: 'keydown',
    listener: (event: PopoverKeyEventLike) => void,
    options?: boolean | EventListenerOptions,
  ) => void;
  requestAnimationFrame?: (callback: () => void) => number;
  cancelAnimationFrame?: (handle: number) => void;
}

export interface PopoverDocumentLike {
  activeElement: EventTarget | null;
  body: HTMLElement | null;
  contains?: (node: Node | null) => boolean;
  querySelector: <E extends Element = Element>(selectors: string) => E | null;
  addEventListener: (
    type: 'mousedown' | 'touchstart' | 'focusin',
    listener: (event: PopoverPointerEventLike) => void,
    options?: boolean | AddEventListenerOptions,
  ) => void;
  removeEventListener: (
    type: 'mousedown' | 'touchstart' | 'focusin',
    listener: (event: PopoverPointerEventLike) => void,
    options?: boolean | EventListenerOptions,
  ) => void;
}

export interface AttachPopoverFocusOptions {
  isNarrow: boolean;
  /** Whether Tab and focusin should be trapped inside the popover panel (defaults to `isNarrow`). */
  trapFocus?: boolean;
  autoFocus?: boolean;
  /** Optional ARIA role mode enabling vertical Arrow/Home/End navigation and roving tabIndex. */
  roleMode?: VerticalNavRoleMode;
  getPanel: () => PopoverElementLike | null;
  getTrigger: () => PopoverElementLike | null;
  onClose: () => void;
  shouldRestoreOnCleanup?: () => boolean;
  win?: PopoverWindowLike | null;
  doc?: PopoverDocumentLike | null;
}

/**
 * Moves focus to the first focusable descendant inside the popover panel,
 * falling back to the panel element itself (which must carry `tabIndex={-1}`).
 * When `roleMode` is specified, synchronizes roving `tabIndex` across role items
 * and focuses the first enabled `menuitem` (for `'menu'`) or the first focusable
 * control such as a search input / active `option` (for `'listbox'`).
 */
export function focusPopoverPanel(
  panel: PopoverElementLike | null,
  roleMode?: VerticalNavRoleMode,
): boolean {
  if (!panel) return false;
  if (roleMode === 'menu') {
    const items = getNavigableRoleItems(panel, 'menu');
    const firstEnabledIndex = syncRovingTabIndex(items, 0);
    if (firstEnabledIndex !== -1) {
      items[firstEnabledIndex].focus();
      return true;
    }
  } else if (roleMode === 'listbox') {
    const items = getNavigableRoleItems(panel, 'listbox');
    if (items.length > 0) {
      const selectedIndex = items.findIndex(
        (item) => !isNavigableItemDisabled(item) && item.getAttribute?.('aria-selected') === 'true',
      );
      syncRovingTabIndex(items, selectedIndex >= 0 ? selectedIndex : 0);
    }
  }
  const focusable = getFocusableElements(panel);
  const target = focusable[0] ?? panel;
  target.focus();
  return true;
}

/**
 * Attaches focus entry, narrow-viewport modal trapping, Escape dismissal,
 * outside-pointer dismissal, and focus restoration for a portalled popover.
 * Returns a cleanup function that tears down listeners and restores focus.
 */
export function attachPopoverFocusManagement({
  isNarrow,
  trapFocus = isNarrow,
  autoFocus = true,
  roleMode,
  getPanel,
  getTrigger,
  onClose,
  shouldRestoreOnCleanup = () => true,
  win = typeof window !== 'undefined' ? (window as unknown as PopoverWindowLike) : null,
  doc = typeof document !== 'undefined' ? (document as unknown as PopoverDocumentLike) : null,
}: AttachPopoverFocusOptions): () => void {
  if (!win || !doc) return () => {};

  const popoverLayerId = Symbol('popover-dialog');
  pushModalLayer(popoverLayerId, () => getPanel() as unknown as HTMLElement | null);

  if (isNarrow) {
    acquireBodyScrollLock(doc.body ? { body: doc.body } : null);
  }

  let panelHadFocus = false;
  let skipRestore = false;

  const focusInitial = () => {
    const panel = getPanel();
    if (focusPopoverPanel(panel, roleMode)) {
      panelHadFocus = true;
    }
  };

  let rafHandle: number | null = null;
  if (autoFocus) {
    focusInitial();
    if (typeof win.requestAnimationFrame === 'function') {
      rafHandle = win.requestAnimationFrame(() => {
        if (!isTopModalLayer(popoverLayerId)) return;
        const panel = getPanel();
        if (panel && !panel.contains(doc.activeElement as Node | null)) {
          focusInitial();
        }
      });
    }
  }

  const onKeyDown = (event: PopoverKeyEventLike) => {
    if (!isTopModalLayer(popoverLayerId)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (
      roleMode &&
      handleVerticalNavKeyDown({
        event,
        container: getPanel(),
        roleMode,
        activeElement: doc.activeElement,
      })
    ) {
      return;
    }
    if (trapFocus && event.key === 'Tab') {
      trapTabKey(event, getPanel(), doc.activeElement);
    }
  };

  const onPointerDown = (event: PopoverPointerEventLike) => {
    const target = event.target as Node | null;
    if (!target) return;
    if (getTrigger()?.contains(target)) return;
    if (getPanel()?.contains(target)) return;
    // On desktop popovers, clicking another page control should not snap focus
    // back to the trigger. Narrow modal backdrops cover the viewport, so
    // dismissing them still restores focus to the trigger.
    if (!isNarrow) {
      skipRestore = true;
    }
    onClose();
  };

  const onFocusIn = (event: PopoverFocusEventLike) => {
    if (!isTopModalLayer(popoverLayerId)) return;
    const panel = getPanel();
    const target = event.target as Node | null;
    if (!panel || !target) return;
    if (panel.contains(target)) {
      panelHadFocus = true;
      if (roleMode) {
        const items = getNavigableRoleItems(panel, roleMode);
        const focusedIndex = items.indexOf(target as unknown as NavigableItemLike);
        if (focusedIndex !== -1 && !isNavigableItemDisabled(items[focusedIndex])) {
          syncRovingTabIndex(items, focusedIndex);
        }
      }
      return;
    }
    if (trapFocus && target !== doc.body) {
      focusInitial();
    }
  };

  // Capture phase so Escape closes the popover before a parent modal dialog's
  // bubble-phase window listener sees it.
  win.addEventListener('keydown', onKeyDown, true);
  doc.addEventListener('mousedown', onPointerDown);
  doc.addEventListener('touchstart', onPointerDown, { passive: true });
  doc.addEventListener('focusin', onFocusIn, true);

  return () => {
    if (rafHandle !== null && typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(rafHandle);
    }
    removeModalLayer(popoverLayerId);
    if (isNarrow) {
      releaseBodyScrollLock(doc.body ? { body: doc.body } : null);
    }
    win.removeEventListener('keydown', onKeyDown, true);
    doc.removeEventListener('mousedown', onPointerDown);
    doc.removeEventListener('touchstart', onPointerDown);
    doc.removeEventListener('focusin', onFocusIn, true);

    if (!shouldRestoreOnCleanup() || skipRestore || (!autoFocus && !panelHadFocus)) {
      return;
    }

    const trigger = getTrigger();
    const triggerVisible =
      trigger &&
      (typeof doc.contains !== 'function' || doc.contains(trigger as unknown as Node)) &&
      (typeof trigger.getClientRects !== 'function' || trigger.getClientRects().length > 0);
    if (triggerVisible) {
      trigger.focus();
      return;
    }
    findFocusAnchor(doc)?.focus?.();
  };
}

export interface UsePopoverDialogOptions {
  isOpen: boolean;
  isNarrow: boolean;
  /** Whether opening should move focus into the panel immediately (default true). */
  autoFocus?: boolean;
  /** Optional ARIA role mode enabling vertical Arrow/Home/End navigation and roving tabIndex. */
  roleMode?: VerticalNavRoleMode;
  onClose: () => void;
  triggerRef: React.RefObject<HTMLElement | null>;
  panelRef: React.RefObject<HTMLElement | null>;
}

/**
 * Shared React hook for portalled popover dialogs.
 * Manages focus entry on open, narrow-viewport modal Tab trapping and scroll lock,
 * Escape / outside-pointer dismissal, and focus restoration to `triggerRef.current`.
 */
export function usePopoverDialog({
  isOpen,
  isNarrow,
  autoFocus = true,
  roleMode,
  onClose,
  triggerRef,
  panelRef,
}: UsePopoverDialogOptions): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  useEffect(() => {
    if (!isOpen) return;
    return attachPopoverFocusManagement({
      isNarrow,
      autoFocus,
      roleMode,
      getPanel: () => panelRef.current,
      getTrigger: () => triggerRef.current,
      onClose: () => onCloseRef.current(),
      shouldRestoreOnCleanup: () => !isOpenRef.current,
    });
  }, [isOpen, isNarrow, autoFocus, roleMode, triggerRef, panelRef]);
}
