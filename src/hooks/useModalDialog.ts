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
} from '../utils/focusTrap';

export type ModalInitialFocus = 'surface' | 'first-focusable';

interface UseModalDialogOptions {
  isOpen: boolean;
  onClose: () => void;
  /** The surface that receives focus; it must carry tabIndex={-1}. */
  surfaceRef: React.RefObject<HTMLElement | null>;
  /** The element that contains both the overlay and the surface. */
  rootRef: React.RefObject<HTMLElement | null>;
  disableEscape?: boolean;
  initialFocus?: ModalInitialFocus;
}

interface ModalLayerEntry {
  id: symbol;
  getSurface?: () => HTMLElement | null;
}

const modalStack: ModalLayerEntry[] = [];

export function pushModalLayer(id: symbol, getSurface?: () => HTMLElement | null): void {
  const existingIndex = modalStack.findIndex((entry) => entry.id === id);
  if (existingIndex !== -1) {
    modalStack.splice(existingIndex, 1);
  }
  modalStack.push({ id, getSurface });
}

export function removeModalLayer(id: symbol): void {
  const index = modalStack.findIndex((entry) => entry.id === id);
  if (index !== -1) {
    modalStack.splice(index, 1);
  }
}

export function isTopModalLayer(id: symbol): boolean {
  return modalStack.length > 0 && modalStack[modalStack.length - 1].id === id;
}

export function getTopModalSurface(): HTMLElement | null {
  for (let i = modalStack.length - 1; i >= 0; i -= 1) {
    const surface = modalStack[i].getSurface?.() ?? null;
    if (surface) return surface;
  }
  return null;
}

export function getModalStackDepth(): number {
  return modalStack.length;
}

export function resetModalStackForTests(): void {
  modalStack.length = 0;
}

export interface AttachModalDialogParams {
  layerId: symbol;
  getSurface: () => HTMLElement | null;
  getRoot: () => HTMLElement | null;
  onClose: () => void;
  isEscapeDisabled: () => boolean;
  initialFocus?: ModalInitialFocus;
  doc?: Document | null;
  win?: Window | null;
}

function focusWithoutScroll(target: HTMLElement): void {
  try {
    target.focus({ preventScroll: true });
  } catch {
    target.focus();
  }
}

/**
 * Imperative modal dialog binding used by `useModalDialog` and directly by unit
 * tests. Registers the layer on the topmost-modal stack so stacked modals only
 * handle Escape and focus containment for the active top layer.
 */
