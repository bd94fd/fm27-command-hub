/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared desktop anchored popover hook for portaled dialogs (`document.body`).
 * Handles viewport positioning, narrow-screen detection, scroll/resize updates,
 * initial focus transfer, Escape / outside-pointer dismissal, clean Tab exit,
 * and focus restoration without clipping inside `overflow-hidden` containers.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getFocusableElements } from '../utils/focusTrap';
import { isCompactTouchViewport, type ViewportLike } from '../utils/viewportBreakpoints';
import { isTopModalLayer, pushModalLayer, removeModalLayer } from './useModalDialog';

export interface AnchoredPopoverCoords {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
}

export interface ComputeAnchoredPopoverCoordsParams {
  triggerRect: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>;
  viewportWidth: number;
  viewportHeight: number;
  maxWidth: number;
  align?: 'left' | 'right';
  estimatedHeight?: number;
  offset?: number;
  margin?: number;
}

export const NARROW_VIEWPORT_BREAKPOINT = 640;

export function isNarrowViewport(
  viewportWidth: number,
  breakpoint = NARROW_VIEWPORT_BREAKPOINT,
): boolean {
  return viewportWidth < breakpoint;
}

export function isCompactPopoverViewport(
  win: ViewportLike | null | undefined = typeof window !== 'undefined' ? window : null,
  breakpoint?: number,
): boolean {
  if (!win) return false;
  if (typeof breakpoint === 'number') {
    return isNarrowViewport(win.innerWidth, breakpoint);
  }
  return isCompactTouchViewport(win);
}

export function computeAnchoredPopoverCoords({
  triggerRect,
  viewportWidth,
  viewportHeight,
  maxWidth,
  align = 'left',
  estimatedHeight = 180,
  offset = 6,
  margin = 8,
}: ComputeAnchoredPopoverCoordsParams): AnchoredPopoverCoords {
  const width = Math.min(maxWidth, Math.max(0, viewportWidth - margin * 2));
  const rawLeft = align === 'right' ? triggerRect.right - width : triggerRect.left - margin;
  const maxLeft = Math.max(margin, viewportWidth - width - margin);
  const left = Math.min(Math.max(margin, rawLeft), maxLeft);

  const viewportMaxHeight = Math.max(0, viewportHeight - margin * 2);
  const belowTop = triggerRect.bottom + offset;
  const availableBelow = Math.max(0, viewportHeight - margin - belowTop);
  const availableAbove = Math.max(0, triggerRect.top - offset - margin);

  const fitsBelow =
    triggerRect.bottom + estimatedHeight <= viewportHeight && availableBelow >= estimatedHeight;
  const preferBelow =
    fitsBelow || (availableBelow >= availableAbove && availableAbove < estimatedHeight);

  let top: number;
  let maxHeight: number;
  if (preferBelow) {
    top = Math.min(Math.max(margin, belowTop), Math.max(margin, viewportHeight - margin));
    maxHeight = Math.min(viewportMaxHeight, Math.max(0, viewportHeight - margin - top));
  } else if (availableAbove >= estimatedHeight) {
    top = Math.max(margin, triggerRect.top - estimatedHeight + 20);
    maxHeight = Math.min(viewportMaxHeight, Math.max(0, viewportHeight - margin - top));
  } else {
    top = margin;
    maxHeight = Math.min(viewportMaxHeight, availableAbove);
  }

  return { top, left, width, maxHeight };
}

/**
 * Finds the next or previous tabbable control adjacent to `trigger` within the
 * active focus scope (either an enclosing modal dialog or `document.body`).
 */
export function findAdjacentFocusable(
  trigger: HTMLElement | null,
  direction: 'next' | 'prev',
  doc: Pick<Document, 'body'> | null = typeof document !== 'undefined' ? document : null,
): HTMLElement | null {
  if (!trigger || !doc?.body) return null;
  const enclosingModal =
    typeof trigger.closest === 'function'
      ? trigger.closest<HTMLElement>('[role="dialog"][aria-modal="true"]')
      : null;
  const scope = enclosingModal ?? doc.body;
  const focusable = getFocusableElements(scope);
  const index = focusable.indexOf(trigger);
  if (index === -1) return null;
  const adjacentIndex = direction === 'next' ? index + 1 : index - 1;
  return focusable[adjacentIndex] ?? null;
}

export interface AttachAnchoredPopoverParams {
  layerId: symbol;
  getTrigger: () => HTMLElement | null;
  getPanel: () => HTMLElement | null;
  onClose: () => void;
  onUpdatePosition: () => void;
  initialFocusSelector?: string;
  doc?: Document | null;
  win?: Window | null;
}

/**
 * Imperative desktop popover bindings used by `useAnchoredPopover` and unit tests.
 * Pushes a layer onto the modal stack while active so a desktop popover opened
 * inside a `MobileSheetFrame` (e.g. `PlayerDetailModal`) neither loses focus to
 * nor closes the underlying modal on Escape.
 */
