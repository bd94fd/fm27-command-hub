import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PlayerRecord } from '../../types/fm27';
import {
  EnrichedSquadRow,
  SQUAD_COLUMNS,
  SquadColumnId,
  SquadSortKey,
  SquadViewPreset,
} from '../../utils/squadViewHelpers';
import { renderColumnValue } from './squadBadges';
import { useCurrency } from '../../context/CurrencyContext';
import { CompareTrayToggle } from '../CompareTrayToggle';
import { DataTable, type DataTableColumn } from '../DataTable';
import { StatusPillOverflow } from '../StatusPillOverflow';
import {
  getAvailabilityTone,
  STATUS_PILL_CAPS,
  STATUS_PRIORITY,
  type PrioritizedStatusPill,
} from '../../design/statusTokens';
import { shouldActivateRowFromKey } from '../../utils/keyboardRowActivation';

interface SquadDataTableProps {
  activePreset: SquadViewPreset;
  activeColumns: SquadColumnId[];
  sortBy: SquadSortKey;
  sortDir: 'asc' | 'desc';
  handleHeaderSortClick: (nextKey: SquadSortKey) => void;
  visibleRows: EnrichedSquadRow[];
  onSelectPlayer?: (player: PlayerRecord) => void;
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?: (id: string) => void;
  onToggleSelectAll?: (ids: readonly string[]) => void;
  allSelected?: boolean;
  someSelected?: boolean;
}

