/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef } from 'react';
import { AlertTriangle, ArrowRight, Download, Loader2, Upload } from 'lucide-react';
import { useModalDialog } from '../hooks/useModalDialog';
import { trapTabKey } from '../utils/focusTrap';
import type { BackupComparisonSummary, PendingBackupRestore } from '../hooks/useBackupTransfer';
import { SectionHeading } from './ui/SectionHeading';

export interface BackupRestoreConfirmModalProps {
  pending: PendingBackupRestore;
  isRestoring: boolean;
  isExporting: boolean;
  onConfirm: () => void;
  onExportFirst: () => void;
  onCancel: () => void;
}

function formatPlural(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

interface ComparisonCardProps {
  label: string;
  badge: string;
  summary: BackupComparisonSummary;
  variant: 'current' | 'incoming';
}

function ComparisonCard({ label, badge, summary, variant }: ComparisonCardProps) {
  const isIncoming = variant === 'incoming';
  return (
    <div
      className={
        isIncoming
          ? 'rounded-xl border border-blue-500/40 bg-blue-950/20 p-4 ring-1 ring-blue-500/15'
          : 'rounded-xl border border-slate-800 bg-slate-900/70 p-4'
      }
      data-testid={isIncoming ? 'incoming-backup-card' : 'current-campaign-card'}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={
            isIncoming
              ? 'text-xs font-semibold uppercase tracking-wider text-blue-400'
              : 'text-xs font-semibold uppercase tracking-wider text-slate-400'
          }
        >
          {label}
        </span>
        <span
          className={
            isIncoming
              ? 'rounded-full bg-blue-500/15 px-2 py-0.5 text-xs font-medium text-blue-300'
              : 'rounded-full bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-300'
          }
        >
          {badge}
        </span>
      </div>

      <div className="mt-2.5">
        <SectionHeading level={3} scale="card" className="text-white truncate">
          {summary.clubName}
        </SectionHeading>
        <p className="text-xs text-slate-400">Save date: {summary.saveDate}</p>
      </div>

      <ul
        className={`mt-3.5 space-y-1.5 border-t pt-3 text-xs text-slate-300 ${
          isIncoming ? 'border-blue-500/20' : 'border-slate-800'
        }`}
      >
        <li className="flex items-center justify-between gap-2">
          <span className="text-slate-400">Squad</span>
          <span className={`font-medium ${isIncoming ? 'text-white' : 'text-slate-200'}`}>
            {formatPlural(summary.playerCount, 'player', 'players')}
          </span>
        </li>
        <li className="flex items-center justify-between gap-2">
          <span className="text-slate-400">Matches</span>
          <span className={`font-medium ${isIncoming ? 'text-white' : 'text-slate-200'}`}>
            {formatPlural(summary.matchCount, 'match', 'matches')}
          </span>
        </li>
        <li className="flex items-center justify-between gap-2">
          <span className="text-slate-400">Scouting</span>
          <span className={`font-medium ${isIncoming ? 'text-white' : 'text-slate-200'}`}>
            {formatPlural(summary.trackedTargetsCount, 'tracked target', 'tracked targets')}
          </span>
        </li>
        <li className="flex items-center justify-between gap-2">
          <span className="text-slate-400">Timeline</span>
          <span className={`font-medium ${isIncoming ? 'text-white' : 'text-slate-200'}`}>
            {formatPlural(summary.saveHistoryCount, 'journey snapshot', 'journey snapshots')}
          </span>
        </li>
      </ul>
    </div>
  );
}

/**
 * Pre-commit confirmation modal comparing the active campaign with an incoming
 * JSON backup file before mutating storage or React state.
 */
export const BackupRestoreConfirmModal: React.FC<BackupRestoreConfirmModalProps> = ({
  pending,
  isRestoring,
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
      if (!isRestoring) onCancel();
    },
    surfaceRef,
    rootRef,
    disableEscape: isRestoring,
  });

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    trapTabKey(event, surfaceRef.current, document.activeElement);
  };

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isRestoring) {
          onCancel();
        }
      }}
    >
      <div
        ref={surfaceRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="backup-restore-dialog-title"
        aria-describedby="backup-restore-dialog-description"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className="flex w-full max-w-2xl max-h-[90dvh] flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl shadow-black/70 focus:outline-none"
      >
        <div className="shrink-0 border-b border-slate-800 px-6 py-4 sm:py-5">
          <SectionHeading
            level={2}
            scale="section"
            id="backup-restore-dialog-title"
            className="text-white"
          >
            Replace active campaign?
          </SectionHeading>
          <p id="backup-restore-dialog-description" className="mt-1 text-sm text-slate-400">
            Restoring this backup will replace your current squad, tracked targets, and journey
            history.
          </p>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 sm:py-5 space-y-4">
          <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-[1fr_auto_1fr]">
            <ComparisonCard
              label="Current Campaign"
              badge="Active"
              summary={pending.currentSummary}
              variant="current"
            />

            <div className="flex items-center justify-center py-1 md:py-0" aria-hidden="true">
              <div className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-800 bg-slate-900 text-slate-400">
                <ArrowRight className="h-4 w-4 rotate-90 md:rotate-0" />
              </div>
            </div>

            <ComparisonCard
              label="Incoming Backup"
              badge="Backup"
              summary={pending.incomingSummary}
              variant="incoming"
            />
          </div>

          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-300"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span>
              Unsaved changes in {pending.currentSummary.clubName} will be overwritten. You can
              export a backup first.
            </span>
          </div>
        </div>

        <div className="shrink-0 flex flex-col-reverse gap-3 border-t border-slate-800 bg-slate-900/50 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={onExportFirst}
            disabled={isExporting || isRestoring}
            aria-busy={isExporting || undefined}
            className="inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800/70 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isExporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            )}
            <span>{isExporting ? 'Exporting Backup…' : 'Export Current Backup First'}</span>
          </button>

          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onCancel}
              disabled={isRestoring}
              className="min-h-[38px] rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              Cancel
            </button>

            <button
              type="button"
              onClick={onConfirm}
              disabled={isRestoring}
              aria-busy={isRestoring || undefined}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isRestoring ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{isRestoring ? 'Restoring…' : 'Replace Active Save'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
