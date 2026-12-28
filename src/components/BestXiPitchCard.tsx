/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared read-only Best XI SVG pitch card for Season Recap and Save Chronicle (R716).
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { CHART_COLORS } from '../design/chartTokens';
import type { BestXiFormationComparison, BestXiLineup } from '../utils/bestXiPitch';
import { captureEvent } from '../utils/telemetry';
import { ResponsiveChartFrame } from './charts/ResponsiveChartFrame';
import { ToggleButton } from './ToggleButton';
import { SectionHeading } from './ui/SectionHeading';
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
  onSelectPlayer?: (uid: number) => void;
  selectablePlayerUids?: ReadonlySet<number>;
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
export function computeBestXiPitchNodePosition(
  slot: Pick<BestXiSlot, 'x' | 'y'>,
  pitchWidth: number = BEST_XI_PITCH_WIDTH,
  pitchHeight: number = BEST_XI_PITCH_HEIGHT,
): {
  cx: number;
  cy: number;
} {
  const horizontalPad = Math.round((32 / BEST_XI_PITCH_WIDTH) * pitchWidth);
  const cx = Math.round((slot.x / 100) * (pitchWidth - horizontalPad * 2) + horizontalPad);
  const scaleY = pitchHeight / BEST_XI_PITCH_HEIGHT;
  if (slot.y >= 88) {
    return { cx, cy: Math.round(418 * scaleY) };
  }
  const normalizedOutfieldY = Math.max(0, Math.min(1, (slot.y - 13) / (79 - 13)));
  const outfieldTop = 30 * scaleY;
  const outfieldBottom = 340 * scaleY;
  const cy = Math.round(outfieldTop + normalizedOutfieldY * (outfieldBottom - outfieldTop));
  return { cx, cy };
}

export const BEST_XI_MIN_PILL_GAP_PX = 8;
const BEST_XI_PILL_HEIGHT_PX = 18;
const BEST_XI_SAME_BAND_DY_PX = 22;
const BEST_XI_PILL_EDGE_PAD_PX = 4;
const BEST_XI_PILL_CHAR_WIDTH_PX = 7.4;
const BEST_XI_PILL_INNER_PAD_PX = 12;

export interface BestXiPitchPillLayout {
  cx: number;
  cy: number;
  pillX: number;
  pillY: number;
  pillWidth: number;
  pillHeight: number;
  pillCenterX: number;
  displayName: string;
}

/**
 * Truncates a player shortName cleanly with an ellipsis when a clamped pill
 * cannot fit the full label at 12px SVG font size.
 */
