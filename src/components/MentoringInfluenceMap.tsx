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

const SVG_WIDTH = 560;
const SVG_HEIGHT = 360;
const PLOT_LEFT = 54;
const PLOT_RIGHT = 538;
const PLOT_TOP = 20;
const PLOT_BOTTOM = 304;
const PLOT_WIDTH = PLOT_RIGHT - PLOT_LEFT;
const PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP;

function toSvgX(influence: number): number {
  const clamped = Math.max(0, Math.min(100, influence));
  return Math.round((PLOT_LEFT + (clamped / 100) * PLOT_WIDTH) * 10) / 10;
}

function toSvgY(personalityScore: number): number {
  const clamped = Math.max(0, Math.min(100, personalityScore));
  return Math.round((PLOT_BOTTOM - (clamped / 100) * PLOT_HEIGHT) * 10) / 10;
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

  if (data.points.length === 0) {
    return (
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed p-4 text-xs text-slate-600 dark:text-slate-300">
        Import a squad to plot dressing-room influence against visible personality quality.
      </div>
    );
  }

  const midX = toSvgX(INFLUENCE_MAP_MIDPOINT);
  const midY = toSvgY(INFLUENCE_MAP_MIDPOINT);

  return (
    <div className="space-y-3 min-w-0">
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
          className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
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
              className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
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
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-elevated p-3 overflow-hidden">
            <ResponsiveChartFrame
              fallbackWidth={SVG_WIDTH}
              minWidth={280}
              height={(w) => Math.round((w * SVG_HEIGHT) / SVG_WIDTH)}
            >
              {() => (
                <svg
                  viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
                  className="w-full h-auto block select-none"
                  role="group"
                  aria-label={`Squad Influence vs Personality scatter map plotting ${data.points.length} players with ${data.goodMentorCount} in Good Mentors zone and ${data.highInfluenceRiskCount} in High-Influence Risk zone`}
                >
                  {/* Top-Right Quadrant: Good Mentors (Emerald tint) */}
                  <rect
                    x={midX}
                    y={PLOT_TOP}
                    width={PLOT_RIGHT - midX}
                    height={midY - PLOT_TOP}
                    fill="rgba(16, 185, 129, 0.12)"
                    data-zone="good-mentors"
                  />
                  {/* Bottom-Right Quadrant: High-Influence Risk (Rose tint) */}
                  <rect
                    x={midX}
                    y={midY}
                    width={PLOT_RIGHT - midX}
                    height={PLOT_BOTTOM - midY}
                    fill="rgba(244, 63, 94, 0.12)"
                    data-zone="high-influence-risk"
                  />

                  {/* Axes & Midpoint Gridlines */}
                  <line
                    x1={PLOT_LEFT}
                    y1={PLOT_TOP}
                    x2={PLOT_LEFT}
                    y2={PLOT_BOTTOM}
                    stroke="currentColor"
                    className="text-slate-300 dark:text-slate-700"
                    strokeWidth={1.25}
                  />
                  <line
                    x1={PLOT_LEFT}
                    y1={PLOT_BOTTOM}
                    x2={PLOT_RIGHT}
                    y2={PLOT_BOTTOM}
                    stroke="currentColor"
                    className="text-slate-300 dark:text-slate-700"
                    strokeWidth={1.25}
                  />
                  <line
                    x1={midX}
                    y1={PLOT_TOP}
                    x2={midX}
                    y2={PLOT_BOTTOM}
                    stroke="currentColor"
                    className="text-slate-300 dark:text-slate-700"
                    strokeDasharray="4 4"
                    strokeWidth={1}
                  />
                  <line
                    x1={PLOT_LEFT}
                    y1={midY}
                    x2={PLOT_RIGHT}
                    y2={midY}
                    stroke="currentColor"
                    className="text-slate-300 dark:text-slate-700"
                    strokeDasharray="4 4"
                    strokeWidth={1}
                  />

                  {/* Shaded Zone Labels */}
                  <text
                    x={PLOT_RIGHT - 8}
                    y={PLOT_TOP + 18}
                    textAnchor="end"
                    className="fill-emerald-700 dark:fill-emerald-300 text-xs font-semibold"
                  >
                    Good Mentors
                  </text>
                  <text
                    x={PLOT_RIGHT - 8}
                    y={PLOT_BOTTOM - 10}
                    textAnchor="end"
                    className="fill-rose-700 dark:fill-rose-300 text-xs font-semibold"
                  >
                    High-Influence Risk
                  </text>

                  {/* Y-Axis Ticks */}
                  <text
                    x={PLOT_LEFT - 8}
                    y={PLOT_TOP + 4}
                    textAnchor="end"
                    className="fill-slate-500 dark:fill-slate-400 text-xs tabular-nums"
                  >
                    100
                  </text>
                  <text
                    x={PLOT_LEFT - 8}
                    y={midY + 4}
                    textAnchor="end"
                    className="fill-slate-500 dark:fill-slate-400 text-xs tabular-nums"
                  >
                    50
                  </text>
                  <text
                    x={PLOT_LEFT - 8}
                    y={PLOT_BOTTOM + 4}
                    textAnchor="end"
                    className="fill-slate-500 dark:fill-slate-400 text-xs tabular-nums"
                  >
                    0
                  </text>

                  {/* X-Axis Ticks */}
                  <text
                    x={PLOT_LEFT}
                    y={PLOT_BOTTOM + 18}
                    textAnchor="start"
                    className="fill-slate-500 dark:fill-slate-400 text-xs tabular-nums"
                  >
                    0
                  </text>
                  <text
                    x={midX}
                    y={PLOT_BOTTOM + 18}
                    textAnchor="middle"
                    className="fill-slate-500 dark:fill-slate-400 text-xs tabular-nums"
                  >
                    50
                  </text>
                  <text
                    x={PLOT_RIGHT}
                    y={PLOT_BOTTOM + 18}
                    textAnchor="end"
                    className="fill-slate-500 dark:fill-slate-400 text-xs tabular-nums"
                  >
                    100
                  </text>

                  {/* Axis Titles */}
                  <text
                    x={(PLOT_LEFT + PLOT_RIGHT) / 2}
                    y={SVG_HEIGHT - 8}
                    textAnchor="middle"
                    className="fill-slate-600 dark:fill-slate-300 text-xs font-medium"
                  >
                    Dressing-Room Influence (0–100)
                  </text>
                  <text
                    x={16}
                    y={(PLOT_TOP + PLOT_BOTTOM) / 2}
                    textAnchor="middle"
                    transform={`rotate(-90 16 ${(PLOT_TOP + PLOT_BOTTOM) / 2})`}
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
                        onClick={() => setInspectedPlayerId(pt.playerId)}
                        onMouseEnter={() => setInspectedPlayerId(pt.playerId)}
                        onFocus={() => setInspectedPlayerId(pt.playerId)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setInspectedPlayerId(pt.playerId);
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
                    {data.points.map((pt) => {
                      const isDimmed =
                        activeGroupMemberIds !== null && !activeGroupMemberIds.has(pt.playerId);
                      const isInspected = inspectedPoint?.playerId === pt.playerId;
                      const showInlineLabel =
                        isInspected ||
                        (activeGroupMemberIds !== null && activeGroupMemberIds.has(pt.playerId));
                      if (!showInlineLabel || isDimmed) return null;

                      const cx = toSvgX(pt.influence);
                      const cy = toSvgY(pt.personalityScore);
                      const labelOffsetX = cx > PLOT_RIGHT - 110 ? -10 : 10;
                      const labelAnchor = cx > PLOT_RIGHT - 110 ? 'end' : 'start';

                      return (
                        <text
                          key={`label-${pt.playerId}`}
                          data-player-label={pt.playerId}
                          x={cx + labelOffsetX}
                          y={cy < PLOT_TOP + 34 ? cy + 18 : cy + 4}
                          textAnchor={labelAnchor}
                          className="fill-slate-900 dark:fill-slate-100 text-xs font-semibold"
                        >
                          {`${pt.name} (${pt.age}y)`}
                        </text>
                      );
                    })}
                  </g>
                </svg>
              )}
            </ResponsiveChartFrame>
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
