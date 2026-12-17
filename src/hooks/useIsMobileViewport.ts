/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared viewport hook backed by `window.matchMedia` and `useSyncExternalStore`
 * so responsive trees mount only the active mobile or desktop subtree.
 */

import { useCallback, useSyncExternalStore } from 'react';
import {
  mediaQueryForBreakpoint,
  type MobileViewportBreakpoint,
} from '../utils/viewportBreakpoints';

export function subscribeToMediaQuery(
  query: string,
  onStoreChange: () => void,
  win: Pick<Window, 'matchMedia'> | null | undefined = typeof window !== 'undefined'
    ? window
    : null,
): () => void {
  if (!win || typeof win.matchMedia !== 'function') {
    return () => {};
  }
  const mq = win.matchMedia(query);
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onStoreChange);
    return () => mq.removeEventListener('change', onStoreChange);
  }
  if (typeof mq.addListener === 'function') {
    mq.addListener(onStoreChange);
    return () => mq.removeListener(onStoreChange);
  }
  return () => {};
}

export function getMediaQuerySnapshot(
  query: string,
  win: Pick<Window, 'matchMedia'> | null | undefined = typeof window !== 'undefined'
    ? window
    : null,
): boolean {
  if (!win || typeof win.matchMedia !== 'function') {
    return false;
  }
  return win.matchMedia(query).matches;
}

/**
 * Returns `true` when the viewport matches the requested mobile/compact boundary:
 * - `'sm'`: below 640px (`max-width: 639px`)
 * - `'md'`: below 768px (`max-width: 767px`)
 * - `'compact'`: below 1024px or coarse-pointer short viewport (`<= 500px` tall)
 */
export function useIsMobileViewport(breakpoint: MobileViewportBreakpoint = 'compact'): boolean {
  const query = mediaQueryForBreakpoint(breakpoint);
  const subscribe = useCallback(
    (onStoreChange: () => void) => subscribeToMediaQuery(query, onStoreChange),
    [query],
  );
  const getSnapshot = useCallback(() => getMediaQuerySnapshot(query), [query]);
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
