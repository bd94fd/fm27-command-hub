/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Priority-capped semantic status pill strip with an accessible "+N more"
 * overflow popover (desktop) / bottom sheet (mobile) (R192). Keeps player cards
 * to <=2 visible status pills and PlayerDetailModal headers to <=3 visible pills
 * while preserving full context on demand via keyboard, click, or touch.
 */

import React, { useId } from 'react';
import { createPortal } from 'react-dom';
import {
  getStatusBadgeClass,
  getStatusTextClass,
  partitionStatusPills,
  type PrioritizedStatusPill,
} from '../design/statusTokens';
import { useAnchoredPopover } from '../hooks/useAnchoredPopover';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import { MobileSheetFrame } from './MobileSheetFrame';

export interface StatusPillOverflowProps {
  pills: readonly PrioritizedStatusPill[];
  maxVisible: number;
  mobileMaxVisible?: number;
  mobileTwoRow?: boolean;
  desktopSingleRow?: boolean;
  popoverAriaLabel?: string;
  size?: 'xs' | 'sm';
  className?: string;
  leadingSlot?: React.ReactNode;
  trailingSlot?: React.ReactNode;
}

const POPOVER_WIDTH = 304;

export const StatusPillOverflow: React.FC<StatusPillOverflowProps> = ({
  pills,
  maxVisible,
  mobileMaxVisible,
  mobileTwoRow = false,
  desktopSingleRow = false,
  popoverAriaLabel = 'Additional player status',
  size = 'xs',
  className = '',
  leadingSlot,
  trailingSlot,
}) => {
  const isMobileViewport = useIsMobileViewport('compact');
  const effectiveMaxVisible =
    isMobileViewport && mobileMaxVisible !== undefined ? mobileMaxVisible : maxVisible;
  const { visible, overflow } = partitionStatusPills(pills, effectiveMaxVisible);
  const popoverId = useId();
  const { open, isNarrow, coords, triggerRef, panelRef, closePopover, togglePopover } =
    useAnchoredPopover({
      maxWidth: POPOVER_WIDTH,
      align: 'left',
      estimatedHeight: 160,
      offset: 8,
    });

  if (visible.length === 0 && overflow.length === 0 && !leadingSlot && !trailingSlot) {
    return null;
  }

  const pillSizeCls =
    size === 'sm' ? 'px-2 py-0.5 text-xs font-semibold' : 'px-1.5 py-0.5 type-meta font-bold';

  const overflowContent = (
    <div className="space-y-2">
      {overflow.map((pill) =>
        pill.detailLabel ? (
          <div
            key={pill.id}
            className="text-xs leading-relaxed flex flex-wrap items-baseline gap-x-1.5 border-b border-slate-200/70 dark:border-slate-800/80 pb-2 last:border-b-0 last:pb-0"
          >
            <span className="text-slate-500 dark:text-slate-400 font-medium">
              {pill.detailLabel}:
            </span>
            <span className={`font-medium ${getStatusTextClass(pill.tone)}`}>
              {pill.detailValue ?? pill.label}
            </span>
          </div>
        ) : (
          <div
            key={pill.id}
            className="flex items-center justify-between gap-2 border-b border-slate-200/70 dark:border-slate-800/80 pb-2 last:border-b-0 last:pb-0"
          >
            <span
              className={`inline-flex items-center rounded-md border px-2 py-0.5 type-meta font-bold whitespace-nowrap ${getStatusBadgeClass(
                pill.tone,
              )}`}
            >
              {pill.ariaLabel && pill.ariaLabel !== pill.label ? (
                <>
                  <span aria-hidden="true">{pill.label}</span>
                  <span className="sr-only">{pill.ariaLabel}</span>
                </>
              ) : (
                pill.label
              )}
            </span>
            {pill.ariaLabel && pill.ariaLabel !== pill.label && (
              <span
                aria-hidden="true"
                className="type-meta text-slate-500 dark:text-slate-400 truncate"
              >
                {pill.ariaLabel}
              </span>
            )}
          </div>
        ),
      )}
    </div>
  );

  const visiblePills = visible.map((pill) => {
    const hasDistinctDescription = Boolean(pill.ariaLabel && pill.ariaLabel !== pill.label);
    return (
      <span
        key={pill.id}
        title={pill.title ?? pill.ariaLabel}
        className={`inline-flex items-center rounded-md border whitespace-nowrap ${pillSizeCls} ${getStatusBadgeClass(
          pill.tone,
        )}`}
      >
        {pill.compactLabel ? (
          <>
            <span aria-hidden={hasDistinctDescription || undefined} className="sm:hidden">
              {pill.compactLabel}
            </span>
            <span aria-hidden={hasDistinctDescription || undefined} className="hidden sm:inline">
              {pill.label}
            </span>
            {hasDistinctDescription && <span className="sr-only">{pill.ariaLabel}</span>}
          </>
        ) : hasDistinctDescription ? (
          <>
            <span aria-hidden="true">{pill.label}</span>
            <span className="sr-only">{pill.ariaLabel}</span>
          </>
        ) : (
          pill.label
        )}
      </span>
    );
  });

  const overflowTrigger =
    overflow.length > 0 ? (
      <>
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? popoverId : undefined}
          aria-label={`Show ${overflow.length} more status ${overflow.length === 1 ? 'tag' : 'tags'}`}
          onClick={(event) => {
            event.stopPropagation();
            togglePopover();
          }}
          className={`inline-flex items-center justify-center rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800 font-medium whitespace-nowrap transition-colors cursor-pointer min-h-[44px] min-w-[44px] desktop-shell:min-h-[26px] desktop-shell:min-w-0 ${
            size === 'sm' ? 'px-2.5 py-0.5 text-xs' : 'px-2 py-0.5 type-meta'
          }`}
        >
          +{overflow.length} more
        </button>

        {open && !isNarrow && coords && typeof document !== 'undefined'
          ? createPortal(
              <div
                id={popoverId}
                ref={panelRef}
                role="dialog"
                tabIndex={-1}
                aria-label={popoverAriaLabel}
                style={{
                  position: 'fixed',
                  top: coords.top,
                  left: coords.left,
                  width: coords.width,
                  maxHeight: coords.maxHeight,
                }}
                onClick={(event) => event.stopPropagation()}
                className="z-[75] flex flex-col overflow-hidden rounded-xl border border-slate-300 dark:border-slate-700/90 bg-white dark:bg-slate-900 shadow-2xl p-3 gap-2 focus:outline-none"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 pb-1.5 border-b border-slate-200 dark:border-slate-800">
                  <span className="type-label text-slate-500 dark:text-slate-400">
                    {popoverAriaLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => closePopover({ restoreFocus: true })}
                    aria-label={`Close ${popoverAriaLabel}`}
                    className="min-h-[36px] min-w-[36px] desktop-shell:min-h-[28px] desktop-shell:min-w-[28px] inline-flex items-center justify-center rounded-md text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                  {overflowContent}
                </div>
              </div>,
              document.body,
            )
          : null}

        {open && isNarrow && typeof document !== 'undefined'
          ? createPortal(
              <div className="relative z-[80]" onClick={(event) => event.stopPropagation()}>
                <MobileSheetFrame
                  id={popoverId}
                  isOpen
                  onClose={() => closePopover({ restoreFocus: true })}
                  ariaLabel={popoverAriaLabel}
                  closeAriaLabel={`Close ${popoverAriaLabel}`}
                  maxWidthClass="sm:max-w-md"
                  bodyClassName="p-4"
                  header={
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                      {popoverAriaLabel}
                    </span>
                  }
                >
                  {overflowContent}
                </MobileSheetFrame>
              </div>,
              document.body,
            )
          : null}
      </>
    ) : null;

  if (mobileTwoRow) {
    const desktopRowClass = desktopSingleRow
      ? 'sm:inline-flex sm:flex-row sm:flex-nowrap sm:items-center sm:overflow-x-auto no-scrollbar sm:max-w-full'
      : 'sm:inline-flex sm:flex-row sm:flex-wrap sm:items-center';
    return (
      <div className={`flex flex-col gap-1.5 ${desktopRowClass} min-w-0 ${className}`.trim()}>
        <div className="flex items-center gap-1.5 flex-nowrap overflow-hidden min-w-0 sm:contents">
          {leadingSlot}
          {visiblePills}
        </div>
        {(trailingSlot || overflowTrigger) && (
          <div className="flex items-center gap-1.5 flex-wrap sm:contents">
            {trailingSlot}
            {overflowTrigger}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`inline-flex flex-wrap items-center gap-1.5 ${className}`.trim()}>
      {leadingSlot}
      {visiblePills}
      {trailingSlot}
      {overflowTrigger}
    </div>
  );
};
