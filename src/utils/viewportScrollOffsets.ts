/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Coordinates live viewport chrome offsets (`--bottom-dock-offset` and
 * `--sub-header-offset`) on `:root` (`document.documentElement`) so CSS
 * `scroll-padding-top` and `scroll-padding-bottom` on `html` prevent sticky
 * headers and fixed bottom docks from obscuring keyboard focus
 * (WCAG 2.2 SC 2.4.11 / Technique C43).
 */

export type RootScrollOffsetVar =
  | '--app-header-offset'
  | '--sub-header-offset'
  | '--bottom-dock-offset'
  | '--bottom-overlay-compare-height'
  | '--bottom-overlay-bulk-height'
  | '--bottom-overlay-install-height';

export type BottomOverlayLayer = 'compare-dock' | 'bulk-bar' | 'install-banner' | 'other';

export interface ElementRectLike {
  top: number;
  bottom: number;
  height: number;
}

interface BottomOverlayEntry {
  occupiedPx: number;
  heightPx: number;
  layer: BottomOverlayLayer;
  active: boolean;
}

const bottomOverlayOffsets = new Map<string, BottomOverlayEntry>();
const subHeaderOffsets = new Map<string, number>();
const bottomOverlayListeners = new Set<() => void>();

function notifyBottomOverlayListeners(): void {
  for (const listener of bottomOverlayListeners) {
    listener();
  }
}

export function subscribeBottomOverlayState(listener: () => void): () => void {
  bottomOverlayListeners.add(listener);
  return () => {
    bottomOverlayListeners.delete(listener);
  };
}

function getRootElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.documentElement ?? null;
}

export function setRootScrollOffsetVar(name: RootScrollOffsetVar, value: string): void {
  const root = getRootElement();
  if (!root) return;
  root.style.setProperty(name, value);
}

export function clearRootScrollOffsetVar(name: RootScrollOffsetVar): void {
  const root = getRootElement();
  if (!root) return;
  root.style.removeProperty(name);
}

function normalizePx(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.ceil(value);
}

/**
 * Measures how many vertical pixels from the bottom of the viewport are
 * occupied by a fixed bottom overlay (including its bottom margin / stacking
 * offset above another dock). Returns `0` when the element is hidden
 * (`height <= 0`).
 */
export function measureBottomOverlayOccupiedPx(
  rect: ElementRectLike,
  viewportHeight: number,
): number {
  if (!Number.isFinite(rect.height) || rect.height <= 0) return 0;
  if (
    Number.isFinite(viewportHeight) &&
    viewportHeight > 0 &&
    Number.isFinite(rect.top) &&
    rect.top > 0 &&
    rect.top < viewportHeight
  ) {
    return Math.ceil(viewportHeight - rect.top);
  }
  return Math.ceil(rect.height);
}

/**
 * Measures the visible height of an overlay or sticky top sub-header in CSS pixels,
 * independent of its computed bottom/top viewport offset (avoiding ResizeObserver loops).
 */
export function measureElementHeightPx(rect: Pick<ElementRectLike, 'height'>): number {
  return normalizePx(rect.height);
}

function getMaxOffset(registry: ReadonlyMap<string, number>): number {
  let maxPx = 0;
  for (const heightPx of registry.values()) {
    if (heightPx > maxPx) maxPx = heightPx;
  }
  return maxPx;
}

function getMaxBottomOccupiedPx(): number {
  let maxPx = 0;
  for (const entry of bottomOverlayOffsets.values()) {
    if (entry.occupiedPx > maxPx) maxPx = entry.occupiedPx;
  }
  return maxPx;
}

export function getBottomOverlayLayerHeightPx(layer: BottomOverlayLayer): number {
  let maxPx = 0;
  for (const entry of bottomOverlayOffsets.values()) {
    if (entry.layer === layer && entry.heightPx > maxPx) {
      maxPx = entry.heightPx;
    }
  }
  return maxPx;
}

