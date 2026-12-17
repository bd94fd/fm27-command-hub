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
  '--app-header-offset' | '--sub-header-offset' | '--bottom-dock-offset';

export interface ElementRectLike {
  top: number;
  bottom: number;
  height: number;
}

const bottomOverlayOffsets = new Map<string, number>();
const subHeaderOffsets = new Map<string, number>();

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
 * Measures the visible height of a sticky top sub-header in CSS pixels.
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

function syncRegistryToRoot(
  registry: ReadonlyMap<string, number>,
  varName: '--bottom-dock-offset' | '--sub-header-offset',
): number {
  const maxPx = getMaxOffset(registry);
  setRootScrollOffsetVar(varName, `${maxPx}px`);
  return maxPx;
}

export function registerBottomOverlayOffset(id: string, occupiedPx: number): number {
  const normalized = normalizePx(occupiedPx);
  if (normalized > 0) {
    bottomOverlayOffsets.set(id, normalized);
  } else {
    bottomOverlayOffsets.delete(id);
  }
  return syncRegistryToRoot(bottomOverlayOffsets, '--bottom-dock-offset');
}

export function unregisterBottomOverlayOffset(id: string): number {
  bottomOverlayOffsets.delete(id);
  return syncRegistryToRoot(bottomOverlayOffsets, '--bottom-dock-offset');
}

export function getBottomDockOffsetPx(): number {
  return getMaxOffset(bottomOverlayOffsets);
}

export function registerSubHeaderOffset(id: string, heightPx: number): number {
  const normalized = normalizePx(heightPx);
  if (normalized > 0) {
    subHeaderOffsets.set(id, normalized);
  } else {
    subHeaderOffsets.delete(id);
  }
  return syncRegistryToRoot(subHeaderOffsets, '--sub-header-offset');
}

export function unregisterSubHeaderOffset(id: string): number {
  subHeaderOffsets.delete(id);
  return syncRegistryToRoot(subHeaderOffsets, '--sub-header-offset');
}

export function getSubHeaderOffsetPx(): number {
  return getMaxOffset(subHeaderOffsets);
}

export function resetViewportScrollOffsetsForTest(): void {
  bottomOverlayOffsets.clear();
  subHeaderOffsets.clear();
  clearRootScrollOffsetVar('--bottom-dock-offset');
  clearRootScrollOffsetVar('--sub-header-offset');
  clearRootScrollOffsetVar('--app-header-offset');
}
