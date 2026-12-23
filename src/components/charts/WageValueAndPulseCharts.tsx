/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mobile-first Wage Value-for-Money ranking and Matchday xG Pulse ribbon (R89).
 * Uses shared formatWeeklyWage, excludes 0/missing wages, and scopes Matchday
 * xG Pulse strictly to competitive (League + Cup) fixtures.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { SectionHeading } from '../ui/SectionHeading';
import type { MatchLogEntry, PlayerRecord } from '../../types/fm27';
import { useRovingTablist } from '../../hooks/useRovingTablist';
import {
  buildMatchdayXgPulse,
  buildWageValueRows,
  type WageValueTier,
} from '../../utils/mobileAnalyticsSelectors';
import { useCurrency } from '../../context/CurrencyContext';
import { formatExactMoney, formatWeeklyWage } from '../../utils/formatting';

interface WageValueChartProps {
  players: readonly PlayerRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
}

const TIER_STYLE: Record<WageValueTier, { badge: string; bar: string; label: string }> = {
  bargain: {
    badge: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/40',
    bar: 'bg-emerald-500',
    label: 'Bargain',
  },
  fair: {
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35',
    bar: 'bg-sky-500',
    label: 'Fair',
  },
  heavy: {
    badge: 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40',
    bar: 'bg-amber-500',
    label: 'Heavy Wage',
  },
};

