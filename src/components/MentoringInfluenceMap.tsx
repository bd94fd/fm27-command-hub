/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Interactive Squad Influence vs Personality SVG Map & Accessible Ranked List (R605).
 * Strictly visible FM27 fields only — zero raw CA/PA or hidden attributes.
 */

import React, { useMemo, useState } from 'react';
import { ShieldAlert, Sparkles } from 'lucide-react';
import { ChartRankedListToggle, useCompactChartViewport } from './ChartRankedListToggle';
import { ResponsiveChartFrame } from './charts/ResponsiveChartFrame';
import { ScrollableTableRegion } from './ScrollableTableRegion';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import type { ChartViewMode } from '../utils/mobileChartHelpers';
import { MISSING_VALUE } from '../utils/formatting';
import { captureEvent } from '../utils/telemetry';
import {
  INFLUENCE_MAP_MIDPOINT,
  type InfluenceMapQuadrant,
  type SquadInfluenceMapData,
  type SquadInfluenceMapPoint,
} from '../utils/mentoringMapAndMarket';

export interface MentoringInfluenceMapProps {
  data: SquadInfluenceMapData;
}

const DEFAULT_SVG_WIDTH = 560;
const DEFAULT_SVG_HEIGHT = 280;
const PLOT_LEFT = 54;
const PLOT_TOP = 16;
const PLOT_RIGHT_MARGIN = 22;
const PLOT_BOTTOM_MARGIN = 48;

interface InfluenceMapPlotMetrics {
  width: number;
  height: number;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  plotWidth: number;
  plotHeight: number;
  toSvgX: (influence: number) => number;
  toSvgY: (personalityScore: number) => number;
}

function getPlotMetrics(
  width = DEFAULT_SVG_WIDTH,
  height = DEFAULT_SVG_HEIGHT,
): InfluenceMapPlotMetrics {
  const safeWidth = Math.max(240, width);
  const safeHeight = Math.max(160, height);
  const plotLeft = PLOT_LEFT;
  const plotRight = Math.max(plotLeft + 80, safeWidth - PLOT_RIGHT_MARGIN);
  const plotTop = PLOT_TOP;
  const plotBottom = Math.max(plotTop + 80, safeHeight - PLOT_BOTTOM_MARGIN);
  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotBottom - plotTop;
  return {
    width: safeWidth,
    height: safeHeight,
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
    plotWidth,
    plotHeight,
    toSvgX: (influence: number) => {
      const clamped = Math.max(0, Math.min(100, influence));
      return Math.round((plotLeft + (clamped / 100) * plotWidth) * 10) / 10;
    },
    toSvgY: (personalityScore: number) => {
      const clamped = Math.max(0, Math.min(100, personalityScore));
      return Math.round((plotBottom - (clamped / 100) * plotHeight) * 10) / 10;
    },
  };
}

export interface InfluenceMapLabelLayout {
  playerId: string;
  text: string;
  x: number;
  y: number;
  textAnchor: 'start' | 'end';
  box: { left: number; right: number; top: number; bottom: number };
}

interface RectBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function rectsOverlap(a: RectBox, b: RectBox, pad = 2): boolean {
  return !(
    a.right + pad <= b.left ||
    a.left >= b.right + pad ||
    a.bottom + pad <= b.top ||
    a.top >= b.bottom + pad
  );
}

function rectOverlapArea(a: RectBox, b: RectBox, pad = 2): number {
  const ox = Math.max(0, Math.min(a.right + pad, b.right + pad) - Math.max(a.left, b.left));
  const oy = Math.max(0, Math.min(a.bottom + pad, b.bottom + pad) - Math.max(a.top, b.top));
  return ox * oy;
}

