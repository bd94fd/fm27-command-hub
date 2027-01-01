/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Season Data Graphics panel (R799): renders 4 pure inline-SVG charts
 * (Match-by-Match Goal Margin Strip, Monthly Points Bars, 6-Match Rolling PPG
 * Wave, League GF vs GA Attack/Defence Scatter) with ResponsiveChartFrame,
 * ChartPointInspector keyboard inspection, and canonical CHART_COLORS.
 */

import React, { useMemo, useState } from 'react';
import { BarChart3, Crosshair, Flame, TrendingUp } from 'lucide-react';
import { CHART_COLORS } from '../design/chartTokens';
import { getPpgTone } from '../design/statusTokens';
import { formatDisplayDate } from '../utils/formatting';
import {
  buildSeasonDataGraphics,
  type SeasonDataGraphics,
  type SeasonDataGraphicsInput,
} from '../utils/seasonDataGraphics';
import { ChartPointInspector } from './charts/ChartPointInspector';
import { ResponsiveChartFrame } from './charts/ResponsiveChartFrame';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import { captureEvent, type SeasonRecapChartKindValue } from '../utils/telemetry';

export interface SeasonDataGraphicsPanelProps {
  graphics?: SeasonDataGraphics | null;
  graphicsInput?: SeasonDataGraphicsInput | null;
  statsPending?: boolean;
}

function formatMargin(margin: number): string {
  return margin > 0 ? `+${margin}` : String(margin);
}

