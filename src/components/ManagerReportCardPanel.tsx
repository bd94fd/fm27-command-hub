/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Manager Report Card & 6-axis Manager Style Fingerprint panel (R799).
 * Renders an asymmetric 2-column desktop layout (overall grade banner + 6-subject
 * 2x3 grid on the left; 6-axis hexagonal SVG fingerprint radar + axis bars on the right).
 */

import React, { useMemo, useState } from 'react';
import { Award, Compass, TrendingDown, TrendingUp } from 'lucide-react';
import { CHART_COLORS } from '../design/chartTokens';
import type { SemanticTone } from '../design/statusTokens';
import { MISSING_VALUE } from '../utils/formatting';
import {
  buildManagerReportCard,
  type ManagerFingerprintAxisId,
  type ManagerGradeLetter,
  type ManagerReportCard,
  type ManagerReportCardInput,
  type ManagerSubjectGrade,
} from '../utils/managerReportCard';
import { ResponsiveChartFrame } from './charts/ResponsiveChartFrame';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import { captureEvent } from '../utils/telemetry';

export interface ManagerReportCardPanelProps {
  reportCard?: ManagerReportCard | null;
  reportCardInput?: ManagerReportCardInput | null;
  clubName: string;
}

function gradeToTone(grade: ManagerGradeLetter | null): SemanticTone {
  if (grade === 'S' || grade === 'A') return 'positive';
  if (grade === 'B') return 'info';
  if (grade === 'C') return 'warning';
  if (grade === 'D' || grade === 'F') return 'critical';
  return 'neutral';
}

function gradeTileClasses(grade: ManagerGradeLetter | null): string {
  if (grade === 'S' || grade === 'A') {
    return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
  }
  if (grade === 'B') {
    return 'border-sky-500/40 bg-sky-500/15 text-sky-300';
  }
  if (grade === 'C') {
    return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
  }
  if (grade === 'D' || grade === 'F') {
    return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
  }
  return 'border-slate-700 bg-slate-800 text-slate-300';
}

function progressBarColor(grade: ManagerGradeLetter | null): string {
  if (grade === 'S' || grade === 'A') return 'bg-emerald-500';
  if (grade === 'B') return 'bg-sky-500';
  if (grade === 'C') return 'bg-amber-500';
  if (grade === 'D' || grade === 'F') return 'bg-rose-500';
  return 'bg-slate-600';
}

function formatWeightPercent(weight: number): string {
  return `${Math.round(weight * 100)}% wt`;
}

