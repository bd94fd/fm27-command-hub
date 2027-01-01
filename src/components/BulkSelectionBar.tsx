/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared bottom floating bulk action dock for ShortlistView and SquadDataTable.
 * Coordinates vertical offset with SelectionCompareDock so the two docks never overlap.
 */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Download, GitCompare, ListPlus, Plus, Star, Trash2 } from 'lucide-react';
import type { ShortlistRecord } from '../types/fm27';
import { useOptionalCompareTrayTargets } from '../context/CompareTrayContext';
import { useBottomOverlayOffset } from '../hooks/useViewportScrollOffset';
import { MobileSheetFrame } from './MobileSheetFrame';
import { PrimaryButton } from './ui/PrimaryButton';
import {
  captureEvent,
  type BulkSelectionActionValue,
  type BulkSelectionSurfaceValue,
} from '../utils/telemetry';

export interface BulkSelectionBarOffset {
  containerPositionClass: string;
  dockStacked: boolean;
}

/**
 * Pure offset contract between BulkSelectionBar and SelectionCompareDock.
 * SelectionCompareDock sits at bottom 12px (+ safe-area) on compact viewports and bottom-4 on
 * desktop-shell; when it is visible, BulkSelectionBar stacks cleanly above its live measured
 * `--bottom-overlay-compare-height` with a 12px vertical gap.
 */
