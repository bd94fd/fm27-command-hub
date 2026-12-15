import React, { useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Columns3,
  Filter,
  LayoutList,
  Search,
  Table2,
  X,
} from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import {
  SQUAD_VIEW_PRESETS,
  SquadSortKey,
  SquadUnitFilter,
  SquadViewPresetId,
} from '../../utils/squadViewHelpers';
import {
  SQUAD_SORT_CATEGORIES,
  getDefaultSortKeyForCategory,
  getSortCategoryForKey,
  getSortOptionsForCategory,
  type SquadSortCategoryId,
} from '../../utils/squadSortCatalog';
import type { ListDisplayMode } from './squadTableConfig';
import { useAutoCenterActiveChip } from '../../hooks/useMobileSwipeNav';
import { useRovingTablist } from '../../hooks/useRovingTablist';

interface SquadListToolbarProps {
  youthReservesCount: number;
  firstTeamCount: number;
  players: PlayerRecord[];
  squadUnitFilter: SquadUnitFilter;
  setSquadUnitFilter: Dispatch<SetStateAction<SquadUnitFilter>>;
  activePresetId: SquadViewPresetId;
  setActivePresetId: Dispatch<SetStateAction<SquadViewPresetId>>;
  search: string;
  setSearch: Dispatch<SetStateAction<string>>;
  sortBy: SquadSortKey;
  sortDir: 'asc' | 'desc';
  setSortDir: Dispatch<SetStateAction<'asc' | 'desc'>>;
  handleSortSelect: (nextKey: SquadSortKey) => void;
  filtersOpen: boolean;
  setFiltersOpen: Dispatch<SetStateAction<boolean>>;
  columnsOpen: boolean;
  setColumnsOpen: Dispatch<SetStateAction<boolean>>;
  activeSecondaryFilterCount: number;
  hasCustomColumnsForPreset: boolean;
  displayMode: ListDisplayMode;
  setDisplayMode: Dispatch<SetStateAction<ListDisplayMode>>;
  setDisplayManuallySet: Dispatch<SetStateAction<boolean>>;
  presetTabIdPrefix?: string;
}

