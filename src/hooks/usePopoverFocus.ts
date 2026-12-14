/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef } from 'react';
import {
  acquireBodyScrollLock,
  findFocusAnchor,
  getFocusableElements,
  releaseBodyScrollLock,
  trapTabKey,
} from '../utils/focusTrap';

export interface PopoverFocusDomDeps {
  win: Pick<Window, 'addEventListener' | 'removeEventListener'> & {
    requestAnimationFrame?: (cb: FrameRequestCallback) => number;
    cancelAnimationFrame?: (id: number) => void;
  };
  doc: Pick<Document, 'addEventListener' | 'removeEventListener' | 'contains' | 'body' | 'querySelector'> & {
    readonly activeElement: Element | null;
  };
}

export interface AttachPopoverFocusOptions {
  isModal: boolean;
  getPanel: () => HTMLElement | null;
  getTrigger: () => HTMLElement | null;
  onClose: () => void;
  focusOnOpen?: boolean;
  dom?: PopoverFocusDomDeps;
}

/**
 * Pure DOM controller for portalled popovers and narrow-viewport modal sheets:
 * moves focus into the panel on open, traps Tab + stray focusin when modal,
 * handles Escape, and restores focus to the trigger when closed.
 */
export function attachPopoverFocus({
  isModal,
  getPanel,
  getTrigger,
  onClose,
  focusOnOpen = true,
  dom,
}: AttachPopoverFocusOptions): () => void {
  const win = dom?.win ?? (typeof window !== 'undefined' ? window : null);
  const doc = dom?.doc ?? (typeof document !== 'undefined' ? document : null);
  if (!win || !doc) return () => {};

  if (isModal) {
    acquireBodyScrollLock(doc);
  }

  let closedByEscape = false;
  let hadFocusInside = focusOnOpen;

  const focusInitial = () => {
    const panel = getPanel();
    if (!panel) return;
    const focusable = getFocusableElements(panel);
    (focusable[0] ?? panel).focus();
  };

  let rafId: number | null = null;
  if (focusOnOpen) {
    focusInitial();
    if (typeof win.requestAnimationFrame === 'function') {
      rafId = win.requestAnimationFrame(() => {
        const panel = getPanel();
        if (panel && !panel.contains(doc.activeElement)) {
          focusInitial();
        }
      });
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closedByEscape = true;
      onClose();
      return;
    }
    if (isModal && event.key === 'Tab') {
      trapTabKey(event, getPanel(), doc.activeElement);
    }
  };

  const onFocusIn = (event: FocusEvent) => {
    const panel = getPanel();
    const target = event.target as Node | null;
    if (!panel || !target) return;
    if (panel.contains(target)) {
      hadFocusInside = true;
      return;
    }
    if (isModal && target !== doc.body) {
      focusInitial();
    }
  };

  win.addEventListener('keydown', onKeyDown);
  doc.addEventListener('focusin', onFocusIn, true);

  return () => {
    if (rafId !== null && typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(rafId);
    }
    if (isModal) {
      releaseBodyScrollLock(doc);
    }
    win.removeEventListener('keydown', onKeyDown);
    doc.removeEventListener('focusin', onFocusIn, true);

    const panel = getPanel();
    const active = doc.activeElement;
    const focusWasInPanel = Boolean(panel && active && panel.contains(active));
    const focusDroppedToBody = active === null || active === doc.body;
    const shouldRestore =
      closedByEscape ||
      isModal ||
      focusWasInPanel ||
      (hadFocusInside && focusDroppedToBody);

    if (!shouldRestore) return;

    const trigger = getTrigger();
    const triggerMounted = Boolean(
      trigger &&
        doc.contains(trigger) &&
        (typeof trigger.getClientRects !== 'function' || trigger.getClientRects().length > 0)
    );
    const returnTarget = triggerMounted ? trigger : findFocusAnchor(doc);
    returnTarget?.focus?.();
  };
}

export interface UsePopoverFocusOptions {
  isOpen: boolean;
  isModal: boolean;
  panelRef: React.RefObject<HTMLElement | null>;
  triggerRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  focusOnOpen?: boolean;
}

/**
 * Shared focus management hook for portalled popover dialogs:
 * - Moves focus into panelRef on open (when focusOnOpen is true).
 * - Traps Tab focus and locks background scroll when rendered as a narrow modal (isModal).
 * - Dismisses on Escape and restores focus to triggerRef.current on close.
 */
export function usePopoverFocus({
  isOpen,
  isModal,
  panelRef,
  triggerRef,
  onClose,
  focusOnOpen = true,
}: UsePopoverFocusOptions): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    return attachPopoverFocus({
      isModal,
      getPanel: () => panelRef.current,
      getTrigger: () => triggerRef.current,
      onClose: () => onCloseRef.current(),
      focusOnOpen,
    });
  }, [isOpen, isModal, panelRef, triggerRef, focusOnOpen]);
}
