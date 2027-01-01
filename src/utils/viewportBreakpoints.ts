/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Single source of truth for responsive breakpoints and the unified compact
 * touch shell condition across CSS media queries and TypeScript hooks.
 */

export const MOBILE_SM_MAX_WIDTH = 639;
export const MOBILE_MD_MAX_WIDTH = 767;
export const DESKTOP_SHELL_MIN_WIDTH = 1024;
export const COMPACT_SHELL_MAX_WIDTH = DESKTOP_SHELL_MIN_WIDTH - 1;
export const COMPACT_TOUCH_MAX_HEIGHT = 500;

export const MOBILE_SM_MEDIA_QUERY = `(max-width: ${MOBILE_SM_MAX_WIDTH}px)`;
export const MOBILE_MD_MEDIA_QUERY = `(max-width: ${MOBILE_MD_MAX_WIDTH}px)`;

/**
 * Activates below 1024px width (phones in portrait/landscape, portrait tablets)
 * or on coarse-pointer viewports <= 500px tall (wide landscape phones).
 * Mirrors `@custom-variant compact-shell` in `src/index.css`.
 */
export const COMPACT_SHELL_MEDIA_QUERY = `(max-width: ${COMPACT_SHELL_MAX_WIDTH}px), (pointer: coarse) and (max-height: ${COMPACT_TOUCH_MAX_HEIGHT}px)`;
export const REDUCED_MOTION_MEDIA_QUERY = '(prefers-reduced-motion: reduce)';

export type MobileViewportBreakpoint = 'sm' | 'md' | 'compact';

export function mediaQueryForBreakpoint(breakpoint: MobileViewportBreakpoint): string {
  if (breakpoint === 'sm') return MOBILE_SM_MEDIA_QUERY;
  if (breakpoint === 'compact') return COMPACT_SHELL_MEDIA_QUERY;
  return MOBILE_MD_MEDIA_QUERY;
}

export interface ViewportLike {
  innerWidth: number;
  innerHeight?: number;
  matchMedia?: (query: string) => { matches: boolean };
}

/**
 * Imperative check for the unified compact touch shell boundary.
 * Uses `matchMedia` when available so CSS and JS never drift apart.
 */
export function isCompactTouchViewport(
  win: ViewportLike | null | undefined = typeof window !== 'undefined' ? window : null,
): boolean {
  if (!win) return false;
  if (typeof win.matchMedia === 'function') {
    return win.matchMedia(COMPACT_SHELL_MEDIA_QUERY).matches;
  }
  return (
    Number.isFinite(win.innerWidth) &&
    win.innerWidth > 0 &&
    win.innerWidth < DESKTOP_SHELL_MIN_WIDTH
  );
}

/**
 * Checks whether the user prefers reduced motion via `matchMedia`.
 * Evaluates global `window` at call time and returns `false` when `window` or
 * `matchMedia` is unavailable.
 */
export function prefersReducedMotion(
  win: Pick<ViewportLike, 'matchMedia'> | null | undefined = typeof window !== 'undefined'
    ? window
    : null,
): boolean {
  return (
    typeof win?.matchMedia === 'function' && win.matchMedia(REDUCED_MOTION_MEDIA_QUERY).matches
  );
}
