/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mobile navigation hooks for R118:
 * - Auto-hiding sticky header on scroll-down / instant reveal on scroll-up
 * - Auto-centring active chips in horizontally scrollable tab strips
 * - Two-level horizontal swipe (inner sub-tabs first, then main section)
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import {
  MOBILE_INNER_SWIPE_EVENT,
  type MobileInnerSwipeDetail,
  type SwipeDirection,
  classifyHorizontalSwipe,
  computeCenterScrollLeft,
  computeScrollHeaderHidden,
  stepOrderedTab,
} from '../utils/mobileSwipeNav';
import { isCompactTouchViewport, MOBILE_MD_MAX_WIDTH } from '../utils/viewportBreakpoints';

interface AutoHideHeaderOptions {
  isOverlayOpen: boolean;
  isKeyboardOpen: boolean;
  resetKey: string;
}

/**
 * Hides the mobile top header when scrolling down or when the virtual keyboard
 * is open on phone viewports (< 768px) without an active overlay, and reveals
 * it automatically when the keyboard closes, the user scrolls up, switches
 * sections, opens an overlay, or focuses a header control.
 */
export function useAutoHideMobileHeader({
  isOverlayOpen,
  isKeyboardOpen,
  resetKey,
}: AutoHideHeaderOptions): {
  headerHidden: boolean;
  revealHeader: () => void;
} {
  const [headerHidden, setHeaderHidden] = useState(false);
  const prevScrollYRef = useRef(0);
  const hiddenRef = useRef(false);

  const revealHeader = useCallback(() => {
    hiddenRef.current = false;
    setHeaderHidden(false);
  }, []);

  // Always show header when switching sections.
  useEffect(() => {
    revealHeader();
    if (typeof window !== 'undefined') {
      prevScrollYRef.current = window.scrollY;
    }
  }, [resetKey, revealHeader]);

  // Collapse header while the virtual keyboard is open on < 768px viewports
  // (when no overlay is active), and restore immediately when closed or >= 768px.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    prevScrollYRef.current = window.scrollY;
    const isPhoneViewport = window.innerWidth <= MOBILE_MD_MAX_WIDTH;
    if (isKeyboardOpen && !isOverlayOpen && isPhoneViewport) {
      hiddenRef.current = true;
      setHeaderHidden(true);
      return;
    }
    revealHeader();
  }, [isOverlayOpen, isKeyboardOpen, revealHeader]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId = 0;

    const onScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        // Desktop keeps the sticky header visible at all times.
        if (!isCompactTouchViewport(window)) {
          if (hiddenRef.current) {
            hiddenRef.current = false;
            setHeaderHidden(false);
          }
          prevScrollYRef.current = window.scrollY;
          return;
        }
        const scrollY = window.scrollY;
        const effectiveKeyboardOpen = isKeyboardOpen && window.innerWidth <= MOBILE_MD_MAX_WIDTH;
        const nextHidden = computeScrollHeaderHidden({
          scrollY,
          prevScrollY: prevScrollYRef.current,
          currentlyHidden: hiddenRef.current,
          isOverlayOpen,
          isKeyboardOpen: effectiveKeyboardOpen,
        });
        prevScrollYRef.current = scrollY;
        if (nextHidden !== hiddenRef.current) {
          hiddenRef.current = nextHidden;
          setHeaderHidden(nextHidden);
        }
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [isOverlayOpen, isKeyboardOpen]);

  return { headerHidden, revealHeader };
}

/**
 * Smoothly scrolls the active tab pill into the horizontal centre of a
 * scrollable tab strip whenever `activeKey` changes.
 */
export function useAutoCenterActiveChip(
  containerRef: React.RefObject<HTMLElement | null>,
  activeKey: string,
): void {
  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof window === 'undefined') return;

    const activeEl = container.querySelector<HTMLElement>(
      '[data-active-chip="true"], [aria-current="page"], [aria-selected="true"]',
    );
    if (!activeEl) return;

    const maxScrollLeft = container.scrollWidth - container.clientWidth;
    if (maxScrollLeft <= 2) return;

    const containerRect = container.getBoundingClientRect();
    const itemRect = activeEl.getBoundingClientRect();
    const itemOffsetLeft = itemRect.left - containerRect.left + container.scrollLeft;

    const targetLeft = computeCenterScrollLeft(
      container.clientWidth,
      itemOffsetLeft,
      itemRect.width,
      maxScrollLeft,
    );

    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (typeof container.scrollTo === 'function') {
      container.scrollTo({
        left: targetLeft,
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
      });
    } else {
      container.scrollLeft = targetLeft;
    }
  }, [containerRef, activeKey]);
}

