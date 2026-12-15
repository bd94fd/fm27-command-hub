import React from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type {
  AvailabilityFilter,
  SquadSummaryStats,
} from '../../utils/squadViewHelpers';
import { formatWeeklyWage } from '../../utils/squadViewHelpers';
import { useCurrency } from '../../context/CurrencyContext';

interface SquadSummaryStripProps {
  summary: SquadSummaryStats;
  setAvailabilityFilter: Dispatch<SetStateAction<AvailabilityFilter>>;
}

export const SquadSummaryStrip: React.FC<SquadSummaryStripProps> = ({
  summary,
  setAvailabilityFilter,
}) => {
  const { currencySymbol } = useCurrency();
  return (
    <div className="flex flex-nowrap overflow-x-auto no-scrollbar sm:flex-wrap items-center justify-between gap-x-3 gap-y-1 text-micro text-slate-500 dark:text-slate-400 px-0.5">
      <div className="flex items-center gap-x-2.5 font-mono whitespace-nowrap shrink-0">
        <span>
          <strong className="text-slate-800 dark:text-slate-200">{summary.count}</strong>{' '}
          {summary.count === 1 ? 'player' : 'players'}
        </span>
        {summary.avgAge !== null && (
          <span>
            Avg Age{' '}
            <strong className="text-slate-800 dark:text-slate-200">
              {summary.avgAge}
            </strong>
          </span>
        )}
        {summary.totalWagePw > 0 && (
          <span>
            Wages{' '}
            <strong className="text-slate-800 dark:text-slate-200">
              {formatWeeklyWage(summary.totalWagePw, currencySymbol)}
            </strong>
          </span>
        )}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {summary.bannedCount > 0 && (
          <button
            type="button"
            onClick={() =>
              setAvailabilityFilter((v) =>
                v === 'UNAVAILABLE' ? 'ALL' : 'UNAVAILABLE'
              )
            }
            className="min-h-[36px] px-2 rounded-md bg-rose-500/15 border border-rose-500/35 text-2xs font-semibold inline-flex items-center text-rose-300 cursor-pointer"
          >
            {summary.bannedCount} Banned
          </button>
        )}
        {summary.injuredCount > 0 && (
          <button
            type="button"
            onClick={() =>
              setAvailabilityFilter((v) =>
                v === 'UNAVAILABLE' ? 'ALL' : 'UNAVAILABLE'
              )
            }
            className="min-h-[36px] px-2 rounded-md bg-amber-500/15 border border-amber-500/35 text-2xs font-semibold inline-flex items-center text-amber-300 cursor-pointer"
          >
            {summary.injuredCount} Injured
          </button>
        )}
        {summary.expiringSoonCount > 0 && (
          <button
            type="button"
            onClick={() =>
              setAvailabilityFilter((v) => (v === 'EXPIRING' ? 'ALL' : 'EXPIRING'))
            }
            className="min-h-[36px] px-2 rounded-md bg-amber-500/15 border border-amber-500/35 text-2xs font-semibold inline-flex items-center text-amber-200 cursor-pointer"
          >
            {summary.expiringSoonCount} Expiring ≤6m
          </button>
        )}
      </div>
    </div>
  );
};