export const WageValueChart: React.FC<WageValueChartProps> = ({ players, onSelectPlayer }) => {
  const { currencySymbol } = useCurrency();
  const [view, setView] = useState<'best' | 'heavy'>('best');
  const wageTablist = useRovingTablist<'best' | 'heavy'>({
    items: ['best', 'heavy'],
    activeId: view,
    onChange: setView,
    ariaLabel: 'Wage value sort order',
  });
  const allRows = useMemo(() => buildWageValueRows(players), [players]);

  const displayRows = useMemo(() => {
    if (view === 'best') return allRows.slice(0, 8);
    return [...allRows].reverse().slice(0, 8);
  }, [allRows, view]);

  const maxScore = useMemo(() => {
    let maxVal = 0;
    for (const r of allRows) maxVal = Math.max(maxVal, r.valueScore);
    return Math.max(0.1, maxVal);
  }, [allRows]);

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <SectionHeading level={2} scale="section" className="text-slate-900 dark:text-white">
            Wage Value-for-Money
          </SectionHeading>
          <p className="type-body text-slate-500 dark:text-slate-400">
            Impact per {formatExactMoney(100, currencySymbol)}/wk (players with real wages only) —
            select to inspect
          </p>
        </div>

        <div
          {...wageTablist.getTablistProps()}
          className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 p-1 gap-1"
        >
          <button
            {...wageTablist.getTabProps('best', 0)}
            className={`min-h-[44px] desktop-shell:min-h-[38px] px-3 rounded-lg text-xs font-semibold transition cursor-pointer ${
              view === 'best'
                ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border border-emerald-500/40'
                : 'text-slate-600 dark:text-slate-400 border border-transparent'
            }`}
          >
            Best Value
          </button>
          <button
            {...wageTablist.getTabProps('heavy', 1)}
            className={`min-h-[44px] desktop-shell:min-h-[38px] px-3 rounded-lg text-xs font-semibold transition cursor-pointer ${
              view === 'heavy'
                ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40'
                : 'text-slate-600 dark:text-slate-400 border border-transparent'
            }`}
          >
            Heaviest Wages
          </button>
        </div>
      </div>

      {displayRows.length === 0 ? (
        <div
          {...wageTablist.getPanelProps(view)}
          className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-4 py-6 text-center space-y-1"
        >
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            No paid squad wages decoded yet
          </p>
          <p className="type-body text-slate-500 dark:text-slate-400">
            Players with missing or {formatExactMoney(0, currencySymbol)} wages are excluded so
            value scores stay honest.
          </p>
        </div>
      ) : (
        <div {...wageTablist.getPanelProps(view)} className="space-y-2">
          {displayRows.map((row) => {
            const style = TIER_STYLE[row.tier];
            const fillPct = Math.min(100, Math.max(8, (row.valueScore / maxScore) * 100));
            return (
              <button
                key={row.player.id}
                type="button"
                onClick={() => onSelectPlayer?.(row.player)}
                className="w-full min-h-[56px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-emerald-500/40 px-3 py-2.5 text-left space-y-1.5 transition cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {row.player.name}
                    </span>
                    <span className="type-meta font-mono text-slate-500 dark:text-slate-400 shrink-0">
                      {row.player.position}
                    </span>
                  </div>
                  <span
                    className={`rounded-md border px-1.5 py-0.5 type-meta font-bold shrink-0 ${style.badge}`}
                  >
                    {style.label}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 type-meta font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                  <span>
                    {row.impactLabel} · {formatWeeklyWage(row.wagePw, currencySymbol)}
                  </span>
                  <span className="font-bold">
                    {row.valueScore.toFixed(2)} / {formatExactMoney(100, currencySymbol)}
                  </span>
                </div>

                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${style.bar}`}
                    style={{ width: `${fillPct}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export interface MatchdayXgPulseRibbonProps {
  matches: readonly MatchLogEntry[];
  includeFriendlies?: boolean;
  scopeLabel?: string;
  headingLevel?: 2 | 3;
}

const RESULT_PILL: Record<'W' | 'D' | 'L', string> = {
  W: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/40',
  D: 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40',
  L: 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/40',
};

export const MatchdayXgPulseRibbon: React.FC<MatchdayXgPulseRibbonProps> = ({
  matches,
  includeFriendlies = false,
  scopeLabel,
  headingLevel = 3,
}) => {
  const pulse = useMemo(
    () => buildMatchdayXgPulse(matches, 10, { includeFriendlies }),
    [matches, includeFriendlies],
  );
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  useEffect(() => {
    setSelectedIndex(null);
  }, [matches, scopeLabel]);

  if (pulse.length === 0) return null;

  const activeIndex =
    selectedIndex !== null && selectedIndex < pulse.length ? selectedIndex : pulse.length - 1;
  const activeItem = pulse[activeIndex];
  const maxAbsDiff = Math.max(1.0, ...pulse.map((item) => Math.abs(item.xgDiff)));

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <SectionHeading
              level={headingLevel}
              scale="card"
              className="text-slate-900 dark:text-white"
            >
              Matchday xG Pulse
            </SectionHeading>
            {scopeLabel && (
              <span className="rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700 dark:text-slate-200">
                {scopeLabel}
              </span>
            )}
          </div>
          <p className="type-body text-slate-500 dark:text-slate-400">
            {scopeLabel
              ? `Last ${pulse.length} fixture${pulse.length === 1 ? '' : 's'} in ${scopeLabel} — select a bar`
              : `Last ${pulse.length} competitive fixtures (League & Cup only) — select a bar`}
          </p>
        </div>
        <span className="type-meta font-mono text-slate-500 dark:text-slate-400">
          +xG above · -xG below
        </span>
      </div>

      {/* Diverging vertical pulse bars */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
        <div className="flex overflow-x-auto no-scrollbar gap-1.5 items-center desktop-shell:grid desktop-shell:grid-cols-10">
          {pulse.map((item, idx) => {
            const isSelected = idx === activeIndex;
            const barHeightPct = Math.min(
              100,
              Math.max(14, (Math.abs(item.xgDiff) / maxAbsDiff) * 100),
            );
            const isPositive = item.xgDiff >= 0;
            return (
              <button
                key={item.match.id}
                type="button"
                onClick={() => setSelectedIndex(idx)}
                aria-pressed={isSelected}
                aria-label={`${item.match.result} — ${item.match.opponent} ${item.match.score}, xG diff ${item.xgDiff >= 0 ? '+' : ''}${item.xgDiff.toFixed(2)}`}
                className={`min-h-[72px] min-w-[44px] flex-1 shrink-0 rounded-lg border p-1.5 flex flex-col items-center justify-between transition cursor-pointer ${
                  isSelected
                    ? 'border-emerald-500/60 bg-slate-200/70 dark:bg-slate-900'
                    : 'border-transparent hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="w-full h-11 flex flex-col justify-center items-center">
                  <div className="w-full h-5 flex items-end justify-center">
                    {isPositive && (
                      <span
                        className="w-3 rounded-md bg-emerald-500"
                        style={{ height: `${barHeightPct}%` }}
                      />
                    )}
                  </div>
                  <div className="w-full h-px bg-slate-300 dark:bg-slate-700" />
                  <div className="w-full h-5 flex items-start justify-center">
                    {!isPositive && (
                      <span
                        className="w-3 rounded-md bg-rose-500"
                        style={{ height: `${barHeightPct}%` }}
                      />
                    )}
                  </div>
                </div>

                <span
                  className={`rounded-md border px-1.5 py-0.5 type-meta font-mono font-bold ${RESULT_PILL[item.match.result]}`}
                >
                  {item.match.result}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Match Readout */}
      {activeItem && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <span className="font-bold text-slate-900 dark:text-white">
              {activeItem.match.venue === 'H' ? 'vs' : '@'} {activeItem.match.opponent}
            </span>{' '}
            <span className="font-mono text-slate-600 dark:text-slate-300">
              {activeItem.match.score}
            </span>
            <span className="type-meta text-slate-500 dark:text-slate-400 ml-2">
              {activeItem.match.competition}
            </span>
          </div>
          <div className="font-mono type-meta tabular-nums text-slate-700 dark:text-slate-200">
            xG {activeItem.xGFor.toFixed(2)} – {activeItem.xGAgainst.toFixed(2)} (
            <strong
              className={
                activeItem.xgDiff >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }
            >
              {activeItem.xgDiff >= 0 ? '+' : ''}
              {activeItem.xgDiff.toFixed(2)}
            </strong>
            )
          </div>
        </div>
      )}
    </div>
  );
};
