/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared read-only Best XI SVG pitch card for Season Recap and Save Chronicle (R716).
 */

import React from 'react';
import { CHART_COLORS } from '../design/chartTokens';
import type { BestXiLineup } from '../utils/bestXiPitch';

export interface BestXiPitchCardProps {
  lineup: BestXiLineup | null;
  title?: string;
  showLegend?: boolean;
  testId?: string;
}

const PITCH_WIDTH = 360;
const PITCH_HEIGHT = 420;

export const BestXiPitchCard: React.FC<BestXiPitchCardProps> = ({
  lineup,
  title = 'Best XI',
  showLegend,
  testId = 'best-xi-pitch-card',
}) => {
  if (!lineup || lineup.slots.length < 11) {
    return null;
  }

  const displayLegend = showLegend ?? lineup.hasNewArrivals;

  return (
    <div
      data-testid={testId}
      className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">{title}</span>
          <span className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 font-mono type-meta text-sky-700 dark:text-sky-300">
            {lineup.formation}
          </span>
        </div>

        {displayLegend && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 type-meta text-slate-600 dark:text-slate-300">
              <span
                className="w-2.5 h-2.5 rounded-full border-2 border-emerald-400 bg-slate-900"
                aria-hidden="true"
              />
              <span>Returning starter</span>
            </span>
            <span className="inline-flex items-center gap-1.5 type-meta text-amber-700 dark:text-amber-300">
              <span
                className="w-2.5 h-2.5 rounded-full border-2 border-amber-400 bg-slate-900"
                aria-hidden="true"
              />
              <span>New arrival ({lineup.newArrivalCount})</span>
            </span>
          </div>
        )}
      </div>

      <div className="mx-auto max-w-[440px]">
        <svg
          viewBox={`0 0 ${PITCH_WIDTH} ${PITCH_HEIGHT}`}
          role="img"
          aria-label={`${title} (${lineup.formation})`}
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
            width={PITCH_WIDTH}
            height={PITCH_HEIGHT}
            rx={12}
            fill="url(#best-xi-pitch-grad)"
          />
          <rect
            x={14}
            y={14}
            width={PITCH_WIDTH - 28}
            height={PITCH_HEIGHT - 28}
            rx={4}
            fill="none"
            stroke="rgba(218,226,253,0.18)"
            strokeWidth={1.2}
          />
          <line
            x1={14}
            y1={PITCH_HEIGHT / 2}
            x2={PITCH_WIDTH - 14}
            y2={PITCH_HEIGHT / 2}
            stroke="rgba(218,226,253,0.18)"
            strokeWidth={1.2}
          />
          <circle
            cx={PITCH_WIDTH / 2}
            cy={PITCH_HEIGHT / 2}
            r={42}
            fill="none"
            stroke="rgba(218,226,253,0.18)"
            strokeWidth={1.2}
          />
          <rect
            x={PITCH_WIDTH / 2 - 76}
            y={14}
            width={152}
            height={58}
            fill="none"
            stroke="rgba(218,226,253,0.18)"
            strokeWidth={1.2}
          />
          <rect
            x={PITCH_WIDTH / 2 - 76}
            y={PITCH_HEIGHT - 72}
            width={152}
            height={58}
            fill="none"
            stroke="rgba(218,226,253,0.18)"
            strokeWidth={1.2}
          />

          {lineup.slots.map((slot) => {
            const cx = Math.round((slot.x / 100) * (PITCH_WIDTH - 48) + 24);
            const cy = Math.round((slot.y / 100) * (PITCH_HEIGHT - 56) + 22);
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
    </div>
  );
};
