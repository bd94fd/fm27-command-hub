/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight zero-dependency SVG per-90 match output percentile pizza chart (R115).
 * Consumes buildPlayerOutputPizzaModel() so UI and tests share one source of truth.
 */

import React, { useEffect, useMemo, useState } from 'react';
import type { PlayerRecord } from '../../types/fm27';
import type { DivisionBenchmarks } from '../../types/fmSave';
import { useRovingTablist } from '../../hooks/useRovingTablist';
import { MISSING_VALUE } from '../../utils/formatting';
import {
  buildPlayerOutputPizzaModel,
  type OutputPizzaBaseline,
  type OutputPizzaDomain,
  type OutputPizzaSlice,
} from '../../utils/playerOutputPizza';
import { buildRadialWedgePath, computeRadialSpokeLabelLayout } from './chartScaleHelpers';
import { RadialConcentricRings, ResponsiveChartFrame } from './ResponsiveChartFrame';
import { StatusBadge } from '../ui/StatusBadge';
import type { SemanticTone } from '../../design/statusTokens';
import { captureEvent, type OutputPizzaDomainTelemetryValue } from '../../utils/telemetry';

const DOMAIN_TELEMETRY_MAP: Record<OutputPizzaDomain, OutputPizzaDomainTelemetryValue> = {
  Attacking: 'attacking',
  Possession: 'possession',
  'Pressing & Defending': 'pressing_defending',
  Goalkeeping: 'goalkeeping',
};

export interface OutputPercentilePizzaChartProps {
  player: PlayerRecord;
  squadPlayers?: readonly PlayerRecord[];
  divisionBenchmarks?: DivisionBenchmarks | null;
  size?: number;
  defaultBaseline?: OutputPizzaBaseline;
  highlightKeys?: readonly string[];
}

const DOMAIN_COLORS: Record<
  OutputPizzaDomain,
  { fill: string; stroke: string; labelFill: string; tone: SemanticTone; dot: string }
> = {
  Attacking: {
    fill: '#10b981',
    stroke: '#34d399',
    labelFill: '#6ee7b7',
    tone: 'positive',
    dot: 'bg-emerald-400',
  },
  Possession: {
    fill: '#0ea5e9',
    stroke: '#38bdf8',
    labelFill: '#7dd3fc',
    tone: 'info',
    dot: 'bg-sky-400',
  },
  'Pressing & Defending': {
    fill: '#f59e0b',
    stroke: '#fbbf24',
    labelFill: '#fcd34d',
    tone: 'warning',
    dot: 'bg-amber-400',
  },
  Goalkeeping: {
    fill: '#10b981',
    stroke: '#34d399',
    labelFill: '#6ee7b7',
    tone: 'positive',
    dot: 'bg-emerald-400',
  },
};

export interface PizzaChartGeometry {
  width: number;
  height: number;
  cx: number;
  cy: number;
  maxR: number;
  offsetX: number;
  offsetY: number;
  labelFontPx: number;
  lineGap: number;
  centerFontPx: number;
  centerR: number;
}

export function readRootFontScale(): number {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof window.getComputedStyle !== 'function'
  ) {
    return 1;
  }
  const parsed = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize);
  if (!Number.isFinite(parsed) || parsed <= 0) return 1;
  return Math.max(1, parsed / 16);
}

export function computePizzaChartGeometry(
  width: number,
  rootFontScale: number,
  maxLabelChars: number,
  minutes: number,
): PizzaChartGeometry {
  const safeScale = Number.isFinite(rootFontScale) && rootFontScale > 0 ? rootFontScale : 1;
  const maxR = width * 0.24;
  const offsetX = width < 260 ? 8 : 12;
  const offsetY = 36;
  const availableSideMargin = Math.max(40, width / 2 - maxR - offsetX - 4);
  const longestChars = Math.max(6, maxLabelChars);
  const maxFittingLabelPx = Math.floor(availableSideMargin / (longestChars * 0.58));
  const desiredLabelPx = Math.round(12 * Math.min(safeScale, 1.5));
  const labelFontPx = Math.max(12, Math.min(desiredLabelPx, maxFittingLabelPx));
  const lineGap = Math.max(16, Math.ceil(labelFontPx * 1.35));
  const requiredHalfHeight = maxR + offsetY + lineGap / 2 + labelFontPx / 2 + 6;
  const height = Math.max(width, Math.ceil(requiredHalfHeight * 2));
  const cx = width / 2;
  const cy = height / 2;
  const centerFontPx = Math.max(12, Math.min(labelFontPx, 14));
  const minutesText = `${minutes}m`;
  const requiredCenterR = Math.ceil((minutesText.length * centerFontPx * 0.62) / 2) + 6;
  const centerR = Math.max(22, Math.min(Math.floor(maxR * 0.48), requiredCenterR));

  return {
    width,
    height,
    cx,
    cy,
    maxR,
    offsetX,
    offsetY,
    labelFontPx,
    lineGap,
    centerFontPx,
    centerR,
  };
}

