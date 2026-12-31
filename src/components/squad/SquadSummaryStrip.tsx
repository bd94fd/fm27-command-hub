import React from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { AvailabilityFilter, SquadSummaryStats } from '../../utils/squadViewHelpers';
import { formatWeeklyWage } from '../../utils/formatting';
import { useCurrency } from '../../context/CurrencyContext';
import { ToggleButton } from '../ToggleButton';

interface SquadSummaryStripProps {
  summary: SquadSummaryStats;
  availabilityFilter?: AvailabilityFilter;
  setAvailabilityFilter: Dispatch<SetStateAction<AvailabilityFilter>>;
}

export const SquadSummaryStrip: React.FC<SquadSummaryStripProps> = ({
  summary,
  availabilityFilter = 'ALL',
  setAvailabilityFilter,
}) => {
  const { currencySymbol } = useCurrency();
  return (
    <div className="flex flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:justify-between gap-x-3 type-meta text-slate-400 px-0.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono tabular-nums">
        <span>
          <strong className="text-slate-200">{summary.count}</strong>{' '}
          {summary.count === 1 ? 'player' : 'players'}
        </span>
        {summary.avgAge !== null && (
          <span>
            Avg Age <strong className="text-slate-200">{summary.avgAge}</strong>
          </span>
        )}
        {summary.totalWagePw > 0 && (
          <span>
            Wages{' '}
            <strong className="text-slate-200">
              {formatWeeklyWage(summary.totalWagePw, currencySymbol)}
            </strong>
          </span>
        )}
      </div>

      {(summary.bannedCount > 0 || summary.injuredCount > 0 || summary.expiringSoonCount > 0) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {summary.bannedCount > 0 && (
            <ToggleButton
              pressed={availabilityFilter === 'UNAVAILABLE'}
              onClick={() =>
                setAvailabilityFilter((v) => (v === 'UNAVAILABLE' ? 'ALL' : 'UNAVAILABLE'))
              }
              className="min-h-11 desktop-shell:min-h-[30px] px-3 desktop-shell:px-2 rounded-lg desktop-shell:rounded-md bg-rose-500/15 border border-rose-500/35 type-meta font-semibold inline-flex items-center text-rose-300 cursor-pointer whitespace-nowrap"
            >
              {summary.bannedCount} Banned
            </ToggleButton>
          )}
          {summary.injuredCount > 0 && (
            <ToggleButton
              pressed={availabilityFilter === 'UNAVAILABLE'}
              onClick={() =>
                setAvailabilityFilter((v) => (v === 'UNAVAILABLE' ? 'ALL' : 'UNAVAILABLE'))
              }
              className="min-h-11 desktop-shell:min-h-[30px] px-3 desktop-shell:px-2 rounded-lg desktop-shell:rounded-md bg-rose-500/15 border border-rose-500/35 type-meta font-semibold inline-flex items-center text-rose-300 cursor-pointer whitespace-nowrap"
            >
              {summary.injuredCount} Injured
            </ToggleButton>
          )}
          {summary.expiringSoonCount > 0 && (
            <ToggleButton
              pressed={availabilityFilter === 'EXPIRING'}
              onClick={() => setAvailabilityFilter((v) => (v === 'EXPIRING' ? 'ALL' : 'EXPIRING'))}
              className="min-h-11 desktop-shell:min-h-[30px] px-3 desktop-shell:px-2 rounded-lg desktop-shell:rounded-md bg-amber-500/15 border border-amber-500/35 type-meta font-semibold inline-flex items-center text-amber-200 cursor-pointer whitespace-nowrap"
            >
              {summary.expiringSoonCount} Expiring ≤6m
            </ToggleButton>
          )}
        </div>
      )}
    </div>
  );
};