export function getBulkSelectionBarOffset(hasCompareDock: boolean): BulkSelectionBarOffset {
  if (hasCompareDock) {
    return {
      containerPositionClass:
        'bottom-[calc(var(--bottom-overlay-compare-height,68px)+24px+env(safe-area-inset-bottom,0px))] desktop-shell:bottom-[calc(var(--bottom-overlay-compare-height,68px)+28px)]',
      dockStacked: true,
    };
  }
  return {
    containerPositionClass:
      'bottom-[calc(12px+env(safe-area-inset-bottom,0px))] desktop-shell:bottom-4',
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
  /** Caller surface identifier for privacy-safe bulk action telemetry. */
  surface?: BulkSelectionSurfaceValue;
}

function useSafeCompareDockVisible(override?: boolean): boolean {
  const targets = useOptionalCompareTrayTargets();
  return override ?? (targets !== null && targets.length > 0);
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
  surface = 'other',
}) => {
  const hasCompareDock = useSafeCompareDockVisible(hasCompareDockProp);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const barRef = useRef<HTMLDivElement | null>(null);
  const dialogId = useId();
  const canAssignShortlist = Boolean(onAddToShortlist || onCreateShortlistAndAdd);
  const closePicker = useCallback(() => setPickerOpen(false), []);

  useBottomOverlayOffset(
    'bulk-selection-bar',
    barRef,
    selectedCount > 0,
    `${hasCompareDock}:${selectedCount}`,
    { layer: 'bulk-bar' },
  );

  useEffect(() => {
    if (selectedCount <= 0) {
      setPickerOpen(false);
    }
  }, [selectedCount]);

  if (selectedCount <= 0) return null;

  const { containerPositionClass } = getBulkSelectionBarOffset(hasCompareDock);

  const emitBulkAction = (action: BulkSelectionActionValue) => {
    captureEvent('bulk_selection_action', {
      surface,
      action,
      selected_count: Math.max(0, Math.min(Math.round(selectedCount), 500)),
    });
  };

  const handleSelectShortlist = (shortlistId: string) => {
    emitBulkAction('add_to_shortlist');
    onAddToShortlist?.(shortlistId);
    setPickerOpen(false);
  };

  const handleQuickCreateSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = newListName.trim();
    if (!trimmed || !onCreateShortlistAndAdd) return;
    emitBulkAction('create_shortlist_and_add');
    onCreateShortlistAndAdd(trimmed, '');
    setNewListName('');
    setPickerOpen(false);
  };

  return (
    <>
      <div
        ref={barRef}
        role="region"
        aria-label="Bulk selection actions"
        data-testid="bulk-selection-bar"
        data-stacked={hasCompareDock ? 'true' : 'false'}
        className={`fixed left-1/2 -translate-x-1/2 z-40 m-0 w-[calc(100%-24px)] max-w-3xl ${containerPositionClass}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 rounded-xl bg-slate-900/95 backdrop-blur-md border border-emerald-500/60 shadow-2xl">
          <span className="text-xs font-semibold text-emerald-400 pr-2 border-r border-slate-700 whitespace-nowrap tabular-nums">
            {selectedCount} selected
          </span>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {canAssignShortlist && (
              <PrimaryButton
                size="sm"
                onClick={() => setPickerOpen((open) => !open)}
                aria-haspopup="dialog"
                aria-expanded={pickerOpen}
                aria-controls={pickerOpen ? dialogId : undefined}
                className="whitespace-nowrap"
              >
                <ListPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Add to Shortlist</span>
              </PrimaryButton>
            )}

            {onBulkPin && onBulkUnpin && (
              <button
                type="button"
                onClick={() => {
                  emitBulkAction(allSelectedPinned ? 'unpin' : 'pin');
                  if (allSelectedPinned) {
                    onBulkUnpin();
                  } else {
                    onBulkPin();
                  }
                }}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-800 border border-slate-700 text-amber-300 text-xs font-medium transition cursor-pointer whitespace-nowrap"
              >
                <Star className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{allSelectedPinned ? 'Unpin All' : 'Pin All'}</span>
              </button>
            )}

            {onBulkRemoveFromList && (
              <button
                type="button"
                onClick={() => {
                  emitBulkAction('remove');
                  onBulkRemoveFromList();
                }}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-200 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Remove</span>
              </button>
            )}

            {onBulkAddToCompare && (
              <button
                type="button"
                onClick={() => {
                  emitBulkAction('compare');
                  onBulkAddToCompare();
                }}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-800 border border-slate-700 text-sky-300 text-xs font-medium transition cursor-pointer whitespace-nowrap"
              >
                <GitCompare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>+ Compare</span>
              </button>
            )}

            {onExportSelectedCsv && (
              <button
                type="button"
                onClick={() => {
                  emitBulkAction('export_csv');
                  onExportSelectedCsv();
                }}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-medium transition cursor-pointer whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Export Selected CSV</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                emitBulkAction('clear');
                setPickerOpen(false);
                onClear();
              }}
              className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center px-3 py-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 text-xs font-medium transition cursor-pointer whitespace-nowrap"
            >
              Clear
            </button>
          </div>
        </div>
      </div>

      {canAssignShortlist && (
        <MobileSheetFrame
          isOpen={pickerOpen}
          onClose={closePicker}
          id={dialogId}
          ariaLabel="Choose custom shortlist"
          closeAriaLabel="Close shortlist picker"
          maxWidthClass="sm:max-w-lg"
          zIndexClass="z-[60]"
          hideMobileDoneFooter={Boolean(onCreateShortlistAndAdd)}
          bodyClassName="p-3 sm:p-4"
          header={
            <div className="min-h-[44px] flex items-center">
              <span className="text-xs font-semibold text-emerald-300">
                Add {selectedCount} {selectedCount === 1 ? 'player' : 'players'} to custom shortlist
              </span>
            </div>
          }
          footer={
            onCreateShortlistAndAdd ? (
              <form
                onSubmit={handleQuickCreateSubmit}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  value={newListName}
                  onChange={(e) => setNewListName(e.target.value)}
                  placeholder="New shortlist name…"
                  aria-label="New shortlist name"
                  className="flex-1 min-w-[160px] min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 surface-recessed px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <PrimaryButton size="sm" type="submit" disabled={!newListName.trim()}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Create &amp; Add
                </PrimaryButton>
              </form>
            ) : undefined
          }
        >
          {shortlists.length > 0 && onAddToShortlist ? (
            <div className="flex flex-wrap gap-2">
              {shortlists.map((list) => (
                <button
                  key={list.id}
                  type="button"
                  onClick={() => handleSelectShortlist(list.id)}
                  className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 hover:border-emerald-500/50 hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition cursor-pointer"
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
        </MobileSheetFrame>
      )}
    </>
  );
};
