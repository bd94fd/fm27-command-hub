/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Reusable in-place Prev / Picker / Next switcher bar for PlayerDetailModal and
 * StaffDetailModal (R120), allowing managers to switch players or staff without
 * closing the sheet or losing their active tab (e.g. Contract or Attributes).
 */

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Search } from 'lucide-react';
import { usePopoverDialog } from '../hooks/usePopoverDialog';
import { DisclosureButton } from './DisclosureButton';
import {
  filterSwitchableEntities,
  resolveEntitySwitchNeighbors,
} from '../utils/detailEntitySwitcher';
import { getOptionTabIndex } from '../utils/listboxKeyboard';
import { captureEvent, type DetailEntitySwitchKindValue } from '../utils/telemetry';

export interface SwitcherOption {
  id: string;
  name: string;
  subtitle: string;
  badge?: string;
}

interface DetailEntitySwitcherBarProps {
  entityLabel: 'player' | 'staff member';
  items: readonly SwitcherOption[];
  currentId: string;
  onSelectId: (id: string) => void;
  contextHint?: string;
  compact?: boolean;
}

interface OverlayPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
}

const OVERLAY_MARGIN = 8;
const OVERLAY_GAP = 6;
const OVERLAY_MAX_HEIGHT = 320;
const OVERLAY_MIN_HEIGHT = 120;
const COMPACT_OVERLAY_WIDTH = 288;

function computePickerOverlayPosition(
  anchorRect: DOMRect | null,
  viewportWidth: number,
  viewportHeight: number,
  compact: boolean,
): OverlayPosition {
  const maxWidth = Math.max(200, viewportWidth - OVERLAY_MARGIN * 2);
  const maxViewportHeight = Math.max(OVERLAY_MIN_HEIGHT, viewportHeight - OVERLAY_MARGIN * 2);
  const desiredMaxHeight = Math.min(OVERLAY_MAX_HEIGHT, maxViewportHeight);

  if (!anchorRect || (anchorRect.width === 0 && anchorRect.height === 0)) {
    return {
      top: OVERLAY_MARGIN,
      left: OVERLAY_MARGIN,
      width: Math.min(COMPACT_OVERLAY_WIDTH, maxWidth),
      maxHeight: desiredMaxHeight,
    };
  }

  const width = compact
    ? Math.min(COMPACT_OVERLAY_WIDTH, maxWidth)
    : Math.min(Math.max(anchorRect.width, 240), maxWidth);
  const rawLeft = compact ? anchorRect.right - width : anchorRect.left;
  const left = Math.min(
    Math.max(OVERLAY_MARGIN, rawLeft),
    Math.max(OVERLAY_MARGIN, viewportWidth - width - OVERLAY_MARGIN),
  );

  const spaceBelow = viewportHeight - (anchorRect.bottom + OVERLAY_GAP) - OVERLAY_MARGIN;
  const spaceAbove = anchorRect.top - OVERLAY_GAP - OVERLAY_MARGIN;

  if (spaceBelow >= 160 || spaceBelow >= spaceAbove) {
    const top = Math.max(
      OVERLAY_MARGIN,
      Math.min(
        anchorRect.bottom + OVERLAY_GAP,
        viewportHeight - OVERLAY_MARGIN - OVERLAY_MIN_HEIGHT,
      ),
    );
    const maxHeight = Math.max(
      OVERLAY_MIN_HEIGHT,
      Math.min(desiredMaxHeight, viewportHeight - top - OVERLAY_MARGIN),
    );
    return { top, left, width, maxHeight };
  }

  const maxHeight = Math.max(
    OVERLAY_MIN_HEIGHT,
    Math.min(desiredMaxHeight, Math.max(OVERLAY_MIN_HEIGHT, spaceAbove)),
  );
  const top = Math.max(
    OVERLAY_MARGIN,
    Math.min(anchorRect.top - OVERLAY_GAP - maxHeight, viewportHeight - maxHeight - OVERLAY_MARGIN),
  );
  return { top, left, width, maxHeight };
}