function renderSubjectCard(subject: ManagerSubjectGrade): React.ReactNode {
  const tone = gradeToTone(subject.grade);
  const pct =
    subject.available && subject.score !== null ? Math.max(0, Math.min(100, subject.score)) : 0;

  return (
    <article
      key={subject.id}
      aria-label={`${subject.label} subject grade`}
      className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 flex flex-col justify-between gap-3"
    >
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-100 leading-snug">{subject.label}</div>
            <div className="font-mono type-meta text-slate-400">
              {formatWeightPercent(subject.weight)}
            </div>
          </div>
          {subject.available && subject.grade !== null && subject.score !== null ? (
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono text-sm font-bold text-slate-100 tabular-nums">
                {subject.score}
              </span>
              <StatusBadge tone={tone} size="sm">
                {subject.grade}
              </StatusBadge>
            </div>
          ) : (
            <StatusBadge tone="neutral" size="sm">
              {MISSING_VALUE}
            </StatusBadge>
          )}
        </div>

        <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden" aria-hidden="true">
          <div
            className={`h-full rounded-full transition-all ${progressBarColor(subject.grade)}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <p className="type-body text-slate-300 leading-relaxed">{subject.rationale}</p>
    </article>
  );
}

export const ManagerReportCardPanel: React.FC<ManagerReportCardPanelProps> = ({
  reportCard: providedReportCard,
  reportCardInput,
  clubName,
}) => {
  const reportCard = useMemo(
    () => providedReportCard ?? (reportCardInput ? buildManagerReportCard(reportCardInput) : null),
    [providedReportCard, reportCardInput],
  );
  const [hoveredAxisId, setHoveredAxisId] = useState<ManagerFingerprintAxisId | null>(null);
  const [pinnedAxisId, setPinnedAxisId] = useState<ManagerFingerprintAxisId | null>(null);
  const handleToggleAxis = (
    axisId: ManagerFingerprintAxisId,
    inputMethod: 'chart_click' | 'axis_button',
  ) => {
    const nextPinned = pinnedAxisId === axisId ? null : axisId;
    setPinnedAxisId(nextPinned);
    captureEvent('season_recap_chart_interacted', {
      chart_kind: 'manager_fingerprint',
      action: nextPinned === null ? 'unpin' : 'pin',
      input_method: inputMethod,
      axis_id: axisId,
    });
  };

  const activeAxisId = pinnedAxisId ?? hoveredAxisId;
  const axes = useMemo(() => reportCard?.fingerprint.axes ?? [], [reportCard]);

  const activeAxis = useMemo(
    () => axes.find((axis) => axis.id === activeAxisId) ?? null,
    [axes, activeAxisId],
  );

  const radarSummaryLabel = useMemo(() => {
    if (!reportCard) return '';
    const parts = axes.map((axis) => `${axis.label} ${axis.value}`).join(', ');
    return `${clubName} Manager Style Fingerprint (${reportCard.fingerprint.archetype}): ${parts}.`;
  }, [axes, clubName, reportCard]);

  if (!reportCard) return null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start lg:items-stretch">
      {/* Left 8-col area: Overall Grade Banner + 6 Subject Cards */}
      <div className="lg:col-span-8 flex flex-col gap-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4 min-w-0 flex-1">
            <div
              className={`w-16 h-16 rounded-xl border-2 flex items-center justify-center font-mono text-2xl font-bold shrink-0 ${gradeTileClasses(
                reportCard.overallGrade,
              )}`}
              aria-hidden="true"
            >
              {reportCard.overallGrade ?? MISSING_VALUE}
            </div>
            <div className="flex-1 min-w-[min(100%,12rem)] max-w-full space-y-1">
              <div className="flex items-center gap-2 min-w-0">
                <Award className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <SectionHeading level={3} scale="card" className="text-white min-w-0 break-words">
                  {reportCard.statsPending
                    ? 'Manager Report Card — Fast Sync'
                    : reportCard.overallScore !== null
                      ? `${reportCard.overallScore} / 100 Overall Manager Grade`
                      : 'Manager Report Card'}
                  {reportCard.overallGrade !== null && (
                    <span className="sr-only"> (Grade {reportCard.overallGrade})</span>
                  )}
                </SectionHeading>
              </div>
              <p className="type-body text-slate-300">
                {reportCard.statsPending
                  ? `Overall manager grade and match-based subjects await a Full Sync. ${reportCard.availableSubjectCount} of ${reportCard.totalSubjectCount} subjects available from Fast Sync data for ${clubName}.`
                  : `Scored across ${reportCard.availableSubjectCount} of ${reportCard.totalSubjectCount} management subjects for ${clubName}.`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {reportCard.strongest && reportCard.strongest.score !== null && (
              <StatusBadge
                tone="positive"
                size="sm"
                wrap
                icon={<TrendingUp className="w-3.5 h-3.5" />}
              >
                Strongest: {reportCard.strongest.label} ({reportCard.strongest.score})
              </StatusBadge>
            )}
            {reportCard.weakest &&
              reportCard.weakest.score !== null &&
              reportCard.weakest.id !== reportCard.strongest?.id && (
                <StatusBadge
                  tone={gradeToTone(reportCard.weakest.grade)}
                  size="sm"
                  wrap
                  icon={<TrendingDown className="w-3.5 h-3.5" />}
                >
                  Focus: {reportCard.weakest.label} ({reportCard.weakest.score})
                </StatusBadge>
              )}
          </div>
        </div>

        <div className="grid flex-1 grid-cols-1 md:grid-cols-2 gap-3">
          {reportCard.subjects.map((subject) => renderSubjectCard(subject))}
        </div>
      </div>

      {/* Right 4-col area: Manager Style Fingerprint Radar + Axis Breakdown */}
      <aside
        aria-label="Manager Style Fingerprint"
        className="lg:col-span-4 rounded-xl border border-slate-800 bg-slate-900/50 p-4 flex flex-col justify-between gap-3"
      >
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <Compass className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <SectionHeading level={3} scale="card" className="text-white">
                Style Fingerprint
              </SectionHeading>
            </div>
            {reportCard.statsPending ? (
              <StatusBadge tone="warning" size="sm">
                Fast Sync
              </StatusBadge>
            ) : (
              <StatusBadge tone="neutral" size="sm" wrap>
                {reportCard.fingerprint.archetype}
              </StatusBadge>
            )}
          </div>
          <p className="type-body text-slate-300 leading-relaxed">
            {reportCard.fingerprint.summary}
          </p>
        </div>

        {reportCard.statsPending ? (
          <div
            data-testid="manager-fingerprint-fast-sync-pending"
            className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-5 text-center space-y-1"
          >
            <p className="text-xs font-semibold text-amber-200">Radar chart pending Full Sync</p>
            <p className="type-meta text-amber-200">
              Match-dependent axes (Hit Rate, U21 Minutes, Veteran Minutes) require a Full Sync
              before plotting your 6-axis fingerprint.
            </p>
          </div>
        ) : (
          <ResponsiveChartFrame
            height={(w) => Math.max(200, Math.min(220, Math.round(w * 0.72)))}
            fallbackWidth={320}
            minWidth={200}
          >
            {({ width, height }) => {
              const cx = width / 2;
              const cy = height / 2;
              const labelGap = 10;
              const horizontalLabelReserve = 70;
              const verticalLabelReserve = 28;
              const maxRadiusX = (cx - horizontalLabelReserve) / 0.866 - labelGap;
              const maxRadiusY = cy - verticalLabelReserve;
              const radius = Math.max(24, Math.min(maxRadiusX, maxRadiusY));
              const labelFraction = (radius + labelGap) / radius;
              const count = axes.length;
              const pointAt = (index: number, fraction: number) => {
                const angle = -Math.PI / 2 + (index * Math.PI * 2) / count;
                return {
                  x: cx + Math.cos(angle) * radius * fraction,
                  y: cy + Math.sin(angle) * radius * fraction,
                };
              };

              const dataPoints = axes.map((axis, index) => ({
                axis,
                ...pointAt(index, Math.max(0, Math.min(100, axis.value)) / 100),
              }));
              const polygonPoints = dataPoints
                .map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
                .join(' ');

              return (
                <svg
                  width={width}
                  height={height}
                  viewBox={`0 0 ${width} ${height}`}
                  role="img"
                  aria-label={radarSummaryLabel}
                  className="block w-full h-auto"
                >
                  {[0.25, 0.5, 0.75, 1].map((ring) => {
                    const ringPts = axes
                      .map((_, idx) => {
                        const pt = pointAt(idx, ring);
                        return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
                      })
                      .join(' ');
                    return (
                      <polygon
                        key={ring}
                        points={ringPts}
                        fill="none"
                        stroke={CHART_COLORS.slate[700]}
                        strokeOpacity={ring === 1 ? 0.6 : 0.35}
                        strokeWidth={1}
                      />
                    );
                  })}

                  {axes.map((axis, idx) => {
                    const end = pointAt(idx, 1);
                    const labelPos = pointAt(idx, labelFraction);
                    const cos = Math.cos(-Math.PI / 2 + (idx * Math.PI * 2) / count);
                    const anchor: 'start' | 'middle' | 'end' =
                      Math.abs(cos) < 0.2 ? 'middle' : cos > 0 ? 'start' : 'end';
                    const isHighlighted = activeAxisId === axis.id;
                    return (
                      <g key={axis.id}>
                        <line
                          x1={cx}
                          y1={cy}
                          x2={end.x}
                          y2={end.y}
                          stroke={
                            isHighlighted ? CHART_COLORS.emerald[400] : CHART_COLORS.slate[600]
                          }
                          strokeOpacity={isHighlighted ? 0.9 : 0.4}
                          strokeWidth={isHighlighted ? 1.5 : 1}
                        />
                        <text
                          x={labelPos.x}
                          y={labelPos.y + 4}
                          textAnchor={anchor}
                          fontSize={12}
                          fontWeight={isHighlighted ? 700 : 600}
                          fill={isHighlighted ? CHART_COLORS.emerald[400] : CHART_COLORS.slate[400]}
                        >
                          {axis.shortLabel}
                        </text>
                      </g>
                    );
                  })}

                  <polygon
                    points={polygonPoints}
                    fill={CHART_COLORS.emerald[500]}
                    fillOpacity={0.22}
                    stroke={CHART_COLORS.emerald[400]}
                    strokeWidth={2}
                  />

                  {dataPoints.map(({ axis, x, y }) => {
                    const isHighlighted = activeAxisId === axis.id;
                    return (
                      <circle
                        key={axis.id}
                        cx={x}
                        cy={y}
                        r={isHighlighted ? 5.5 : 3.5}
                        fill={isHighlighted ? CHART_COLORS.emerald[300] : CHART_COLORS.emerald[400]}
                        stroke={CHART_COLORS.slate[900]}
                        strokeWidth={1.5}
                        onMouseEnter={() => setHoveredAxisId(axis.id)}
                        onMouseLeave={() => setHoveredAxisId(null)}
                        onClick={() => handleToggleAxis(axis.id, 'chart_click')}
                        className="cursor-pointer"
                      />
                    );
                  })}
                </svg>
              );
            }}
          </ResponsiveChartFrame>
        )}

        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
          data-testid="manager-fingerprint-axis-status"
        >
          {activeAxis
            ? activeAxis.pending
              ? `${activeAxis.label}: Pending (Full Sync)`
              : `${activeAxis.label}: ${activeAxis.value} out of 100`
            : ''}
        </div>

        {activeAxis && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2 min-w-0">
            <span className="text-xs font-semibold text-emerald-200 min-w-0 break-words">
              {activeAxis.label}
            </span>
            <span className="font-mono text-xs font-bold text-emerald-300 tabular-nums shrink-0">
              {activeAxis.pending ? 'Pending (Full Sync)' : `${activeAxis.value} / 100`}
            </span>
          </div>
        )}

        <div
          role="group"
          aria-label="Inspect manager style fingerprint axes"
          onBlur={(event) => {
            const nextTarget = event.relatedTarget as Node | null;
            if (!nextTarget || !event.currentTarget.contains(nextTarget)) {
              setHoveredAxisId(null);
            }
          }}
          className="flex flex-col gap-1 pt-2 border-t border-slate-800"
        >
          {axes.map((axis) => {
            const isPinned = pinnedAxisId === axis.id;
            const isHighlighted = activeAxisId === axis.id;
            return (
              <button
                key={axis.id}
                type="button"
                aria-pressed={isPinned}
                onMouseEnter={() => setHoveredAxisId(axis.id)}
                onMouseLeave={() => setHoveredAxisId(null)}
                onFocus={() => setHoveredAxisId(axis.id)}
                onClick={() => handleToggleAxis(axis.id, 'axis_button')}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && (pinnedAxisId !== null || hoveredAxisId !== null)) {
                    event.preventDefault();
                    const prevPinned = pinnedAxisId;
                    setPinnedAxisId(null);
                    setHoveredAxisId(null);
                    if (prevPinned !== null) {
                      captureEvent('season_recap_chart_interacted', {
                        chart_kind: 'manager_fingerprint',
                        action: 'unpin',
                        input_method: 'keyboard',
                        axis_id: prevPinned,
                      });
                    }
                  }
                }}
                className={`w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border px-2 py-1 text-left flex flex-col justify-center gap-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-1 focus-visible:ring-offset-slate-950 ${
                  isPinned
                    ? 'border-emerald-500/45 bg-emerald-500/10'
                    : isHighlighted
                      ? 'border-emerald-500/30 bg-emerald-500/10'
                      : 'border-transparent hover:border-slate-700/80 hover:bg-slate-800'
                }`}
              >
                <div className="flex flex-wrap w-full min-w-0 items-center justify-between gap-2">
                  <span
                    className={`type-meta min-w-0 break-words ${
                      isHighlighted
                        ? 'font-semibold text-emerald-300'
                        : 'font-medium text-slate-300'
                    }`}
                  >
                    {axis.label}
                  </span>
                  <span
                    className={`font-mono type-meta font-bold tabular-nums shrink-0 ${
                      axis.pending
                        ? 'text-amber-300'
                        : isHighlighted
                          ? 'text-emerald-300'
                          : 'text-slate-100'
                    }`}
                  >
                    {axis.pending ? 'Pending' : axis.value}
                  </span>
                </div>
                <div
                  className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden"
                  aria-hidden="true"
                >
                  <div
                    className={`h-full rounded-full ${axis.pending ? 'bg-amber-400/50' : 'bg-emerald-500'}`}
                    style={{
                      width: `${axis.pending ? 0 : Math.max(0, Math.min(100, axis.value))}%`,
                    }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </aside>
    </div>
  );
};