export function attachAnchoredPopoverHandlers({
  layerId,
  getTrigger,
  getPanel,
  onClose,
  onUpdatePosition,
  initialFocusSelector,
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
}: AttachAnchoredPopoverParams): () => void {
  pushModalLayer(layerId);

  const focusPanelInitial = () => {
    const panel = getPanel();
    if (!panel) return;
    if (initialFocusSelector) {
      const preferred = panel.querySelector<HTMLElement>(initialFocusSelector);
      if (preferred) {
        preferred.focus();
        return;
      }
    }
    const focusable = getFocusableElements(panel);
    (focusable[0] ?? panel).focus();
  };

  focusPanelInitial();
  const raf =
    typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(() => {
          if (!isTopModalLayer(layerId)) return;
          const panel = getPanel();
          if (panel && doc && !panel.contains(doc.activeElement)) {
            focusPanelInitial();
          }
        })
      : null;

  const onKeyDown = (event: KeyboardEvent) => {
    if (!isTopModalLayer(layerId)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      onClose();
      getTrigger()?.focus?.();
      return;
    }

    if (event.key !== 'Tab') return;
    const panel = getPanel();
    if (!panel) return;
    const active = doc?.activeElement ?? null;
    if (!panel.contains(active as Node | null)) return;

    const focusable = getFocusableElements(panel);
    const first = focusable[0] ?? null;
    const last = focusable[focusable.length - 1] ?? null;

    if (event.shiftKey && (!first || active === first || active === panel)) {
      event.preventDefault();
      const trigger = getTrigger();
      onClose();
      trigger?.focus?.();
      return;
    }

    if (!event.shiftKey && (!last || active === last || active === panel)) {
      event.preventDefault();
      const trigger = getTrigger();
      const nextTarget = findAdjacentFocusable(trigger, 'next', doc);
      onClose();
      (nextTarget ?? trigger)?.focus?.();
    }
  };

  const onPointerDown = (event: MouseEvent | TouchEvent) => {
    const target = event.target as Node | null;
    if (!target) return;
    if (getTrigger()?.contains(target)) return;
    if (getPanel()?.contains(target)) return;
    onClose();
  };

  win?.addEventListener('keydown', onKeyDown);
  doc?.addEventListener('mousedown', onPointerDown);
  doc?.addEventListener('touchstart', onPointerDown, { passive: true });
  win?.addEventListener('resize', onUpdatePosition);
  win?.addEventListener('scroll', onUpdatePosition, true);

  return () => {
    if (raf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(raf);
    }
    removeModalLayer(layerId);
    win?.removeEventListener('keydown', onKeyDown);
    doc?.removeEventListener('mousedown', onPointerDown);
    doc?.removeEventListener('touchstart', onPointerDown);
    win?.removeEventListener('resize', onUpdatePosition);
    win?.removeEventListener('scroll', onUpdatePosition, true);
  };
}

export interface UseAnchoredPopoverOptions {
  maxWidth: number;
  align?: 'left' | 'right';
  estimatedHeight?: number;
  offset?: number;
  margin?: number;
  breakpoint?: number;
  initialFocusSelector?: string;
}

export interface UseAnchoredPopoverResult {
  open: boolean;
  isNarrow: boolean;
  coords: AnchoredPopoverCoords | null;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  panelRef: React.RefObject<HTMLDivElement | null>;
  openPopover: () => void;
  closePopover: (options?: { restoreFocus?: boolean }) => void;
  togglePopover: () => void;
  updatePosition: () => void;
}

export function useAnchoredPopover({
  maxWidth,
  align = 'left',
  estimatedHeight = 180,
  offset = 6,
  margin = 8,
  breakpoint,
  initialFocusSelector,
}: UseAnchoredPopoverOptions): UseAnchoredPopoverResult {
  const [open, setOpen] = useState(false);
  const [isNarrow, setIsNarrow] = useState(false);
  const [coords, setCoords] = useState<AnchoredPopoverCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const updatePosition = useCallback(() => {
    if (typeof window === 'undefined') return;
    const narrow = isCompactPopoverViewport(window, breakpoint);
    setIsNarrow(narrow);
    if (narrow) {
      setCoords(null);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setCoords(
      computeAnchoredPopoverCoords({
        triggerRect: rect,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        maxWidth,
        align,
        estimatedHeight,
        offset,
        margin,
      }),
    );
  }, [align, breakpoint, estimatedHeight, margin, maxWidth, offset]);

  const closePopover = useCallback((options?: { restoreFocus?: boolean }) => {
    setOpen(false);
    if (options?.restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const openPopover = useCallback(() => {
    updatePosition();
    setOpen(true);
  }, [updatePosition]);

  const togglePopover = useCallback(() => {
    if (open) {
      closePopover({ restoreFocus: true });
    } else {
      openPopover();
    }
  }, [closePopover, open, openPopover]);

  useEffect(() => {
    if (!open || isNarrow || typeof window === 'undefined') return;
    const layerId = Symbol('anchored-popover');
    return attachAnchoredPopoverHandlers({
      layerId,
      getTrigger: () => triggerRef.current,
      getPanel: () => panelRef.current,
      onClose: () => setOpen(false),
      onUpdatePosition: updatePosition,
      initialFocusSelector,
    });
  }, [open, isNarrow, updatePosition, initialFocusSelector]);

  return {
    open,
    isNarrow,
    coords,
    triggerRef,
    panelRef,
    openPopover,
    closePopover,
    togglePopover,
    updatePosition,
  };
}
