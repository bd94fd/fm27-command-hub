/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified single-row sub-tab bar (R135 Manager's Desk design system).
 * Enforces consistent emerald active styling, 44px+ mobile touch targets
 * (compact 36px on md+), auto-centring active chips on mobile, and clean light/dark surfaces.
 */

import React, { useRef } from 'react';
import { useAutoCenterActiveChip } from '../../hooks/useMobileSwipeNav';
import { useRovingTablist } from '../../hooks/useRovingTablist';

export interface MobileSubTabItem<T extends string = string> {
  readonly id: T;
  readonly label: string;
  /** Optional concise label shown below `sm:` so narrow mobile grids never clip. */
  readonly shortLabel?: string;
  /** Optional full label exposed via `title` and accessible name (defaults to `label`). */
  readonly fullLabel?: string;
  readonly icon?: React.ReactNode;
  /** Optional subtle unread indicator dot shown when the tab is not currently active. */
  readonly badge?: boolean;
  /** Screen-reader text describing the unread indicator (defaults to 'new update available'). */
  readonly badgeLabel?: string;
}

export interface MobileSubTabBarProps<T extends string = string> {
  items: readonly MobileSubTabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  ariaLabel: string;
  /** Optional deterministic prefix so parent panel containers can share matching IDs. */
  idPrefix?: string;
  /** 'scroll' = horizontal scrollable pill strip (default); 'grid2'/'grid3' = equal-column bar; 'wrap' = wrapping pills with zero horizontal clipping. */
  layout?: 'scroll' | 'grid2' | 'grid3' | 'wrap';
  /** Optional extra container classes (e.g. responsive visibility or order classes). */
  className?: string;
}

export function MobileSubTabBar<T extends string = string>({
  items,
  activeId,
  onChange,
  ariaLabel,
  idPrefix,
  layout = 'scroll',
  className = '',
}: MobileSubTabBarProps<T>) {
  const navRef = useRef<HTMLDivElement | null>(null);
  useAutoCenterActiveChip(navRef, activeId);
  const { getTablistProps, getTabProps } = useRovingTablist({
    items: items.map((item) => item.id),
    activeId,
    onChange,
    ariaLabel,
    idPrefix,
  });

  const isGridLayout = layout === 'grid2' || layout === 'grid3';
  const labelWrapCls = isGridLayout ? 'whitespace-normal break-words' : 'truncate';
  const containerCls =
    layout === 'grid2'
      ? 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] md:grid-cols-2 gap-1 p-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 desktop-shell:flex desktop-shell:flex-nowrap desktop-shell:items-center desktop-shell:gap-1.5 desktop-shell:p-0 desktop-shell:rounded-none desktop-shell:border-0 desktop-shell:bg-transparent dark:desktop-shell:bg-transparent'
      : layout === 'grid3'
        ? 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,5.5rem),1fr))] md:grid-cols-3 gap-1 p-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 desktop-shell:flex desktop-shell:flex-nowrap desktop-shell:items-center desktop-shell:gap-1.5 desktop-shell:p-0 desktop-shell:rounded-none desktop-shell:border-0 desktop-shell:bg-transparent dark:desktop-shell:bg-transparent'
        : layout === 'wrap'
          ? 'flex flex-wrap gap-1.5'
          : 'flex flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade sm:flex-wrap gap-1.5';

  return (
    <div
      ref={navRef}
      {...getTablistProps()}
      role="tablist"
      aria-label={ariaLabel}
      className={`${containerCls} ${className}`.trim()}
    >
      {items.map((item, index) => {
        const isActive = item.id === activeId;
        const tabProps = getTabProps(item.id, index);
        const fullTitle = item.fullLabel ?? item.label;
        return (
          <button
            key={item.id}
            {...tabProps}
            title={fullTitle}
            aria-label={item.shortLabel ? fullTitle : undefined}
            aria-selected={isActive}
            data-active-chip={isActive ? 'true' : undefined}
            className={`${
              isGridLayout
                ? 'min-w-0 px-2 whitespace-normal text-center leading-tight break-words desktop-shell:shrink-0 desktop-shell:px-3'
                : 'shrink-0 px-3 whitespace-nowrap'
            } inline-flex items-center justify-center gap-1.5 min-h-[44px] desktop-shell:min-h-[36px] rounded-lg py-1.5 text-xs font-semibold border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              isActive
                ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                : 'bg-white dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {item.icon && <span className="shrink-0">{item.icon}</span>}
            {item.shortLabel ? (
              <>
                <span className={`${labelWrapCls} sm:hidden`} aria-hidden="true">
                  {item.shortLabel}
                </span>
                <span className={`${labelWrapCls} hidden sm:inline`}>{item.label}</span>
              </>
            ) : (
              <span className={labelWrapCls}>{item.label}</span>
            )}
            {item.badge && !isActive && (
              <>
                <span
                  aria-hidden="true"
                  data-unread-badge="true"
                  className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"
                />
                <span className="sr-only"> ({item.badgeLabel ?? 'new update available'})</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