export function isSwipeExcludedTarget(target: EventTarget | null): boolean {
  let element: Element | null = null;
  if (typeof Element !== 'undefined' && target instanceof Element) {
    element = target;
  } else if (typeof Node !== 'undefined' && target instanceof Node) {
    element = target.parentElement;
  }
  if (!element) return false;

  // Ignore interactive form inputs, sliders, canvases, dialogs, draggable tiles, or explicit opt-outs.
  if (
    element.closest(
      'input, textarea, select, canvas, [role="dialog"], [role="slider"], [data-swipe-ignore="true"], [draggable="true"]',
    )
  ) {
    return true;
  }

  // Walk up ancestors: if the touch started inside a horizontally scrollable strip
  // (chip bar, table, chart deck), let native horizontal scrolling own the gesture.
  let node: Element | null = element;
  const body = typeof document !== 'undefined' ? document.body : null;
  while (node && node !== body) {
    if (
      typeof HTMLElement !== 'undefined' &&
      node instanceof HTMLElement &&
      node.scrollWidth > node.clientWidth + 6
    ) {
      const style = window.getComputedStyle(node);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
        return true;
      }
    }
    node = node.parentElement ?? (node.parentNode instanceof Element ? node.parentNode : null);
  }
  return false;
}

interface UseMobilePageSwipeOptions {
  enabled: boolean;
  containerRef: React.RefObject<HTMLElement | null>;
  onSwipeMainSection: (direction: SwipeDirection) => void;
}

/**
 * Listens for horizontal touch swipes on `<main>` on mobile viewports.
 * Dispatches `MOBILE_INNER_SWIPE_EVENT` first so active workspaces can step
 * through their inner sub-tabs before gliding to the adjacent main section.
 */
export function useMobilePageSwipe({
  enabled,
  containerRef,
  onSwipeMainSection,
}: UseMobilePageSwipeOptions): void {
  const onSwipeRef = useRef(onSwipeMainSection);
  onSwipeRef.current = onSwipeMainSection;

  useEffect(() => {
    const el = containerRef.current;
    if (!enabled || !el || typeof window === 'undefined') return;

    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let tracking = false;

    const onTouchStart = (event: TouchEvent) => {
      if (!isCompactTouchViewport(window) || event.touches.length !== 1) {
        tracking = false;
        return;
      }
      if (isSwipeExcludedTarget(event.target)) {
        tracking = false;
        return;
      }
      const touch = event.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = Date.now();
      tracking = true;
    };

    const onTouchCancel = () => {
      tracking = false;
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (!tracking || event.changedTouches.length !== 1) {
        tracking = false;
        return;
      }
      tracking = false;
      const touch = event.changedTouches[0];
      const direction = classifyHorizontalSwipe({
        startX,
        endX: touch.clientX,
        startY,
        endY: touch.clientY,
        durationMs: Date.now() - startTime,
        viewportWidth: window.innerWidth,
      });
      if (!direction) return;

      // Give the active workspace's inner sub-tabs first dibs on the swipe.
      const detail: MobileInnerSwipeDetail = { direction, handled: false };
      window.dispatchEvent(
        new CustomEvent<MobileInnerSwipeDetail>(MOBILE_INNER_SWIPE_EVENT, {
          detail,
        }),
      );
      if (detail.handled) return;

      onSwipeRef.current(direction);
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [enabled, containerRef]);
}

/**
 * Lets a mounted workspace handle mobile left/right swipes across its inner
 * sub-tabs before the swipe glides to the adjacent main page.
 */
export function useInnerTabSwipe<T extends string>(
  tabs: readonly T[],
  activeTab: T,
  onChangeTab: (nextTab: T) => void,
  enabled = true,
): void {
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeRef = useRef(activeTab);
  activeRef.current = activeTab;
  const onChangeRef = useRef(onChangeTab);
  onChangeRef.current = onChangeTab;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const handler = (event: Event) => {
      const customEvent = event as CustomEvent<MobileInnerSwipeDetail>;
      const detail = customEvent.detail;
      if (!detail || detail.handled) return;
      const next = stepOrderedTab(tabsRef.current, activeRef.current, detail.direction);
      if (next !== null) {
        detail.handled = true;
        onChangeRef.current(next);
      }
    };
    window.addEventListener(MOBILE_INNER_SWIPE_EVENT, handler);
    return () => window.removeEventListener(MOBILE_INNER_SWIPE_EVENT, handler);
  }, [enabled]);
}
