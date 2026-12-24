/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared read-only Best XI SVG pitch card for Season Recap and Save Chronicle (R716).
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { CHART_COLORS } from '../design/chartTokens';
import type { BestXiFormationComparison, BestXiLineup } from '../utils/bestXiPitch';
import { ToggleButton } from './ToggleButton';
import { StatusBadge } from './ui/StatusBadge';

type BestXiSlot = BestXiLineup['slots'][number];

export interface BestXiPitchCardProps {
  lineup: BestXiLineup | null;
  title?: string;
  showLegend?: boolean;
  testId?: string;
  formationComparison?: BestXiFormationComparison | null;
  selectedFormation?: string | null;
  onSelectFormation?: (formation: string) => void;
}

export type BestXiViewMode = 'pitch' | 'list';
export type BestXiFormationLine = 'GK' | 'DEF' | 'MID' | 'FWD';

export const BEST_XI_PITCH_WIDTH = 360;
export const BEST_XI_PITCH_HEIGHT = 480;
/** Minimum container width (px) at which 10px SVG labels stay >= 12px on screen (360 * 1.2). */
export const BEST_XI_MIN_READABLE_PITCH_WIDTH = 432;
/** Root font-size threshold (px) corresponding to >= 150% text zoom (200% zoom = 32px). */
const TEXT_ZOOM_LIST_THRESHOLD_PX = 24;

const FORMATION_LINE_ORDER: readonly BestXiFormationLine[] = ['GK', 'DEF', 'MID', 'FWD'];

const DEF_SLOT_IDS = new Set(['DR', 'DL', 'DC', 'DCR', 'DCL', 'WBR', 'WBL']);
const FWD_SLOT_IDS = new Set(['ST', 'STR', 'STL', 'AMR', 'AML']);

/**
 * Computes non-overlapping SVG coordinates for a Best XI pitch node across every
 * formation preset in `formationCoords.ts`. Separates the GK anchor cleanly below
 * the center-back name pill and rating label.
 */
export function computeBestXiPitchNodePosition(slot: Pick<BestXiSlot, 'x' | 'y'>): {
  cx: number;
  cy: number;
} {
  const cx = Math.round((slot.x / 100) * (BEST_XI_PITCH_WIDTH - 48) + 24);
  if (slot.y >= 88) {
    return { cx, cy: 424 };
  }
  const normalizedOutfieldY = Math.max(0, Math.min(1, (slot.y - 13) / (79 - 13)));
  const cy = Math.round(28 + normalizedOutfieldY * (354 - 28));
  return { cx, cy };
}

export function resolveBestXiFormationLine(
  slot: Pick<BestXiSlot, 'slotId' | 'label' | 'y'>,
): BestXiFormationLine {
  const id = slot.slotId.toUpperCase();
  const label = slot.label.toUpperCase();
  if (id === 'GK' || label === 'GK') return 'GK';
  if (DEF_SLOT_IDS.has(id)) return 'DEF';
  if (FWD_SLOT_IDS.has(id)) return 'FWD';
  if (slot.y >= 70) return 'DEF';
  if (slot.y < 30) return 'FWD';
  return 'MID';
}

export function groupBestXiSlotsByLine(
  slots: readonly BestXiSlot[],
): Array<{ line: BestXiFormationLine; slots: BestXiSlot[] }> {
  const buckets = new Map<BestXiFormationLine, BestXiSlot[]>();
  for (const line of FORMATION_LINE_ORDER) {
    buckets.set(line, []);
  }
  for (const slot of slots) {
    buckets.get(resolveBestXiFormationLine(slot))!.push(slot);
  }
  return FORMATION_LINE_ORDER.map((line) => ({
    line,
    slots: (buckets.get(line) ?? []).sort((a, b) => a.x - b.x),
  })).filter((group) => group.slots.length > 0);
}