export function attachModalDialogHandlers({
  layerId,
  getSurface,
  getRoot,
  onClose,
  isEscapeDisabled,
  initialFocus = 'first-focusable',
  doc,
  win = typeof window !== 'undefined' ? window : null,
}: AttachModalDialogParams): () => void {
  const resolvedDoc = doc === undefined ? (typeof document !== 'undefined' ? document : null) : doc;
  pushModalLayer(layerId, getSurface);
  if (doc === undefined) {
    acquireBodyScrollLock();
  } else {
    acquireBodyScrollLock(doc);
  }

  const previouslyFocused = resolvedDoc ? (resolvedDoc.activeElement as HTMLElement | null) : null;

  const focusInitial = () => {
    const surface = getSurface();
    if (!surface) return;
    if (initialFocus === 'surface') {
      focusWithoutScroll(surface);
      return;
    }
    const focusable = getFocusableElements(surface);
    focusWithoutScroll(focusable[0] ?? surface);
  };

  // Focus synchronously: rAF never fires while the page is hidden or
  // occluded (background tab, headless run), which would leave focus on the
  // page behind the sheet. The rAF pass only covers late-mounting content.
  focusInitial();
  const raf =
    typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(() => {
          if (!isTopModalLayer(layerId)) return;
          const surface = getSurface();
          if (surface && resolvedDoc && !surface.contains(resolvedDoc.activeElement)) {
            focusInitial();
          }
        })
      : null;

  const handleWindowKeyDown = (e: KeyboardEvent) => {
    if (!isTopModalLayer(layerId)) return;
    if (!isEscapeDisabled() && e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation?.();
      onClose();
    }
  };

  // While the sheet is the topmost modal, anything outside it that grabs focus
  // is pulled back. Stacked modals beneath it stand down until they return to
  // the top of the stack (WCAG 2.4.3).
  const onFocusIn = (event: FocusEvent) => {
    if (!isTopModalLayer(layerId)) return;
    const root = getRoot();
    const target = event.target as Node | null;
    if (!root || !target || (resolvedDoc && target === resolvedDoc.body)) return;
    if (!root.contains(target)) focusInitial();
  };

  // A re-render can swap out the focused node, which drops focus to <body>
  // without firing focusin; watch for that and pull focus back too.
  let focusOutTimer: ReturnType<typeof setTimeout> | null = null;
  const onFocusOut = (event: FocusEvent) => {
    if (!isTopModalLayer(layerId)) return;
    const root = getRoot();
    if (!root) return;
    const next = event.relatedTarget as Node | null;
    if (next && root.contains(next)) return;
    focusOutTimer = setTimeout(() => {
      focusOutTimer = null;
      if (!isTopModalLayer(layerId)) return;
      const surface = getSurface();
      if (surface && resolvedDoc && !surface.contains(resolvedDoc.activeElement)) {
        focusInitial();
      }
    }, 0);
  };

  win?.addEventListener('keydown', handleWindowKeyDown);
  resolvedDoc?.addEventListener('focusin', onFocusIn, true);
  resolvedDoc?.addEventListener('focusout', onFocusOut, true);

  return () => {
    if (raf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(raf);
    }
    if (focusOutTimer !== null) {
      clearTimeout(focusOutTimer);
      focusOutTimer = null;
    }
    removeModalLayer(layerId);
    if (doc === undefined) {
      releaseBodyScrollLock();
    } else {
      releaseBodyScrollLock(doc);
    }
    win?.removeEventListener('keydown', handleWindowKeyDown);
    resolvedDoc?.removeEventListener('focusin', onFocusIn, true);
    resolvedDoc?.removeEventListener('focusout', onFocusOut, true);
    // A hidden or unmounted opener cannot take focus back: on mobile the share
    // and knowledge base sheets open from the More sheet, which closes behind
    // them. Fall back to the page's own navigation instead of dropping focus.
    const stillMounted =
      previouslyFocused &&
      (!resolvedDoc ||
        (resolvedDoc.contains(previouslyFocused) &&
          (typeof previouslyFocused.getClientRects !== 'function' ||
            previouslyFocused.getClientRects().length > 0)));
    const nextTopSurface = stillMounted ? null : getTopModalSurface();
    const nextSurfaceTarget = nextTopSurface
      ? (getFocusableElements(nextTopSurface)[0] ?? nextTopSurface)
      : null;
    const returnTarget = stillMounted
      ? previouslyFocused
      : (nextSurfaceTarget ?? (doc === undefined ? findFocusAnchor() : findFocusAnchor(doc)));
    returnTarget?.focus?.();
  };
}

/**
 * The keyboard contract every modal surface in the app shares: lock the page
 * behind it, put focus on the first control, keep Tab and focus inside, close on
 * Escape, and hand focus back to whatever opened it.
 */
export function useModalDialog({
  isOpen,
  onClose,
  surfaceRef,
  rootRef,
  disableEscape = false,
  initialFocus = 'first-focusable',
}: UseModalDialogOptions): void {
  // Latest callbacks in refs so a parent re-render cannot re-run the focus effect
  // and steal focus back to the first control mid-interaction.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const disableEscapeRef = useRef(disableEscape);
  disableEscapeRef.current = disableEscape;

  useEffect(() => {
    if (!isOpen) return;
    const layerId = Symbol('modal-dialog');
    return attachModalDialogHandlers({
      layerId,
      getSurface: () => surfaceRef.current,
      getRoot: () => rootRef.current,
      onClose: () => onCloseRef.current(),
      isEscapeDisabled: () => disableEscapeRef.current,
      initialFocus,
    });
  }, [isOpen, surfaceRef, rootRef, initialFocus]);
}
