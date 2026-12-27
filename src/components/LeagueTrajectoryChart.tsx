/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Interactive SVG Season Trajectory chart (R603): Points Race cumulative points
 * with dashed projection line and Matchday Position rank tracker, with hover/focus
 * tooltip inspection. Strictly read-only with zero raw CA/PA values.
 */

import React, { useMemo, useState } from 'react';
import { ChartPointInspector } from './charts/ChartPointInspector';
import { ResponsiveChartFrame } from './charts/ResponsiveChartFrame';
import { CHART_COLORS } from '../design/chartTokens';
import {
  formatOrdinal,
  type SeasonTrajectoryResult,
  type TrajectoryClubSeries,
} from '../utils/leagueProjections';

export interface LeagueTrajectoryChartProps {
  trajectory: SeasonTrajectoryResult;
  competitionName: string;
}

type ChartMode = 'points' | 'position';

const RIVAL_PALETTE = [
  CHART_COLORS.sky[400],
  CHART_COLORS.slate[400],
  CHART_COLORS.slate[500],
  CHART_COLORS.sky[500],
] as const;

function getSeriesColor(series: TrajectoryClubSeries, rivalIdx: number): string {
  if (series.isManagedClub) return CHART_COLORS.emerald[500];
  if (series.isNextOpponent) return CHART_COLORS.amber[500];
  return RIVAL_PALETTE[rivalIdx % RIVAL_PALETTE.length];
}