const SquadDataTableInner: React.FC<SquadDataTableProps> = ({
  activePreset,
  activeColumns,
  sortBy,
  sortDir,
  handleHeaderSortClick,
  visibleRows,
  onSelectPlayer,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  allSelected = false,
  someSelected = false,
}) => {
  const { currencySymbol } = useCurrency();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const [scrollState, setScrollState] = useState({
    canScrollLeft: false,
    canScrollRight: false,
  });

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected && !allSelected;
    }
  }, [someSelected, allSelected]);

  const visibleRowIds = useMemo(() => visibleRows.map((row) => row.player.id), [visibleRows]);

  const updateScrollCue = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const canScrollLeft = el.scrollLeft > 4;
    const canScrollRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setScrollState((prev) =>
      prev.canScrollLeft === canScrollLeft && prev.canScrollRight === canScrollRight
        ? prev
        : { canScrollLeft, canScrollRight },
    );
  }, []);

  useEffect(() => {
    updateScrollCue();
    const el = scrollContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let frameId: number | null = null;
    const scheduleUpdate = () => {
      if (frameId !== null) return;
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        frameId = window.requestAnimationFrame(() => {
          frameId = null;
          updateScrollCue();
        });
        return;
      }
      updateScrollCue();
    };
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(el);
    return () => {
      if (
        frameId !== null &&
        typeof window !== 'undefined' &&
        typeof window.cancelAnimationFrame === 'function'
      ) {
        window.cancelAnimationFrame(frameId);
        frameId = null;
      }
      observer.disconnect();
    };
  }, [updateScrollCue, activeColumns.length, visibleRows.length]);

  const scrollHintLabel =
    scrollState.canScrollLeft && scrollState.canScrollRight
      ? '← Pinned Player · Swipe →'
      : scrollState.canScrollRight
        ? 'Pinned Player · Swipe →'
        : scrollState.canScrollLeft
          ? '← Swipe back'
          : 'All columns visible';

  const showRolesSubline = !activeColumns.includes('roles');

  const columns = useMemo<DataTableColumn<EnrichedSquadRow>[]>(() => {
    const hasSelection = Boolean(onToggleSelect);
    const playerColumn: DataTableColumn<EnrichedSquadRow> = {
      id: 'player',
      align: 'left',
      rowHeader: true,
      stickyLeft: true,
      stickyLeftClassName: hasSelection ? 'left-11' : 'left-0',
      ariaSort: sortBy === 'name' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none',
      headerClassName:
        'squad-sticky-player-cell pl-3 pr-2 sm:pl-3 sm:pr-3 border-r border-slate-800 min-w-[136px] max-w-[158px] sm:min-w-[170px] sm:max-w-[240px] transition-shadow',
      header: (
        <button
          type="button"
          onClick={() => handleHeaderSortClick('name')}
          className="target-min inline-flex items-center gap-1 desktop-shell:min-h-8 px-1 hover:text-white cursor-pointer"
        >
          <span>Player</span>
          {sortBy === 'name' && (
            <span aria-hidden="true" className="text-emerald-400">
              {sortDir === 'asc' ? '↑' : '↓'}
            </span>
          )}
        </button>
      ),
      cellClassName:
        'squad-sticky-player-cell bg-slate-900 group-hover:bg-slate-800 pl-3 pr-2 sm:pl-3 sm:pr-3 border-r border-slate-800 min-w-[136px] max-w-[158px] sm:min-w-[170px] sm:max-w-[240px] transition-shadow',
      render: (row) => {
        const p = row.player;
        const roleSubline = [p.ipRole, p.oopRole].filter(Boolean).join(' / ');
        const availabilityPills: PrioritizedStatusPill[] = [];
        if (row.isBanned) {
          availabilityPills.push({
            id: `${p.id}-ban`,
            label: `BAN ${row.activeBanMatches}m`,
            ariaLabel: `Suspended for ${row.activeBanMatches} matches`,
            title: row.activeBanTooltip || 'Suspended',
            tone: getAvailabilityTone('banned'),
            priority: STATUS_PRIORITY.availabilityCritical,
          });
        } else if (row.hasOtherCompBan) {
          const cupBanLabel =
            row.activeBanTooltip || 'Other-competition ban only — eligible next match';
          availabilityPills.push({
            id: `${p.id}-cup-ban`,
            label: `CUP BAN ${row.activeBanMatches}m`,
            ariaLabel: cupBanLabel,
            title: cupBanLabel,
            tone: getAvailabilityTone('cup-ban'),
            priority: STATUS_PRIORITY.availabilityWarning,
          });
        }
        if (row.isInjured) {
          availabilityPills.push({
            id: `${p.id}-inj`,
            label: 'INJ',
            ariaLabel: 'Currently injured',
            title: 'Currently injured',
            tone: getAvailabilityTone('injured'),
            priority: STATUS_PRIORITY.availabilityCritical + 1,
          });
        }
        if (p.onLoan) {
          availabilityPills.push({
            id: `${p.id}-loan`,
            label: 'LOAN',
            ariaLabel: 'On loan',
            title: 'On loan',
            tone: getAvailabilityTone('loan'),
            priority: STATUS_PRIORITY.availabilityInfo,
          });
        }
        if (p.onTrial) {
          availabilityPills.push({
            id: `${p.id}-trial`,
            label: 'TRIAL',
            ariaLabel: 'On trial',
            title: 'On trial',
            tone: getAvailabilityTone('trial'),
            priority: STATUS_PRIORITY.availabilityInfo + 1,
          });
        }
        return (
          <>
            <div className="flex items-center gap-1.5 flex-wrap">
              {row.shirtNumber !== null && (
                <span className="font-mono type-meta text-slate-400">#{row.shirtNumber}</span>
              )}
              <span title={p.name} className="font-semibold text-slate-100 truncate">
                {p.name}
              </span>
              {availabilityPills.length > 0 && (
                <StatusPillOverflow
                  pills={availabilityPills}
                  maxVisible={STATUS_PILL_CAPS.card}
                  size="xs"
                  popoverAriaLabel={`${p.name} availability status`}
                />
              )}
              <CompareTrayToggle player={p} iconOnly className="ml-auto" />
            </div>
            {showRolesSubline && roleSubline && (
              <div
                title={roleSubline}
                className="type-meta leading-snug text-slate-400 truncate mt-0.5 pb-0.5"
              >
                {roleSubline}
              </div>
            )}
            {row.cleanNote && (
              <div title={row.cleanNote} className="type-meta leading-snug text-slate-400 truncate">
                {row.cleanNote}
              </div>
            )}
          </>
        );
      },
    };

    const dynamicColumns: DataTableColumn<EnrichedSquadRow>[] = activeColumns.map((colId) => {
      const meta = SQUAD_COLUMNS[colId];
      const isSorted = Boolean(meta.sortKey && sortBy === meta.sortKey);
      return {
        id: colId,
        align: meta.align === 'right' ? 'right' : 'left',
        numeric: meta.align === 'right',
        headerTitle: meta.label,
        ariaSort: meta.sortKey
          ? isSorted
            ? sortDir === 'asc'
              ? 'ascending'
              : 'descending'
            : 'none'
          : undefined,
        headerClassName: 'last:pr-5',
        header: meta.sortKey ? (
          <button
            type="button"
            onClick={() => handleHeaderSortClick(meta.sortKey!)}
            className={`target-min inline-flex items-center gap-1 desktop-shell:min-h-8 px-1 hover:text-white cursor-pointer ${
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
        ),
        cellClassName: 'last:pr-5 whitespace-nowrap',
        render: (row) => renderColumnValue(row, colId, currencySymbol),
      };
    });

    const selectColumn: DataTableColumn<EnrichedSquadRow> | null = onToggleSelect
      ? {
          id: 'select',
          align: 'left',
          stickyLeft: true,
          stickyLeftClassName: 'left-0',
          headerClassName: 'w-11 min-w-[44px] max-w-[44px] !px-0 !py-0 text-center',
          header: (
            <label
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] cursor-pointer"
            >
              <input
                ref={selectAllRef}
                type="checkbox"
                checked={allSelected}
                onChange={() => onToggleSelectAll?.(visibleRowIds)}
                aria-label="Select all visible squad players"
                className="h-4 w-4 rounded-md border-slate-600 bg-slate-900 text-emerald-500 focus:ring-2 focus:ring-emerald-500 cursor-pointer"
              />
            </label>
          ),
          cellClassName:
            'w-11 min-w-[44px] max-w-[44px] !px-0 !py-0 text-center bg-slate-900 group-hover:bg-slate-800',
          render: (row) => {
            const checked = Boolean(selectedIds?.has(row.player.id));
            return (
              <label
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggleSelect(row.player.id)}
                  aria-label={`Select ${row.player.name}`}
                  className="h-4 w-4 rounded-md border-slate-600 bg-slate-900 text-emerald-500 focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                />
              </label>
            );
          },
        }
      : null;

    return selectColumn
      ? [selectColumn, playerColumn, ...dynamicColumns]
      : [playerColumn, ...dynamicColumns];
  }, [
    activeColumns,
    allSelected,
    currencySymbol,
    handleHeaderSortClick,
    onToggleSelect,
    onToggleSelectAll,
    selectedIds,
    showRolesSubline,
    sortBy,
    sortDir,
    visibleRowIds,
  ]);

  const dataTableElement = useMemo(
    () => (
      <DataTable
        bare
        label="Squad list"
        caption="Squad list. Press Enter on a player row to open the profile."
        columns={columns}
        rows={visibleRows}
        getRowKey={(row) => row.player.id}
        scrollContainerRef={scrollContainerRef}
        onScroll={updateScrollCue}
        containerClassName="overflow-x-auto overflow-y-auto max-h-[75vh]"
        tableClassName="w-full text-left border-collapse"
        theadClassName="sticky top-0 z-20 border-b border-slate-800 bg-slate-900/95 backdrop-blur-xs type-label text-slate-400"
        tbodyClassName="divide-y divide-slate-800 text-xs"
        rowTabIndex={onSelectPlayer ? 0 : undefined}
        rowAriaHasPopup={onSelectPlayer ? 'dialog' : undefined}
        onRowClick={onSelectPlayer ? (row) => onSelectPlayer(row.player) : undefined}
        onRowKeyDown={
          onSelectPlayer
            ? (e, row) => {
                if (!shouldActivateRowFromKey(e)) return;
                e.preventDefault();
                onSelectPlayer(row.player);
              }
            : undefined
        }
        rowClassName={`group hover:bg-slate-800/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-emerald-400 transition ${
          onSelectPlayer ? 'cursor-pointer' : ''
        }`}
      />
    ),
    [columns, visibleRows, onSelectPlayer, updateScrollCue],
  );

  return (
    <div className="space-y-1.5">
      {(scrollState.canScrollLeft || scrollState.canScrollRight) && (
        <div className="flex items-center justify-between gap-2 type-meta font-mono text-slate-400 px-0.5">
          <span className="truncate sm:hidden">
            {activePreset.label} ({activeColumns.length} cols)
          </span>
          <span
            data-testid="squad-table-scroll-cue"
            className="sm:ml-auto shrink-0 rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 type-meta font-semibold text-slate-300"
          >
            {scrollHintLabel}
          </span>
        </div>
      )}

      <div
        data-scrolled-left={scrollState.canScrollLeft ? 'true' : undefined}
        className="relative rounded-lg border border-slate-800 overflow-hidden"
      >
        {/* Right-edge fade cue whenever more columns exist off-screen */}
        {scrollState.canScrollRight && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 right-0 bottom-0 w-5 z-30 bg-linear-to-l from-slate-950 via-slate-950/75 to-transparent"
          />
        )}

        {dataTableElement}
      </div>
    </div>
  );
};

export const SquadDataTable = React.memo(SquadDataTableInner);