export const SquadListToolbar: React.FC<SquadListToolbarProps> = ({
  youthReservesCount,
  firstTeamCount,
  players,
  squadUnitFilter,
  setSquadUnitFilter,
  activePresetId,
  setActivePresetId,
  search,
  setSearch,
  sortBy,
  sortDir,
  setSortDir,
  handleSortSelect,
  filtersOpen,
  setFiltersOpen,
  columnsOpen,
  setColumnsOpen,
  activeSecondaryFilterCount,
  hasCustomColumnsForPreset,
  displayMode,
  setDisplayMode,
  setDisplayManuallySet,
  presetTabIdPrefix = 'squad-view-presets',
}) => {
  const presetStripRef = useRef<HTMLDivElement | null>(null);
  const sortCategoryStripRef = useRef<HTMLDivElement | null>(null);
  const activeSortCategory: SquadSortCategoryId = getSortCategoryForKey(sortBy);
  const categorySortOptions = getSortOptionsForCategory(activeSortCategory);

  useAutoCenterActiveChip(presetStripRef, activePresetId);
  useAutoCenterActiveChip(sortCategoryStripRef, activeSortCategory);

  const presetTablist = useRovingTablist({
    items: SQUAD_VIEW_PRESETS.map((preset) => preset.id),
    activeId: activePresetId,
    onChange: setActivePresetId,
    ariaLabel: 'Squad view presets',
    idPrefix: presetTabIdPrefix,
  });

  const handleSortCategoryClick = (categoryId: SquadSortCategoryId) => {
    if (categoryId === activeSortCategory) return;
    handleSortSelect(getDefaultSortKeyForCategory(categoryId));
  };

  return (
    <div className="space-y-1.5 sm:space-y-2">
      {/* Row 1: Full-width Search (never truncates to "Search play") + Filters + Cards/Table toggle */}
      <div className="flex items-center gap-1.5 sm:gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            aria-label="Search squad players"
            placeholder="Search player, pos, role…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full min-h-[40px] sm:min-h-[34px] pl-8 pr-9 sm:pr-7 py-1 text-base sm:text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearch('')}
              className="absolute right-0.5 sm:right-1.5 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] sm:min-w-[26px] sm:min-h-[26px] inline-flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          aria-label={
            activeSecondaryFilterCount > 0
              ? `Filters (${activeSecondaryFilterCount} active)`
              : 'Filters'
          }
          onClick={() => {
            setFiltersOpen((v) => !v);
            setColumnsOpen(false);
          }}
          aria-expanded={filtersOpen}
          className={`min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border transition cursor-pointer whitespace-nowrap shrink-0 ${
            filtersOpen || activeSecondaryFilterCount > 0
              ? 'bg-emerald-600/15 border-emerald-500/50 text-emerald-800 dark:text-emerald-300'
              : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
          }`}
        >
          <Filter aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">Filters</span>
          {activeSecondaryFilterCount > 0 && (
            <span className="rounded-md bg-emerald-500 px-1.5 text-2xs font-bold text-slate-950 tabular-nums">
              {activeSecondaryFilterCount}
            </span>
          )}
        </button>

        <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg shrink-0">
          <button
            type="button"
            aria-label="Compact card view"
            title="Compact card view"
            onClick={() => {
              setDisplayMode('cards');
              setDisplayManuallySet(true);
            }}
            className={`min-h-[36px] min-w-[36px] sm:min-h-[30px] sm:min-w-[30px] inline-flex items-center justify-center p-1 rounded-md transition cursor-pointer ${
              displayMode === 'cards'
                ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <LayoutList className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Table view"
            title="Table view (frozen player column)"
            onClick={() => {
              setDisplayMode('table');
              setDisplayManuallySet(true);
            }}
            className={`min-h-[36px] min-w-[36px] sm:min-h-[30px] sm:min-w-[30px] inline-flex items-center justify-center p-1 rounded-md transition cursor-pointer ${
              displayMode === 'table'
                ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Table2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Sort Category Chips (Core · Stats · Physical · Contracts · Attributes) — filters the metric picker below */}
      <div
        ref={sortCategoryStripRef}
        role="group"
        aria-label="Sort metric category"
        className="flex flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade sm:flex-wrap items-center gap-1"
      >
        {SQUAD_SORT_CATEGORIES.map((cat) => {
          const isActive = cat.id === activeSortCategory;
          return (
            <button
              key={cat.id}
              type="button"
              aria-pressed={isActive}
              data-active-chip={isActive ? 'true' : undefined}
              onClick={() => handleSortCategoryClick(cat.id)}
              className={`min-h-[36px] sm:min-h-[30px] px-2.5 py-1 text-xs sm:text-micro font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                isActive
                  ? 'bg-emerald-600/15 dark:bg-emerald-500/20 border-emerald-500/60 text-emerald-800 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      {/* Row 2: Squad Unit + Category-Filtered Metric Sort + Table Columns */}
      <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap sm:flex-nowrap">
        {youthReservesCount > 0 && firstTeamCount > 0 && (
          <>
            {/* Compact Unit select on < sm phones to keep controls slim */}
            <select
              aria-label="Filter squad unit"
              value={squadUnitFilter}
              onChange={(e) => setSquadUnitFilter(e.target.value as SquadUnitFilter)}
              className="sm:hidden min-h-[38px] max-w-[148px] px-2 py-1 text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg shrink-0"
            >
              <option value="FIRST_TEAM">1st Team ({firstTeamCount})</option>
              <option value="YOUTH_RESERVES">Youth ({youthReservesCount})</option>
              <option value="ALL">All ({players.length})</option>
            </select>

            {/* Full 3-pill Unit switcher on sm+ */}
            <div className="hidden sm:inline-flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg shrink-0">
              {(
                [
                  { id: 'FIRST_TEAM', label: `1st Team (${firstTeamCount})` },
                  { id: 'YOUTH_RESERVES', label: `Youth (${youthReservesCount})` },
                  { id: 'ALL', label: `All (${players.length})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSquadUnitFilter(opt.id)}
                  className={`min-h-[32px] px-2 py-1 text-micro font-semibold rounded-md transition whitespace-nowrap cursor-pointer ${
                    squadUnitFilter === opt.id
                      ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="inline-flex items-center flex-1 sm:flex-initial min-w-0">
          <select
            aria-label="Sort squad players"
            value={sortBy}
            onChange={(e) => handleSortSelect(e.target.value as SquadSortKey)}
            className="w-full sm:w-auto min-h-[38px] sm:min-h-[34px] min-w-0 px-2 py-1 text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-l-lg"
          >
            {categorySortOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-label={`Sort ${sortDir === 'asc' ? 'descending' : 'ascending'}`}
            title={sortDir === 'asc' ? 'Ascending (click to flip)' : 'Descending (click to flip)'}
            onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            className="min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] inline-flex items-center justify-center px-2 py-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-l-0 border-slate-300 dark:border-slate-700 rounded-r-lg hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer shrink-0"
          >
            {sortDir === 'asc' ? (
              <ArrowUp className="w-3.5 h-3.5" />
            ) : (
              <ArrowDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setColumnsOpen((v) => !v);
            setFiltersOpen(false);
          }}
          aria-expanded={columnsOpen}
          aria-label="Choose table columns"
          className={`${
            displayMode === 'cards' ? 'hidden sm:inline-flex' : 'inline-flex'
          } min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-0 items-center justify-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border transition cursor-pointer whitespace-nowrap shrink-0 ${
            columnsOpen || hasCustomColumnsForPreset
              ? 'bg-sky-500/15 border-sky-500/50 text-sky-700 dark:text-sky-300'
              : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
          }`}
        >
          <Columns3 className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">Columns</span>
          {hasCustomColumnsForPreset && (
            <span className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-sky-400" />
          )}
        </button>

        {/* View Preset Tabs (table-only on mobile, inline on lg+ desktop) */}
        <div
          ref={presetStripRef}
          {...presetTablist.getTablistProps()}
          className={`${
            displayMode === 'cards' ? 'hidden sm:flex' : 'flex'
          } w-full sm:w-auto flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade sm:flex-wrap items-center gap-1 sm:gap-1.5`}
        >
          {SQUAD_VIEW_PRESETS.map((preset, index) => {
            const isActive = preset.id === activePresetId;
            return (
              <button
                key={preset.id}
                {...presetTablist.getTabProps(preset.id, index)}
                data-active-chip={isActive ? 'true' : undefined}
                title={preset.description}
                className={`min-h-[36px] sm:min-h-[32px] px-2.5 py-1 text-xs sm:text-micro font-semibold rounded-lg border transition whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-emerald-600/15 dark:bg-emerald-600/20 border-emerald-500/60 text-emerald-800 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {preset.shortLabel}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
