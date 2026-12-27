/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Compact, reusable Search + Sort + Filter Chip toolbar shared across Staff Directory,
 * Transfers Squad Advice, Transfers Contract Expiry Centre, and Transfers Shortlist.
 * Keeps mobile controls to 2 slim rows without horizontal page overflow or truncated inputs.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { assignRef, useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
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
  leadingControl?: React.ReactNode;
  extraControl?: React.ReactNode;
  accent?: 'emerald' | 'sky';
  chipLayout?: 'scroll' | 'wrap' | 'single-row';
  inlineChips?: boolean;
  /** Optional ref attached to the search input for external inline focus handoff (R841). */
  searchInputRef?: React.Ref<HTMLInputElement>;
}

const ACTIVE_CHIP_CLS: Record<'emerald' | 'sky' | 'amber', string> = {
  emerald: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/45',
  sky: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  amber: 'bg-amber-500/20 text-amber-300 border-amber-500/45',
};

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const buildSingleRowFadeStyle = (
  hasMeasured: boolean,
  canScrollLeft: boolean,
  canScrollRight: boolean,
): React.CSSProperties | undefined => {
  if (!hasMeasured) return undefined;
  const mask =
    canScrollLeft || canScrollRight
      ? `linear-gradient(to right, ${canScrollLeft ? 'transparent 0, #000 16px' : '#000 0'}, ${
          canScrollRight ? '#000 calc(100% - 16px), transparent 100%' : '#000 100%'
        })`
      : 'none';
  return { WebkitMaskImage: mask, maskImage: mask };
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
  leadingControl,
  extraControl,
  accent = 'emerald',
  chipLayout = 'scroll',
  inlineChips = false,
  searchInputRef,
}: CompactListToolbarProps<K, F>) {
  const ringClass =
    accent === 'sky' ? 'focus-visible:ring-sky-500' : 'focus-visible:ring-emerald-500';
  const currentSortLabel = sortOptions.find((opt) => opt.id === sortBy)?.label ?? sortBy;
  const hasChips = Boolean(chips && chips.length > 0 && onChipChange);
  const isSingleRow = chipLayout === 'single-row';
  const chipsBaseClass =
    chipLayout === 'wrap'
      ? 'flex flex-wrap gap-1.5'
      : isSingleRow
        ? 'flex flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade gap-1.5'
        : 'flex flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade sm:flex-wrap gap-1.5 desktop-shell:gap-1';

  const chipStripRef = useRef<HTMLDivElement | null>(null);
  const chipButtonRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const scrollBtnRefs = useRef<{ left: HTMLButtonElement | null; right: HTMLButtonElement | null }>(
    { left: null, right: null },
  );
  const { registerTarget, requestFocus } = useInlineFocusHandoff();
  const [scrollState, setScrollState] = useState({
    hasMeasured: false,
    canScrollLeft: false,
    canScrollRight: false,
  });

  const updateChipOverflow = useCallback(
    (activatedSide?: 'left' | 'right') => {
      const el = chipStripRef.current;
      if (!el || !isSingleRow) return;
      const { scrollLeft, clientWidth, scrollWidth } = el;
      if (clientWidth <= 0 && scrollWidth <= 0) return;
      const canScrollLeft = scrollLeft > 1;
      const canScrollRight = scrollLeft + clientWidth < scrollWidth - 1;
      for (const side of ['left', 'right'] as const) {
        const canScroll = side === 'left' ? canScrollLeft : canScrollRight;
        if (
          !canScroll &&
          (activatedSide === side ||
            (scrollBtnRefs.current[side] && document.activeElement === scrollBtnRefs.current[side]))
        ) {
          const chipKeys = (chips ?? []).map((chip) => `chip:${chip.id}`);
          requestFocus([
            side === 'left' ? 'scroll-right' : 'scroll-left',
            ...(side === 'left' ? chipKeys : chipKeys.reverse()),
            'search-input',
          ]);
          break;
        }
      }
      setScrollState((prev) =>
        prev.hasMeasured &&
        prev.canScrollLeft === canScrollLeft &&
        prev.canScrollRight === canScrollRight
          ? prev
          : { hasMeasured: true, canScrollLeft, canScrollRight },
      );
    },
    [chips, isSingleRow, requestFocus],
  );

  useEffect(() => {
    if (!isSingleRow || !hasChips) return;
    const el = chipStripRef.current;
    if (!el) return;

    updateChipOverflow();

    const onScroll = () => updateChipOverflow();
    const onResize = () => updateChipOverflow();
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && event.deltaY !== 0) {
        event.preventDefault();
        el.scrollLeft += event.deltaY;
        updateChipOverflow();
      }
    };

    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => updateChipOverflow());
      observer.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, [isSingleRow, hasChips, chips, updateChipOverflow]);

  useEffect(() => {
    if (!isSingleRow || !activeChip) return;
    const activeButton = chipButtonRefs.current.get(activeChip);
    if (activeButton && typeof activeButton.scrollIntoView === 'function') {
      activeButton.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    }
  }, [isSingleRow, activeChip]);

  const handleScrollChips = useCallback(
    (direction: -1 | 1) => {
      const el = chipStripRef.current;
      if (!el) return;
      const step = Math.max(200, Math.round(el.clientWidth * 0.6));
      const delta = direction * step;
      const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
      if (typeof el.scrollBy === 'function') {
        el.scrollBy({ left: delta, behavior });
      } else {
        el.scrollLeft += delta;
      }
      updateChipOverflow(direction === -1 ? 'left' : 'right');
    },
    [updateChipOverflow],
  );

  const handleChipFocus = useCallback(
    (event: React.FocusEvent<HTMLButtonElement>) => {
      if (!isSingleRow) return;
      if (typeof event.currentTarget.scrollIntoView === 'function') {
        event.currentTarget.scrollIntoView({
          block: 'nearest',
          inline: 'nearest',
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
      }
    },
    [isSingleRow],
  );

  const singleRowFadeStyle = isSingleRow
    ? buildSingleRowFadeStyle(
        scrollState.hasMeasured,
        scrollState.canScrollLeft,
        scrollState.canScrollRight,
      )
    : undefined;

  const renderScrollButton = (side: 'left' | 'right') => {
    const isLeft = side === 'left';
    const Icon = isLeft ? ChevronLeft : ChevronRight;
    return (
      <button
        ref={(node) => {
          scrollBtnRefs.current[side] = node;
          registerTarget(`scroll-${side}`)(node);
        }}
        type="button"
        aria-label={`Scroll filter chips ${side}`}
        onClick={() => handleScrollChips(isLeft ? -1 : 1)}
        className={`hidden desktop-shell:inline-flex shrink-0 items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${ringClass}`}
      >
        <Icon aria-hidden="true" className="h-3.5 w-3.5" />
      </button>
    );
  };

  return (
    <div
      className={
        inlineChips && hasChips
          ? 'flex flex-col gap-1.5 sm:gap-2 lg:flex-row lg:items-center'
          : 'space-y-1.5 sm:space-y-2 desktop-shell:space-y-1'
      }
    >
      {/* Row 1 (mobile): full-width Search; Row 2 (mobile): optional extra control + Sort + Dir. Inline on sm+. */}
      <div
        className={`flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 sm:gap-2 ${
          inlineChips && hasChips ? 'lg:flex-1 lg:min-w-0' : ''
        }`.trim()}
      >
        {leadingControl && (
          <div className="w-full basis-full min-w-0 desktop-shell:w-auto desktop-shell:basis-auto desktop-shell:shrink-0">
            {leadingControl}
          </div>
        )}
        <div className="relative flex-1 min-w-0 sm:min-w-[200px]">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
          />
          <input
            ref={(node) => {
              registerTarget('search-input')(node);
              assignRef(searchInputRef, node);
            }}
            type="text"
            autoComplete="off"
            aria-label={searchAriaLabel}
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className={`w-full min-h-[44px] desktop-shell:min-h-[30px] rounded-lg border border-slate-300 dark:border-slate-700 surface-recessed pl-8 pr-9 desktop-shell:pr-7 py-1 text-sm sm:text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 ${ringClass}`}
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                requestFocus('search-input');
                onSearchChange('');
              }}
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
            className={`min-w-0 flex-1 sm:flex-none sm:w-40 min-h-[44px] desktop-shell:min-h-[30px] rounded-lg border border-slate-300 dark:border-slate-700 surface-recessed px-3 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 ${ringClass}`}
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
            className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[30px] desktop-shell:min-w-[30px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white transition cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 ${ringClass}`}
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
        <div className={isSingleRow ? 'flex items-center gap-1.5 min-w-0' : undefined}>
          {isSingleRow && scrollState.canScrollLeft && renderScrollButton('left')}
          <div
            ref={isSingleRow ? chipStripRef : undefined}
            role="group"
            aria-label={chipsAriaLabel}
            style={singleRowFadeStyle}
            className={`${inlineChips ? `${chipsBaseClass} lg:flex-nowrap lg:shrink-0` : chipsBaseClass}${
              isSingleRow ? ' flex-1 min-w-0' : ''
            }`}
          >
            {chips.map((chip) => {
              const isActive = activeChip === chip.id;
              const tone = chip.activeTone ?? accent;
              return (
                <button
                  key={chip.id}
                  ref={
                    isSingleRow
                      ? (node) => {
                          if (node) {
                            chipButtonRefs.current.set(chip.id, node);
                          } else {
                            chipButtonRefs.current.delete(chip.id);
                          }
                          registerTarget(`chip:${chip.id}`)(node);
                        }
                      : undefined
                  }
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onChipChange(chip.id)}
                  onFocus={isSingleRow ? handleChipFocus : undefined}
                  className={`shrink-0 whitespace-nowrap min-h-[44px] desktop-shell:min-h-[28px] rounded-lg px-3 desktop-shell:px-1.5 py-1 desktop-shell:py-0.5 type-meta font-semibold border transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${ringClass} ${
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
          {isSingleRow && scrollState.canScrollRight && renderScrollButton('right')}
        </div>
      )}
    </div>
  );
}