export function hasActiveTaskBottomDock(): boolean {
  for (const entry of bottomOverlayOffsets.values()) {
    if (entry.active && (entry.layer === 'compare-dock' || entry.layer === 'bulk-bar')) {
      return true;
    }
  }
  return false;
}

function syncBottomOverlayRegistryToRoot(): number {
  const maxPx = getMaxBottomOccupiedPx();
  const compareHeightPx = getBottomOverlayLayerHeightPx('compare-dock');
  const bulkHeightPx = getBottomOverlayLayerHeightPx('bulk-bar');
  const installHeightPx = getBottomOverlayLayerHeightPx('install-banner');

  setRootScrollOffsetVar('--bottom-dock-offset', `${maxPx}px`);
  setRootScrollOffsetVar('--bottom-overlay-compare-height', `${compareHeightPx}px`);
  setRootScrollOffsetVar('--bottom-overlay-bulk-height', `${bulkHeightPx}px`);
  setRootScrollOffsetVar('--bottom-overlay-install-height', `${installHeightPx}px`);
  return maxPx;
}

function syncSubHeaderRegistryToRoot(): number {
  const maxPx = getMaxOffset(subHeaderOffsets);
  setRootScrollOffsetVar('--sub-header-offset', `${maxPx}px`);
  return maxPx;
}

export function registerBottomOverlayOffset(
  id: string,
  occupiedPx: number,
  options?: {
    heightPx?: number;
    layer?: BottomOverlayLayer;
    active?: boolean;
  },
): number {
  const normalizedOccupied = normalizePx(occupiedPx);
  const existing = bottomOverlayOffsets.get(id);
  const layer = options?.layer ?? existing?.layer ?? 'other';
  const normalizedHeight =
    options?.heightPx !== undefined ? normalizePx(options.heightPx) : normalizedOccupied;
  const active = options?.active ?? normalizedOccupied > 0;
  const prevHasTaskDock = hasActiveTaskBottomDock();

  if (normalizedOccupied > 0 || normalizedHeight > 0 || active) {
    bottomOverlayOffsets.set(id, {
      occupiedPx: normalizedOccupied,
      heightPx: normalizedHeight,
      layer,
      active,
    });
  } else {
    bottomOverlayOffsets.delete(id);
  }

  const maxPx = syncBottomOverlayRegistryToRoot();
  if (hasActiveTaskBottomDock() !== prevHasTaskDock) {
    notifyBottomOverlayListeners();
  }
  return maxPx;
}

export function unregisterBottomOverlayOffset(id: string): number {
  const prevHasTaskDock = hasActiveTaskBottomDock();
  bottomOverlayOffsets.delete(id);
  const maxPx = syncBottomOverlayRegistryToRoot();
  if (hasActiveTaskBottomDock() !== prevHasTaskDock) {
    notifyBottomOverlayListeners();
  }
  return maxPx;
}

export function getBottomDockOffsetPx(): number {
  return getMaxBottomOccupiedPx();
}

export function registerSubHeaderOffset(id: string, heightPx: number): number {
  const normalized = normalizePx(heightPx);
  if (normalized > 0) {
    subHeaderOffsets.set(id, normalized);
  } else {
    subHeaderOffsets.delete(id);
  }
  return syncSubHeaderRegistryToRoot();
}

export function unregisterSubHeaderOffset(id: string): number {
  subHeaderOffsets.delete(id);
  return syncSubHeaderRegistryToRoot();
}

export function getSubHeaderOffsetPx(): number {
  return getMaxOffset(subHeaderOffsets);
}

export function resetViewportScrollOffsetsForTest(): void {
  bottomOverlayOffsets.clear();
  subHeaderOffsets.clear();
  clearRootScrollOffsetVar('--bottom-dock-offset');
  clearRootScrollOffsetVar('--bottom-overlay-compare-height');
  clearRootScrollOffsetVar('--bottom-overlay-bulk-height');
  clearRootScrollOffsetVar('--bottom-overlay-install-height');
  clearRootScrollOffsetVar('--sub-header-offset');
  clearRootScrollOffsetVar('--app-header-offset');
  notifyBottomOverlayListeners();
}
