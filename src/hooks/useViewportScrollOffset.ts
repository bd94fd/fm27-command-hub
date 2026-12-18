/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type React from 'react';
import { useEffect, useSyncExternalStore } from 'react';
import {
  hasActiveTaskBottomDock,
  measureBottomOverlayOccupiedPx,
  measureElementHeightPx,
  registerBottomOverlayOffset,
  registerSubHeaderOffset,
  subscribeBottomOverlayState,
  unregisterBottomOverlayOffset,
  unregisterSubHeaderOffset,
  type BottomOverlayLayer,
} from '../utils/viewportScrollOffsets';

function observeOverlayElement(
  element: HTMLElement,
  measure: () => void,
  cleanupRegister: () => void,
): () => void {
  measure();

  const hasWindow = typeof window !== 'undefined';
  let frameId: number | null = null;
  const scheduleMeasure = () => {
    if (frameId !== null) return;
    if (hasWindow && typeof window.requestAnimationFrame === 'function') {
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        measure();
      });
      return;
    }
    measure();
  };

  const observer =
    typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : undefined;
  observer?.observe(element);

  if (hasWindow) {
    window.addEventListener('resize', measure, { passive: true });
    window.visualViewport?.addEventListener('resize', measure, { passive: true });
  }

  return () => {
    if (frameId !== null && hasWindow && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(frameId);
      frameId = null;
    }
    observer?.disconnect();
    if (hasWindow) {
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    }
    cleanupRegister();
  };
}

/**
 * Publishes the live vertical viewport-bottom space occupied by a fixed bottom
 * overlay onto `--bottom-dock-offset` on `:root`, accounting for stacked docks
 * and resetting cleanly on hide or unmount.
 */
export function useBottomOverlayOffset(
  id: string,
  elementRef: React.RefObject<HTMLElement | null>,
  active: boolean,
  layoutKey?: string | number | boolean,
  options?: {
    layer?: BottomOverlayLayer;
  },
): void {
  const layer = options?.layer;

  useEffect(() => {
    if (!active) {
      unregisterBottomOverlayOffset(id);
      return;
    }
    const element = elementRef.current;
    if (!element) {
      unregisterBottomOverlayOffset(id);
      return;
    }

    const measure = () => {
      const rect = element.getBoundingClientRect();
      const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 0;
      const occupiedPx = measureBottomOverlayOccupiedPx(rect, viewportHeight);
      const heightPx = measureElementHeightPx(rect);
      registerBottomOverlayOffset(id, occupiedPx, {
        heightPx,
        layer,
        active: true,
      });
    };

    return observeOverlayElement(element, measure, () => unregisterBottomOverlayOffset(id));
  }, [active, elementRef, id, layer, layoutKey]);
}

/**
 * Returns `true` whenever a task-focused bottom dock (`SelectionCompareDock` or
 * `BulkSelectionBar`) is currently active so passive bottom overlays like the
 * PWA install banner can yield cleanly and restore once docks close.
 */
export function useHasActiveTaskBottomDock(): boolean {
  return useSyncExternalStore(subscribeBottomOverlayState, hasActiveTaskBottomDock, () => false);
}

/**
 * Publishes the live height of a secondary sticky top bar (e.g. Squad Compare
 * VS header) onto `--sub-header-offset` on `:root`, resetting cleanly on hide
 * or unmount.
 */
export function useSubHeaderOffset(
  id: string,
  elementRef: React.RefObject<HTMLElement | null>,
  active: boolean,
  layoutKey?: string | number | boolean,
): void {
  useEffect(() => {
    if (!active) {
      unregisterSubHeaderOffset(id);
      return;
    }
    const element = elementRef.current;
    if (!element) {
      unregisterSubHeaderOffset(id);
      return;
    }

    const measure = () => {
      const heightPx = measureElementHeightPx(element.getBoundingClientRect());
      registerSubHeaderOffset(id, heightPx);
    };

    return observeOverlayElement(element, measure, () => unregisterSubHeaderOffset(id));
  }, [active, elementRef, id, layoutKey]);
}