export const OutputPercentilePizzaChart: React.FC<OutputPercentilePizzaChartProps> = ({
  player,
  squadPlayers = [],
  divisionBenchmarks = null,
  size = 310,
  defaultBaseline = 'position_group',
  highlightKeys = [],
}) => {
  const [baseline, setBaseline] = useState<OutputPizzaBaseline>(defaultBaseline);
  const handleBaselineChange = (nextBaseline: OutputPizzaBaseline) => {
    if (nextBaseline === baseline) return;
    setBaseline(nextBaseline);
    captureEvent('player_chart_inspected', {
      chart_kind: 'output_percentile_pizza',
      action: 'baseline_switched',
      baseline: nextBaseline,
      has_compare: false,
    });
  };
  const cohortTablist = useRovingTablist<OutputPizzaBaseline>({
    items: ['squad', 'position_group'],
    activeId: baseline,
    onChange: handleBaselineChange,
    ariaLabel: 'Output percentile comparison cohort',
  });
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const handleTogglePinnedSlice = (slice: OutputPizzaSlice) => {
    const nextPinned = pinnedKey === slice.key ? null : slice.key;
    setPinnedKey(nextPinned);
    captureEvent('player_chart_inspected', {
      chart_kind: 'output_percentile_pizza',
      action: nextPinned === null ? 'unpin' : 'pin',
      baseline,
      output_domain: DOMAIN_TELEMETRY_MAP[slice.domain],
      has_compare: false,
    });
  };
  const highlightSet = useMemo(() => new Set(highlightKeys), [highlightKeys]);

  const model = useMemo(
    () => buildPlayerOutputPizzaModel(player, squadPlayers, divisionBenchmarks, baseline),
    [player, squadPlayers, divisionBenchmarks, baseline],
  );

  const activeKey = pinnedKey ?? hoveredKey;
  const activeSlice: OutputPizzaSlice | null =
    model.slices.find((s) => s.key === activeKey) ?? null;

  const fallbackCanvas = Math.max(320, Math.round(size + 30));
  const sliceCount = Math.max(1, model.slices.length);
  const sliceAngle = (Math.PI * 2) / sliceCount;

  const uniqueDomains = useMemo(() => {
    const seen = new Set<OutputPizzaDomain>();
    const list: OutputPizzaDomain[] = [];
    for (const s of model.slices) {
      if (!seen.has(s.domain)) {
        seen.add(s.domain);
        list.push(s.domain);
      }
    }
    return list;
  }, [model.slices]);

  const [rootFontScale, setRootFontScale] = useState<number>(() => readRootFontScale());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncScale = () => setRootFontScale(readRootFontScale());
    syncScale();
    window.addEventListener('resize', syncScale);
    return () => window.removeEventListener('resize', syncScale);
  }, []);

  const maxLabelChars = useMemo(
    () => Math.max(6, ...model.slices.map((slice) => slice.shortLabel.length)),
    [model.slices],
  );

  return (
    <div className="rounded-xl border surface-recessed p-3 sm:p-4 space-y-3 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="heading-card text-slate-100">
            Season Output Percentiles ({model.position})
          </div>
          <div className="type-meta text-slate-400 mt-0.5">{model.cohortLabel}</div>
          {model.divisionContextLabel && (
            <div className="type-meta text-slate-400 mt-0.5">{model.divisionContextLabel}</div>
          )}
        </div>

        <div
          {...cohortTablist.getTablistProps()}
          className="inline-flex rounded-xl border border-slate-800 bg-slate-900 p-0.5 gap-0.5 shrink-0"
        >
          <button
            {...cohortTablist.getTabProps('squad', 0)}
            className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 rounded-lg type-meta font-semibold transition cursor-pointer ${
              baseline === 'squad'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'text-slate-400 border border-transparent hover:text-slate-200'
            }`}
          >
            Squad
          </button>
          <button
            {...cohortTablist.getTabProps('position_group', 1)}
            className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 rounded-lg type-meta font-semibold transition cursor-pointer ${
              baseline === 'position_group'
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                : 'text-slate-400 border border-transparent hover:text-slate-200'
            }`}
          >
            {model.positionGroup} Group
          </button>
        </div>
      </div>

      <div {...cohortTablist.getPanelProps(baseline)} className="space-y-3">
        {model.baselineFallbackReason && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 type-meta text-amber-200">
            {model.baselineFallbackReason}
          </div>
        )}

        {!model.hasEnoughMinutes || model.cohortSize < 2 ? (
          <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900 px-4 py-6 text-center space-y-1">
            <div className="heading-card text-slate-200">Not enough match minutes yet</div>
            <p className="type-body text-slate-400 max-w-sm mx-auto">{model.verdict}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
            <div className="md:col-span-6 flex flex-col items-center min-w-0">
              <ResponsiveChartFrame
                fallbackWidth={fallbackCanvas}
                minWidth={220}
                maxWidth={380}
                height={(w) =>
                  computePizzaChartGeometry(w, rootFontScale, maxLabelChars, model.minutes).height
                }
                className="flex justify-center"
              >
                {({ width, height }) => {
                  const geom = computePizzaChartGeometry(
                    width,
                    rootFontScale,
                    maxLabelChars,
                    model.minutes,
                  );
                  const { cx, cy, maxR } = geom;
                  return (
                    <svg
                      width={width}
                      height={height}
                      viewBox={`0 0 ${width} ${height}`}
                      role="img"
                      aria-label={`Season per-90 output percentile pizza chart for ${model.playerName}`}
                      className="block select-none"
                    >
                      <RadialConcentricRings cx={cx} cy={cy} maxR={maxR} />

                      {model.slices.map((slice, idx) => {
                        const startAngle = idx * sliceAngle - Math.PI / 2 + 0.03;
                        const endAngle = (idx + 1) * sliceAngle - Math.PI / 2 - 0.03;
                        const midAngle = (startAngle + endAngle) / 2;
                        const colors = DOMAIN_COLORS[slice.domain];
                        const isSelected = activeKey === slice.key;
                        const hasData = slice.percentile !== null;
                        const pct = slice.percentile ?? 0;
                        const radius = hasData
                          ? Math.max(maxR * 0.16, (pct / 100) * maxR)
                          : maxR * 0.2;

                        const labelLayout = computeRadialSpokeLabelLayout({
                          cx,
                          cy,
                          radius: maxR,
                          angle: midAngle,
                          offsetX: geom.offsetX,
                          offsetY: geom.offsetY,
                          lineGap: geom.lineGap,
                          stacked: true,
                          viewBoxWidth: width,
                        });

                        return (
                          <g
                            key={slice.key}
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredKey(slice.key)}
                            onMouseLeave={() => setHoveredKey(null)}
                            onClick={() => handleTogglePinnedSlice(slice)}
                          >
                            <path
                              d={buildRadialWedgePath(cx, cy, maxR, startAngle, endAngle)}
                              fill="rgba(15, 23, 42, 0.45)"
                              stroke="rgba(51, 65, 85, 0.55)"
                              strokeWidth={0.7}
                            />
                            {hasData ? (
                              <path
                                d={buildRadialWedgePath(cx, cy, radius, startAngle, endAngle)}
                                fill={colors.fill}
                                fillOpacity={isSelected ? 0.92 : 0.72}
                                stroke={isSelected ? '#ffffff' : colors.stroke}
                                strokeWidth={isSelected ? 1.8 : 1.1}
                              />
                            ) : (
                              <path
                                d={buildRadialWedgePath(cx, cy, radius, startAngle, endAngle)}
                                fill="none"
                                stroke="rgba(148, 163, 184, 0.45)"
                                strokeDasharray="2 2"
                                strokeWidth={1}
                              />
                            )}
                            <text
                              x={labelLayout.x}
                              y={labelLayout.labelY}
                              textAnchor={labelLayout.textAnchor}
                              dominantBaseline="middle"
                              style={{ fontSize: `${geom.labelFontPx}px` }}
                              className={`type-meta font-semibold ${isSelected ? 'fill-white' : 'fill-slate-300'}`}
                            >
                              {slice.shortLabel}
                            </text>
                            {hasData && (
                              <text
                                x={labelLayout.x}
                                y={labelLayout.valueY}
                                textAnchor={labelLayout.textAnchor}
                                dominantBaseline="middle"
                                fill={colors.labelFill}
                                style={{ fontSize: `${geom.labelFontPx}px` }}
                                className="type-meta font-mono tabular-nums font-semibold"
                              >
                                {pct}p
                              </text>
                            )}
                          </g>
                        );
                      })}

                      <circle
                        cx={cx}
                        cy={cy}
                        r={geom.centerR}
                        fill="#0f172a"
                        stroke="#334155"
                        strokeWidth={1.1}
                      />
                      <text
                        x={cx}
                        y={cy}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        style={{ fontSize: `${geom.centerFontPx}px` }}
                        className="type-meta font-mono tabular-nums font-bold fill-slate-200"
                      >
                        {model.minutes}m
                      </text>
                    </svg>
                  );
                }}
              </ResponsiveChartFrame>

              <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                {uniqueDomains.map((domain) => (
                  <StatusBadge
                    key={domain}
                    tone={DOMAIN_COLORS[domain].tone}
                    icon={
                      <span className={`h-1.5 w-1.5 rounded-full ${DOMAIN_COLORS[domain].dot}`} />
                    }
                  >
                    {domain}
                  </StatusBadge>
                ))}
              </div>
            </div>

            <div className="md:col-span-6 space-y-3 min-w-0">
              <div className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 type-body text-slate-200">
                {model.verdict}
              </div>

              <div aria-live="polite" aria-atomic="true">
                {activeSlice ? (
                  <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">{activeSlice.label}</span>
                      <span className="text-xs font-mono font-bold text-emerald-300">
                        {activeSlice.percentile !== null
                          ? `${activeSlice.percentile}th pct`
                          : MISSING_VALUE}
                      </span>
                    </div>
                    <div className="type-meta text-slate-300 font-mono">
                      {model.playerName}: {activeSlice.formattedValue} · Cohort median:{' '}
                      {activeSlice.cohortMedianFormatted} ({activeSlice.cohortSampleSize} players)
                    </div>
                  </div>
                ) : (
                  <div className="type-meta text-slate-400">
                    Tap any slice to compare against the cohort median.
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                {model.slices.map((slice) => {
                  const colors = DOMAIN_COLORS[slice.domain];
                  const isSelected = activeKey === slice.key;
                  const isRoleKey = highlightSet.has(slice.key);
                  return (
                    <button
                      key={slice.key}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => handleTogglePinnedSlice(slice)}
                      className={`w-full min-h-[44px] desktop-shell:min-h-[36px] flex items-center justify-between gap-2 rounded-lg border px-3 py-1 text-left transition cursor-pointer ${
                        isSelected
                          ? 'border-emerald-500/50 bg-slate-900 text-white'
                          : isRoleKey
                            ? 'border-emerald-500/30 surface-recessed text-slate-200 hover:border-emerald-500/50'
                            : 'surface-recessed text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 type-meta truncate">
                        <span className={`h-2 w-2 rounded-full shrink-0 ${colors.dot}`} />
                        <span className="truncate">{slice.label}</span>
                        {isRoleKey && (
                          <StatusBadge tone="positive" className="shrink-0">
                            Role Key
                          </StatusBadge>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-2 font-mono type-meta shrink-0 tabular-nums">
                        <span className="text-slate-200 font-semibold">{slice.formattedValue}</span>
                        <span className="w-9 text-right text-slate-400">
                          {slice.percentile !== null ? `${slice.percentile}p` : '--'}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
