/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared bottom floating bulk action dock for ShortlistView and SquadDataTable.
 * Coordinates vertical offset with SelectionCompareDock so the two docks never overlap.
 */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Download, GitCompare, ListPlus, Plus, Star, Trash2, X } from 'lucide-react';
import type { ShortlistRecord } from '../types/fm27';
import { useCompareTray } from '../context/CompareTrayContext';
import { usePopoverDialog } from '../hooks/usePopoverDialog';

export interface BulkSelectionBarOffset {
  containerPositionClass: string;
  dockStacked: boolean;
}

/**
 * Pure offset contract between BulkSelectionBar and SelectionCompareDock.
 * SelectionCompareDock sits at bottom 0.75rem (+ safe-area) on mobile and bottom-4 on desktop;
 * when it is visible, BulkSelectionBar stacks cleanly above it with a 12px+ vertical gap.
 */
export function getBulkSelectionBarOffset(hasCompareDock: boolean): BulkSelectionBarOffset {
  if (hasCompareDock) {
    return {
      containerPositionClass: 'bottom-[calc(5.75rem+env(safe-area-inset-bottom,0px))] md:bottom-36',
      dockStacked: true,
    };
  }
  return {
    containerPositionClass: 'bottom-[calc(0.75rem+env(safe-area-inset-bottom,0px))] md:bottom-4',
    dockStacked: false,
  };
}

export interface BulkSelectionBarProps {
  selectedCount: number;
  onClear: () => void;
  shortlists?: readonly ShortlistRecord[];
  onAddToShortlist?: (shortlistId: string) => void;
  onCreateShortlistAndAdd?: (name: string, description: string) => void;
  /** Scouted target bulk pin/unpin (ShortlistView In-Game mode). */
  allSelectedPinned?: boolean;
  onBulkPin?: () => void;
  onBulkUnpin?: () => void;
  /** Custom shortlist bulk removal (ShortlistView custom list mode). */
  onBulkRemoveFromList?: () => void;
  /** Add up to 3 selected players to the shared compare tray. */
  onBulkAddToCompare?: () => void;
  /** Export selected rows as sanitized RFC 4180 CSV. */
  onExportSelectedCsv?: () => void;
  /** Optional explicit override for compare dock presence (defaults to CompareTrayContext). */
  hasCompareDock?: boolean;
}

function useSafeCompareDockVisible(override?: boolean): boolean {
  try {
    const tray = useCompareTray();
    return override ?? tray.targets.length > 0;
  } catch {
    return override ?? false;
  }
}