export const SeasonDataGraphicsPanel: React.FC<SeasonDataGraphicsPanelProps> = ({
  graphics: providedGraphics,
  graphicsInput,
  statsPending = false,
}) => {
  const graphics = useMemo(
    () => providedGraphics ?? (graphicsInput ? buildSeasonDataGraphics(graphicsInput) : null),
    [providedGraphics, graphicsInput],
  );
  const [goalMarginIdx, setGoalMarginIdx] = useState<number>(() =>
    Math.max(0, (graphics?.goalMargins.length ?? 0) - 1),
  );
  const [monthIdx, setMonthIdx] = useState<number>(() =>
    Math.max(0, (graphics?.monthlyPoints.length ?? 0) - 1),
  );
  const [rollingIdx, setRollingIdx] = useState<number>(() =>
    Math.max(0, (graphics?.rollingPpg.length ?? 0) - 1),
  );
  const [scatterIdx, setScatterIdx] = useState<number>(() => {
    const managedIndex = graphics?.attackDefenceScatter.findIndex((row) => row.isManagedClub) ?? -1;
    return managedIndex >= 0 ? managedIndex : 0;
  });

  const emitSeasonChartSelect = (
    chartKind: Exclude<SeasonRecapChartKindValue, 'manager_fingerprint'>,
    inputMethod: 'chart_click' | 'stepper',
  ) => {
    captureEvent('season_recap_chart_interacted', {
      chart_kind: chartKind,
      action: inputMethod === 'stepper' ? 'step' : 'select',
      input_method: inputMethod,
    });
  };

  if (!graphics) return null;

  const clampIdx = (idx: number, len: number) => (len > 0 ? Math.min(idx, len - 1) : 0);
  const safeGoalMarginIdx = clampIdx(goalMarginIdx, graphics.goalMargins.length);
  const activeGoalMargin = graphics.goalMargins[safeGoalMarginIdx] ?? null;

  const safeMonthIdx = clampIdx(monthIdx, graphics.monthlyPoints.length);
  const activeMonth = graphics.monthlyPoints[safeMonthIdx] ?? null;

  const safeRollingIdx = clampIdx(rollingIdx, graphics.rollingPpg.length);
  const activeRolling = graphics.rollingPpg[safeRollingIdx] ?? null;

  const safeScatterIdx = clampIdx(scatterIdx, graphics.attackDefenceScatter.length);
  const activeScatterClub = graphics.attackDefenceScatter[safeScatterIdx] ?? null;

  const rollingPeakPpg = Number.isFinite(graphics.rollingPeakPpg) ? graphics.rollingPeakPpg : null;
  const leagueAvgPpg = Number.isFinite(graphics.leagueAvgPpg) ? graphics.leagueAvgPpg : null;
  const leagueLeaderPpg = Number.isFinite(graphics.leagueLeaderPpg)
    ? graphics.leagueLeaderPpg
    : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Chart 1: Match-by-Match Goal Margin Strip */}
      <article className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <SectionHeading level={3} scale="card" className="text-white">
              Match-by-Match Goal Margin
            </SectionHeading>
          </div>
          <StatusBadge tone="neutral" size="xs">
            {statsPending && graphics.goalMargins.length === 0
              ? 'Pending'
              : `${graphics.goalMargins.length} matches`}
          </StatusBadge>
        </div>

        {graphics.goalMargins.length === 0 ? (
          <p className="type-body text-slate-400 py-8 text-center">
            {statsPending
              ? 'Match-by-match goal margins await a Full Sync.'
              : 'No competitive match scores recorded for the active season yet.'}
          </p>
        ) : (
          <>
            <ResponsiveChartFrame height={190} fallbackWidth={460} minWidth={240}>
              {({ width, height }) => {
                const padL = 36;
                const padR = 12;
                const padT = 18;
                const padB = 26;
                const plotW = Math.max(80, width - padL - padR);
                const plotH = Math.max(80, height - padT - padB);
                const zeroY = padT + plotH / 2;
                const maxAbs = Math.max(1, graphics.maxAbsMargin);
                const step = plotW / Math.max(1, graphics.goalMargins.length);
                const barW = Math.max(3, Math.min(18, step * 0.72));

                return (
                  <svg
                    width={width}
                    height={height}
                    viewBox={`0 0 ${width} ${height}`}
                    role="img"
                    aria-label={`${graphics.clubName} match-by-match goal margin strip across ${graphics.goalMargins.length} competitive fixtures`}
                    className="block w-full h-auto"
                  >
                    <line
                      x1={padL}
                      y1={zeroY}
                      x2={padL + plotW}
                      y2={zeroY}
                      stroke={CHART_COLORS.slate[500]}
                      strokeWidth={1}
                    />
                    <text
                      x={padL - 6}
                      y={padT + 8}
                      textAnchor="end"
                      fontSize={12}
                      fill={CHART_COLORS.slate[400]}
                    >
                      +{maxAbs}
                    </text>
                    <text
                      x={padL - 6}
                      y={zeroY + 4}
                      textAnchor="end"
                      fontSize={12}
                      fill={CHART_COLORS.slate[400]}
                    >
                      0
                    </text>
                    <text
                      x={padL - 6}
                      y={padT + plotH}
                      textAnchor="end"
                      fontSize={12}
                      fill={CHART_COLORS.slate[400]}
                    >
                      -{maxAbs}
                    </text>

                    {graphics.goalMargins.map((pt, idx) => {
                      const x = padL + idx * step + (step - barW) / 2;
                      const isActive = idx === safeGoalMarginIdx;
                      const fill =
                        pt.result === 'W'
                          ? CHART_COLORS.emerald[500]
                          : pt.result === 'D'
                            ? CHART_COLORS.amber[500]
                            : CHART_COLORS.rose[500];
                      const barHeight =
                        pt.margin === 0
                          ? 6
                          : Math.max(6, (Math.abs(pt.margin) / maxAbs) * (plotH / 2 - 4));
                      const y =
                        pt.margin > 0
                          ? zeroY - barHeight
                          : pt.margin < 0
                            ? zeroY
                            : zeroY - barHeight / 2;

                      return (
                        <rect
                          key={pt.id}
                          x={x}
                          y={y}
                          width={barW}
                          height={barHeight}
                          rx={2}
                          fill={fill}
                          fillOpacity={isActive ? 1 : 0.72}
                          stroke={isActive ? CHART_COLORS.white : 'none'}
                          strokeWidth={isActive ? 1.5 : 0}
                          onMouseEnter={() => setGoalMarginIdx(idx)}
                          onClick={() => {
                            setGoalMarginIdx(idx);
                            emitSeasonChartSelect('goal_margins', 'chart_click');
                          }}
                          className="cursor-pointer"
                        />
                      );
                    })}

                    <text
                      x={padL}
                      y={height - 6}
                      textAnchor="start"
                      fontSize={12}
                      fill={CHART_COLORS.slate[400]}
                    >
                      M1
                    </text>
                    <text
                      x={padL + plotW}
                      y={height - 6}
                      textAnchor="end"
                      fontSize={12}
                      fill={CHART_COLORS.slate[400]}
                    >
                      M{graphics.goalMargins.length}
                    </text>
                  </svg>
                );
              }}
            </ResponsiveChartFrame>

            {activeGoalMargin && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
              >
                <span className="text-xs font-semibold text-slate-100">
                  M{activeGoalMargin.matchNumber} vs {activeGoalMargin.opponent} (
                  {activeGoalMargin.venue})
                </span>
                <span className="font-mono type-meta text-slate-300 tabular-nums">
                  {activeGoalMargin.score} ({formatMargin(activeGoalMargin.margin)}) ·{' '}
                  {formatDisplayDate(activeGoalMargin.date)}
                </span>
              </div>
            )}

            <ChartPointInspector
              mode="stepper"
              count={graphics.goalMargins.length}
              activeIndex={safeGoalMarginIdx}
              onSelectIndex={(nextIndex) => {
                setGoalMarginIdx(nextIndex);
                emitSeasonChartSelect('goal_margins', 'stepper');
              }}
              previousLabel="Previous match"
              nextLabel="Next match"
              groupLabel="Step through match goal margins"
              statusLabel={
                activeGoalMargin
                  ? `Match ${activeGoalMargin.matchNumber} of ${graphics.goalMargins.length}`
                  : undefined
              }
            />
          </>
        )}
      </article>

      {/* Chart 2: Monthly Points Bars */}
      <article className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
            <SectionHeading level={3} scale="card" className="text-white">
              Monthly Points Breakdown
            </SectionHeading>
          </div>
          <StatusBadge tone="neutral" size="xs">
            {statsPending && graphics.monthlyPoints.length === 0
              ? 'Pending'
              : `${graphics.monthlyPoints.length} months`}
          </StatusBadge>
        </div>

        {graphics.monthlyPoints.length === 0 ? (
          <p className="type-body text-slate-400 py-8 text-center">
            {statsPending
              ? 'Monthly points totals await a Full Sync.'
              : 'No dated competitive matches available for monthly grouping.'}
          </p>
        ) : (
          <>
            <ResponsiveChartFrame height={190} fallbackWidth={460} minWidth={240}>
              {({ width, height }) => {
                const padL = 34;
                const padR = 12;
                const padT = 22;
                const padB = 28;
                const plotW = Math.max(80, width - padL - padR);
                const plotH = Math.max(80, height - padT - padB);
                const maxPts = Math.max(3, ...graphics.monthlyPoints.map((bar) => bar.points));
                const monthCount = graphics.monthlyPoints.length;
                const step = plotW / Math.max(1, monthCount);
                const barW = Math.max(12, Math.min(38, step * 0.62));
                const labelStride =
                  monthCount <= 6 ? 1 : Math.max(1, Math.ceil(34 / Math.max(1, step)));
                const lastIdx = monthCount - 1;
                const lastStrideIdx =
                  lastIdx > 0 ? Math.floor((lastIdx - 1) / labelStride) * labelStride : 0;
                const showLastLabel =
                  lastIdx > 0 &&
                  lastIdx % labelStride !== 0 &&
                  (lastIdx - lastStrideIdx) * step >= 32;

                return (
                  <svg
                    width={width}
                    height={height}
                    viewBox={`0 0 ${width} ${height}`}
                    role="img"
                    aria-label={`${graphics.clubName} monthly points bars across ${graphics.monthlyPoints.length} months`}
                    className="block w-full h-auto"
                  >
                    <line
                      x1={padL}
                      y1={padT + plotH}
                      x2={padL + plotW}
                      y2={padT + plotH}
                      stroke={CHART_COLORS.slate[600]}
                      strokeWidth={1}
                    />
                    <text
                      x={padL - 6}
                      y={padT + 8}
                      textAnchor="end"
                      fontSize={12}
                      fill={CHART_COLORS.slate[400]}
                    >
                      {maxPts}
                    </text>
                    <text
                      x={padL - 6}
                      y={padT + plotH}
                      textAnchor="end"
                      fontSize={12}
                      fill={CHART_COLORS.slate[400]}
                    >
                      0
                    </text>

                    {graphics.monthlyPoints.map((bar, idx) => {
                      const cx = padL + idx * step + step / 2;
                      const h = Math.max(4, (bar.points / maxPts) * plotH);
                      const y = padT + plotH - h;
                      const isActive = idx === safeMonthIdx;
                      const fill =
                        bar.ppg >= 2.0
                          ? CHART_COLORS.emerald[500]
                          : bar.ppg >= 1.3
                            ? CHART_COLORS.sky[500]
                            : CHART_COLORS.amber[500];

                      const showMonthLabel =
                        idx % labelStride === 0 || (idx === lastIdx && showLastLabel);

                      return (
                        <g
                          key={bar.monthKey}
                          onMouseEnter={() => setMonthIdx(idx)}
                          onClick={() => {
                            setMonthIdx(idx);
                            emitSeasonChartSelect('monthly_points', 'chart_click');
                          }}
                          className="cursor-pointer"
                        >
                          <rect
                            x={cx - barW / 2}
                            y={y}
                            width={barW}
                            height={h}
                            rx={3}
                            fill={fill}
                            fillOpacity={isActive ? 1 : 0.78}
                            stroke={isActive ? CHART_COLORS.white : 'none'}
                            strokeWidth={isActive ? 1.5 : 0}
                          />
                          <text
                            x={cx}
                            y={Math.max(14, y - 5)}
                            textAnchor="middle"
                            fontSize={12}
                            fontWeight={600}
                            fill={CHART_COLORS.slate[300]}
                          >
                            {bar.points}
                          </text>
                          {showMonthLabel && (
                            <text
                              x={cx}
                              y={height - 6}
                              textAnchor="middle"
                              fontSize={12}
                              fill={CHART_COLORS.slate[400]}
                            >
                              {bar.label.split(' ')[0]}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </svg>
                );
              }}
            </ResponsiveChartFrame>

            {activeMonth && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
              >
                <span className="text-xs font-semibold text-slate-100">
                  {activeMonth.label} ({activeMonth.wins}-{activeMonth.draws}-{activeMonth.losses})
                </span>
                <span className="font-mono type-meta text-slate-300 tabular-nums">
                  {activeMonth.points} pts · {activeMonth.ppg.toFixed(2)} PPG · GF{' '}
                  {activeMonth.goalsFor}:GA {activeMonth.goalsAgainst}
                </span>
              </div>
            )}

            <ChartPointInspector
              mode="stepper"
              count={graphics.monthlyPoints.length}
              activeIndex={safeMonthIdx}
              onSelectIndex={(nextIndex) => {
                setMonthIdx(nextIndex);
                emitSeasonChartSelect('monthly_points', 'stepper');
              }}
              previousLabel="Previous month"
              nextLabel="Next month"
              groupLabel="Step through monthly points totals"
              statusLabel={
                activeMonth
                  ? `Month ${safeMonthIdx + 1} of ${graphics.monthlyPoints.length}`
                  : undefined
              }
            />
          </>
        )}
      </article>

      {/* Chart 3: 6-Match Rolling PPG Wave */}
      <article className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <SectionHeading level={3} scale="card" className="text-white">
              6-Match Rolling PPG Wave
            </SectionHeading>
          </div>
          {rollingPeakPpg !== null && (
            <StatusBadge tone={getPpgTone(rollingPeakPpg)} size="xs">
              Peak {rollingPeakPpg.toFixed(2)} PPG
            </StatusBadge>
          )}
        </div>

        {graphics.rollingPpg.length === 0 ? (
          <p className="type-body text-slate-400 py-8 text-center">
            {statsPending
              ? '6-match rolling PPG awaits match records from a Full Sync.'
              : `Play at least ${graphics.rollingWindowSize} competitive matches to chart the 6-match rolling PPG wave (${graphics.competitiveCount} logged so far).`}
          </p>
        ) : (
          <>
            <ResponsiveChartFrame height={190} fallbackWidth={460} minWidth={240}>
              {({ width, height }) => {
                const padL = 36;
                const padR = 14;
                const padT = 18;
                const padB = 26;
                const plotW = Math.max(80, width - padL - padR);
                const plotH = Math.max(80, height - padT - padB);
                const yForPpg = (ppg: number) =>
                  padT + plotH - (Math.max(0, Math.min(3, ppg)) / 3) * plotH;
                const xForIdx = (idx: number) =>
                  graphics.rollingPpg.length === 1
                    ? padL + plotW / 2
                    : padL + (idx / (graphics.rollingPpg.length - 1)) * plotW;

                const polyPts = graphics.rollingPpg
                  .map(
                    (pt, idx) => `${xForIdx(idx).toFixed(1)},${yForPpg(pt.rollingPpg).toFixed(1)}`,
                  )
                  .join(' ');

                return (
                  <svg
                    width={width}
                    height={height}
                    viewBox={`0 0 ${width} ${height}`}
                    role="img"
                    aria-label={`${graphics.clubName} 6-match rolling points per game wave`}
                    className="block w-full h-auto"
                  >
                    {[0, 1.5, 3].map((tick) => {
                      const y = yForPpg(tick);
                      return (
                        <g key={tick}>
                          <line
                            x1={padL}
                            y1={y}
                            x2={padL + plotW}
                            y2={y}
                            stroke={CHART_COLORS.slate[700]}
                            strokeOpacity={0.5}
                            strokeWidth={1}
                          />
                          <text
                            x={padL - 6}
                            y={y + 4}
                            textAnchor="end"
                            fontSize={12}
                            fill={CHART_COLORS.slate[400]}
                          >
                            {tick.toFixed(1)}
                          </text>
                        </g>
                      );
                    })}

                    {leagueAvgPpg !== null && (
                      <line
                        x1={padL}
                        y1={yForPpg(leagueAvgPpg)}
                        x2={padL + plotW}
                        y2={yForPpg(leagueAvgPpg)}
                        stroke={CHART_COLORS.slate[400]}
                        strokeDasharray="4 4"
                        strokeWidth={1.5}
                      />
                    )}

                    {leagueLeaderPpg !== null && (
                      <line
                        x1={padL}
                        y1={yForPpg(leagueLeaderPpg)}
                        x2={padL + plotW}
                        y2={yForPpg(leagueLeaderPpg)}
                        stroke={CHART_COLORS.amber[400]}
                        strokeDasharray="5 3"
                        strokeWidth={1.5}
                      />
                    )}

                    <polyline
                      fill="none"
                      stroke={CHART_COLORS.emerald[400]}
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={polyPts}
                    />

                    {graphics.rollingPpg.map((pt, idx) => {
                      const isActive = idx === safeRollingIdx;
                      return (
                        <circle
                          key={pt.id}
                          cx={xForIdx(idx)}
                          cy={yForPpg(pt.rollingPpg)}
                          r={isActive ? 5.5 : 3.5}
                          fill={isActive ? CHART_COLORS.emerald[300] : CHART_COLORS.emerald[500]}
                          stroke={isActive ? CHART_COLORS.white : CHART_COLORS.slate[900]}
                          strokeWidth={1.5}
                          onMouseEnter={() => setRollingIdx(idx)}
                          onClick={() => {
                            setRollingIdx(idx);
                            emitSeasonChartSelect('rolling_ppg', 'chart_click');
                          }}
                          className="cursor-pointer"
                        />
                      );
                    })}

                    {graphics.rollingPpg.length === 1 ? (
                      <text
                        x={padL + plotW / 2}
                        y={height - 6}
                        textAnchor="middle"
                        fontSize={12}
                        fill={CHART_COLORS.slate[400]}
                      >
                        M{graphics.rollingPpg[0].matchNumber}
                      </text>
                    ) : (
                      <>
                        <text
                          x={padL}
                          y={height - 6}
                          textAnchor="start"
                          fontSize={12}
                          fill={CHART_COLORS.slate[400]}
                        >
                          M{graphics.rollingPpg[0].matchNumber}
                        </text>
                        <text
                          x={padL + plotW}
                          y={height - 6}
                          textAnchor="end"
                          fontSize={12}
                          fill={CHART_COLORS.slate[400]}
                        >
                          M{graphics.rollingPpg[graphics.rollingPpg.length - 1].matchNumber}
                        </text>
                      </>
                    )}
                  </svg>
                );
              }}
            </ResponsiveChartFrame>

            <div className="flex flex-wrap items-center gap-3 font-mono type-meta text-slate-400">
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-0.5 bg-emerald-400 inline-block" aria-hidden="true" />
                Rolling 6M
              </span>
              {leagueAvgPpg !== null && (
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-0.5 bg-slate-400 inline-block" aria-hidden="true" />
                  League Avg ({leagueAvgPpg.toFixed(2)})
                </span>
              )}
              {leagueLeaderPpg !== null && (
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-0.5 bg-amber-400 inline-block" aria-hidden="true" />
                  Leader ({leagueLeaderPpg.toFixed(2)})
                </span>
              )}
            </div>

            {activeRolling && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
              >
                <span className="text-xs font-semibold text-slate-100">
                  M{activeRolling.matchNumber} vs {activeRolling.opponent} ({activeRolling.score})
                </span>
                <span className="font-mono type-meta text-emerald-300 tabular-nums">
                  {activeRolling.rollingPpg.toFixed(2)} PPG ({activeRolling.windowPoints} pts / 6M)
                </span>
              </div>
            )}

            <ChartPointInspector
              mode="stepper"
              count={graphics.rollingPpg.length}
              activeIndex={safeRollingIdx}
              onSelectIndex={(nextIndex) => {
                setRollingIdx(nextIndex);
                emitSeasonChartSelect('rolling_ppg', 'stepper');
              }}
              previousLabel="Previous rolling window"
              nextLabel="Next rolling window"
              groupLabel="Step through 6-match rolling PPG windows"
              statusLabel={
                activeRolling
                  ? `Window ${safeRollingIdx + 1} of ${graphics.rollingPpg.length}`
                  : undefined
              }
            />
          </>
        )}
      </article>

      {/* Chart 4: League GF vs GA Attack/Defence Scatter */}
      <article className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Crosshair className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />
            <SectionHeading level={3} scale="card" className="text-white">
              League Attack vs Defence (GF vs GA)
            </SectionHeading>
          </div>
          {graphics.attackDefenceScatter.length > 0 && (
            <StatusBadge tone="neutral" size="xs">
              {graphics.attackDefenceScatter.length} clubs
            </StatusBadge>
          )}
        </div>

        {graphics.attackDefenceScatter.length < 2 ? (
          <p className="type-body text-slate-400 py-8 text-center">
            {statsPending
              ? 'League attack vs defence comparison awaits full league table data from a Full Sync.'
              : 'Load a save with full league table rows to compare your attack (GF) and defence (GA) against the division.'}
          </p>
        ) : (
          <>
            <ResponsiveChartFrame height={190} fallbackWidth={460} minWidth={240}>
              {({ width, height }) => {
                const padL = 64;
                const padR = 16;
                const padT = 18;
                const padB = 28;
                const plotW = Math.max(80, width - padL - padR);
                const plotH = Math.max(80, height - padT - padB);

                const gfs = graphics.attackDefenceScatter.map((r) => r.goalsFor);
                const gas = graphics.attackDefenceScatter.map((r) => r.goalsAgainst);
                const minGf = Math.max(0, Math.min(...gfs) - 2);
                const maxGf = Math.max(...gfs) + 2;
                const minGa = Math.max(0, Math.min(...gas) - 2);
                const maxGa = Math.max(...gas) + 2;
                const gfSpan = Math.max(1, maxGf - minGf);
                const gaSpan = Math.max(1, maxGa - minGa);

                const xForGf = (gf: number) => padL + ((gf - minGf) / gfSpan) * plotW;
                // Lower GA is better, so invert Y so top-right = high GF + low GA (dominant)
                const yForGa = (ga: number) => padT + ((ga - minGa) / gaSpan) * plotH;

                const medX =
                  graphics.medianGoalsFor !== null ? xForGf(graphics.medianGoalsFor) : null;
                const medY =
                  graphics.medianGoalsAgainst !== null ? yForGa(graphics.medianGoalsAgainst) : null;

                const orderedScatterPoints = graphics.attackDefenceScatter
                  .map((club, idx) => ({ club, idx }))
                  .sort((a, b) => Number(a.club.isManagedClub) - Number(b.club.isManagedClub));

                return (
                  <svg
                    width={width}
                    height={height}
                    viewBox={`0 0 ${width} ${height}`}
                    role="img"
                    aria-label={`${graphics.clubName} league attack versus defence scatter across ${graphics.attackDefenceScatter.length} clubs`}
                    className="block w-full h-auto"
                  >
                    <rect
                      x={padL}
                      y={padT}
                      width={plotW}
                      height={plotH}
                      fill="none"
                      stroke={CHART_COLORS.slate[700]}
                      strokeOpacity={0.5}
                      strokeWidth={1}
                    />

                    {medX !== null && (
                      <line
                        x1={medX}
                        y1={padT}
                        x2={medX}
                        y2={padT + plotH}
                        stroke={CHART_COLORS.slate[500]}
                        strokeDasharray="4 4"
                        strokeWidth={1}
                      />
                    )}
                    {medY !== null && (
                      <line
                        x1={padL}
                        y1={medY}
                        x2={padL + plotW}
                        y2={medY}
                        stroke={CHART_COLORS.slate[500]}
                        strokeDasharray="4 4"
                        strokeWidth={1}
                      />
                    )}

                    {orderedScatterPoints.map(({ club, idx }) => {
                      const cx = xForGf(club.goalsFor);
                      const cy = yForGa(club.goalsAgainst);
                      const isActive = idx === safeScatterIdx;
                      return (
                        <circle
                          key={club.id}
                          data-club-id={club.id}
                          data-managed-club={club.isManagedClub ? 'true' : undefined}
                          cx={cx}
                          cy={cy}
                          r={club.isManagedClub ? 6.5 : isActive ? 5.5 : 4}
                          fill={
                            club.isManagedClub
                              ? CHART_COLORS.emerald[400]
                              : isActive
                                ? CHART_COLORS.sky[400]
                                : CHART_COLORS.slate[400]
                          }
                          fillOpacity={club.isManagedClub || isActive ? 1 : 0.7}
                          stroke={
                            club.isManagedClub || isActive
                              ? CHART_COLORS.white
                              : CHART_COLORS.slate[900]
                          }
                          strokeWidth={club.isManagedClub || isActive ? 1.5 : 1}
                          onMouseEnter={() => setScatterIdx(idx)}
                          onClick={() => {
                            setScatterIdx(idx);
                            emitSeasonChartSelect('attack_defence_scatter', 'chart_click');
                          }}
                          className="cursor-pointer"
                        />
                      );
                    })}

                    <text
                      x={12}
                      y={padT + plotH / 2}
                      transform={`rotate(-90 12 ${padT + plotH / 2})`}
                      textAnchor="middle"
                      fontSize={12}
                      fontWeight={600}
                      fill={CHART_COLORS.slate[400]}
                    >
                      GA (fewer ↑)
                    </text>
                    <text
                      x={padL - 6}
                      y={padT + 10}
                      textAnchor="end"
                      fontSize={12}
                      fill={CHART_COLORS.slate[400]}
                    >
                      GA {minGa}
                    </text>
                    <text
                      x={padL - 6}
                      y={padT + plotH}
                      textAnchor="end"
                      fontSize={12}
                      fill={CHART_COLORS.slate[400]}
                    >
                      GA {maxGa}
                    </text>
                    <text
                      x={padL}
                      y={height - 6}
                      textAnchor="start"
                      fontSize={12}
                      fill={CHART_COLORS.slate[400]}
                    >
                      GF {minGf}
                    </text>
                    <text
                      x={padL + plotW}
                      y={height - 6}
                      textAnchor="end"
                      fontSize={12}
                      fill={CHART_COLORS.slate[400]}
                    >
                      GF {maxGf}
                    </text>
                  </svg>
                );
              }}
            </ResponsiveChartFrame>

            <div
              data-testid="attack-defence-scatter-legend"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono type-meta text-slate-400"
            >
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full bg-emerald-400 border border-white/80 inline-block shrink-0"
                  aria-hidden="true"
                />
                Managed club
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full bg-sky-400 border border-white/80 inline-block shrink-0"
                  aria-hidden="true"
                />
                Active selection
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-2 h-2 rounded-full bg-slate-400 inline-block shrink-0"
                  aria-hidden="true"
                />
                Rival club
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-3 border-t border-dashed border-slate-500 inline-block shrink-0"
                  aria-hidden="true"
                />
                Median lines
              </span>
              <span className="text-slate-400">
                Top-right = high GF, low GA (lower GA is better)
              </span>
            </div>

            {activeScatterClub && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
              >
                <span className="text-xs font-semibold text-slate-100">
                  #{activeScatterClub.position} {activeScatterClub.clubName}
                  {activeScatterClub.isManagedClub ? ' (You)' : ''}
                </span>
                <span className="font-mono type-meta text-slate-300 tabular-nums">
                  GF {activeScatterClub.goalsFor} · GA {activeScatterClub.goalsAgainst} ·{' '}
                  {activeScatterClub.points} pts
                </span>
              </div>
            )}

            <ChartPointInspector
              mode="stepper"
              count={graphics.attackDefenceScatter.length}
              activeIndex={safeScatterIdx}
              onSelectIndex={(nextIndex) => {
                setScatterIdx(nextIndex);
                emitSeasonChartSelect('attack_defence_scatter', 'stepper');
              }}
              previousLabel="Previous club"
              nextLabel="Next club"
              groupLabel="Step through league attack and defence clubs"
              statusLabel={
                activeScatterClub
                  ? `Club ${safeScatterIdx + 1} of ${graphics.attackDefenceScatter.length}`
                  : undefined
              }
            />
          </>
        )}
      </article>
    </div>
  );
};
