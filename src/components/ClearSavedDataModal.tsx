/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AlertTriangle, Loader2, ShieldCheck, Trash2 } from 'lucide-react';
import { DestructiveConfirmModalShell } from './DestructiveConfirmModalShell';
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
  const trimmedClub = clubName.trim();
  const displayClubName =
    trimmedClub.length > 0 && !/awaiting/i.test(trimmedClub) ? trimmedClub : 'Current Campaign';
  const showExportBackupFirst = !isDemoMode && hasBackupableData && Boolean(onExportFirst);

  return (
    <DestructiveConfirmModalShell
      titleId="clear-saved-data-dialog-title"
      descriptionId="clear-saved-data-dialog-description"
      title="Clear saved data?"
      description={
        <>
          This removes all locally stored Command Hub data for{' '}
          <span className="font-medium text-slate-200">{displayClubName}</span> and returns the app
          to a clean start.
        </>
      }
      maxWidthClass="max-w-lg"
      isBusy={isClearing}
      onCancel={onCancel}
      closeButtonAriaLabel="Close clear saved data dialog"
      scrollBehavior="outer"
      exportAction={
        showExportBackupFirst && onExportFirst
          ? {
              label: 'Export Backup First',
              busyLabel: 'Exporting Backup…',
              isExporting,
              onClick: onExportFirst,
            }
          : undefined
      }
      confirmAction={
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
      }
    >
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
    </DestructiveConfirmModalShell>
  );
};
