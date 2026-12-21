/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef } from 'react';
import { AlertTriangle, ArrowRight, Download, Info, Loader2, Upload } from 'lucide-react';
import { useModalDialog } from '../hooks/useModalDialog';
import { trapTabKey } from '../utils/focusTrap';
import type { BackupComparisonSummary, PendingBackupRestore } from '../hooks/useBackupTransfer';
import { SectionHeading } from './ui/SectionHeading';
import { PrimaryButton } from './ui/PrimaryButton';

export interface BackupRestoreConfirmModalProps {
  pending: PendingBackupRestore;
  isDemoMode?: boolean;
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
  isLegacyIncoming?: boolean;
}

function ComparisonCard({
  label,
  badge,
  summary,
  variant,
  isLegacyIncoming = false,
}: ComparisonCardProps) {
  const isIncoming = variant === 'incoming';
  const companion = summary.companionSummary;
  const totalPlanMoves = companion ? companion.transferPlanMoves + companion.contractDecisions : 0;

  return (
    <div
      className={
        isIncoming
          ? 'min-w-0 rounded-xl border border-sky-500/40 bg-sky-950/20 p-4 ring-1 ring-sky-500/15'
          : 'min-w-0 rounded-xl border border-slate-800 bg-slate-900/70 p-4'
      }
      data-testid={isIncoming ? 'incoming-backup-card' : 'current-campaign-card'}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={
            isIncoming
              ? 'text-xs font-semibold uppercase tracking-wider text-sky-400'
              : 'text-xs font-semibold uppercase tracking-wider text-slate-400'
          }
        >
          {label}
        </span>
        <span
          className={
            isIncoming
              ? 'rounded-md bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-300'
              : 'rounded-md bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-300'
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
        className={`mt-3 space-y-1.5 border-t pt-3 text-xs text-slate-300 ${
          isIncoming ? 'border-sky-500/20' : 'border-slate-800'
        }`}
      >
        <li className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
          <span className="text-slate-400">Squad</span>
          <span className={`font-medium ${isIncoming ? 'text-white' : 'text-slate-200'}`}>
            {formatPlural(summary.playerCount, 'player', 'players')}
          </span>
        </li>
        <li className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
          <span className="text-slate-400">Matches</span>
          <span className={`font-medium ${isIncoming ? 'text-white' : 'text-slate-200'}`}>
            {formatPlural(summary.matchCount, 'match', 'matches')}
          </span>
        </li>
        <li className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
          <span className="text-slate-400">Scouting</span>
          <span className={`font-medium ${isIncoming ? 'text-white' : 'text-slate-200'}`}>
            {formatPlural(summary.trackedTargetsCount, 'tracked target', 'tracked targets')}
          </span>
        </li>
        <li className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
          <span className="text-slate-400">Timeline</span>
          <span className={`font-medium ${isIncoming ? 'text-white' : 'text-slate-200'}`}>
            {formatPlural(summary.saveHistoryCount, 'journey snapshot', 'journey snapshots')}
          </span>
        </li>
        <li className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
          <span className="text-slate-400">Save Chronicle</span>
          <span className={`font-medium ${isIncoming ? 'text-white' : 'text-slate-200'}`}>
            {formatPlural(summary.chronicleChaptersCount ?? 0, 'chapter', 'chapters')}
          </span>
        </li>
      </ul>

      {(companion || isLegacyIncoming) && (
        <div
          className={`mt-3 border-t pt-3 ${isIncoming ? 'border-sky-500/20' : 'border-slate-800'}`}
        >
          <div
            className={`mb-2 text-xs font-semibold uppercase tracking-wider ${
              isIncoming ? 'text-sky-300' : 'text-slate-400'
            }`}
          >
            Companion Data
          </div>
          {companion ? (
            <ul className="space-y-1 text-xs">
              <li className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                <span className="text-slate-400">Plans</span>
                <span className={`text-right ${isIncoming ? 'text-slate-100' : 'text-slate-300'}`}>
                  {formatPlural(
                    totalPlanMoves,
                    'transfer & contract move',
                    'transfer & contract moves',
                  )}
                </span>
              </li>
              <li className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                <span className="text-slate-400">Playbooks</span>
                <span className={`text-right ${isIncoming ? 'text-slate-100' : 'text-slate-300'}`}>
                  {formatPlural(companion.customPlaybooks, 'custom playbook', 'custom playbooks')} ·{' '}
                  {companion.hasCustomDna ? 'Custom DNA' : 'Default DNA'}
                </span>
              </li>
              <li className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                <span className="text-slate-400">Chats &amp; Quotes</span>
                <span className={`text-right ${isIncoming ? 'text-slate-100' : 'text-slate-300'}`}>
                  {formatPlural(companion.analystChatTurns, 'analyst turn', 'analyst turns')} ·{' '}
                  {formatPlural(companion.agentQuotes, 'quote', 'quotes')}
                </span>
              </li>
              <li className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                <span className="text-slate-400">Archives</span>
                <span className={`text-right ${isIncoming ? 'text-slate-100' : 'text-slate-300'}`}>
                  {companion.progressionSnapshots} progression · {companion.matchdayChecklists}{' '}
                  matchday
                </span>
              </li>
            </ul>
          ) : (
            <p className="text-xs leading-relaxed text-slate-400">
              Not included in this older backup — your current saved plans, playbooks, notes, and
              history will be cleared.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Pre-commit confirmation modal comparing the active campaign with an incoming
 * JSON backup file before mutating storage or React state.
 */
export const BackupRestoreConfirmModal: React.FC<BackupRestoreConfirmModalProps> = ({
  pending,
  isDemoMode = false,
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
    initialFocus: 'surface',
  });

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    trapTabKey(event, surfaceRef.current, document.activeElement);
  };

  const isSavedDeviceCampaign = Boolean(isDemoMode || pending.replacesSavedDeviceCampaign);
  const isLegacyBackup = pending.backup.companionStores === undefined;
  const incomingBadge = isLegacyBackup ? 'Older Backup' : 'Full Backup';
  const currentClubKey = pending.currentSummary.clubName.trim().toLowerCase();
  const incomingClubKey = pending.incomingSummary.clubName.trim().toLowerCase();
  const isDifferentClub =
    currentClubKey.length > 0 && incomingClubKey.length > 0 && currentClubKey !== incomingClubKey;

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm"
      style={{
        paddingTop: 'calc(1rem + env(safe-area-inset-top, 0px))',
        paddingRight: 'calc(1rem + env(safe-area-inset-right, 0px))',
        paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))',
        paddingLeft: 'calc(1rem + env(safe-area-inset-left, 0px))',
      }}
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
        className="flex w-full max-w-2xl max-h-[90dvh] short-viewport:max-h-full flex-col overflow-hidden overscroll-contain rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl shadow-black/70 focus:outline-none"
      >
        <div className="shrink-0 border-b border-slate-800 px-4 py-4 short-viewport:py-2 sm:px-6 sm:py-5">
          <SectionHeading
            level={2}
            scale="section"
            id="backup-restore-dialog-title"
            className="text-white"
          >
            {isSavedDeviceCampaign
              ? 'Replace saved campaign on this device?'
              : 'Replace active campaign?'}
          </SectionHeading>
          <p id="backup-restore-dialog-description" className="mt-1 text-sm text-slate-400">
            {isSavedDeviceCampaign
              ? isLegacyBackup
                ? 'You are viewing Demo Mode (Sample Club FC), but this device has a saved campaign. Confirming will exit Demo Mode. Restoring this older backup will replace your saved squad, tracked targets, and journey history on this device, and clear your saved plans, playbooks, notes, and history.'
                : 'You are viewing Demo Mode (Sample Club FC), but this device has a saved campaign. Confirming will exit Demo Mode and replace your saved campaign on this device rather than Sample Club FC.'
              : isLegacyBackup
                ? 'Restoring this older backup will replace your current squad, tracked targets, and journey history, and clear your saved plans, playbooks, notes, and history.'
                : 'Restoring this backup will replace your current squad, tracked targets, journey timeline, and saved plans, playbooks, notes, and history.'}
          </p>
        </div>

        <div
          data-scrollable-sheet-body="true"
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5 space-y-4"
        >
          <div className="grid grid-cols-1 items-stretch gap-3 md:grid-cols-[1fr_auto_1fr]">
            <ComparisonCard
              label={isSavedDeviceCampaign ? 'Saved Campaign on This Device' : 'Current Campaign'}
              badge={isSavedDeviceCampaign ? 'Saved on Device' : 'Active'}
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
              badge={incomingBadge}
              summary={pending.incomingSummary}
              variant="incoming"
              isLegacyIncoming={isLegacyBackup}
            />
          </div>

          {isDifferentClub && (
            <div
              data-testid="cross-club-warning"
              className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-200"
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
                aria-hidden="true"
              />
              <span className="leading-relaxed">
                Switching clubs: you are replacing {pending.currentSummary.clubName} with a backup
                from {pending.incomingSummary.clubName}.
              </span>
            </div>
          )}

          {isLegacyBackup && (
            <div
              data-testid="legacy-backup-notice"
              className="flex items-start gap-2.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200"
            >
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />
              <span className="leading-relaxed">
                Older backup file: saved plans, playbooks, agent quotes, analyst chats, Club DNA,
                progression, and matchday archives are not included and will be cleared on restore.
              </span>
            </div>
          )}

          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span className="leading-relaxed">
              {isSavedDeviceCampaign
                ? `Confirming will exit Demo Mode. Your saved campaign (${pending.currentSummary.clubName}) on this device will be overwritten, not Demo Mode (Sample Club FC). You can export a backup of your saved campaign first.`
                : `Unsaved changes in ${pending.currentSummary.clubName} will be overwritten. You can export a backup first.`}
            </span>
          </div>
        </div>

        <div className="shrink-0 flex flex-col-reverse gap-3 border-t border-slate-800 bg-slate-900/50 px-4 py-4 short-viewport:py-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-6">
          <button
            type="button"
            onClick={onExportFirst}
            disabled={isExporting || isRestoring}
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
            <span>{isExporting ? 'Exporting Backup…' : 'Export Current Backup First'}</span>
          </button>

          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onCancel}
              disabled={isRestoring}
              className="min-h-11 max-w-full flex-1 sm:flex-initial rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-center text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              Cancel
            </button>

            <PrimaryButton
              onClick={onConfirm}
              disabled={isRestoring}
              aria-busy={isRestoring || undefined}
              className="min-h-11 max-w-full flex-1 sm:flex-initial text-center"
            >
              {isRestoring ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {isRestoring
                  ? 'Restoring…'
                  : isSavedDeviceCampaign
                    ? 'Replace Saved Campaign'
                    : 'Replace Active Save'}
              </span>
            </PrimaryButton>
          </div>
        </div>
      </div>
    </div>
  );
};
