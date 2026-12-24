import React, { useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Columns3,
  Download,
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
  buildDynamicSquadUnitOptions,
} from '../../utils/squadViewHelpers';
import { SQUAD_SORT_CATEGORIES, getSortOptionsForCategory } from '../../utils/squadSortCatalog';
import type { ListDisplayMode } from './squadTableConfig';
import { useAutoCenterActiveChip } from '../../hooks/useMobileSwipeNav';
import { ToggleButton } from '../ToggleButton';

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
  onExportCsv?: () => void;
  filteredCount?: number;
  activeColumnCount?: number;
  summarySlot?: React.ReactNode;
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
  onExportCsv,
  filteredCount = 0,
  activeColumnCount,
  summarySlot,
}) => {
  const presetStripRef = useRef<HTMLDivElement | null>(null);

  useAutoCenterActiveChip(presetStripRef, activePresetId);

  const rawDynamicOptions = buildDynamicSquadUnitOptions(players);
  const hasDistinctDynamicUnits = rawDynamicOptions.length > 2;
  const showUnitSwitcher =
    hasDistinctDynamicUnits || (youthReservesCount > 0 && firstTeamCount > 0);
  const unitOptions: ReadonlyArray<{
    id: SquadUnitFilter;
    label: string;
    tone?: 'default' | 'amber';
  }> = showUnitSwitcher
    ? hasDistinctDynamicUnits
      ? rawDynamicOptions
      : [
          { id: 'FIRST_TEAM', label: `First Team (${firstTeamCount})`, tone: 'default' },
          { id: 'YOUTH_RESERVES', label: `Youth (${youthReservesCount})`, tone: 'default' },
          {
            id: 'ALL',
            label: `All (${firstTeamCount + youthReservesCount})`,
            tone: 'default',
          },
        ]
    : [];
  const useDedicatedUnitRail = unitOptions.length > 3;

  const renderDesktopUnitChips = (className: string) => (
    <div role="group" aria-label="Squad unit filter" className={className}>
      {unitOptions.map((opt) => {
        const isSelected = squadUnitFilter === opt.id;
        const toneClasses = isSelected
          ? 'bg-emerald-600/15 dark:bg-emerald-600/20 border-emerald-500/60 text-emerald-800 dark:text-emerald-300'
          : opt.tone === 'amber'
            ? 'bg-amber-500/10 border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20'
            : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white';
        return (
          <ToggleButton
            key={opt.id}
            pressed={isSelected}
            onClick={() => setSquadUnitFilter(opt.id)}
            className={`min-h-[36px] desktop-shell:min-h-[30px] px-3 py-1 type-meta font-semibold rounded-full border transition whitespace-nowrap cursor-pointer tabular-nums ${toneClasses}`}
          >
            {opt.label}
          </ToggleButton>
        );
      })}
    </div>
  );

  return (
    <div className="space-y-2">
      {/* Row 1 (mobile: 2 dedicated rows via sm:contents; sm+: wrapping desktop toolbar) */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
        {/* Mobile Row 1: full-width Search + segmented Cards/Table toggle */}
        <div className="flex flex-wrap items-center gap-2 min-w-0 sm:contents">
          <div className="relative flex-1 min-w-[min(100%,10rem)] sm:min-w-[200px] lg:max-w-[240px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Search squad players"
              placeholder="Search player, pos, role…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full min-h-11 desktop-shell:min-h-[34px] pl-8 pr-10 desktop-shell:pr-7 py-1 text-base sm:text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch('')}
                className="absolute right-0.5 desktop-shell:right-1.5 top-1/2 -translate-y-1/2 min-w-11 min-h-11 desktop-shell:min-w-[26px] desktop-shell:min-h-[26px] inline-flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg shrink-0 sm:order-last lg:ml-auto">
            <ToggleButton
              pressed={displayMode === 'cards'}
              aria-label="Compact card view"
              title="Compact card view"
              onClick={() => {
                setDisplayMode('cards');
                setDisplayManuallySet(true);
              }}
              className={`min-h-11 min-w-11 desktop-shell:min-h-[30px] desktop-shell:min-w-[30px] inline-flex items-center justify-center p-1 rounded-md transition cursor-pointer ${
                displayMode === 'cards'
                  ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                  : 'border border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <LayoutList className="w-3.5 h-3.5" aria-hidden="true" />
            </ToggleButton>
            <ToggleButton
              pressed={displayMode === 'table'}
              aria-label="Table view"
              title="Table view (frozen player column)"
              onClick={() => {
                setDisplayMode('table');
                setDisplayManuallySet(true);
              }}
              className={`min-h-11 min-w-11 desktop-shell:min-h-[30px] desktop-shell:min-w-[30px] inline-flex items-center justify-center p-1 rounded-md transition cursor-pointer ${
                displayMode === 'table'
                  ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                  : 'border border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
            </ToggleButton>
          </div>
        </div>

        {/* Mobile Row 2: Grouped Sort + Direction + Filters + optional Unit + Table Columns + Export */}
        <div className="flex flex-wrap items-center gap-1.5 min-w-0 sm:contents">
          {showUnitSwitcher && (
            <>
              {/* Compact Unit select on compact-shell */}
              <select
                aria-label="Filter squad unit"
                value={squadUnitFilter}
                onChange={(e) => setSquadUnitFilter(e.target.value as SquadUnitFilter)}
                className="desktop-shell:hidden min-h-11 max-w-[168px] px-2.5 py-1 text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg shrink-0"
              >
                {unitOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>

              {/* Inline desktop unit chip strip for standard saves (<= 3 pills) */}
              {!useDedicatedUnitRail &&
                renderDesktopUnitChips(
                  'hidden desktop-shell:inline-flex items-center gap-0.5 flex-wrap shrink-0',
                )}
            </>
          )}

          {/* Grouped Metric Sort Select */}
          <div className="inline-flex items-center flex-1 sm:flex-initial shrink-0 min-w-[min(100%,12.75rem)] max-w-full sm:min-w-[200px]">
            <select
              aria-label="Sort squad players"
              value={sortBy}
              onChange={(e) => handleSortSelect(e.target.value as SquadSortKey)}
              className="w-full min-w-0 flex-1 sm:w-auto sm:min-w-[168px] sm:flex-initial min-h-11 desktop-shell:min-h-[34px] px-2.5 py-1 text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-l-lg"
            >
              {SQUAD_SORT_CATEGORIES.map((cat) => (
                <optgroup key={cat.id} label={cat.label}>
                  {getSortOptionsForCategory(cat.id).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <button
              type="button"
              aria-label={`Sort ${sortDir === 'asc' ? 'descending' : 'ascending'}`}
              title={sortDir === 'asc' ? 'Ascending (click to flip)' : 'Descending (click to flip)'}
              onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              className="min-h-11 min-w-11 desktop-shell:min-h-[34px] desktop-shell:min-w-[34px] inline-flex items-center justify-center px-2 py-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-l-0 border-slate-300 dark:border-slate-700 rounded-r-lg hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer shrink-0"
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
            className={`min-h-11 min-w-11 desktop-shell:min-h-[34px] desktop-shell:min-w-0 inline-flex items-center justify-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border transition cursor-pointer whitespace-nowrap shrink-0 ${
              filtersOpen || activeSecondaryFilterCount > 0
                ? 'bg-emerald-600/15 border-emerald-500/50 text-emerald-800 dark:text-emerald-300'
                : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Filter aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Filters</span>
            {activeSecondaryFilterCount > 0 && (
              <span className="rounded-md bg-emerald-500 px-1.5 type-meta font-bold text-slate-950 tabular-nums">
                {activeSecondaryFilterCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setColumnsOpen((v) => !v);
              setFiltersOpen(false);
            }}
            aria-expanded={columnsOpen}
            aria-label={
              hasCustomColumnsForPreset
                ? 'Choose table columns (custom columns active)'
                : 'Choose table columns'
            }
            className={`${
              displayMode === 'cards' ? 'hidden sm:inline-flex' : 'inline-flex'
            } min-h-11 min-w-11 desktop-shell:min-h-[34px] desktop-shell:min-w-0 items-center justify-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border transition cursor-pointer whitespace-nowrap shrink-0 ${
              columnsOpen || hasCustomColumnsForPreset
                ? 'bg-sky-500/15 border-sky-500/50 text-sky-700 dark:text-sky-300'
                : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Columns3 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Columns</span>
            {hasCustomColumnsForPreset && (
              <>
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-sky-400"
                />
                <span className="rounded-md bg-sky-500/20 px-1.5 type-meta font-semibold text-sky-700 dark:text-sky-300">
                  Custom
                </span>
              </>
            )}
          </button>

          {onExportCsv && (
            <button
              type="button"
              onClick={onExportCsv}
              disabled={filteredCount === 0}
              aria-label={`Export CSV (${filteredCount} filtered squad rows)`}
              className="min-h-11 min-w-11 desktop-shell:min-h-[34px] desktop-shell:min-w-0 inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-700 dark:text-slate-200 transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Export CSV</span>
            </button>
          )}
        </div>
      </div>

      {/* Dedicated desktop unit chip rail for multi-unit saves (> 3 pills) */}
      {showUnitSwitcher &&
        useDedicatedUnitRail &&
        renderDesktopUnitChips('hidden desktop-shell:flex items-center gap-1.5 flex-wrap')}

      {/* Row 2: Consolidated secondary bar (Preset pill group + inline sm+ summary stats/chips) */}
      <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-3 sm:gap-y-1.5">
        <div
          ref={presetStripRef}
          role="group"
          aria-label="Squad view presets"
          className={`${
            displayMode === 'cards' ? 'hidden sm:flex' : 'flex'
          } w-full sm:w-auto flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade sm:flex-wrap items-center gap-1 sm:gap-1.5`}
        >
          {SQUAD_VIEW_PRESETS.map((preset) => {
            const isActive = preset.id === activePresetId;
            return (
              <ToggleButton
                key={preset.id}
                pressed={isActive}
                data-active-chip={isActive ? 'true' : undefined}
                title={preset.description}
                onClick={() => setActivePresetId(preset.id)}
                className={`min-h-11 desktop-shell:min-h-[30px] px-2.5 py-1 type-meta font-semibold rounded-lg border transition whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-emerald-600/15 dark:bg-emerald-600/20 border-emerald-500/60 text-emerald-800 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {preset.shortLabel}
                {isActive && typeof activeColumnCount === 'number' && displayMode === 'table' && (
                  <span className="hidden sm:inline ml-1 font-mono text-slate-500 dark:text-slate-400">
                    ({activeColumnCount})
                  </span>
                )}
              </ToggleButton>
            );
          })}
        </div>

        {summarySlot && <div className="min-w-0 sm:ml-auto">{summarySlot}</div>}
      </div>
    </div>
  );
};
