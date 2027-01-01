/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

export interface ListWindowFooterProps {
  visibleCount: number;
  totalCount: number;
  pageSize: number;
  itemLabel: string;
  onShowMore: () => void;
  onShowAll: () => void;
  testId?: string;
  className?: string;
}

export const ListWindowFooter: React.FC<ListWindowFooterProps> = ({
  visibleCount,
  totalCount,
  pageSize,
  itemLabel,
  onShowMore,
  onShowAll,
  testId,
  className = 'border-t border-slate-800 px-3 py-2 surface-recessed',
}) => {
  const remaining = totalCount - visibleCount;
  if (remaining <= 0) return null;
  const nextStep = Math.min(pageSize, remaining);

  return (
    <div
      data-testid={testId}
      className={`flex flex-wrap items-center justify-between gap-2 ${className}`.trim()}
    >
      <span className="type-meta font-mono tabular-nums text-slate-400">
        Showing {visibleCount} of {totalCount} {itemLabel}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onShowMore}
          className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          Show {nextStep} more
        </button>
        {remaining > pageSize && (
          <button
            type="button"
            onClick={onShowAll}
            className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            Show all ({totalCount})
          </button>
        )}
      </div>
    </div>
  );
};
