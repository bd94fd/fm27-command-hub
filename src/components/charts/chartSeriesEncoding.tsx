/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared zero-dependency non-color series encoding primitives for multi-series
 * SVG charts (WCAG 2.2 SC 1.4.1 Use of Color). Pairs stroke dash patterns,
 * distinct vertex marker shapes, SVG pattern hatching, and synchronized legend
 * swatches so overlapping series remain distinguishable without color.
 */

import React, { useId } from 'react';
import { CHART_COLORS } from '../../design/chartTokens';

export type SeriesMarkerShape = 'circle' | 'diamond' | 'triangle';

export interface ChartSeriesEncoding {
  readonly index: number;
  readonly shape: SeriesMarkerShape;
  readonly strokeDasharray: string | undefined;
  readonly patternLabel: string;
}

export const CHART_SERIES_ENCODINGS: readonly ChartSeriesEncoding[] = [
  {
    index: 0,
    shape: 'circle',
    strokeDasharray: undefined,
    patternLabel: 'solid line with circle markers',
  },
  {
    index: 1,
    shape: 'diamond',
    strokeDasharray: '5 4',
    patternLabel: 'dashed line with diamond markers',
  },
  {
    index: 2,
    shape: 'triangle',
    strokeDasharray: '2 3',
    patternLabel: 'dotted line with triangle markers',
  },
] as const;

export function getSeriesEncoding(seriesIndex: number): ChartSeriesEncoding {
  const safeIndex =
    Number.isFinite(seriesIndex) && seriesIndex >= 0
      ? Math.floor(seriesIndex) % CHART_SERIES_ENCODINGS.length
      : 0;
  return CHART_SERIES_ENCODINGS[safeIndex];
}

export interface SeriesMarkerProps {
  shape: SeriesMarkerShape;
  cx: number;
  cy: number;
  r: number;
  fill: string;
  stroke?: string;
  strokeWidth?: number;
}

export const SeriesMarker: React.FC<SeriesMarkerProps> = ({
  shape,
  cx,
  cy,
  r,
  fill,
  stroke = 'none',
  strokeWidth = 0,
}) => {
  if (shape === 'diamond') {
    const d = Number((r * 1.25).toFixed(2));
    const points = `${cx.toFixed(1)},${(cy - d).toFixed(1)} ${(cx + d).toFixed(1)},${cy.toFixed(1)} ${cx.toFixed(1)},${(cy + d).toFixed(1)} ${(cx - d).toFixed(1)},${cy.toFixed(1)}`;
    return (
      <polygon
        points={points}
        fill={fill}
        stroke={stroke}
        strokeWidth={strokeWidth}
        data-marker-shape="diamond"
      />
    );
  }

  if (shape === 'triangle') {
    const top = Number((r * 1.35).toFixed(2));
    const halfW = Number((r * 1.2).toFixed(2));
    const bottom = Number((r * 0.95).toFixed(2));
    const points = `${cx.toFixed(1)},${(cy - top).toFixed(1)} ${(cx + halfW).toFixed(1)},${(cy + bottom).toFixed(1)} ${(cx - halfW).toFixed(1)},${(cy + bottom).toFixed(1)}`;
    return (
      <polygon
        points={points}
        fill={fill}
        stroke={stroke}
        strokeWidth={strokeWidth}
        data-marker-shape="triangle"
      />
    );
  }

  return (
    <circle
      cx={cx}
      cy={cy}
      r={r}
      fill={fill}
      stroke={stroke}
      strokeWidth={strokeWidth}
      data-marker-shape="circle"
    />
  );
};

export interface SeriesLegendSwatchProps {
  seriesIndex: number;
  color: string;
  stroke?: string;
  className?: string;
}

export const SeriesLegendSwatch: React.FC<SeriesLegendSwatchProps> = ({
  seriesIndex,
  color,
  stroke,
  className = 'shrink-0',
}) => {
  const encoding = getSeriesEncoding(seriesIndex);
  return (
    <svg
      width={20}
      height={10}
      viewBox="0 0 20 10"
      aria-hidden="true"
      className={className}
      data-series-swatch={encoding.shape}
    >
      <line
        x1={1}
        y1={5}
        x2={19}
        y2={5}
        stroke={color}
        strokeWidth={2}
        strokeDasharray={encoding.strokeDasharray}
        strokeLinecap="round"
      />
      <SeriesMarker
        shape={encoding.shape}
        cx={10}
        cy={5}
        r={2.8}
        fill={color}
        stroke={stroke}
        strokeWidth={stroke ? 0.8 : 0}
      />
    </svg>
  );
};

export interface DominancePatternIds {
  positiveId: string;
  negativeId: string;
}

function sanitizeSvgId(rawId: string): string {
  return rawId.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function useDominancePatternIds(): DominancePatternIds {
  const rawId = sanitizeSvgId(useId());
  return {
    positiveId: `dominance-positive-${rawId}`,
    negativeId: `dominance-negative-${rawId}`,
  };
}

export interface DominancePatternDefsProps {
  positiveId?: string;
  negativeId?: string;
  positiveColor?: string;
  negativeColor?: string;
}

export const DominancePatternDefs: React.FC<DominancePatternDefsProps> = ({
  positiveId,
  negativeId,
  positiveColor = CHART_COLORS.emerald[500],
  negativeColor = CHART_COLORS.rose[500],
}) => {
  const fallbackIds = useDominancePatternIds();
  const resolvedPositiveId = positiveId ?? fallbackIds.positiveId;
  const resolvedNegativeId = negativeId ?? fallbackIds.negativeId;

  return (
    <defs>
      <pattern
        id={resolvedPositiveId}
        width={6}
        height={6}
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width={6} height={6} fill={positiveColor} fillOpacity={0.14} />
        <line
          x1={0}
          y1={0}
          x2={0}
          y2={6}
          stroke={positiveColor}
          strokeWidth={1.6}
          strokeOpacity={0.48}
        />
      </pattern>
      <pattern id={resolvedNegativeId} width={6} height={6} patternUnits="userSpaceOnUse">
        <rect width={6} height={6} fill={negativeColor} fillOpacity={0.14} />
        <path
          d="M 0 0 L 6 6 M 6 0 L 0 6"
          stroke={negativeColor}
          strokeWidth={1.2}
          strokeOpacity={0.46}
        />
      </pattern>
    </defs>
  );
};
