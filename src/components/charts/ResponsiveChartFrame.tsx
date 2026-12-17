import React, { useEffect, useRef, useState } from 'react';

export interface UseMeasuredChartWidthOptions {
  /** Deterministic fallback width used before measurement or in non-DOM/test environments. */
  fallbackWidth: number;
  /** Minimum clamped width in CSS pixels (default 240). */
  minWidth?: number;
  /** Optional maximum clamped width in CSS pixels. */
  maxWidth?: number;
}

export interface MeasuredChartWidthResult {
  containerRef: React.RefObject<HTMLDivElement | null>;
  width: number;
}

function clampWidth(rawWidth: number, minWidth: number, maxWidth?: number): number {
  const wholeWidth = Math.round(rawWidth);
  const clampedMin = Math.max(minWidth, wholeWidth);
  return typeof maxWidth === 'number' ? Math.min(maxWidth, clampedMin) : clampedMin;
}

/**
 * Measures a chart container's rendered CSS width via ResizeObserver so child SVGs
 * can render at 1:1 CSS pixels without viewBox text or stroke distortion.
 * Falls back deterministically to `fallbackWidth` when ResizeObserver is unavailable
 * or the container reports zero width (e.g. unit tests / SSR).
 */
export function useMeasuredChartWidth({
  fallbackWidth,
  minWidth = 240,
  maxWidth,
}: UseMeasuredChartWidthOptions): MeasuredChartWidthResult {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [measuredWidth, setMeasuredWidth] = useState<number>(() =>
    clampWidth(fallbackWidth, minWidth, maxWidth),
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = (nextWidth: number) => {
      if (!Number.isFinite(nextWidth) || nextWidth <= 0) return;
      const clamped = clampWidth(nextWidth, minWidth, maxWidth);
      setMeasuredWidth((prev) => (prev === clamped ? prev : clamped));
    };

    updateWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        updateWidth(entry.contentRect?.width ?? 0);
      }
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, [minWidth, maxWidth]);

  return { containerRef, width: clampWidth(measuredWidth, minWidth, maxWidth) };
}

export interface ResponsiveChartFrameDimensions {
  width: number;
  height: number;
}

export interface ResponsiveChartFrameProps {
  /** Plot height in CSS pixels, or a function computing height from the measured width. */
  height: number | ((width: number) => number);
  /** Deterministic fallback width used before ResizeObserver fires or in tests. */
  fallbackWidth?: number;
  /** Minimum clamped width in CSS pixels (default 240). */
  minWidth?: number;
  /** Optional maximum clamped width in CSS pixels. */
  maxWidth?: number;
  /** Optional wrapper class names (merged with `w-full min-w-0`). */
  className?: string;
  /** Render prop receiving 1:1 CSS-pixel `{ width, height }` coordinates. */
  children: (dimensions: ResponsiveChartFrameDimensions) => React.ReactNode;
}

export const ResponsiveChartFrame: React.FC<ResponsiveChartFrameProps> = ({
  height,
  fallbackWidth = 540,
  minWidth = 240,
  maxWidth,
  className,
  children,
}) => {
  const { containerRef, width } = useMeasuredChartWidth({
    fallbackWidth,
    minWidth,
    maxWidth,
  });

  const resolvedHeight = Math.max(
    80,
    Math.round(typeof height === 'function' ? height(width) : height),
  );

  return (
    <div
      ref={containerRef}
      className={className ? `w-full min-w-0 ${className}` : 'w-full min-w-0'}
    >
      {children({ width, height: resolvedHeight })}
    </div>
  );
};

export const RadialConcentricRings: React.FC<{ cx: number; cy: number; maxR: number }> = ({
  cx,
  cy,
  maxR,
}) => (
  <>
    {[0.25, 0.5, 0.75, 1].map((frac) => (
      <circle
        key={frac}
        cx={cx}
        cy={cy}
        r={maxR * frac}
        fill="none"
        stroke="rgba(51, 65, 85, 0.75)"
        strokeWidth={frac === 1 ? 1.1 : 0.7}
        strokeDasharray={frac === 0.5 ? '2 2' : undefined}
      />
    ))}
  </>
);