export const DetailEntitySwitcherBar: React.FC<DetailEntitySwitcherBarProps> = ({
  entityLabel,
  items,
  currentId,
  onSelectId,
  contextHint,
  compact = false,
}) => {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [overlayPos, setOverlayPos] = useState<OverlayPosition | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const popoverId = useId();

  const updateOverlayPosition = useCallback(() => {
    const anchorEl = compact ? triggerRef.current : (barRef.current ?? triggerRef.current);
    const rect = anchorEl?.getBoundingClientRect() ?? null;
    const viewportW = typeof window !== 'undefined' ? window.innerWidth : 390;
    const viewportH = typeof window !== 'undefined' ? window.innerHeight : 844;
    setOverlayPos(computePickerOverlayPosition(rect, viewportW, viewportH, compact));
  }, [compact]);

  // Close picker and clear search whenever the selected entity changes.
  useEffect(() => {
    setPickerOpen(false);
    setQuery('');
  }, [currentId]);

  useEffect(() => {
    if (!pickerOpen || typeof window === 'undefined') return;
    updateOverlayPosition();
    window.addEventListener('resize', updateOverlayPosition);
    window.addEventListener('orientationchange', updateOverlayPosition);
    window.addEventListener('scroll', updateOverlayPosition, true);
    return () => {
      window.removeEventListener('resize', updateOverlayPosition);
      window.removeEventListener('orientationchange', updateOverlayPosition);
      window.removeEventListener('scroll', updateOverlayPosition, true);
    };
  }, [pickerOpen, updateOverlayPosition]);

  usePopoverDialog({
    isOpen: pickerOpen,
    isNarrow: false,
    autoFocus: true,
    roleMode: 'listbox',
    onClose: () => setPickerOpen(false),
    triggerRef,
    panelRef,
  });

  const neighbors = useMemo(
    () => resolveEntitySwitchNeighbors(items, currentId),
    [items, currentId],
  );

  const filtered = useMemo(
    () => filterSwitchableEntities(items, query, (item) => item.subtitle),
    [items, query],
  );

  if (neighbors.index === -1 || neighbors.total <= 1) {
    return null;
  }

  const currentItem = items[neighbors.index];
  const selectedFilteredIndex = filtered.findIndex((item) => item.id === currentId);
  const initialActiveIndex = selectedFilteredIndex >= 0 ? selectedFilteredIndex : 0;

  const resolvedOverlayPos =
    overlayPos ??
    computePickerOverlayPosition(
      null,
      typeof window !== 'undefined' ? window.innerWidth : 390,
      typeof window !== 'undefined' ? window.innerHeight : 844,
      compact,
    );

  const pickerPanel =
    pickerOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={panelRef}
            id={popoverId}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: resolvedOverlayPos.top,
              left: resolvedOverlayPos.left,
              width: resolvedOverlayPos.width,
              maxHeight: resolvedOverlayPos.maxHeight,
            }}
            className="z-[70] flex flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900/95 p-2 space-y-1.5 shadow-2xl focus:outline-none"
          >
            {items.length > 6 && (
              <div className="relative shrink-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label={`Filter ${entityLabel} list`}
                  placeholder={`Search ${entityLabel}…`}
                  className="w-full min-h-[44px] desktop-shell:min-h-[36px] pl-8 pr-3 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            )}

            {filtered.length === 0 ? (
              <div
                role="status"
                aria-live="polite"
                className="px-3 py-3 text-xs text-slate-400 text-center shrink-0"
              >
                No matching {entityLabel} found.
              </div>
            ) : (
              <div
                role="listbox"
                aria-label={`Choose ${entityLabel}`}
                className="flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y divide-slate-800/80"
              >
                {filtered.map((item, idx) => {
                  const isSelected = item.id === currentId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      tabIndex={getOptionTabIndex(idx, initialActiveIndex)}
                      onClick={() => {
                        if (item.id !== currentId) {
                          const entityKind: DetailEntitySwitchKindValue =
                            entityLabel === 'player' ? 'player' : 'staff';
                          captureEvent('detail_entity_switched', {
                            entity_kind: entityKind,
                            method: 'picker',
                            has_search: query.trim().length > 0,
                            compact,
                          });
                        }
                        onSelectId(item.id);
                        setPickerOpen(false);
                      }}
                      className={`w-full min-h-[44px] desktop-shell:min-h-[38px] px-3 py-1.5 flex items-center justify-between gap-2 text-left rounded-lg transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-emerald-500/15 text-emerald-200 font-semibold'
                          : 'text-slate-200 hover:bg-slate-900'
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block text-xs truncate">{item.name}</span>
                        <span className="block type-meta text-slate-400 truncate">
                          {item.subtitle}
                        </span>
                      </span>
                      {item.badge && (
                        <span className="font-mono type-meta text-amber-300 shrink-0 tabular-nums">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>,
          document.body,
        )
      : null;

  const navBtnClass = compact
    ? 'min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 inline-flex items-center justify-center px-2 text-slate-300 hover:text-white hover:bg-slate-800 aria-disabled:opacity-40 aria-disabled:cursor-not-allowed cursor-pointer transition-colors'
    : 'min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-slate-700/80 bg-slate-800/70 hover:bg-slate-800 text-slate-200 aria-disabled:opacity-40 aria-disabled:cursor-not-allowed cursor-pointer transition-colors shrink-0';

  const chevronClass = compact ? 'w-3.5 h-3.5' : 'w-4 h-4';

  return (
    <div
      className={compact ? 'relative inline-flex items-center shrink-0' : 'relative'}
      data-swipe-ignore="true"
    >
      <div
        ref={barRef}
        className={
          compact
            ? 'inline-flex items-center rounded-lg border border-slate-700/80 bg-slate-800/70 overflow-hidden'
            : 'flex items-center gap-1.5'
        }
      >
        <button
          type="button"
          aria-disabled={!neighbors.prev}
          aria-label={`Previous ${entityLabel}`}
          title={neighbors.prev ? `Previous: ${neighbors.prev.name}` : `At first ${entityLabel}`}
          onClick={(event) => {
            if (!neighbors.prev) {
              event.preventDefault();
              return;
            }
            captureEvent('detail_entity_switched', {
              entity_kind: entityLabel === 'player' ? 'player' : 'staff',
              method: 'previous',
              has_search: false,
              compact,
            });
            onSelectId(neighbors.prev.id);
          }}
          className={navBtnClass}
        >
          <ChevronLeft className={chevronClass} />
        </button>

        <DisclosureButton
          ref={triggerRef}
          expanded={pickerOpen}
          controlsId={popoverId}
          aria-haspopup="dialog"
          title={compact ? `Switch ${entityLabel} (${currentItem.name})` : undefined}
          onClick={() => {
            setPickerOpen((prev) => {
              const next = !prev;
              if (next) updateOverlayPosition();
              return next;
            });
          }}
          className={
            compact
              ? 'min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center px-1.5 text-xs font-mono tabular-nums font-medium text-slate-200 hover:text-white hover:bg-slate-800 border-x border-slate-700/80 cursor-pointer transition-colors'
              : 'flex-1 min-w-0 min-h-[44px] px-2 py-1 rounded-lg border border-slate-700/80 bg-slate-800/70 hover:bg-slate-800 text-slate-100 flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer transition-colors'
          }
        >
          {compact ? (
            <>
              <span>
                {neighbors.index + 1}/{neighbors.total}
              </span>
              <span className="sr-only">
                {' '}
                — {currentItem.name} — switch {entityLabel}
              </span>
            </>
          ) : (
            <>
              <span className="flex items-center gap-1.5 min-w-0">
                <span className="text-xs font-semibold truncate">{currentItem.name}</span>
                {contextHint && (
                  <span
                    aria-hidden="true"
                    className="hidden sm:inline type-meta text-emerald-300 font-medium shrink-0"
                  >
                    · {contextHint}
                  </span>
                )}
              </span>
              <span className="inline-flex items-center gap-1 shrink-0 type-meta font-mono tabular-nums text-slate-400">
                <span>
                  {' '}
                  {neighbors.index + 1}/{neighbors.total}
                </span>
                <span className="sr-only"> — switch {entityLabel}</span>
                {pickerOpen ? (
                  <ChevronUp className="w-3.5 h-3.5 text-slate-300" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-300" />
                )}
              </span>
            </>
          )}
        </DisclosureButton>

        <button
          type="button"
          aria-disabled={!neighbors.next}
          aria-label={`Next ${entityLabel}`}
          title={neighbors.next ? `Next: ${neighbors.next.name}` : `At last ${entityLabel}`}
          onClick={(event) => {
            if (!neighbors.next) {
              event.preventDefault();
              return;
            }
            captureEvent('detail_entity_switched', {
              entity_kind: entityLabel === 'player' ? 'player' : 'staff',
              method: 'next',
              has_search: false,
              compact,
            });
            onSelectId(neighbors.next.id);
          }}
          className={navBtnClass}
        >
          <ChevronRight className={chevronClass} />
        </button>
      </div>

      {pickerPanel}
    </div>
  );
};