export const BulkSelectionBar: React.FC<BulkSelectionBarProps> = ({
  selectedCount,
  onClear,
  shortlists = [],
  onAddToShortlist,
  onCreateShortlistAndAdd,
  allSelectedPinned = false,
  onBulkPin,
  onBulkUnpin,
  onBulkRemoveFromList,
  onBulkAddToCompare,
  onExportSelectedCsv,
  hasCompareDock: hasCompareDockProp,
}) => {
  const hasCompareDock = useSafeCompareDockVisible(hasCompareDockProp);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const dialogId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const canAssignShortlist = Boolean(onAddToShortlist || onCreateShortlistAndAdd);
  const closePicker = useCallback(() => setPickerOpen(false), []);

  usePopoverDialog({
    isOpen: selectedCount > 0 && pickerOpen && canAssignShortlist,
    isNarrow: false,
    onClose: closePicker,
    triggerRef,
    panelRef,
  });

  useEffect(() => {
    if (selectedCount <= 0) {
      setPickerOpen(false);
    }
  }, [selectedCount]);

  if (selectedCount <= 0) return null;

  const { containerPositionClass } = getBulkSelectionBarOffset(hasCompareDock);

  const handleSelectShortlist = (shortlistId: string) => {
    onAddToShortlist?.(shortlistId);
    setPickerOpen(false);
  };

  const handleQuickCreateSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = newListName.trim();
    if (!trimmed || !onCreateShortlistAndAdd) return;
    onCreateShortlistAndAdd(trimmed, '');
    setNewListName('');
    setPickerOpen(false);
  };

  return (
    <div
      role="region"
      aria-label="Bulk selection actions"
      data-testid="bulk-selection-bar"
      data-stacked={hasCompareDock ? 'true' : 'false'}
      className={`fixed left-1/2 -translate-x-1/2 z-40 w-[calc(100%-24px)] max-w-3xl ${containerPositionClass}`}
    >
      {pickerOpen && canAssignShortlist && (
        <div
          ref={panelRef}
          id={dialogId}
          role="dialog"
          aria-label="Choose custom shortlist"
          tabIndex={-1}
          className="mb-2 rounded-xl border border-emerald-500/45 bg-slate-900/95 p-3 shadow-2xl backdrop-blur-md space-y-2 focus:outline-none"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-emerald-300">
              Add {selectedCount} {selectedCount === 1 ? 'player' : 'players'} to custom shortlist
            </span>
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              aria-label="Close shortlist picker"
              className="min-h-[44px] min-w-[44px] md:min-h-[36px] md:min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {shortlists.length > 0 && onAddToShortlist ? (
            <div className="flex flex-wrap gap-1.5">
              {shortlists.map((list) => (
                <button
                  key={list.id}
                  type="button"
                  onClick={() => handleSelectShortlist(list.id)}
                  className="min-h-[44px] md:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 hover:border-emerald-500/50 hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition cursor-pointer"
                >
                  <span>{list.name}</span>
                  <span className="font-mono text-slate-400">({list.playerIds.length})</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-400">
              No custom shortlists yet. Create one below to save your selection.
            </p>
          )}

          {onCreateShortlistAndAdd && (
            <form
              onSubmit={handleQuickCreateSubmit}
              className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-800"
            >
              <input
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="New shortlist name…"
                aria-label="New shortlist name"
                className="flex-1 min-w-[160px] min-h-[44px] md:min-h-[36px] rounded-lg border border-slate-700 bg-slate-950/85 px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <button
                type="submit"
                disabled={!newListName.trim()}
                className="min-h-[44px] md:min-h-[36px] inline-flex items-center gap-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-slate-950 transition cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Create &amp; Add
              </button>
            </form>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-slate-900/95 backdrop-blur-md border border-emerald-500/60 shadow-2xl">
        <span className="text-xs font-semibold text-emerald-400 pr-2 border-r border-slate-700 whitespace-nowrap tabular-nums">
          {selectedCount} selected
        </span>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {canAssignShortlist && (
            <button
              ref={triggerRef}
              type="button"
              onClick={() => setPickerOpen((open) => !open)}
              aria-haspopup="dialog"
              aria-expanded={pickerOpen}
              aria-controls={pickerOpen ? dialogId : undefined}
              className="min-h-[44px] md:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
            >
              <ListPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Add to Shortlist</span>
            </button>
          )}

          {onBulkPin && onBulkUnpin && (
            <button
              type="button"
              onClick={allSelectedPinned ? onBulkUnpin : onBulkPin}
              className="min-h-[44px] md:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-800 border border-slate-700 text-amber-300 text-xs font-medium transition cursor-pointer whitespace-nowrap"
            >
              <Star className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{allSelectedPinned ? 'Unpin All' : 'Pin All'}</span>
            </button>
          )}

          {onBulkRemoveFromList && (
            <button
              type="button"
              onClick={onBulkRemoveFromList}
              className="min-h-[44px] md:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-200 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Remove</span>
            </button>
          )}

          {onBulkAddToCompare && (
            <button
              type="button"
              onClick={onBulkAddToCompare}
              className="min-h-[44px] md:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-800 border border-slate-700 text-sky-300 text-xs font-medium transition cursor-pointer whitespace-nowrap"
            >
              <GitCompare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>+ Compare</span>
            </button>
          )}

          {onExportSelectedCsv && (
            <button
              type="button"
              onClick={onExportSelectedCsv}
              className="min-h-[44px] md:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-medium transition cursor-pointer whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Export Selected CSV</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setPickerOpen(false);
              onClear();
            }}
            className="min-h-[44px] md:min-h-[36px] inline-flex items-center px-2.5 py-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 text-xs font-medium transition cursor-pointer whitespace-nowrap"
          >
            Clear
          </button>
        </div>
      </div>
    </div>
  );
};
