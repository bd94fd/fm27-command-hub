import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PlayerRecord } from '../../types/fm27';
import {
  EnrichedSquadRow,
  SQUAD_COLUMNS,
  SquadColumnId,
  SquadSortKey,
  SquadViewPreset,
} from '../../utils/squadViewHelpers';
import { renderColumnValue } from './squadBadges';
import { CompareTrayToggle } from '../CompareTrayToggle';
import { shouldActivateRowFromKey } from '../../utils/keyboardRowActivation';

interface SquadDataTableProps {
  activePreset: SquadViewPreset;
  activeColumns: SquadColumnId[];
  sortBy: SquadSortKey;
  sortDir: 'asc' | 'desc';
  handleHeaderSortClick: (nextKey: SquadSortKey) => void;
  visibleRows: EnrichedSquadRow[];
  onSelectPlayer?: (player: PlayerRecord) => void;
}

export const SquadDataTable: React.FC<SquadDataTableProps> = ({
  activePreset,
  activeColumns,
  sortBy,
  sortDir,
  handleHeaderSortClick,
  visibleRows,
  onSelectPlayer,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollState, setScrollState] = useState({
    canScrollLeft: false,
    canScrollRight: false,
  });

  const updateScrollCue = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const canScrollLeft = el.scrollLeft > 4;
    const canScrollRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setScrollState((prev) =>
      prev.canScrollLeft === canScrollLeft && prev.canScrollRight === canScrollRight
        ? prev
        : { canScrollLeft, canScrollRight }
    );
  }, []);

  useEffect(() => {
    updateScrollCue();
    const el = scrollContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => updateScrollCue());
    observer.observe(el);
    return () => observer.disconnect();
  }, [updateScrollCue, activeColumns.length, visibleRows.length]);

  const stickyShadowCls = scrollState.canScrollLeft
    ? 'shadow-[6px_0_12px_-4px_rgba(2,6,23,0.65)]'
    : '';

  const scrollHintLabel =
    scrollState.canScrollLeft && scrollState.canScrollRight
      ? '← Pinned Player · Swipe →'
      : scrollState.canScrollRight
        ? 'Pinned Player · Swipe →'
        : scrollState.canScrollLeft
          ? '← Swipe back'
          : 'All columns visible';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-2xs font-mono text-slate-400 px-0.5">
        <span className="truncate">
          {activePreset.label} ({activeColumns.length} cols)
        </span>
        {(scrollState.canScrollLeft || scrollState.canScrollRight) && (
          <span
            data-testid="squad-table-scroll-cue"
            className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-950/40 px-2 py-0.5 text-2xs font-semibold text-emerald-300"
          >
            {scrollHintLabel}
          </span>
        )}
      </div>

      <div className="relative rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* Right-edge fade cue whenever more columns exist off-screen */}
        {scrollState.canScrollRight && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 right-0 bottom-0 w-5 z-30 bg-gradient-to-l from-white via-white/75 dark:from-slate-950 dark:via-slate-950/75 to-transparent"
          />
        )}

        <div
          ref={scrollContainerRef}
          onScroll={updateScrollCue}
          className="overflow-x-auto"
        >
          <table className="w-full text-left border-collapse">
            <caption className="sr-only">
              Squad list. Press Enter on a player row to open the profile.
            </caption>
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-micro font-semibold text-slate-500 dark:text-slate-400">
                <th
                  aria-sort={
                    sortBy === 'name'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className={`sticky left-0 z-20 bg-slate-50 dark:bg-slate-950 py-2.5 pl-2.5 pr-2 sm:pl-3 sm:pr-3 border-r border-slate-200 dark:border-slate-800 min-w-[136px] max-w-[158px] sm:min-w-[170px] sm:max-w-[240px] transition-shadow ${stickyShadowCls}`}
                >
                  <button
                    type="button"
                    onClick={() => handleHeaderSortClick('name')}
                    className="target-min inline-flex items-center gap-1 min-h-8 lg:min-h-8 px-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    <span>Player</span>
                    {sortBy === 'name' && (
                      <span aria-hidden="true" className="text-emerald-400">
                        {sortDir === 'asc' ? '↑' : '↓'}
                      </span>
                    )}
                  </button>
                </th>
                {activeColumns.map((colId) => {
                  const meta = SQUAD_COLUMNS[colId];
                  const isSorted = meta.sortKey && sortBy === meta.sortKey;
                  return (
                    <th
                      key={colId}
                      title={meta.label}
                      aria-sort={
                        meta.sortKey
                          ? isSorted
                            ? sortDir === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                          : undefined
                      }
                      className={`py-2.5 px-3 last:pr-5 whitespace-nowrap ${
                        meta.align === 'right' ? 'text-right' : 'text-left'
                      }`}
                    >
                      {meta.sortKey ? (
                        <button
                          type="button"
                          onClick={() => handleHeaderSortClick(meta.sortKey!)}
                          className={`target-min inline-flex items-center gap-1 min-h-8 lg:min-h-8 px-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ${
                            meta.align === 'right' ? 'justify-end' : ''
                          }`}
                        >
                          <span>{meta.shortLabel}</span>
                          {isSorted && (
                            <span aria-hidden="true" className="text-emerald-400">
                              {sortDir === 'asc' ? '↑' : '↓'}
                            </span>
                          )}
                        </button>
                      ) : (
                        <span>{meta.shortLabel}</span>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {visibleRows.map((row) => {
                const p = row.player;
                const showRolesSubline = !activeColumns.includes('roles');
                return (
                  <tr
                    key={p.id}
                    onClick={() => onSelectPlayer?.(p)}
                    onKeyDown={(e) => {
                      if (!shouldActivateRowFromKey(e)) return;
                      e.preventDefault();
                      onSelectPlayer?.(p);
                    }}
                    tabIndex={onSelectPlayer ? 0 : undefined}
                    aria-haspopup={onSelectPlayer ? 'dialog' : undefined}
                    className={`group hover:bg-slate-50 dark:hover:bg-slate-800/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-emerald-400 transition ${
                      onSelectPlayer ? 'cursor-pointer' : ''
                    }`}
                  >
                    <td
                      className={`sticky left-0 z-10 bg-white dark:bg-slate-900 group-hover:bg-slate-50 dark:group-hover:bg-slate-800 py-2.5 pl-2.5 pr-2 sm:pl-3 sm:pr-3 border-r border-slate-200 dark:border-slate-800 min-w-[136px] max-w-[158px] sm:min-w-[170px] sm:max-w-[240px] transition-shadow ${stickyShadowCls}`}
                    >
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {row.shirtNumber !== null && (
                          <span className="font-mono text-2xs text-slate-400">
                            #{row.shirtNumber}
                          </span>
                        )}
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {p.name}
                        </span>
                        {row.isBanned && (
                          <span
                            title={row.activeBanTooltip || 'Suspended'}
                            className="rounded-md bg-rose-500/20 border border-rose-500/50 px-1 py-0.2 type-meta font-bold uppercase text-rose-300"
                          >
                            BAN {row.activeBanMatches}m
                          </span>
                        )}
                        {!row.isBanned && row.hasOtherCompBan && (
                          <span
                            title={row.activeBanTooltip || 'Other-competition ban only — eligible next match'}
                            className="rounded-md bg-amber-500/15 border border-amber-500/45 px-1 py-0.2 type-meta font-bold uppercase text-amber-300"
                          >
                            CUP BAN {row.activeBanMatches}m
                          </span>
                        )}
                        {row.isInjured && (
                          <span className="rounded-md bg-amber-500/20 border border-amber-500/50 px-1 py-0.2 type-meta font-bold uppercase text-amber-300">
                            INJ
                          </span>
                        )}
                        {p.onLoan && (
                          <span className="rounded-md bg-indigo-500/20 border border-indigo-500/45 px-1 py-0.2 type-meta font-bold uppercase text-indigo-300">
                            LOAN
                          </span>
                        )}
                        {p.onTrial && (
                          <span className="rounded-md bg-cyan-500/20 border border-cyan-500/45 px-1 py-0.2 type-meta font-bold uppercase text-cyan-300">
                            TRIAL
                          </span>
                        )}
                        <CompareTrayToggle player={p} iconOnly className="ml-auto" />
                      </div>
                      {showRolesSubline && (p.ipRole || p.oopRole) && (
                        <div className="text-micro leading-snug text-slate-500 dark:text-slate-400 truncate mt-0.5 pb-0.5">
                          {p.ipRole}
                          {p.oopRole ? ` / ${p.oopRole}` : ''}
                        </div>
                      )}
                      {row.cleanNote && (
                        <div className="text-2xs leading-snug text-slate-400 truncate">
                          {row.cleanNote}
                        </div>
                      )}
                    </td>
                    {activeColumns.map((colId) => {
                      const meta = SQUAD_COLUMNS[colId];
                      return (
                        <td
                          key={colId}
                          className={`py-2.5 px-3 last:pr-5 whitespace-nowrap ${
                            meta.align === 'right' ? 'text-right' : 'text-left'
                          }`}
                        >
                          {renderColumnValue(row, colId)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
