/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Compact, reusable Search + Sort + Filter Chip toolbar shared across Staff Directory,
 * Transfers Squad Advice, Transfers Contract Expiry Centre, and Transfers Shortlist.
 * Keeps mobile controls to 2 slim rows without horizontal page overflow or truncated inputs.
 */

import React from 'react';
import { ArrowDown, ArrowUp, Search, X } from 'lucide-react';
import type { SortDirection, SortOption } from '../utils/listSortHelpers';

export interface ToolbarFilterChip<F extends string = string> {
  readonly id: F;
  readonly label: string;
  readonly activeTone?: 'emerald' | 'sky' | 'amber';
}

interface CompactListToolbarProps<K extends string, F extends string = string> {
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  searchAriaLabel: string;
  sortBy: K;
  sortDir: SortDirection;
  sortOptions: readonly SortOption<K>[];
  sortAriaLabel: string;
  onSortChange: (nextKey: K) => void;
  onToggleSortDir: () => void;
  chips?: readonly ToolbarFilterChip<F>[];
  activeChip?: F;
  onChipChange?: (nextFilter: F) => void;
  chipsAriaLabel?: string;
  extraControl?: React.ReactNode;
  accent?: 'emerald' | 'sky';
  chipLayout?: 'scroll' | 'wrap' | 'single-row';
  inlineChips?: boolean;
}

const ACTIVE_CHIP_CLS: Record<'emerald' | 'sky' | 'amber', string> = {
  emerald: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/45',
  sky: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  amber: 'bg-amber-500/20 text-amber-300 border-amber-500/45',
};

export function CompactListToolbar<K extends string, F extends string = string>({
  search,
  onSearchChange,
  searchPlaceholder,
  searchAriaLabel,
  sortBy,
  sortDir,
  sortOptions,
  sortAriaLabel,
  onSortChange,
  onToggleSortDir,
  chips,
  activeChip,
  onChipChange,
  chipsAriaLabel,
  extraControl,
  accent = 'emerald',
  chipLayout = 'scroll',
  inlineChips = false,
}: CompactListToolbarProps<K, F>) {
  const ringClass =
    accent === 'sky' ? 'focus-visible:ring-sky-500' : 'focus-visible:ring-emerald-500';
  const currentSortLabel = sortOptions.find((opt) => opt.id === sortBy)?.label ?? sortBy;
  const hasChips = Boolean(chips && chips.length > 0 && onChipChange);
  const chipsBaseClass =
    chipLayout === 'wrap'
      ? 'flex flex-wrap gap-1.5'
      : chipLayout === 'single-row'
        ? 'flex flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade gap-1.5 pr-4'
        : 'flex flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade sm:flex-wrap gap-1.5';

  return (
    <div
      className={
        inlineChips && hasChips
          ? 'flex flex-col gap-1.5 sm:gap-2 lg:flex-row lg:items-center'
          : 'space-y-1.5 sm:space-y-2'
      }
    >
      {/* Row 1 (mobile): full-width Search; Row 2 (mobile): optional extra control + Sort + Dir. Inline on sm+. */}
      <div
        className={`flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 ${
          inlineChips && hasChips ? 'lg:flex-1 lg:min-w-0' : ''
        }`.trim()}
      >
        <div className="relative flex-1 min-w-0">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
          />
          <input
            type="text"
            autoComplete="off"
            aria-label={searchAriaLabel}
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className={`w-full min-h-[44px] desktop-shell:min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-9 desktop-shell:pr-7 py-1 text-sm sm:text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 ${ringClass}`}
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => onSearchChange('')}
              className="absolute right-0.5 desktop-shell:right-1 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] desktop-shell:min-w-[26px] desktop-shell:min-h-[26px] inline-flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 min-w-0 sm:shrink-0">
          {extraControl}
          <select
            aria-label={sortAriaLabel}
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as K)}
            className={`min-w-0 flex-1 sm:flex-none sm:w-40 min-h-[44px] desktop-shell:min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 px-2.5 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 ${ringClass}`}
          >
            {sortOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                Sort: {opt.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onToggleSortDir}
            aria-label={`Sort ${currentSortLabel} ${
              sortDir === 'asc'
                ? 'ascending — switch to descending'
                : 'descending — switch to ascending'
            }`}
            title={
              sortDir === 'asc' ? 'Ascending (select to reverse)' : 'Descending (select to reverse)'
            }
            className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[34px] desktop-shell:min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white transition cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 ${ringClass}`}
          >
            {sortDir === 'asc' ? (
              <ArrowUp aria-hidden="true" className="h-3.5 w-3.5" />
            ) : (
              <ArrowDown aria-hidden="true" className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Optional single-row horizontal scrollable filter chips on mobile, wrapping cleanly on sm+ */}
      {chips && chips.length > 0 && onChipChange && (
        <div
          role="group"
          aria-label={chipsAriaLabel}
          className={inlineChips ? `${chipsBaseClass} lg:flex-nowrap lg:shrink-0` : chipsBaseClass}
        >
          {chips.map((chip) => {
            const isActive = activeChip === chip.id;
            const tone = chip.activeTone ?? accent;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => onChipChange(chip.id)}
                className={`shrink-0 whitespace-nowrap min-h-[44px] desktop-shell:min-h-[32px] rounded-lg px-2.5 py-1 type-meta font-semibold border transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${ringClass} ${
                  isActive
                    ? ACTIVE_CHIP_CLS[tone]
                    : 'bg-slate-900/70 text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
