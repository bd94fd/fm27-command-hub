/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mobile-first zero-dependency SVG Rolling 5-Match xG & Tactical Trendline (R116).
 * Plots competitive rolling xG For vs xG Against with green/red shaded dominance bands.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { SectionHeading, type SectionHeadingLevel } from '../ui/SectionHeading';
import type { MatchLogEntry } from '../../types/fm27';
import { buildRollingXgTrend, type RollingXgDirection } from '../../utils/rollingXgTrend';
import { ResponsiveChartFrame } from './ResponsiveChartFrame';

export interface RollingXgTrendChartProps {
  matches: readonly MatchLogEntry[];
  windowSize?: number;
  headingLevel?: SectionHeadingLevel;
  includeFriendlies?: boolean;
  scopeLabel?: string;
}

const DIRECTION_BADGE: Record<RollingXgDirection, { label: string; className: string }> = {
  improving: {
    label: 'Trending Up',
    className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40',
  },
  steady: {
    label: 'Holding Steady',
    className: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35',
  },
  declining: {
    label: 'Trending Down',
    className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40',
  },
};

interface BandPolygon {
  key: string;
  positive: boolean;
  points: string;
}

function buildDominanceBands(
  coords: readonly { x: number; yFor: number; yAgainst: number; diff: number }[],
): BandPolygon[] {
  const bands: BandPolygon[] = [];
  for (let i = 0; i < coords.length - 1; i += 1) {
    const a = coords[i];
    const b = coords[i + 1];
    const d1 = a.diff;
    const d2 = b.diff;

    if ((d1 >= 0 && d2 >= 0) || (d1 <= 0 && d2 <= 0)) {
      const positive = d1 + d2 >= 0;
      bands.push({
        key: `seg-${i}`,
        positive,
        points: `${a.x.toFixed(1)},${a.yFor.toFixed(1)} ${b.x.toFixed(1)},${b.yFor.toFixed(1)} ${b.x.toFixed(1)},${b.yAgainst.toFixed(1)} ${a.x.toFixed(1)},${a.yAgainst.toFixed(1)}`,
      });
    } else {
      // Split at the exact crossover point so green and red dominance bands never overlap.
      const t = Math.abs(d1) / (Math.abs(d1) + Math.abs(d2));
      const xCross = a.x + (b.x - a.x) * t;
      const yCross = a.yFor + (b.yFor - a.yFor) * t;
      bands.push({
        key: `seg-${i}-a`,
        positive: d1 >= 0,
        points: `${a.x.toFixed(1)},${a.yFor.toFixed(1)} ${xCross.toFixed(1)},${yCross.toFixed(1)} ${a.x.toFixed(1)},${a.yAgainst.toFixed(1)}`,
      });
      bands.push({
        key: `seg-${i}-b`,
        positive: d2 >= 0,
        points: `${xCross.toFixed(1)},${yCross.toFixed(1)} ${b.x.toFixed(1)},${b.yFor.toFixed(1)} ${b.x.toFixed(1)},${b.yAgainst.toFixed(1)}`,
      });
    }
  }
  return bands;
}

