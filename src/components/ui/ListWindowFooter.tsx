/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared progressive leading-window pagination hook and footer controls.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { nextWindowLimit, takeLeadingWindow } from '../../utils/listWindow';

export function useListWindow<T>(items: readonly T[], pageSize: number, resetKey: string) {
  const [limit, setLimit] = useState(pageSize);

  useEffect(() => {
    setLimit(pageSize);
  }, [pageSize, resetKey]);

  const visibleItems = useMemo(() => takeLeadingWindow(items, limit), [items, limit]);
  return { visibleItems, setLimit };
}

export interface ListWindowFooterProps {
  visibleCount: number;
  totalCount: number;
  pageSize: number;
  itemLabel: string;
  testId?: string;
  titleCase?: boolean;
  onLimitChange: React.Dispatch<React.SetStateAction<number>>;
}

const BTN_BASE =
  'min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border px-3 py-1 text-xs font-semibold cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500';

export const ListWindowFooter: React.FC<ListWindowFooterProps> = ({
  visibleCount,
  totalCount,
  pageSize,
  itemLabel,
  testId,
  titleCase = false,
  onLimitChange,
}) => {
  if (totalCount <= visibleCount) return null;
  const remaining = totalCount - visibleCount;
  const nextStep = Math.min(pageSize, remaining);
  return (
    <div
      data-testid={testId}
      className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-3 py-2 surface-recessed"
    >
      <span className="type-meta text-slate-400">
        Showing {visibleCount} of {totalCount} {itemLabel}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onLimitChange((prev) => nextWindowLimit(prev, pageSize, totalCount))}
          className={`${BTN_BASE} border-slate-700 bg-slate-800/70 text-slate-200 hover:bg-slate-800`}
        >
          Show {nextStep} {titleCase ? 'More' : 'more'}
        </button>
        {remaining > pageSize && (
          <button
            type="button"
            onClick={() => onLimitChange(totalCount)}
            className={`${BTN_BASE} border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25`}
          >
            Show {titleCase ? 'All' : 'all'} ({totalCount})
          </button>
        )}
      </div>
    </div>
  );
};