export function computeInfluenceMapLabelLayouts(
  allPoints: readonly SquadInfluenceMapPoint[],
  labeledPoints: readonly SquadInfluenceMapPoint[],
  dimensions: { width?: number; height?: number } = {},
): InfluenceMapLabelLayout[] {
  const { plotLeft, plotRight, plotTop, plotBottom, toSvgX, toSvgY } = getPlotMetrics(
    dimensions.width ?? DEFAULT_SVG_WIDTH,
    dimensions.height ?? DEFAULT_SVG_HEIGHT,
  );
  const dotBoxes: Array<{ playerId: string; box: RectBox }> = allPoints.map((pt) => {
    const cx = toSvgX(pt.influence);
    const cy = toSvgY(pt.personalityScore);
    const { radius } = getDotColors(pt);
    const r = radius + 2;
    return {
      playerId: pt.playerId,
      box: { left: cx - r, right: cx + r, top: cy - r, bottom: cy + r },
    };
  });

  // Sort deterministically (top-to-bottom, then left-to-right) so placements are stable.
  const ordered = [...labeledPoints].sort((a, b) => {
    const dy = toSvgY(a.personalityScore) - toSvgY(b.personalityScore);
    if (Math.abs(dy) > 0.1) return dy;
    const dx = toSvgX(a.influence) - toSvgX(b.influence);
    if (Math.abs(dx) > 0.1) return dx;
    return a.playerId.localeCompare(b.playerId);
  });

  const placed: InfluenceMapLabelLayout[] = [];
  const labelHeight = 14;
  const minX = plotLeft + 4;
  const maxX = plotRight - 4;
  const minBaselineY = plotTop + 13;
  const maxBaselineY = plotBottom - 4;

  for (const pt of ordered) {
    const cx = toSvgX(pt.influence);
    const cy = toSvgY(pt.personalityScore);
    const text = `${pt.name} (${pt.age}y)`;
    const estWidth = Math.max(44, Math.ceil(text.length * 6.5) + 6);
    const preferLeft = cx > plotRight - estWidth - 18;

    const sideOrder: ReadonlyArray<'start' | 'end'> = preferLeft
      ? ['end', 'start']
      : ['start', 'end'];
    const dyOffsets = [4, -12, 18, -26, 32, -40, 46, -54, 60];

    let bestCandidate: InfluenceMapLabelLayout | null = null;
    let bestPenalty = Infinity;

    for (const dy of dyOffsets) {
      for (const anchor of sideOrder) {
        const rawX = anchor === 'start' ? cx + 10 : cx - 10;
        const clampedX =
          anchor === 'start'
            ? Math.max(minX, Math.min(maxX - estWidth, rawX))
            : Math.max(minX + estWidth, Math.min(maxX, rawX));
        const clampedY = Math.max(minBaselineY, Math.min(maxBaselineY, cy + dy));
        const left = anchor === 'start' ? clampedX : clampedX - estWidth;
        const right = anchor === 'start' ? clampedX + estWidth : clampedX;
        const top = clampedY - labelHeight + 3;
        const bottom = clampedY + 3;
        const box: RectBox = { left, right, top, bottom };

        let penalty = 0;
        for (const prior of placed) {
          if (rectsOverlap(box, prior.box, 3)) {
            penalty += 10_000 + rectOverlapArea(box, prior.box, 3);
          }
        }
        for (const dot of dotBoxes) {
          if (rectsOverlap(box, dot.box, 2)) {
            penalty += 2_000 + rectOverlapArea(box, dot.box, 2);
          }
        }
        // Small preference for staying close to the anchor point and not clamping away
        penalty += Math.abs(dy - 4) * 0.5 + Math.abs(clampedX - rawX) * 0.25;

        if (penalty < bestPenalty) {
          bestPenalty = penalty;
          bestCandidate = {
            playerId: pt.playerId,
            text,
            x: Math.round(clampedX * 10) / 10,
            y: Math.round(clampedY * 10) / 10,
            textAnchor: anchor,
            box,
          };
        }
        if (penalty <= 2) break;
      }
      if (bestPenalty <= 2) break;
    }

    if (bestCandidate) {
      placed.push(bestCandidate);
    }
  }

  return placed;
}

const QUADRANT_BADGES: Record<
  InfluenceMapQuadrant,
  { label: string; tone: 'positive' | 'critical' | 'info' | 'neutral' }
> = {
  good_mentor: { label: 'Good Mentor', tone: 'positive' },
  high_influence_risk: { label: 'High-Influence Risk', tone: 'critical' },
  developing_positive: { label: 'Positive Prospect', tone: 'info' },
  low_influence_risk: { label: 'Needs Mentoring', tone: 'neutral' },
};

