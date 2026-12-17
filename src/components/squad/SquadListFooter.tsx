import React from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { EnrichedSquadRow } from '../../utils/squadViewHelpers';

interface SquadListFooterProps {
  filteredRows: EnrichedSquadRow[];
  visibleRows: EnrichedSquadRow[];
  setVisibleRowLimit: Dispatch<SetStateAction<number>>;
}

const SQUAD_FOOTER_STEP = 35;

export const SquadListFooter: React.FC<SquadListFooterProps> = ({
  filteredRows,
  visibleRows,
  setVisibleRowLimit,
}) => {
  const remaining = filteredRows.length - visibleRows.length;
  if (remaining <= 0) return null;
  const nextStep = Math.min(SQUAD_FOOTER_STEP, remaining);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
      <span className="text-micro text-slate-500 dark:text-slate-400">
        Showing {visibleRows.length} of {filteredRows.length} players
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setVisibleRowLimit((prev) => prev + nextStep)}
          className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer transition"
        >
          Show {nextStep} More
        </button>
        {remaining > SQUAD_FOOTER_STEP && (
          <button
            type="button"
            onClick={() => setVisibleRowLimit(filteredRows.length)}
            className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/25 cursor-pointer transition"
          >
            Show All ({filteredRows.length})
          </button>
        )}
      </div>
    </div>
  );
};