export const RollingXgTrendChart: React.FC<RollingXgTrendChartProps> = ({
  matches,
  windowSize = 5,
  headingLevel = 3,
  includeFriendlies = false,
  scopeLabel,
}) => {
  const model = useMemo(
    () => buildRollingXgTrend(matches, windowSize, { includeFriendlies }),
    [matches, windowSize, includeFriendlies],
  );
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  useEffect(() => {
    setSelectedIndex(null);
  }, [matches, scopeLabel]);

  const activePoint = useMemo(() => {
    if (!model.hasEnoughData || model.points.length === 0) return null;
    if (selectedIndex !== null && selectedIndex >= 0 && selectedIndex < model.points.length) {
      return model.points[selectedIndex];
    }
    return model.latest;
  }, [model, selectedIndex]);

  const { maxY, yTicks } = useMemo(() => {
    if (!model.hasEnoughData || model.points.length === 0) {
      return {
        maxY: 2.5,
        yTicks: [0, 1, 2],
      };
    }

    let peak = 1.5;
    for (const p of model.points) {
      peak = Math.max(peak, p.rollingXgFor, p.rollingXgAgainst);
    }
    const niceMax = Math.ceil((peak + 0.25) * 2) / 2;
    return {
      maxY: niceMax,
      yTicks: [0, Number((niceMax / 2).toFixed(1)), niceMax],
    };
  }, [model]);

  const badge = DIRECTION_BADGE[model.direction];

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <SectionHeading
              level={headingLevel}
              scale="card"
              className="text-slate-900 dark:text-white"
            >
              Rolling {model.windowSize}-Match xG &amp; Tactical Trendline
            </SectionHeading>
            {model.hasEnoughData && (
              <span
                className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badge.className}`}
              >
                {badge.label}
              </span>
            )}
          </div>
          <p className="type-body text-slate-500 dark:text-slate-400 mt-0.5">
            {scopeLabel
              ? `${scopeLabel} · green bands = xG control, red = under pressure`
              : 'Competitive fixtures only (League + Cup) · green bands = xG control, red = under pressure'}
          </p>
        </div>

        {model.hasEnoughData && model.latest && (
          <div className="flex items-center gap-3 text-xs font-mono tabular-nums shrink-0">
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-300 font-semibold">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              xGF {model.latest.rollingXgFor.toFixed(2)}
            </span>
            <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-300 font-semibold">
              <span className="h-2 w-2 rounded-full bg-rose-500" />
              xGA {model.latest.rollingXgAgainst.toFixed(2)}
            </span>
          </div>
        )}
      </div>

      {!model.hasEnoughData ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-4 py-6 text-center space-y-1">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            {scopeLabel
              ? `Waiting for more xG data in ${scopeLabel}`
              : 'Waiting for more competitive xG data'}
          </div>
          <p className="type-body text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {model.verdict}
          </p>
        </div>
      ) : (
        <>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3 py-2 type-body text-slate-700 dark:text-slate-200">
            {model.verdict}
          </div>

          <ResponsiveChartFrame
            fallbackWidth={640}
            minWidth={260}
            height={(w) => (w < 480 ? 185 : 220)}
          >
            {({ width, height }) => {
              const padLeft = 42;
              const padRight = 18;
              const padTop = 16;
              const padBottom = 30;
              const innerW = width - padLeft - padRight;
              const innerH = height - padTop - padBottom;
              const denom = Math.max(1, model.points.length - 1);
              const coords = model.points.map((p, idx) => {
                const x = padLeft + (idx / denom) * innerW;
                const yFor = padTop + innerH - (p.rollingXgFor / maxY) * innerH;
                const yAgainst = padTop + innerH - (p.rollingXgAgainst / maxY) * innerH;
                return {
                  x,
                  yFor,
                  yAgainst,
                  diff: p.rollingXgDiff,
                  point: p,
                };
              });
              const forPath = coords
                .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.yFor.toFixed(1)}`)
                .join(' ');
              const againstPath = coords
                .map(
                  (c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.yAgainst.toFixed(1)}`,
                )
                .join(' ');
              const bands = buildDominanceBands(coords);
              const hitW = coords.length > 1 ? Math.max(20, innerW / (coords.length - 1)) : innerW;

              return (
                <svg
                  width={width}
                  height={height}
                  viewBox={`0 0 ${width} ${height}`}
                  role="img"
                  aria-label={
                    scopeLabel
                      ? `Rolling ${model.windowSize}-match xG For versus xG Against trendline for ${scopeLabel}`
                      : `Rolling ${model.windowSize}-match competitive xG For versus xG Against trendline`
                  }
                  className="block w-full select-none"
                >
                  {yTicks.map((tick) => {
                    const y = padTop + innerH - (tick / maxY) * innerH;
                    return (
                      <g key={tick}>
                        <line
                          x1={padLeft}
                          y1={y}
                          x2={width - padRight}
                          y2={y}
                          stroke="currentColor"
                          strokeWidth={0.7}
                          strokeDasharray={tick === 0 ? undefined : '2 3'}
                          className="text-slate-300 dark:text-slate-700"
                        />
                        <text
                          x={padLeft - 8}
                          y={y}
                          textAnchor="end"
                          dominantBaseline="middle"
                          className="type-meta font-mono tabular-nums fill-slate-500 dark:fill-slate-400"
                        >
                          {tick.toFixed(1)}
                        </text>
                      </g>
                    );
                  })}

                  {bands.map((band) => (
                    <polygon
                      key={band.key}
                      points={band.points}
                      fill={band.positive ? '#10b981' : '#f43f5e'}
                      fillOpacity={0.22}
                    />
                  ))}

                  <path
                    d={forPath}
                    fill="none"
                    stroke="#10b981"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d={againstPath}
                    fill="none"
                    stroke="#f43f5e"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />

                  {coords.map((c, idx) => {
                    const isSelected = activePoint?.index === idx;
                    const showXLabel =
                      idx === 0 ||
                      idx === coords.length - 1 ||
                      (coords.length <= 8 && idx % 2 === 0) ||
                      (coords.length > 8 && idx === Math.floor(coords.length / 2));

                    return (
                      <g
                        key={c.point.match.id || idx}
                        className="cursor-pointer"
                        onClick={() => setSelectedIndex(idx)}
                        onMouseEnter={() => setSelectedIndex(idx)}
                      >
                        <rect
                          x={c.x - hitW / 2}
                          y={padTop}
                          width={hitW}
                          height={innerH}
                          fill="transparent"
                        />
                        {isSelected && (
                          <line
                            x1={c.x}
                            y1={padTop}
                            x2={c.x}
                            y2={padTop + innerH}
                            stroke="currentColor"
                            strokeWidth={1}
                            strokeDasharray="2 2"
                            className="text-slate-400 dark:text-slate-400"
                          />
                        )}
                        <circle
                          cx={c.x}
                          cy={c.yFor}
                          r={isSelected ? 4.5 : 3}
                          fill="#10b981"
                          stroke={isSelected ? '#ffffff' : '#064e3b'}
                          strokeWidth={isSelected ? 1.8 : 0.9}
                        />
                        <circle
                          cx={c.x}
                          cy={c.yAgainst}
                          r={isSelected ? 4.5 : 3}
                          fill="#f43f5e"
                          stroke={isSelected ? '#ffffff' : '#881337'}
                          strokeWidth={isSelected ? 1.8 : 0.9}
                        />
                        {showXLabel && (
                          <text
                            x={c.x}
                            y={height - 8}
                            textAnchor={
                              idx === 0 ? 'start' : idx === coords.length - 1 ? 'end' : 'middle'
                            }
                            className="type-meta font-mono tabular-nums fill-slate-500 dark:fill-slate-400"
                          >
                            M{idx + 1}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              );
            }}
          </ResponsiveChartFrame>

          {activePoint && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3 py-2 text-xs">
              <div
                aria-live="polite"
                aria-atomic="true"
                className="flex flex-wrap items-center justify-between gap-2 min-w-0 flex-1"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    M{activePoint.index + 1}: {activePoint.match.opponent} (
                    {activePoint.match.venue})
                  </span>{' '}
                  <span className="font-mono text-slate-600 dark:text-slate-300">
                    {activePoint.match.result} {activePoint.match.score}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {' · '}Match xG {activePoint.matchXgFor.toFixed(2)}–
                    {activePoint.matchXgAgainst.toFixed(2)}
                  </span>
                </div>
                <div className="font-mono tabular-nums text-slate-700 dark:text-slate-200 shrink-0">
                  {activePoint.windowCount}-gm avg:{' '}
                  <span className="text-emerald-600 dark:text-emerald-300 font-semibold">
                    {activePoint.rollingXgFor.toFixed(2)}
                  </span>{' '}
                  /{' '}
                  <span className="text-rose-600 dark:text-rose-300 font-semibold">
                    {activePoint.rollingXgAgainst.toFixed(2)}
                  </span>{' '}
                  (
                  <span
                    className={
                      activePoint.rollingXgDiff >= 0
                        ? 'text-emerald-600 dark:text-emerald-300 font-semibold'
                        : 'text-rose-600 dark:text-rose-300 font-semibold'
                    }
                  >
                    {activePoint.rollingXgDiff >= 0 ? '+' : ''}
                    {activePoint.rollingXgDiff.toFixed(2)}
                  </span>
                  )
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  aria-label="Previous match"
                  disabled={activePoint.index <= 0}
                  onClick={() => {
                    if (activePoint.index > 0) setSelectedIndex(activePoint.index - 1);
                  }}
                  className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[30px] desktop-shell:min-w-[30px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 disabled:opacity-35 cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label="Next match"
                  disabled={activePoint.index >= model.points.length - 1}
                  onClick={() => {
                    if (activePoint.index < model.points.length - 1) {
                      setSelectedIndex(activePoint.index + 1);
                    }
                  }}
                  className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[30px] desktop-shell:min-w-[30px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 disabled:opacity-35 cursor-pointer"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