function getDotColors(point: SquadInfluenceMapPoint): {
  fill: string;
  stroke: string;
  radius: number;
} {
  if (point.groupRole === 'mentor') {
    return { fill: '#10b981', stroke: '#ecfdf5', radius: 7 };
  }
  if (point.groupRole === 'mentee') {
    return { fill: '#0ea5e9', stroke: '#e0f2fe', radius: 6 };
  }
  if (point.quadrant === 'high_influence_risk') {
    return { fill: '#f43f5e', stroke: '#ffe4e6', radius: 6 };
  }
  if (point.quadrant === 'good_mentor') {
    return { fill: '#34d399', stroke: '#d1fae5', radius: 5.5 };
  }
  return { fill: '#94a3b8', stroke: '#e2e8f0', radius: 5 };
}

export const MentoringInfluenceMap: React.FC<MentoringInfluenceMapProps> = ({ data }) => {
  const isCompactViewport = useCompactChartViewport();
  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');
  const [viewMode, setViewMode] = useState<ChartViewMode>('chart');
  const [inspectedPlayerId, setInspectedPlayerId] = useState<string | null>(null);
  const [announcedPlayerId, setAnnouncedPlayerId] = useState<string | null>(null);

  const announcedPoint = useMemo(() => {
    if (!announcedPlayerId) return null;
    return data.points.find((pt) => pt.playerId === announcedPlayerId) ?? null;
  }, [announcedPlayerId, data.points]);

  const effectiveGroupId = useMemo(() => {
    if (selectedGroupId === 'all') return 'all';
    return data.groups.some((g) => g.id === selectedGroupId) ? selectedGroupId : 'all';
  }, [data.groups, selectedGroupId]);

  const activeGroupMemberIds = useMemo(() => {
    if (effectiveGroupId === 'all') return null;
    const ids = new Set<string>();
    for (const pt of data.points) {
      if (pt.groupId === effectiveGroupId) ids.add(pt.playerId);
    }
    return ids;
  }, [data.points, effectiveGroupId]);

  const visibleLinks = useMemo(() => {
    if (effectiveGroupId === 'all') return data.links;
    return data.links.filter((link) => link.groupId === effectiveGroupId);
  }, [data.links, effectiveGroupId]);

  const filteredListPoints = useMemo(() => {
    if (effectiveGroupId === 'all') return data.points;
    return data.points.filter((pt) => pt.groupId === effectiveGroupId);
  }, [data.points, effectiveGroupId]);

  const inspectedPoint = useMemo(() => {
    if (data.points.length === 0) return null;
    if (inspectedPlayerId) {
      const found = data.points.find((pt) => pt.playerId === inspectedPlayerId);
      if (found) return found;
    }
    if (effectiveGroupId !== 'all') {
      const groupMentor = data.points.find(
        (pt) => pt.groupId === effectiveGroupId && pt.groupRole === 'mentor',
      );
      if (groupMentor) return groupMentor;
      const groupMember = data.points.find((pt) => pt.groupId === effectiveGroupId);
      if (groupMember) return groupMember;
    }
    return data.points[0] ?? null;
  }, [data.points, effectiveGroupId, inspectedPlayerId]);

  const handleViewModeChange = (nextMode: ChartViewMode) => {
    if (nextMode === viewMode) return;
    setViewMode(nextMode);
    captureEvent('mentoring_map_interacted', {
      action: 'view_mode_changed',
      view_mode: nextMode,
      group_scope: effectiveGroupId === 'all' ? 'all' : 'group',
    });
  };

  const handleSelectGroup = (nextGroupId: string) => {
    if (nextGroupId === effectiveGroupId) return;
    setSelectedGroupId(nextGroupId);
    captureEvent('mentoring_map_interacted', {
      action: 'group_filter_changed',
      view_mode: viewMode,
      group_scope: nextGroupId === 'all' ? 'all' : 'group',
    });
  };

  const { activeDots, visibleLabeledPoints } = useMemo(() => {
    const labeled = data.points.filter((pt) => {
      const isDimmed = activeGroupMemberIds !== null && !activeGroupMemberIds.has(pt.playerId);
      const isInspected = inspectedPoint?.playerId === pt.playerId;
      const showInlineLabel =
        isInspected || (activeGroupMemberIds !== null && activeGroupMemberIds.has(pt.playerId));
      return showInlineLabel && !isDimmed;
    });
    const active =
      activeGroupMemberIds !== null
        ? data.points.filter((pt) => activeGroupMemberIds.has(pt.playerId))
        : data.points;
    return { activeDots: active, visibleLabeledPoints: labeled };
  }, [data.points, activeGroupMemberIds, inspectedPoint]);

  if (data.points.length === 0) {
    return (
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed p-4 text-xs text-slate-600 dark:text-slate-300">
        Import a squad to plot dressing-room influence against visible personality quality.
      </div>
    );
  }

  return (
    <div className="space-y-2 min-w-0">
      {/* Header & Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-slate-100">
            Influence vs Personality Map
          </SectionHeading>
          <p className="type-meta tabular-nums text-slate-600 dark:text-slate-400">
            {data.points.length} Squad Player{data.points.length === 1 ? '' : 's'} ·{' '}
            {data.groups.length} Group{data.groups.length === 1 ? '' : 's'}
            {data.highInfluenceRiskCount > 0
              ? ` · ${data.highInfluenceRiskCount} High-Influence Risk`
              : ''}
          </p>
        </div>
        <ChartRankedListToggle
          mode={viewMode}
          onChange={handleViewModeChange}
          ariaLabel="Switch influence map between chart and ranked list"
          listLabel="Ranked List"
          count={filteredListPoints.length}
          idPrefix="mentoring-influence-map"
        />
      </div>

      {/* Group Filter Chips */}
      <div
        role="group"
        aria-label="Filter influence map by mentoring group"
        className="flex flex-wrap items-center gap-1.5"
      >
        <button
          type="button"
          aria-pressed={effectiveGroupId === 'all'}
          onClick={() => handleSelectGroup('all')}
          className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
            effectiveGroupId === 'all'
              ? 'border-sky-500/50 bg-sky-500/15 text-sky-900 dark:text-sky-200'
              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          All Groups
        </button>
        {data.groups.map((group, idx) => {
          const isSelected = effectiveGroupId === group.id;
          return (
            <button
              key={group.id}
              type="button"
              aria-pressed={isSelected}
              title={group.label}
              onClick={() => handleSelectGroup(group.id)}
              className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                isSelected
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-900 dark:text-sky-200 font-semibold'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              Group {idx + 1}
            </button>
          );
        })}
      </div>

      {viewMode === 'chart' ? (
        <div
          id="mentoring-influence-map-panel-chart"
          role="tabpanel"
          aria-labelledby="mentoring-influence-map-tab-chart"
          className="space-y-2.5"
        >
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-elevated p-2 overflow-hidden">
            <ResponsiveChartFrame
              fallbackWidth={DEFAULT_SVG_WIDTH}
              minWidth={280}
              height={(w) =>
                Math.max(
                  240,
                  Math.min(340, Math.round((w * DEFAULT_SVG_HEIGHT) / DEFAULT_SVG_WIDTH)),
                )
              }
            >
              {({ width, height }) => {
                const { plotLeft, plotRight, plotTop, plotBottom, toSvgX, toSvgY } = getPlotMetrics(
                  width,
                  height,
                );
                const midX = toSvgX(INFLUENCE_MAP_MIDPOINT);
                const midY = toSvgY(INFLUENCE_MAP_MIDPOINT);
                const inlineLabelLayouts =
                  visibleLabeledPoints.length === 0
                    ? []
                    : computeInfluenceMapLabelLayouts(activeDots, visibleLabeledPoints, {
                        width,
                        height,
                      });

                return (
                  <svg
                    width={width}
                    height={height}
                    viewBox={`0 0 ${width} ${height}`}
                    className="block w-full select-none"
                    role="group"
                    aria-label={`Squad Influence vs Personality scatter map plotting ${data.points.length} players with ${data.goodMentorCount} in Good Mentors zone and ${data.highInfluenceRiskCount} in High-Influence Risk zone`}
                  >
                    {/* Top-Right Quadrant: Good Mentors (Emerald tint) */}
                    <rect
                      x={midX}
                      y={plotTop}
                      width={plotRight - midX}
                      height={midY - plotTop}
                      fill="rgba(16, 185, 129, 0.12)"
                      data-zone="good-mentors"
                    />
                    {/* Bottom-Right Quadrant: High-Influence Risk (Rose tint) */}
                    <rect
                      x={midX}
                      y={midY}
                      width={plotRight - midX}
                      height={plotBottom - midY}
                      fill="rgba(244, 63, 94, 0.12)"
                      data-zone="high-influence-risk"
                    />

                    {/* Axes & Midpoint Gridlines */}
                    <line
                      x1={plotLeft}
                      y1={plotTop}
                      x2={plotLeft}
                      y2={plotBottom}
                      stroke="currentColor"
                      className="text-slate-300 dark:text-slate-700"
                      strokeWidth={1.25}
                    />
                    <line
                      x1={plotLeft}
                      y1={plotBottom}
                      x2={plotRight}
                      y2={plotBottom}
                      stroke="currentColor"
                      className="text-slate-300 dark:text-slate-700"
                      strokeWidth={1.25}
                    />
                    <line
                      x1={midX}
                      y1={plotTop}
                      x2={midX}
                      y2={plotBottom}
                      stroke="currentColor"
                      className="text-slate-300 dark:text-slate-700"
                      strokeDasharray="4 4"
                      strokeWidth={1}
                    />
                    <line
                      x1={plotLeft}
                      y1={midY}
                      x2={plotRight}
                      y2={midY}
                      stroke="currentColor"
                      className="text-slate-300 dark:text-slate-700"
                      strokeDasharray="4 4"
                      strokeWidth={1}
                    />

                    {/* Shaded Zone Labels */}
                    <text
                      x={plotRight - 8}
                      y={plotTop + 18}
                      textAnchor="end"
                      className="fill-emerald-700 dark:fill-emerald-300 text-xs font-semibold"
                    >
                      Good Mentors
                    </text>
                    <text
                      x={plotRight - 8}
                      y={plotBottom - 10}
                      textAnchor="end"
                      className="fill-rose-700 dark:fill-rose-300 text-xs font-semibold"
                    >
                      High-Influence Risk
                    </text>

                    {/* Y-Axis Ticks */}
                    <text
                      x={plotLeft - 8}
                      y={plotTop + 4}
                      textAnchor="end"
                      className="fill-slate-500 dark:fill-slate-400 text-xs tabular-nums"
                    >
                      100
                    </text>
                    <text
                      x={plotLeft - 8}
                      y={midY + 4}
                      textAnchor="end"
                      className="fill-slate-500 dark:fill-slate-400 text-xs tabular-nums"
                    >
                      50
                    </text>
                    <text
                      x={plotLeft - 8}
                      y={plotBottom + 4}
                      textAnchor="end"
                      className="fill-slate-500 dark:fill-slate-400 text-xs tabular-nums"
                    >
                      0
                    </text>

                    {/* X-Axis Ticks */}
                    <text
                      x={plotLeft}
                      y={plotBottom + 18}
                      textAnchor="start"
                      className="fill-slate-500 dark:fill-slate-400 text-xs tabular-nums"
                    >
                      0
                    </text>
                    <text
                      x={midX}
                      y={plotBottom + 18}
                      textAnchor="middle"
                      className="fill-slate-500 dark:fill-slate-400 text-xs tabular-nums"
                    >
                      50
                    </text>
                    <text
                      x={plotRight}
                      y={plotBottom + 18}
                      textAnchor="end"
                      className="fill-slate-500 dark:fill-slate-400 text-xs tabular-nums"
                    >
                      100
                    </text>

                    {/* Axis Titles */}
                    <text
                      x={(plotLeft + plotRight) / 2}
                      y={height - 8}
                      textAnchor="middle"
                      className="fill-slate-600 dark:fill-slate-300 text-xs font-medium"
                    >
                      Dressing-Room Influence (0–100)
                    </text>
                    <text
                      x={16}
                      y={(plotTop + plotBottom) / 2}
                      textAnchor="middle"
                      transform={`rotate(-90 16 ${(plotTop + plotBottom) / 2})`}
                      className="fill-slate-600 dark:fill-slate-300 text-xs font-medium"
                    >
                      Visible Personality Quality (0–100)
                    </text>

                    {/* Mentee-to-Mentor Link Lines */}
                    {visibleLinks.map((link) => (
                      <line
                        key={link.id}
                        data-link-group={link.groupId}
                        x1={toSvgX(link.x1)}
                        y1={toSvgY(link.y1)}
                        x2={toSvgX(link.x2)}
                        y2={toSvgY(link.y2)}
                        stroke="#0ea5e9"
                        strokeWidth={effectiveGroupId === 'all' ? 1.5 : 2.25}
                        strokeDasharray="6 4"
                        strokeOpacity={effectiveGroupId === 'all' ? 0.55 : 0.9}
                      />
                    ))}

                    {/* Squad Player Dots */}
                    {data.points.map((pt) => {
                      const cx = toSvgX(pt.influence);
                      const cy = toSvgY(pt.personalityScore);
                      const isDimmed =
                        activeGroupMemberIds !== null && !activeGroupMemberIds.has(pt.playerId);
                      const isInspected = inspectedPoint?.playerId === pt.playerId;
                      const { fill, stroke, radius } = getDotColors(pt);

                      return (
                        <g
                          key={pt.playerId}
                          role="button"
                          tabIndex={0}
                          data-player-dot={pt.playerId}
                          data-dimmed={isDimmed ? 'true' : 'false'}
                          aria-label={`${pt.name} (${pt.age}y), ${pt.position}: ${pt.personality}, Influence ${pt.influence}, Determination ${pt.determination ?? MISSING_VALUE}, Leadership ${pt.leadership ?? MISSING_VALUE}`}
                          onClick={() => {
                            setInspectedPlayerId(pt.playerId);
                            setAnnouncedPlayerId(pt.playerId);
                          }}
                          onMouseEnter={() => setInspectedPlayerId(pt.playerId)}
                          onFocus={() => {
                            setInspectedPlayerId(pt.playerId);
                            setAnnouncedPlayerId(pt.playerId);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setInspectedPlayerId(pt.playerId);
                              setAnnouncedPlayerId(pt.playerId);
                            }
                          }}
                          className="cursor-pointer group focus-visible:opacity-100"
                          opacity={isDimmed ? 0.22 : 1}
                        >
                          {/* Invisible touch/click target scaled for comfortable mobile selection */}
                          <circle
                            cx={cx}
                            cy={cy}
                            r={isCompactViewport ? 36 : 22}
                            fill="transparent"
                          />
                          {/* Dedicated two-color circular focus-visible ring (WCAG 2.4.7 / C40 / G195) */}
                          <g
                            data-focus-ring="true"
                            aria-hidden="true"
                            className="pointer-events-none opacity-0 group-focus-visible:opacity-100"
                          >
                            <circle
                              cx={cx}
                              cy={cy}
                              r={radius + 7}
                              fill="none"
                              strokeWidth={4}
                              className="stroke-white dark:stroke-slate-900"
                            />
                            <circle
                              cx={cx}
                              cy={cy}
                              r={radius + 7}
                              fill="none"
                              strokeWidth={2}
                              className="stroke-emerald-600 dark:stroke-emerald-400"
                            />
                          </g>
                          {isInspected && (
                            <circle
                              cx={cx}
                              cy={cy}
                              r={radius + 5}
                              fill="none"
                              stroke={fill}
                              strokeWidth={2}
                              strokeOpacity={0.55}
                            />
                          )}
                          <circle
                            cx={cx}
                            cy={cy}
                            r={isInspected ? radius + 1 : radius}
                            fill={fill}
                            stroke={stroke}
                            strokeWidth={1.75}
                          />
                        </g>
                      );
                    })}

                    {/* Inline Player Labels (non-interactive layer drawn above all dots) */}
                    <g aria-hidden="true" className="pointer-events-none">
                      {inlineLabelLayouts.map((layout) => (
                        <text
                          key={`label-${layout.playerId}`}
                          data-player-label={layout.playerId}
                          x={layout.x}
                          y={layout.y}
                          textAnchor={layout.textAnchor}
                          strokeWidth={3.5}
                          strokeLinejoin="round"
                          style={{ paintOrder: 'stroke' }}
                          className="fill-slate-900 dark:fill-slate-100 stroke-white dark:stroke-slate-900 text-xs font-semibold"
                        >
                          {layout.text}
                        </text>
                      ))}
                    </g>
                  </svg>
                );
              }}
            </ResponsiveChartFrame>
          </div>

          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="sr-only"
            data-testid="influence-map-status"
          >
            {announcedPoint
              ? `${announcedPoint.name} (${announcedPoint.position}, ${announcedPoint.age}y), ${QUADRANT_BADGES[announcedPoint.quadrant].label}${
                  announcedPoint.groupId
                    ? `, ${announcedPoint.groupRole === 'mentor' ? 'Mentor' : 'Mentee'}`
                    : ''
                }, Influence ${announcedPoint.influence} (${announcedPoint.influenceTier}), ${announcedPoint.personality}.`
              : ''}
          </div>

          {/* Inspected Player Detail Strip (zero clipping on desktop & mobile) */}
          {inspectedPoint && (
            <div
              data-testid="influence-map-inspector"
              className="rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed px-3 py-2 space-y-1 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  {inspectedPoint.quadrant === 'high_influence_risk' ? (
                    <ShieldAlert
                      className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <Sparkles
                      className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {inspectedPoint.name}
                  </span>
                  <span className="type-meta tabular-nums text-slate-600 dark:text-slate-400">
                    ({inspectedPoint.position}, {inspectedPoint.age}y
                    {inspectedPoint.isCaptain
                      ? ' · Captain'
                      : inspectedPoint.isViceCaptain
                        ? ' · Vice-Captain'
                        : ''}
                    )
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge tone={QUADRANT_BADGES[inspectedPoint.quadrant].tone} size="xs">
                    {QUADRANT_BADGES[inspectedPoint.quadrant].label}
                  </StatusBadge>
                  {inspectedPoint.groupId && (
                    <StatusBadge tone="info" size="xs">
                      {inspectedPoint.groupRole === 'mentor' ? 'Mentor' : 'Mentee'} · Group{' '}
                      {Math.max(
                        1,
                        data.groups.findIndex((g) => g.id === inspectedPoint.groupId) + 1,
                      )}
                    </StatusBadge>
                  )}
                </div>
              </div>
              <p className="type-meta tabular-nums text-slate-700 dark:text-slate-300">
                {inspectedPoint.personality} · Det {inspectedPoint.determination ?? MISSING_VALUE} ·
                Ldr {inspectedPoint.leadership ?? MISSING_VALUE} · Influence{' '}
                {inspectedPoint.influence} ({inspectedPoint.influenceTier})
              </p>
            </div>
          )}
        </div>
      ) : (
        <div
          id="mentoring-influence-map-panel-list"
          role="tabpanel"
          aria-labelledby="mentoring-influence-map-tab-list"
          className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed overflow-hidden"
        >
          <ScrollableTableRegion
            label="Mentoring influence ranked list"
            className="overflow-x-auto max-h-[380px] overflow-y-auto"
          >
            <table className="w-full text-left border-collapse text-xs">
              <caption className="sr-only">Mentoring influence ranked list</caption>
              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 type-label text-slate-600 dark:text-slate-300">
                <tr>
                  <th scope="col" className="py-2 px-3">
                    Player
                  </th>
                  <th scope="col" className="py-2 px-3">
                    Role
                  </th>
                  <th scope="col" className="py-2 px-3">
                    Personality
                  </th>
                  <th scope="col" className="py-2 px-3 text-right">
                    Det
                  </th>
                  <th scope="col" className="py-2 px-3 text-right">
                    Ldr
                  </th>
                  <th scope="col" className="py-2 px-3 text-right">
                    Influence
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80 tabular-nums">
                {filteredListPoints.map((pt) => (
                  <tr key={pt.playerId} className="hover:bg-slate-100 dark:hover:bg-slate-800">
                    <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                      <div>
                        {pt.name}{' '}
                        <span className="text-slate-500 dark:text-slate-400">({pt.age}y)</span>
                      </div>
                      <div className="type-meta text-slate-500 dark:text-slate-400">
                        {pt.position}
                        {pt.isCaptain ? ' · Captain' : pt.isViceCaptain ? ' · Vice-Captain' : ''}
                      </div>
                    </td>
                    <td className="py-2 px-3">
                      <StatusBadge tone={QUADRANT_BADGES[pt.quadrant].tone} size="xs">
                        {pt.groupLabel
                          ? `${pt.groupRole === 'mentor' ? 'Mentor' : 'Mentee'} · ${pt.groupLabel}`
                          : QUADRANT_BADGES[pt.quadrant].label}
                      </StatusBadge>
                    </td>
                    <td className="py-2 px-3 text-slate-700 dark:text-slate-300">
                      {pt.personality}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-900 dark:text-slate-100">
                      {pt.determination ?? MISSING_VALUE}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-900 dark:text-slate-100">
                      {pt.leadership ?? MISSING_VALUE}
                    </td>
                    <td className="py-2 px-3 text-right font-semibold text-slate-900 dark:text-slate-100">
                      {pt.influence}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollableTableRegion>
        </div>
      )}
    </div>
  );
};
