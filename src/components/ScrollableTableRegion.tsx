/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';

export interface ScrollOverflowMetrics {
  scrollWidth: number;
  clientWidth: number;
  scrollHeight: number;
  clientHeight: number;
  scrollLeft?: number;
}

export interface HorizontalScrollEdges {
  canScrollLeft: boolean;
  canScrollRight: boolean;
}

const SCROLL_EDGE_EPSILON_PX = 1;

/**
 * Computes whether a horizontally scrollable container has hidden content to
 * the left and/or right of the current scroll position.
 */
export function getHorizontalScrollEdges(
  metrics: Pick<ScrollOverflowMetrics, 'scrollWidth' | 'clientWidth' | 'scrollLeft'> | null,
): HorizontalScrollEdges {
  if (!metrics || metrics.scrollWidth <= metrics.clientWidth + SCROLL_EDGE_EPSILON_PX) {
    return { canScrollLeft: false, canScrollRight: false };
  }
  const scrollLeft = metrics.scrollLeft ?? 0;
  return {
    canScrollLeft: scrollLeft > SCROLL_EDGE_EPSILON_PX,
    canScrollRight: scrollLeft + metrics.clientWidth < metrics.scrollWidth - SCROLL_EDGE_EPSILON_PX,
  };
}

export interface ScrollableRegionAttributeOptions {
  isOverflowing: boolean;
  alwaysFocusable?: boolean;
  label?: string;
  labelledBy?: string;
}