function detectCompactOrZoomedCard(containerWidth: number): boolean {
  if (typeof window === 'undefined') return false;
  let rootFontPx = 16;
  try {
    const parsed = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize);
    if (Number.isFinite(parsed) && parsed > 0) {
      rootFontPx = parsed;
    }
  } catch {
    // Fallback to default 16px root font size when getComputedStyle is unavailable.
  }
  if (rootFontPx >= TEXT_ZOOM_LIST_THRESHOLD_PX) {
    return true;
  }
  if (containerWidth > 0) {
    return containerWidth < BEST_XI_MIN_READABLE_PITCH_WIDTH;
  }
  try {
    return window.matchMedia('(max-width: 639px)').matches;
  } catch {
    return false;
  }
}

export const BestXiPitchCard: React.FC<BestXiPitchCardProps> = ({
  lineup,
  title = 'Best XI',
  showLegend,
  testId = 'best-xi-pitch-card',
  formationComparison,
  selectedFormation,
  onSelectFormation,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const lineupDescriptionId = useId();
  const [preferListView, setPreferListView] = useState<boolean>(() => detectCompactOrZoomedCard(0));
  const [viewOverride, setViewOverride] = useState<BestXiViewMode | null>(null);
  const [internalFormation, setInternalFormation] = useState<string | null>(null);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof window === 'undefined') return;

    const update = (measuredWidth?: number) => {
      const width = measuredWidth ?? el.clientWidth ?? 0;
      setPreferListView(detectCompactOrZoomedCard(width));
    };

    update();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver((entries) => {
        const nextWidth = entries[0]?.contentRect?.width ?? el.clientWidth ?? 0;
        update(nextWidth);
      });
      observer.observe(el);
    }

    const handleResize = () => update();
    window.addEventListener('resize', handleResize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  const rankings = formationComparison?.rankings ?? [];
  const activeFormationKey =
    selectedFormation ??
    internalFormation ??
    lineup?.formation ??
    formationComparison?.optimalFormation ??
    null;
  const matchedRanking =
    rankings.length > 0 && activeFormationKey
      ? (rankings.find((r) => r.formation === activeFormationKey) ?? null)
      : null;
  const effectiveLineup = matchedRanking?.lineup ?? lineup;

  if (!effectiveLineup || effectiveLineup.slots.length < 11) {
    return null;
  }

  const handleSelectFormation = (formation: string) => {
    setInternalFormation(formation);
    onSelectFormation?.(formation);
  };

  const displayLegend = showLegend ?? effectiveLineup.hasNewArrivals;
  const activeView: BestXiViewMode = viewOverride ?? (preferListView ? 'list' : 'pitch');
  const groupedLines = groupBestXiSlotsByLine(effectiveLineup.slots);

  return (
    <div
      ref={cardRef}
      data-testid={testId}
      className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-3 sm:p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">{title}</span>
          <span className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 font-mono type-meta text-sky-700 dark:text-sky-300">
            {effectiveLineup.formation}
          </span>
          {typeof effectiveLineup.totalScore === 'number' && rankings.length > 0 && (
            <StatusBadge tone="positive" size="xs">
              {effectiveLineup.totalScore} pts
            </StatusBadge>
          )}
        </div>

        <div
          role="group"
          aria-label="Best XI view mode"
          className="inline-flex items-center p-0.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          {(
            [
              { id: 'list', label: 'List' },
              { id: 'pitch', label: 'Pitch' },
            ] as const
          ).map((mode) => {
            const isActive = activeView === mode.id;
            return (
              <ToggleButton
                key={mode.id}
                pressed={isActive}
                onClick={() => setViewOverride(mode.id)}
                className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                  isActive
                    ? 'bg-emerald-600/15 dark:bg-emerald-600/20 text-emerald-800 dark:text-emerald-300 border border-emerald-500/50'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-transparent'
                }`}
              >
                {mode.label}
              </ToggleButton>
            );
          })}
        </div>
      </div>

      {rankings.length > 0 && (
        <div
          role="group"
          aria-label="Best XI formation comparison"
          data-testid={`${testId}-formation-strip`}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2"
        >
          {rankings.map((rank, index) => {
            const isSelected = rank.formation === effectiveLineup.formation;
            return (
              <ToggleButton
                key={rank.formation}
                pressed={isSelected}
                onClick={() => handleSelectFormation(rank.formation)}
                className={`min-h-[44px] desktop-shell:min-h-[36px] w-full text-left rounded-lg border px-3 py-2 transition cursor-pointer flex flex-col gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  isSelected
                    ? 'border-sky-500/60 bg-sky-500/15 text-slate-900 dark:text-white'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="font-mono type-meta font-semibold truncate">
                    #{index + 1} {rank.formation}
                  </span>
                  <span className="font-mono type-meta font-bold tabular-nums text-emerald-700 dark:text-emerald-300 shrink-0">
                    {rank.totalScore}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {rank.isOptimal && (
                    <StatusBadge tone="positive" size="xs" wrap>
                      Optimal
                    </StatusBadge>
                  )}
                  {rank.isActiveTactic && (
                    <StatusBadge tone="info" size="xs" wrap>
                      Active
                    </StatusBadge>
                  )}
                  {!rank.isActiveTactic && (
                    <span className="font-mono type-meta text-slate-500 dark:text-slate-400 tabular-nums">
                      {rank.deltaVsActive >= 0 ? `+${rank.deltaVsActive}` : rank.deltaVsActive} vs
                      active
                    </span>
                  )}
                </div>
              </ToggleButton>
            );
          })}
        </div>
      )}

      {displayLegend && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 type-meta text-slate-600 dark:text-slate-300">
            <span
              className="w-2.5 h-2.5 rounded-full border-2 border-emerald-400 bg-slate-900 shrink-0"
              aria-hidden="true"
            />
            <span>Returning starter</span>
          </span>
          <span className="inline-flex items-center gap-1.5 type-meta text-amber-700 dark:text-amber-300">
            <span
              className="w-2.5 h-2.5 rounded-full border-2 border-amber-400 bg-slate-900 shrink-0"
              aria-hidden="true"
            />
            <span>New arrival ({effectiveLineup.newArrivalCount})</span>
          </span>
        </div>
      )}

      {activeView === 'list' ? (
        <div
          data-testid={`${testId}-list`}
          role="region"
          aria-label={`${title} (${effectiveLineup.formation}) formation list`}
          className="space-y-2"
        >
          {groupedLines.map(({ line, slots }) => (
            <div
              key={line}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2"
            >
              <div className="type-label uppercase text-slate-500 dark:text-slate-400 font-semibold">
                {line}
              </div>
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {slots.map((slot) => (
                  <li
                    key={`${slot.slotId}-${slot.uid}`}
                    data-arrival={slot.isNewArrival ? 'true' : 'false'}
                    className="py-2 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                      <StatusBadge
                        tone={slot.isNewArrival ? 'warning' : 'positive'}
                        size="sm"
                        className="font-mono"
                      >
                        {slot.label}
                      </StatusBadge>
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-words">
                        {slot.name}
                      </span>
                      {slot.isNewArrival && (
                        <StatusBadge tone="warning" size="xs" wrap>
                          New
                        </StatusBadge>
                      )}
                    </div>
                    {slot.rating !== null && (
                      <span
                        className={`font-mono text-xs font-bold tabular-nums ${
                          slot.isNewArrival
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {slot.rating.toFixed(2)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="mx-auto max-w-[440px]">
            <svg
              viewBox={`0 0 ${BEST_XI_PITCH_WIDTH} ${BEST_XI_PITCH_HEIGHT}`}
              role="img"
              aria-label={`${title} (${effectiveLineup.formation})`}
              aria-describedby={lineupDescriptionId}
              className="w-full h-auto rounded-xl border border-slate-700/70 select-none"
            >
              <defs>
                <linearGradient id="best-xi-pitch-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={CHART_COLORS.emerald[950]} />
                  <stop offset="50%" stopColor={CHART_COLORS.emerald[900]} />
                  <stop offset="100%" stopColor={CHART_COLORS.emerald[950]} />
                </linearGradient>
              </defs>

              <rect
                x={0}
                y={0}
                width={BEST_XI_PITCH_WIDTH}
                height={BEST_XI_PITCH_HEIGHT}
                rx={12}
                fill="url(#best-xi-pitch-grad)"
              />
              <rect
                x={14}
                y={14}
                width={BEST_XI_PITCH_WIDTH - 28}
                height={BEST_XI_PITCH_HEIGHT - 28}
                rx={4}
                fill="none"
                stroke="rgba(218,226,253,0.18)"
                strokeWidth={1.2}
              />
              <line
                x1={14}
                y1={BEST_XI_PITCH_HEIGHT / 2}
                x2={BEST_XI_PITCH_WIDTH - 14}
                y2={BEST_XI_PITCH_HEIGHT / 2}
                stroke="rgba(218,226,253,0.18)"
                strokeWidth={1.2}
              />
              <circle
                cx={BEST_XI_PITCH_WIDTH / 2}
                cy={BEST_XI_PITCH_HEIGHT / 2}
                r={42}
                fill="none"
                stroke="rgba(218,226,253,0.18)"
                strokeWidth={1.2}
              />
              <rect
                x={BEST_XI_PITCH_WIDTH / 2 - 76}
                y={14}
                width={152}
                height={58}
                fill="none"
                stroke="rgba(218,226,253,0.18)"
                strokeWidth={1.2}
              />
              <rect
                x={BEST_XI_PITCH_WIDTH / 2 - 76}
                y={BEST_XI_PITCH_HEIGHT - 72}
                width={152}
                height={58}
                fill="none"
                stroke="rgba(218,226,253,0.18)"
                strokeWidth={1.2}
              />

              {effectiveLineup.slots.map((slot) => {
                const { cx, cy } = computeBestXiPitchNodePosition(slot);
                const ringColor = slot.isNewArrival
                  ? CHART_COLORS.amber[500]
                  : CHART_COLORS.emerald[400];
                const ratingColor = slot.isNewArrival
                  ? CHART_COLORS.amber[300]
                  : CHART_COLORS.emerald[300];
                const pillWidth = Math.max(54, Math.min(92, slot.shortName.length * 6.2 + 12));

                return (
                  <g
                    key={`${slot.slotId}-${slot.uid}`}
                    data-arrival={slot.isNewArrival ? 'true' : 'false'}
                  >
                    <circle
                      cx={cx}
                      cy={cy}
                      r={14}
                      fill={CHART_COLORS.slate[900]}
                      stroke={ringColor}
                      strokeWidth={2.2}
                    />
                    <text
                      x={cx}
                      y={cy + 3.5}
                      textAnchor="middle"
                      fill={slot.isNewArrival ? CHART_COLORS.amber[300] : CHART_COLORS.slate[50]}
                      fontSize={10}
                      fontWeight={700}
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    >
                      {slot.label}
                    </text>
                    <rect
                      x={cx - pillWidth / 2}
                      y={cy + 17}
                      width={pillWidth}
                      height={15}
                      rx={4}
                      fill="rgba(6, 14, 32, 0.88)"
                    />
                    <text
                      x={cx}
                      y={cy + 27.5}
                      textAnchor="middle"
                      fill="#f8fafc"
                      fontSize={10}
                      fontWeight={600}
                    >
                      {slot.shortName}
                    </text>
                    {slot.rating !== null && (
                      <text
                        x={cx}
                        y={cy + 41}
                        textAnchor="middle"
                        fill={ratingColor}
                        fontSize={10}
                        fontWeight={700}
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      >
                        {slot.rating.toFixed(2)}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
          <div id={lineupDescriptionId} className="sr-only">
            <ol>
              {effectiveLineup.slots.map((slot) => {
                const playerName = slot.name || slot.shortName;
                const parts = [`${slot.label}: ${playerName}`];
                if (slot.rating !== null) {
                  parts.push(`rating ${slot.rating.toFixed(2)}`);
                }
                if (displayLegend) {
                  parts.push(slot.isNewArrival ? 'New arrival' : 'Returning starter');
                }
                return <li key={`${slot.slotId}-${slot.uid}`}>{parts.join(', ')}</li>;
              })}
            </ol>
          </div>
        </>
      )}
    </div>
  );
};