export function truncateBestXiPillName(shortName: string, pillWidth: number): string {
  const maxChars = Math.max(
    3,
    Math.floor((pillWidth - BEST_XI_PILL_INNER_PAD_PX) / BEST_XI_PILL_CHAR_WIDTH_PX),
  );
  if (shortName.length <= maxChars) {
    return shortName;
  }
  return `${shortName.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/**
 * Computes neighbor-aware pill bounding boxes for every pitch slot so no two
 * name pills in the same vertical band overlap across any formation preset.
 */
export function computeBestXiPitchPillLayouts(
  slots: ReadonlyArray<Pick<BestXiSlot, 'x' | 'y' | 'shortName'>>,
  pitchWidth: number = BEST_XI_PITCH_WIDTH,
  pitchHeight: number = BEST_XI_PITCH_HEIGHT,
): BestXiPitchPillLayout[] {
  const positions = slots.map((slot) =>
    computeBestXiPitchNodePosition(slot, pitchWidth, pitchHeight),
  );

  return slots.map((slot, index) => {
    const { cx, cy } = positions[index];
    let minNeighborDx = Infinity;

    for (let otherIdx = 0; otherIdx < positions.length; otherIdx += 1) {
      if (otherIdx === index) continue;
      const other = positions[otherIdx];
      if (Math.abs(cy - other.cy) < BEST_XI_SAME_BAND_DY_PX) {
        const dx = Math.abs(cx - other.cx);
        if (dx > 0 && dx < minNeighborDx) {
          minNeighborDx = dx;
        }
      }
    }

    const edgeBoundWidth = Math.max(
      44,
      Math.floor(
        Math.min(
          (cx - BEST_XI_PILL_EDGE_PAD_PX) * 2,
          (pitchWidth - BEST_XI_PILL_EDGE_PAD_PX - cx) * 2,
        ),
      ),
    );
    const neighborBoundWidth = Number.isFinite(minNeighborDx)
      ? Math.max(44, Math.floor(minNeighborDx - BEST_XI_MIN_PILL_GAP_PX))
      : 108;
    const maxAllowedWidth = Math.min(108, edgeBoundWidth, neighborBoundWidth);
    const desiredWidth = Math.max(
      Math.min(64, maxAllowedWidth),
      Math.min(108, Math.round(slot.shortName.length * BEST_XI_PILL_CHAR_WIDTH_PX + 14)),
    );
    const pillWidth = Math.min(desiredWidth, maxAllowedWidth);
    const pillX = Math.max(
      BEST_XI_PILL_EDGE_PAD_PX,
      Math.min(pitchWidth - pillWidth - BEST_XI_PILL_EDGE_PAD_PX, Math.round(cx - pillWidth / 2)),
    );
    const pillY = cy + 19;
    const pillCenterX = pillX + pillWidth / 2;
    const displayName = truncateBestXiPillName(slot.shortName, pillWidth);

    return {
      cx,
      cy,
      pillX,
      pillY,
      pillWidth,
      pillHeight: BEST_XI_PILL_HEIGHT_PX,
      pillCenterX,
      displayName,
    };
  });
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
  onSelectPlayer,
  selectablePlayerUids,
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

  const displayLegend = showLegend ?? effectiveLineup.hasNewArrivals;
  const activeView: BestXiViewMode = viewOverride ?? (preferListView ? 'list' : 'pitch');

  const handleSelectFormation = (formation: string) => {
    if (formation === effectiveLineup.formation) return;
    setInternalFormation(formation);
    onSelectFormation?.(formation);
    const nextRank = rankings.find((r) => r.formation === formation) ?? null;
    captureEvent('best_xi_lab_interacted', {
      action: 'formation_selected',
      view_mode: activeView,
      is_optimal: Boolean(nextRank?.isOptimal),
      is_active_tactic: Boolean(nextRank?.isActiveTactic),
    });
  };

  const handleViewModeChange = (nextView: BestXiViewMode) => {
    if (nextView === activeView) return;
    setViewOverride(nextView);
    captureEvent('best_xi_lab_interacted', {
      action: 'view_mode_changed',
      view_mode: nextView,
      is_optimal: Boolean(matchedRanking?.isOptimal),
      is_active_tactic: Boolean(matchedRanking?.isActiveTactic),
    });
  };

  const groupedLines = groupBestXiSlotsByLine(effectiveLineup.slots);
  const hasFormationComparison = rankings.length > 0;
  const isSlotSelectable = (uid: number): boolean =>
    Boolean(onSelectPlayer && (!selectablePlayerUids || selectablePlayerUids.has(uid)));
  const hasInteractivePitchNodes = effectiveLineup.slots.some((slot) => isSlotSelectable(slot.uid));

  const pitchOrListContent = (
    <div className={hasFormationComparison ? 'lg:col-span-7 min-w-0 space-y-3' : 'space-y-3'}>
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
                {slots.map((slot) => {
                  const selectable = isSlotSelectable(slot.uid);
                  const rowContent = (
                    <>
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
                    </>
                  );

                  return (
                    <li
                      key={`${slot.slotId}-${slot.uid}`}
                      data-arrival={slot.isNewArrival ? 'true' : 'false'}
                      className="py-2 first:pt-0 last:pb-0"
                    >
                      {selectable ? (
                        <button
                          type="button"
                          onClick={() => onSelectPlayer?.(slot.uid)}
                          className="w-full min-h-[44px] desktop-shell:min-h-[36px] flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                        >
                          {rowContent}
                        </button>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {rowContent}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <>
          <ResponsiveChartFrame
            minWidth={280}
            maxWidth={hasFormationComparison ? 680 : 440}
            fallbackWidth={hasFormationComparison ? 560 : 440}
            height={(w) =>
              hasFormationComparison
                ? Math.min(460, Math.round((w * BEST_XI_PITCH_HEIGHT) / BEST_XI_PITCH_WIDTH))
                : Math.round((w * BEST_XI_PITCH_HEIGHT) / BEST_XI_PITCH_WIDTH)
            }
            className={hasFormationComparison ? 'mx-auto max-w-[680px]' : 'mx-auto max-w-[440px]'}
          >
            {({ width, height }) => {
              const inset = Math.round((14 / BEST_XI_PITCH_WIDTH) * width);
              const centerCircleR = Math.round((42 / BEST_XI_PITCH_WIDTH) * width);
              const penaltyBoxW = Math.round((152 / BEST_XI_PITCH_WIDTH) * width);
              const penaltyBoxH = Math.round((58 / BEST_XI_PITCH_HEIGHT) * height);
              const pillLayouts = computeBestXiPitchPillLayouts(
                effectiveLineup.slots,
                width,
                height,
              );

              return (
                <svg
                  width={width}
                  height={height}
                  viewBox={`0 0 ${width} ${height}`}
                  role={hasInteractivePitchNodes ? 'group' : 'img'}
                  aria-label={`${title} (${effectiveLineup.formation})`}
                  aria-describedby={lineupDescriptionId}
                  className="block w-full h-auto rounded-xl border border-slate-700/70 select-none"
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
                    width={width}
                    height={height}
                    rx={12}
                    fill="url(#best-xi-pitch-grad)"
                  />
                  <rect
                    x={inset}
                    y={inset}
                    width={width - inset * 2}
                    height={height - inset * 2}
                    rx={4}
                    fill="none"
                    stroke="rgba(218,226,253,0.18)"
                    strokeWidth={1.2}
                  />
                  <line
                    x1={inset}
                    y1={height / 2}
                    x2={width - inset}
                    y2={height / 2}
                    stroke="rgba(218,226,253,0.18)"
                    strokeWidth={1.2}
                  />
                  <circle
                    cx={width / 2}
                    cy={height / 2}
                    r={centerCircleR}
                    fill="none"
                    stroke="rgba(218,226,253,0.18)"
                    strokeWidth={1.2}
                  />
                  <rect
                    x={width / 2 - penaltyBoxW / 2}
                    y={inset}
                    width={penaltyBoxW}
                    height={penaltyBoxH}
                    fill="none"
                    stroke="rgba(218,226,253,0.18)"
                    strokeWidth={1.2}
                  />
                  <rect
                    x={width / 2 - penaltyBoxW / 2}
                    y={height - inset - penaltyBoxH}
                    width={penaltyBoxW}
                    height={penaltyBoxH}
                    fill="none"
                    stroke="rgba(218,226,253,0.18)"
                    strokeWidth={1.2}
                  />

                  {effectiveLineup.slots.map((slot, slotIdx) => {
                    const {
                      cx,
                      cy,
                      pillX,
                      pillY,
                      pillWidth,
                      pillHeight,
                      pillCenterX,
                      displayName,
                    } = pillLayouts[slotIdx];
                    const ringColor = slot.isNewArrival
                      ? CHART_COLORS.amber[500]
                      : CHART_COLORS.emerald[400];
                    const ratingColor = slot.isNewArrival
                      ? CHART_COLORS.amber[300]
                      : CHART_COLORS.emerald[300];
                    const selectable = isSlotSelectable(slot.uid);
                    const handleNodeKeyDown = selectable
                      ? (event: React.KeyboardEvent<SVGGElement>) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            onSelectPlayer?.(slot.uid);
                          }
                        }
                      : undefined;

                    const fullPlayerName = slot.name || slot.shortName;
                    const nodeTitle =
                      slot.rating !== null
                        ? `${fullPlayerName} (${slot.label}) — ${slot.rating.toFixed(2)}`
                        : `${fullPlayerName} (${slot.label})`;
                    const visibleLabel =
                      slot.rating !== null
                        ? `${slot.label} ${displayName} ${slot.rating.toFixed(2)}`
                        : `${slot.label} ${displayName}`;
                    const detailParts = [fullPlayerName];
                    if (slot.rating !== null) {
                      detailParts.push(`rating ${slot.rating.toFixed(2)}`);
                    }
                    if (displayLegend) {
                      detailParts.push(slot.isNewArrival ? 'New arrival' : 'Returning starter');
                    }
                    const nodeAriaLabel = selectable
                      ? `${visibleLabel} — ${detailParts.join(', ')}`
                      : undefined;

                    return (
                      <g
                        key={`${slot.slotId}-${slot.uid}`}
                        data-arrival={slot.isNewArrival ? 'true' : 'false'}
                        role={selectable ? 'button' : undefined}
                        tabIndex={selectable ? 0 : undefined}
                        aria-label={nodeAriaLabel}
                        onClick={selectable ? () => onSelectPlayer?.(slot.uid) : undefined}
                        onKeyDown={handleNodeKeyDown}
                        className={
                          selectable ? 'cursor-pointer focus:outline-none group' : undefined
                        }
                      >
                        {!selectable && <title>{nodeTitle}</title>}
                        {selectable && (
                          <circle
                            cx={cx}
                            cy={cy}
                            r={20}
                            fill="none"
                            stroke={CHART_COLORS.emerald[400]}
                            strokeWidth={2}
                            className="opacity-0 group-focus-visible:opacity-100 group-hover:opacity-60 transition-opacity pointer-events-none"
                          />
                        )}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={16}
                          fill={CHART_COLORS.slate[900]}
                          stroke={ringColor}
                          strokeWidth={2.2}
                        />
                        <text
                          aria-hidden={selectable ? 'true' : undefined}
                          x={cx}
                          y={cy + 4}
                          textAnchor="middle"
                          fill={
                            slot.isNewArrival ? CHART_COLORS.amber[300] : CHART_COLORS.slate[50]
                          }
                          fontSize={12}
                          fontWeight={700}
                          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        >
                          {slot.label}
                        </text>{' '}
                        <rect
                          x={pillX}
                          y={pillY}
                          width={pillWidth}
                          height={pillHeight}
                          rx={4}
                          fill="rgba(6, 14, 32, 0.88)"
                        />
                        <text
                          aria-hidden={selectable ? 'true' : undefined}
                          x={pillCenterX}
                          y={cy + 32}
                          textAnchor="middle"
                          fill={CHART_COLORS.slate[50]}
                          fontSize={12}
                          fontWeight={600}
                        >
                          {displayName}
                        </text>
                        {slot.rating !== null && (
                          <>
                            {' '}
                            <text
                              aria-hidden={selectable ? 'true' : undefined}
                              x={pillCenterX}
                              y={cy + 49}
                              textAnchor="middle"
                              fill={ratingColor}
                              fontSize={12}
                              fontWeight={700}
                              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                            >
                              {slot.rating.toFixed(2)}
                            </text>
                          </>
                        )}
                      </g>
                    );
                  })}
                </svg>
              );
            }}
          </ResponsiveChartFrame>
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

  return (
    <div
      ref={cardRef}
      data-testid={testId}
      className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-3 sm:p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-slate-100">
            {title}
          </SectionHeading>
          <StatusBadge tone="info" size="sm" className="font-mono">
            {effectiveLineup.formation}
          </StatusBadge>
          {typeof effectiveLineup.totalScore === 'number' && hasFormationComparison && (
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
                onClick={() => handleViewModeChange(mode.id)}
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

      {hasFormationComparison ? (
        <div
          data-testid={`${testId}-layout`}
          className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start"
        >
          <div
            role="group"
            aria-label="Best XI formation comparison"
            data-testid={`${testId}-formation-strip`}
            className="lg:col-span-5 flex flex-col gap-2 min-w-0"
          >
            {rankings.map((rank, index) => {
              const isSelected = rank.formation === effectiveLineup.formation;
              return (
                <ToggleButton
                  key={rank.formation}
                  pressed={isSelected}
                  onClick={() => handleSelectFormation(rank.formation)}
                  className={`min-h-[44px] desktop-shell:min-h-[36px] w-full min-w-0 text-left rounded-lg border px-3 py-2 transition cursor-pointer flex flex-col gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    isSelected
                      ? 'border-sky-500/60 bg-sky-500/15 text-slate-900 dark:text-white'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 w-full min-w-0">
                    <span className="font-mono type-meta font-semibold min-w-0 break-words leading-snug">
                      #{index + 1} {rank.formation}
                    </span>
                    <span className="font-mono type-meta font-bold tabular-nums text-emerald-700 dark:text-emerald-300 shrink-0">
                      {rank.totalScore}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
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

          {pitchOrListContent}
        </div>
      ) : (
        pitchOrListContent
      )}
    </div>
  );
};