export interface ScrollableRegionAttributes {
  tabIndex?: 0;
  role?: 'region';
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

export type ScrollableTableRegionProps = {
  /** Accessible name for the scrollable region (mapped to aria-label). */
  label?: string;
  /** ID reference to an existing heading or label (mapped to aria-labelledby). */
  labelledBy?: string;
  /** Additional utility classes for the scrollable container. */
  className?: string;
  /** Optional inline styles (e.g. dynamic scroll-padding-top for sticky thead). */
  style?: React.CSSProperties;
  /** Force keyboard focusability even when the table does not currently overflow. */
  alwaysFocusable?: boolean;
  children: React.ReactNode;
} & ({ label: string; labelledBy?: string } | { label?: string; labelledBy: string });

/**
 * Returns true when content overflows horizontally or vertically past the
 * visible scrollport bounds.
 */
export function isElementOverflowing(metrics: ScrollOverflowMetrics | null): boolean {
  if (!metrics) return false;
  return metrics.scrollWidth > metrics.clientWidth || metrics.scrollHeight > metrics.clientHeight;
}

/**
 * Computes focusability and ARIA landmark attributes for a scrollable table
 * wrapper. Non-overflowing containers omit `tabIndex` and `role="region"` so
 * wide viewports do not add empty tab stops or landmark bloat.
 */
export function getScrollableRegionAttributes(
  options: ScrollableRegionAttributeOptions,
): ScrollableRegionAttributes {
  const { isOverflowing, alwaysFocusable = false, label, labelledBy } = options;
  if (!alwaysFocusable && !isOverflowing) {
    return {};
  }

  const trimmedLabel = label?.trim() || undefined;
  const trimmedLabelledBy = labelledBy?.trim() || undefined;
  const hasAccessibleName = Boolean(trimmedLabel || trimmedLabelledBy);

  const attrs: ScrollableRegionAttributes = {
    tabIndex: 0,
  };

  if (hasAccessibleName) {
    attrs.role = 'region';
  }
  if (trimmedLabel) {
    attrs['aria-label'] = trimmedLabel;
  }
  if (trimmedLabelledBy) {
    attrs['aria-labelledby'] = trimmedLabelledBy;
  }

  return attrs;
}

/**
 * Builds the container class list, preserving caller classes while guaranteeing
 * horizontal scrolling and an inset focus ring so clipping ancestors do not
 * obscure keyboard focus (WCAG 2.2 SC 2.4.11).
 */
export function getScrollableRegionClassName(className = ''): string {
  const tokens = className.split(/\s+/).filter(Boolean);
  const hasOverflowUtility = tokens.some(
    (token) =>
      token === 'overflow-auto' || token === 'overflow-scroll' || token.startsWith('overflow-x-'),
  );
  const hasOutlineOffset = tokens.some((token) => token.includes('outline-offset-'));

  const result = [...tokens];
  if (!hasOverflowUtility) {
    result.unshift('overflow-x-auto');
  }
  if (!hasOutlineOffset) {
    result.push('focus-visible:outline-offset-[-2px]');
  }
  return result.join(' ');
}

export interface ObservableScrollContainer extends ScrollOverflowMetrics {
  firstElementChild?: Element | null;
}

export interface ResizeObserverLike {
  observe(target: Element): void;
  disconnect(): void;
}

export type ResizeObserverCtorLike = new (callback: () => void) => ResizeObserverLike;

export interface ObserveContainerOverflowOptions {
  ResizeObserverImpl?: ResizeObserverCtorLike | undefined;
  fontsReady?: Promise<unknown> | undefined;
}

/**
 * Measures container overflow and subscribes to size changes on both the
 * scroll container and its first child (typically `<table>`). When
 * `ResizeObserver` is unavailable (e.g. minimal DOM test environments), falls
 * back safely to focusable (`true`) so keyboard access never degrades.
 */
export function observeContainerOverflow(
  element: ObservableScrollContainer,
  onOverflowChange: (overflowing: boolean) => void,
  options: ObserveContainerOverflowOptions = {},
): () => void {
  const ObserverCtor =
    'ResizeObserverImpl' in options
      ? options.ResizeObserverImpl
      : typeof ResizeObserver !== 'undefined'
        ? (ResizeObserver as unknown as ResizeObserverCtorLike)
        : undefined;

  if (!ObserverCtor) {
    onOverflowChange(true);
    return () => {};
  }

  let disposed = false;
  const measure = () => {
    if (disposed) return;
    onOverflowChange(isElementOverflowing(element));
  };

  measure();

  const observer = new ObserverCtor(measure);
  observer.observe(element as unknown as Element);
  if (element.firstElementChild) {
    observer.observe(element.firstElementChild);
  }

  const fontsReady =
    'fontsReady' in options
      ? options.fontsReady
      : typeof document !== 'undefined'
        ? document.fonts?.ready
        : undefined;

  if (fontsReady) {
    void fontsReady.then(measure).catch(() => {});
  }

  return () => {
    disposed = true;
    observer.disconnect();
  };
}

export const ScrollableTableRegion: React.FC<ScrollableTableRegionProps> = ({
  label,
  labelledBy,
  className = '',
  style,
  alwaysFocusable = false,
  children,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isOverflowing, setIsOverflowing] = useState<boolean>(alwaysFocusable);
  const [scrollEdges, setScrollEdges] = useState<HorizontalScrollEdges>({
    canScrollLeft: false,
    canScrollRight: false,
  });

  const syncScrollEdges = (el: HTMLDivElement | null) => {
    const next = getHorizontalScrollEdges(el);
    setScrollEdges((prev) =>
      prev.canScrollLeft === next.canScrollLeft && prev.canScrollRight === next.canScrollRight
        ? prev
        : next,
    );
  };

  useEffect(() => {
    if (alwaysFocusable) {
      setIsOverflowing(true);
    }

    const el = containerRef.current;
    if (!el) return;

    return observeContainerOverflow(el, (nextOverflow) => {
      if (!alwaysFocusable) {
        setIsOverflowing((prev) => (prev === nextOverflow ? prev : nextOverflow));
      }
      syncScrollEdges(el);
    });
  }, [alwaysFocusable, children]);

  const regionAttributes = getScrollableRegionAttributes({
    isOverflowing,
    alwaysFocusable,
    label,
    labelledBy,
  });

  const mergedClassName = getScrollableRegionClassName(className);

  return (
    <div className="relative">
      <div
        ref={containerRef}
        data-scrollable-table-region="true"
        onScroll={(event) => syncScrollEdges(event.currentTarget)}
        className={mergedClassName}
        style={style}
        {...regionAttributes}
      >
        {children}
      </div>
      {scrollEdges.canScrollLeft && (
        <div
          aria-hidden="true"
          data-scroll-fade="left"
          className="pointer-events-none absolute inset-y-0 left-0 z-40 w-6 bg-gradient-to-r from-white dark:from-slate-900 to-transparent"
        />
      )}
      {scrollEdges.canScrollRight && (
        <div
          aria-hidden="true"
          data-scroll-fade="right"
          className="pointer-events-none absolute inset-y-0 right-0 z-40 w-6 bg-gradient-to-l from-white dark:from-slate-900 to-transparent"
        />
      )}
    </div>
  );
};