export const LeagueTrajectoryChart: React.FC<LeagueTrajectoryChartProps> = ({
  trajectory,
  competitionName,
}) => {
  const [mode, setMode] = useState<ChartMode>('points');
  const [hoveredMd, setHoveredMd] = useState<number | null>(null);
  const [pinnedMd, setPinnedMd] = useState<number | null>(null);

  const styledSeries = useMemo(() => {
    let rivalCounter = 0;
    const mapped = trajectory.series.map((s) => {
      const color = getSeriesColor(s, rivalCounter);
      if (!s.isManagedClub && !s.isNextOpponent) {
        rivalCounter += 1;
      }
      return {
        ...s,
        color,
        strokeWidth: s.isManagedClub ? 2.5 : s.isNextOpponent ? 2 : 1.5,
      };
    });
    // Render managed club last so its emerald stroke sits cleanly on top
    return mapped.sort((a, b) => Number(a.isManagedClub) - Number(b.isManagedClub));
  }, [trajectory.series]);

  const DEFAULT_WIDTH = 560;
  const DEFAULT_HEIGHT = 240;
  const padL = 40;
  const padR = 16;
  const padT = 18;
  const padB = 30;

  const maxMd = Math.max(trajectory.totalMatchdays, trajectory.currentMatchday, 2);
  const currentMd = Math.max(1, trajectory.currentMatchday);

  const maxPoints = useMemo(() => {
    let peak = 20;
    for (const s of styledSeries) {
      for (const pt of s.points) {
        if (pt.points > peak) peak = pt.points;
      }
      if (s.projectedPoints !== null && s.projectedPoints > peak) {
        peak = s.projectedPoints;
      }
    }
    return Math.ceil(peak / 10) * 10;
  }, [styledSeries]);

  const maxPos = Math.max(trajectory.totalTeams, 2);

  const yTicks = useMemo(() => {
    if (mode === 'points') {
      const step = Math.max(10, Math.ceil(maxPoints / 4 / 10) * 10);
      const ticks: number[] = [];
      for (let v = 0; v <= maxPoints; v += step) {
        ticks.push(v);
      }
      if (ticks[ticks.length - 1] < maxPoints) {
        ticks.push(maxPoints);
      }
      return ticks;
    }
    const candidates = [
      1,
      Math.ceil(maxPos * 0.25),
      Math.ceil(maxPos * 0.5),
      Math.ceil(maxPos * 0.75),
      maxPos,
    ];
    return Array.from(new Set(candidates)).sort((a, b) => a - b);
  }, [mode, maxPoints, maxPos]);

  const xTicks = useMemo(() => {
    const raw = [1, Math.round(maxMd * 0.25), currentMd, Math.round(maxMd * 0.75), maxMd];
    return Array.from(new Set(raw.filter((v) => v >= 1 && v <= maxMd))).sort((a, b) => a - b);
  }, [maxMd, currentMd]);

  const clampMd = (md: number) => Math.min(currentMd, Math.max(1, md));
  const effectiveHoveredMd = hoveredMd !== null ? clampMd(hoveredMd) : null;
  const effectivePinnedMd = pinnedMd !== null ? clampMd(pinnedMd) : null;
  const activeMd = effectiveHoveredMd ?? effectivePinnedMd ?? currentMd;
  const crosshairMd = effectiveHoveredMd ?? effectivePinnedMd;
  const tooltipRows = useMemo(() => {
    const rows = styledSeries
      .map((s) => {
        const pt = s.points.find((p) => p.matchday === activeMd) ?? s.points[s.points.length - 1];
        if (!pt) return null;
        return {
          clubUid: s.clubUid,
          clubName: s.clubName,
          color: s.color,
          isManagedClub: s.isManagedClub,
          points: pt.points,
          position: pt.position,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
    return rows.sort((a, b) => a.position - b.position);
  }, [styledSeries, activeMd]);

  const managedSeries = styledSeries.find((s) => s.isManagedClub) ?? null;

  return (
    <div data-testid="league-trajectory-chart" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
          {competitionName} · Matchday {currentMd} of {maxMd}
        </div>
        <div
          role="group"
          aria-label="Season trajectory chart mode"
          className="inline-flex flex-wrap max-w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/70 p-0.5"
        >
          <button
            type="button"
            aria-pressed={mode === 'points'}
            onClick={() => setMode('points')}
            className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              mode === 'points'
                ? 'bg-white dark:bg-slate-800/70 text-slate-900 dark:text-white shadow-xs font-semibold'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Points Race
          </button>
          <button
            type="button"
            aria-pressed={mode === 'position'}
            onClick={() => setMode('position')}
            className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              mode === 'position'
                ? 'bg-white dark:bg-slate-800/70 text-slate-900 dark:text-white shadow-xs font-semibold'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Matchday Position
          </button>
        </div>
      </div>

      {/* SVG Chart Surface */}
      <div
        data-surface="elevated"
        className="surface-elevated border rounded-xl p-3 space-y-2"
        onMouseLeave={() => setHoveredMd(null)}
      >
        <ResponsiveChartFrame
          fallbackWidth={DEFAULT_WIDTH}
          minWidth={280}
          height={(w) =>
            Math.max(210, Math.min(300, Math.round((w * DEFAULT_HEIGHT) / DEFAULT_WIDTH)))
          }
        >
          {({ width, height }) => {
            const plotW = Math.max(80, width - padL - padR);
            const plotH = Math.max(80, height - padT - padB);
            const xForMd = (md: number) =>
              maxMd <= 1 ? padL : padL + ((md - 1) / (maxMd - 1)) * plotW;
            const yForVal = (val: number) => {
              if (mode === 'points') {
                return padT + plotH - (val / Math.max(1, maxPoints)) * plotH;
              }
              return padT + ((val - 1) / Math.max(1, maxPos - 1)) * plotH;
            };

            return (
              <svg
                width={width}
                height={height}
                role="img"
                aria-label={
                  mode === 'points'
                    ? `${competitionName} cumulative points race chart`
                    : `${competitionName} matchday league position chart`
                }
                viewBox={`0 0 ${width} ${height}`}
                className="block w-full overflow-visible select-none"
              >
                {/* Horizontal Gridlines & Y Labels */}
                {yTicks.map((tick) => {
                  const y = yForVal(tick);
                  return (
                    <g key={`y-${tick}`}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={padL + plotW}
                        y2={y}
                        className="stroke-slate-200 dark:stroke-slate-800"
                        strokeWidth={1}
                      />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        fontSize={12}
                        className="fill-slate-500 dark:fill-slate-400 font-mono"
                      >
                        {tick}
                      </text>
                    </g>
                  );
                })}

                {/* Current Matchday Vertical Divider */}
                <line
                  x1={xForMd(currentMd)}
                  y1={padT}
                  x2={xForMd(currentMd)}
                  y2={padT + plotH}
                  className="stroke-slate-400 dark:stroke-slate-600"
                  strokeWidth={1}
                  strokeDasharray="3,3"
                />
                <text
                  x={xForMd(currentMd)}
                  y={padT - 4}
                  textAnchor="middle"
                  fontSize={12}
                  className="fill-slate-600 dark:fill-slate-300 font-mono"
                >
                  MD{currentMd}
                </text>

                {/* Hovered or Pinned Matchday Crosshair */}
                {crosshairMd !== null && (
                  <line
                    x1={xForMd(crosshairMd)}
                    y1={padT}
                    x2={xForMd(crosshairMd)}
                    y2={padT + plotH}
                    stroke="#10b981"
                    strokeWidth={1}
                    strokeDasharray="2,2"
                  />
                )}

                {/* X-Axis Labels */}
                {xTicks.map((md) => (
                  <text
                    key={`x-${md}`}
                    x={xForMd(md)}
                    y={padT + plotH + 18}
                    textAnchor="middle"
                    fontSize={12}
                    className="fill-slate-500 dark:fill-slate-400 font-mono"
                  >
                    {md}
                  </text>
                ))}

                {/* Series Polylines */}
                {styledSeries.map((s) => {
                  const pathD = s.points
                    .map((pt, idx) => {
                      const x = xForMd(pt.matchday).toFixed(1);
                      const y = yForVal(mode === 'points' ? pt.points : pt.position).toFixed(1);
                      return `${idx === 0 ? 'M' : 'L'}${x},${y}`;
                    })
                    .join(' ');
                  const lastPt = s.points[s.points.length - 1];
                  const activePt = s.points.find((p) => p.matchday === activeMd) ?? lastPt;

                  return (
                    <g key={s.clubUid}>
                      <path
                        d={pathD}
                        fill="none"
                        stroke={s.color}
                        strokeWidth={s.strokeWidth}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      {/* Projected MD final dashed segment for managed club in Points Race */}
                      {mode === 'points' &&
                        s.isManagedClub &&
                        lastPt &&
                        s.projectedPoints !== null &&
                        maxMd > currentMd && (
                          <line
                            x1={xForMd(lastPt.matchday)}
                            y1={yForVal(lastPt.points)}
                            x2={xForMd(maxMd)}
                            y2={yForVal(s.projectedPoints)}
                            stroke={s.color}
                            strokeWidth={1.75}
                            strokeDasharray="4,3"
                          />
                        )}
                      {activePt && (
                        <circle
                          cx={xForMd(activePt.matchday)}
                          cy={yForVal(mode === 'points' ? activePt.points : activePt.position)}
                          r={s.isManagedClub ? 4 : 3}
                          fill={s.color}
                          className="stroke-white dark:stroke-slate-900"
                          strokeWidth={1.5}
                        />
                      )}
                    </g>
                  );
                })}

                {/* Interactive Matchday Hit Columns */}
                {Array.from({ length: currentMd }, (_, idx) => {
                  const md = idx + 1;
                  const cx = xForMd(md);
                  const colW = Math.max(8, plotW / Math.max(1, maxMd));
                  return (
                    <rect
                      key={`hit-${md}`}
                      data-testid={`trajectory-hit-md-${md}`}
                      x={Math.max(padL, cx - colW / 2)}
                      y={padT}
                      width={colW}
                      height={plotH}
                      fill="transparent"
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredMd(md)}
                      onClick={() => setPinnedMd((curr) => (curr === md ? null : md))}
                    />
                  );
                })}
              </svg>
            );
          }}
        </ResponsiveChartFrame>

        {/* Interactive Tooltip Summary Strip & Companion Keyboard Stepper */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div
            data-testid="trajectory-tooltip"
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="min-w-0 flex-1 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums"
          >
            <span className="font-semibold text-slate-900 dark:text-white">
              Matchday {activeMd}
            </span>
            <div className="flex flex-wrap items-center gap-3">
              {tooltipRows.map((row) => (
                <span
                  key={row.clubUid}
                  className={
                    row.isManagedClub
                      ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-700 dark:text-slate-300'
                  }
                >
                  {row.clubName}:{' '}
                  {mode === 'points'
                    ? `${row.points} pts`
                    : `${formatOrdinal(row.position)} (${row.points} pts)`}
                </span>
              ))}
            </div>
          </div>
          <ChartPointInspector
            mode="stepper"
            count={currentMd}
            activeIndex={activeMd - 1}
            onSelectIndex={(nextIndex) => {
              setHoveredMd(null);
              setPinnedMd(nextIndex + 1);
            }}
            onClearPin={() => {
              setHoveredMd(null);
              setPinnedMd(null);
            }}
            previousLabel="Previous matchday"
            nextLabel="Next matchday"
            groupLabel={`Step through ${competitionName} matchdays`}
            statusLabel={`MD${activeMd}/${currentMd}`}
          />
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          {styledSeries.map((s) => (
            <span
              key={`leg-${s.clubUid}`}
              className={`inline-flex items-center gap-1.5 ${
                s.isManagedClub
                  ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                  : s.isNextOpponent
                    ? 'font-semibold text-amber-700 dark:text-amber-400'
                    : 'text-slate-700 dark:text-slate-300'
              }`}
            >
              <span
                aria-hidden="true"
                className="inline-block w-3 h-0.5 rounded-full"
                style={{ backgroundColor: s.color }}
              />
              <span>
                {s.clubName} ({s.currentPoints})
              </span>
            </span>
          ))}
        </div>
        {mode === 'points' && managedSeries?.projectedPoints !== null && maxMd > currentMd && (
          <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
            <span
              aria-hidden="true"
              className="inline-block w-3 h-0 border-t-2 border-dashed border-emerald-500"
            />
            <span>
              Proj MD{maxMd}: {managedSeries?.projectedPoints?.toFixed(1)} pts
            </span>
          </span>
        )}
      </div>
    </div>
  );
};
