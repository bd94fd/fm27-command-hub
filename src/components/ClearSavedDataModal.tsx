/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef } from 'react';
import { AlertTriangle, Download, Loader2, ShieldCheck, Trash2, X } from 'lucide-react';
import { useModalDialog } from '../hooks/useModalDialog';
import { trapTabKey } from '../utils/focusTrap';
import { SectionHeading } from './ui/SectionHeading';
import { ActionButton } from './ui/PrimaryButton';

export interface ClearSavedDataModalProps {
  clubName: string;
  hasBackupableData: boolean;
  isDemoMode?: boolean;
  isClearing: boolean;
  isExporting: boolean;
  onConfirm: () => void;
  onExportFirst?: () => void;
  onCancel: () => void;
}

const WIPED_DATA_CATEGORIES: ReadonlyArray<{ label: string; detail: string }> = [
  {
    label: 'Active campaign',
    detail: 'Squad, tactics, custom presets, staff, finances, and match log',
  },
  {
    label: 'Save history & caches',
    detail: 'Cached .fm saves, journey timeline snapshots, and Save Chronicle',
  },
  {
    label: 'Recruitment & plans',
    detail: 'Tracked targets, shortlists, transfer and contract plans, and agent quotes',
  },
  {
    label: 'Analyst & preferences',
    detail: 'Analyst chat history, custom playbooks, and Club DNA weights',
  },
];

/**
 * Unified confirmation modal for clearing saved campaign data across desktop
 * header and mobile More sheet. Summarizes affected data, offers an Export
 * Backup First guardrail for real campaigns, traps keyboard focus, and blocks
 * Escape dismissal while async storage teardown is in progress.
 */
export const ClearSavedDataModal: React.FC<ClearSavedDataModalProps> = ({
  clubName,
  hasBackupableData,
  isDemoMode = false,
  isClearing,
  isExporting,
  onConfirm,
  onExportFirst,
  onCancel,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);

  useModalDialog({
    isOpen: true,
    onClose: () => {
      if (!isClearing) onCancel();
    },
    surfaceRef,
    rootRef,
    disableEscape: isClearing,
  });

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    trapTabKey(event, surfaceRef.current, document.activeElement);
  };

  const trimmedClub = clubName.trim();
  const displayClubName =
    trimmedClub.length > 0 && !/awaiting/i.test(trimmedClub) ? trimmedClub : 'Current Campaign';
  const showExportBackupFirst = !isDemoMode && hasBackupableData && Boolean(onExportFirst);

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm pt-[calc(1rem+env(safe-area-inset-top,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pl-[calc(1rem+env(safe-area-inset-left,0px))] short-viewport:py-2"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isClearing) {
          onCancel();
        }
      }}
    >
      <div
        ref={surfaceRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="clear-saved-data-dialog-title"
        aria-describedby="clear-saved-data-dialog-description"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className="flex w-full max-w-lg max-h-[90dvh] short-viewport:max-h-full flex-col overflow-y-auto overscroll-contain rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl shadow-black/70 focus:outline-none"
      >
        <div className="shrink-0 flex items-start justify-between gap-3 border-b border-slate-800 px-4 py-4 short-viewport:py-2 sm:px-6 sm:py-5">
          <div className="min-w-0 flex-1">
            <SectionHeading
              level={2}
              scale="section"
              id="clear-saved-data-dialog-title"
              className="text-white"
            >
              Clear saved data?
            </SectionHeading>
            <p id="clear-saved-data-dialog-description" className="mt-1 text-sm text-slate-400">
              This removes all locally stored Command Hub data for{' '}
              <span className="font-medium text-slate-200">{displayClubName}</span> and returns the
              app to a clean start.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={isClearing}
            aria-label="Close clear saved data dialog"
            className="min-w-[44px] min-h-[44px] desktop-shell:min-w-[36px] desktop-shell:min-h-[36px] shrink-0 inline-flex items-center justify-center rounded-lg border border-slate-800 bg-slate-900/70 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 min-h-[11rem] desktop-shell:min-h-0 short-viewport:min-h-[11rem] overflow-y-auto overscroll-contain space-y-4 px-4 py-4 short-viewport:py-2 sm:px-6 sm:py-5">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Data that will be wiped
              </span>
              <span
                data-testid="clear-modal-club-name"
                className="rounded-md bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-200"
              >
                {displayClubName}
              </span>
            </div>

            <ul className="mt-3 space-y-2 border-t border-slate-800 pt-3 text-xs text-slate-300">
              {WIPED_DATA_CATEGORIES.map((category) => (
                <li key={category.label} className="flex flex-col gap-0.5">
                  <span className="font-semibold text-slate-100">{category.label}</span>
                  <span className="text-slate-400">{category.detail}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2 text-xs text-slate-300">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <span className="leading-relaxed">
              Your original .fm save files on this device are never modified. Privacy settings stay
              intact.
            </span>
          </div>

          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            <span className="leading-relaxed">
              {showExportBackupFirst
                ? 'This cannot be undone. Export a backup first if you want to restore this campaign later.'
                : 'This cannot be undone. You can import a .fm save or restore a backup again at any time.'}
            </span>
          </div>
        </div>

        <div className="shrink-0 flex flex-col-reverse gap-3 border-t border-slate-800 bg-slate-900/50 px-4 py-4 short-viewport:py-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-6">
          {showExportBackupFirst ? (
            <button
              type="button"
              onClick={onExportFirst}
              disabled={isExporting || isClearing}
              aria-busy={isExporting || undefined}
              className="inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2 text-center text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isExporting ? (
                <Loader2
                  className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-400"
                  aria-hidden="true"
                />
              ) : (
                <Download className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              )}
              <span>{isExporting ? 'Exporting Backup…' : 'Export Backup First'}</span>
            </button>
          ) : (
            <div className="hidden sm:block" aria-hidden="true" />
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onCancel}
              disabled={isClearing}
              className="min-h-11 max-w-full flex-1 sm:flex-initial rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-center text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              Cancel
            </button>

            <ActionButton
              variant="danger"
              onClick={onConfirm}
              disabled={isClearing}
              aria-busy={isClearing || undefined}
              className="min-h-11 max-w-full flex-1 sm:flex-initial gap-2 border border-rose-500/60 text-center"
            >
              {isClearing ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{isClearing ? 'Clearing…' : 'Clear Saved Data'}</span>
            </ActionButton>
          </div>
        </div>
      </div>
    </div>
  );
};
