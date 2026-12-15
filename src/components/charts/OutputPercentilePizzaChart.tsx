/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight zero-dependency SVG per-90 match output percentile pizza chart (R115).
 * Consumes buildPlayerOutputPizzaModel() so UI and tests share one source of truth.
 */

import React, { useMemo, useState } from 'react';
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
  { fill: string; stroke: string; badge: string; dot: string }
> = {
  Attacking: {
    fill: '#10b981',
    stroke: '#34d399',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    dot: 'bg-emerald-400',
  },
  Possession: {
    fill: '#0ea5e9',
    stroke: '#38bdf8',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
    dot: 'bg-sky-400',
  },
  'Pressing & Defending': {
    fill: '#f59e0b',
    stroke: '#fbbf24',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    dot: 'bg-amber-400',
  },
  Goalkeeping: {
    fill: '#10b981',
    stroke: '#34d399',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    dot: 'bg-emerald-400',
  },
};

function describeWedgePath(
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  endAngle: number,
): string {
  const x1 = cx + radius * Math.cos(startAngle);
  const y1 = cy + radius * Math.sin(startAngle);
  const x2 = cx + radius * Math.cos(endAngle);
  const y2 = cy + radius * Math.sin(endAngle);
  const largeArcFlag = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M ${cx.toFixed(2)} ${cy.toFixed(2)} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius.toFixed(2)} ${radius.toFixed(2)} 0 ${largeArcFlag} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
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
  const cohortTablist = useRovingTablist<OutputPizzaBaseline>({
    items: ['squad', 'position_group'],
    activeId: baseline,
    onChange: setBaseline,
    ariaLabel: 'Output percentile comparison cohort',
  });
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const highlightSet = useMemo(() => new Set(highlightKeys), [highlightKeys]);

  const model = useMemo(
    () => buildPlayerOutputPizzaModel(player, squadPlayers, divisionBenchmarks, baseline),
    [player, squadPlayers, divisionBenchmarks, baseline],
  );

  const activeKey = pinnedKey ?? hoveredKey;
  const activeSlice: OutputPizzaSlice | null =
    model.slices.find((s) => s.key === activeKey) ?? null;

  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.31;
  const pad = 44;
  const radialBox = { viewBox: `${-pad} ${-pad} ${size + pad * 2} ${size + pad * 2}` };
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

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 sm:p-4 space-y-3 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="type-card-title text-slate-100">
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
            className={`min-h-[38px] sm:min-h-[32px] px-2.5 rounded-lg text-micro font-semibold transition cursor-pointer ${
              baseline === 'squad'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'text-slate-400 border border-transparent hover:text-slate-200'
            }`}
          >
            Squad
          </button>
          <button
            {...cohortTablist.getTabProps('position_group', 1)}
            className={`min-h-[38px] sm:min-h-[32px] px-2.5 rounded-lg text-micro font-semibold transition cursor-pointer ${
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
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-2xs text-amber-200">
            {model.baselineFallbackReason}
          </div>
        )}

        {!model.hasEnoughMinutes || model.cohortSize < 2 ? (
          <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900 px-4 py-6 text-center space-y-1">
            <div className="text-xs font-semibold text-slate-200">Not enough match minutes yet</div>
            <p className="type-body text-slate-400 max-w-sm mx-auto">{model.verdict}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
            <div className="md:col-span-6 flex flex-col items-center min-w-0">
              <svg
                viewBox={radialBox.viewBox}
                role="img"
                aria-label={`Season per-90 output percentile pizza chart for ${model.playerName}`}
                className="w-full max-w-[300px] h-auto select-none"
              >
                {[0.25, 0.5, 0.75, 1].map((frac) => (
                  <circle
                    key={frac}
                    cx={cx}
                    cy={cy}
                    r={maxR * frac}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={frac === 1 ? 1.1 : 0.7}
                    strokeDasharray={frac === 0.5 ? '2 2' : undefined}
                    className="text-slate-700/75"
                  />
                ))}

                {model.slices.map((slice, idx) => {
                  const startAngle = idx * sliceAngle - Math.PI / 2 + 0.03;
                  const endAngle = (idx + 1) * sliceAngle - Math.PI / 2 - 0.03;
                  const midAngle = (startAngle + endAngle) / 2;
                  const colors = DOMAIN_COLORS[slice.domain];
                  const isSelected = activeKey === slice.key;
                  const hasData = slice.percentile !== null;
                  const pct = slice.percentile ?? 0;
                  const radius = hasData ? Math.max(maxR * 0.14, (pct / 100) * maxR) : maxR * 0.2;

                  const lx = cx + (maxR + 24) * Math.cos(midAngle);
                  const ly = cy + (maxR + 22) * Math.sin(midAngle);
                  const anchor =
                    Math.cos(midAngle) > 0.25
                      ? 'start'
                      : Math.cos(midAngle) < -0.25
                        ? 'end'
                        : 'middle';

                  return (
                    <g
                      key={slice.key}
                      className="cursor-pointer"
                      role="button"
                      tabIndex={0}
                      aria-label={`${slice.label}: ${slice.formattedValue}${hasData ? `, ${pct}th percentile` : ', not available'}`}
                      onMouseEnter={() => setHoveredKey(slice.key)}
                      onMouseLeave={() => setHoveredKey(null)}
                      onClick={() =>
                        setPinnedKey((prev) => (prev === slice.key ? null : slice.key))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setPinnedKey((prev) => (prev === slice.key ? null : slice.key));
                        }
                      }}
                    >
                      <path
                        d={describeWedgePath(cx, cy, maxR, startAngle, endAngle)}
                        fill="rgba(15, 23, 42, 0.45)"
                        stroke="rgba(51, 65, 85, 0.55)"
                        strokeWidth={0.7}
                      />
                      {hasData ? (
                        <path
                          d={describeWedgePath(cx, cy, radius, startAngle, endAngle)}
                          fill={colors.fill}
                          fillOpacity={isSelected ? 0.92 : 0.72}
                          stroke={isSelected ? '#ffffff' : colors.stroke}
                          strokeWidth={isSelected ? 1.8 : 1.1}
                        />
                      ) : (
                        <path
                          d={describeWedgePath(cx, cy, radius, startAngle, endAngle)}
                          fill="none"
                          stroke="rgba(148, 163, 184, 0.45)"
                          strokeDasharray="2 2"
                          strokeWidth={1}
                        />
                      )}
                      <text
                        x={lx}
                        y={ly}
                        fontSize={10}
                        textAnchor={anchor}
                        dominantBaseline="middle"
                        className={`font-semibold ${isSelected ? 'fill-white' : 'fill-slate-300'}`}
                      >
                        {slice.shortLabel}
                      </text>
                      {hasData && (
                        <text
                          x={
                            cx +
                            Math.min(maxR - 11, Math.max(22, radius * 0.68)) * Math.cos(midAngle)
                          }
                          y={
                            cy +
                            Math.min(maxR - 11, Math.max(22, radius * 0.68)) * Math.sin(midAngle)
                          }
                          fontSize={10}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          className="font-mono font-bold fill-slate-950"
                        >
                          {pct}
                        </text>
                      )}
                    </g>
                  );
                })}

                <circle cx={cx} cy={cy} r={17} fill="#0f172a" stroke="#334155" strokeWidth={1.1} />
                <text
                  x={cx}
                  y={cy}
                  fontSize={10}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className="font-mono font-bold fill-slate-200"
                >
                  {model.minutes}m
                </text>
              </svg>

              <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                {uniqueDomains.map((domain) => (
                  <span
                    key={domain}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-semibold ${DOMAIN_COLORS[domain].badge}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${DOMAIN_COLORS[domain].dot}`} />
                    {domain}
                  </span>
                ))}
              </div>
            </div>

            <div className="md:col-span-6 space-y-2.5 min-w-0">
              <div className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 type-body text-slate-200">
                {model.verdict}
              </div>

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
                  <div className="text-2xs text-slate-300 font-mono">
                    {model.playerName}: {activeSlice.formattedValue} · Cohort median:{' '}
                    {activeSlice.cohortMedianFormatted} ({activeSlice.cohortSampleSize} players)
                  </div>
                </div>
              ) : (
                <div className="text-2xs text-slate-400">
                  Tap any slice to compare against the cohort median.
                </div>
              )}

              <div className="space-y-1.5">
                {model.slices.map((slice) => {
                  const colors = DOMAIN_COLORS[slice.domain];
                  const isSelected = activeKey === slice.key;
                  const isRoleKey = highlightSet.has(slice.key);
                  return (
                    <button
                      key={slice.key}
                      type="button"
                      onClick={() =>
                        setPinnedKey((prev) => (prev === slice.key ? null : slice.key))
                      }
                      className={`w-full min-h-[36px] flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1 text-left transition cursor-pointer ${
                        isSelected
                          ? 'border-emerald-500/50 bg-slate-900 text-white'
                          : isRoleKey
                            ? 'border-emerald-500/30 bg-slate-950/60 text-slate-200 hover:border-emerald-500/50'
                            : 'border-slate-800/80 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 text-2xs truncate">
                        <span className={`h-2 w-2 rounded-full shrink-0 ${colors.dot}`} />
                        <span className="truncate">{slice.label}</span>
                        {isRoleKey && (
                          <span className="rounded-md bg-emerald-500/15 border border-emerald-500/35 px-1 py-0.5 type-meta font-semibold text-emerald-300 shrink-0">
                            Role Key
                          </span>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-2 font-mono text-2xs shrink-0 tabular-nums">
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
