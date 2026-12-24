/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Read-only slide-over Squad Audit drawer for imported FM27 FMF v8 set-piece routines (R447).
 */

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileWarning, Pencil, Shield, Upload, X } from 'lucide-react';
import { useModalDialog } from '../hooks/useModalDialog';
import { useInlineConfirm } from '../hooks/useInlineConfirm';
import { trapTabKey } from '../utils/focusTrap';
import { captureEvent } from '../utils/telemetry';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import { ActionButton, PrimaryButton } from './ui/PrimaryButton';
import type { SetPieceCategoryKey } from '../types/fm27';
import type {
  ImportedRoutineAuditResult,
  ImportedRoutineEntryAudit,
} from '../utils/fmfSetPieceExporter';

export interface ImportedRoutineErrorState {
  filename: string;
  message: string;
}

export interface SetPieceOverwriteTarget {
  variantCount: number;
  replacedVariantName: string;
}

export interface SetPieceImportAuditDrawerProps {
  open: boolean;
  audit: ImportedRoutineAuditResult | null;
  error: ImportedRoutineErrorState | null;
  clubName: string;
  onClose: () => void;
  onImportAnother: () => void;
  onLoadIntoEditor?: (entryIndex: number) => void;
  overwriteTargetByCategory?: Partial<Record<SetPieceCategoryKey, SetPieceOverwriteTarget>>;
}

export const SetPieceImportAuditDrawer: React.FC<SetPieceImportAuditDrawerProps> = ({
  open,
  audit,
  error,
  clubName,
  onClose,
  onImportAnother,
  onLoadIntoEditor,
  overwriteTargetByCategory,
}) => {
  const [selectedRoutineIndex, setSelectedRoutineIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLElement | null>(null);

  const overwriteConfirm = useInlineConfirm<number>({
    armedMessage:
      'Category already has 3 variants. Activate Replace Variant to overwrite the existing routine, or press Escape or Cancel.',
    cancelledMessage: 'Load into editor cancelled. Existing variants kept.',
    confirmedMessage: 'Imported routine loaded into editor.',
    focusConfirmOnArm: true,
    restoreFocusOnCancel: true,
    escapeEnabled: true,
  });
  const cancelOverwriteConfirm = overwriteConfirm.cancel;

  useEffect(() => {
    setSelectedRoutineIndex(0);
    cancelOverwriteConfirm({ restoreFocus: false, silent: true });
  }, [audit, cancelOverwriteConfirm]);

  useEffect(() => {
    cancelOverwriteConfirm({ restoreFocus: false, silent: true });
  }, [selectedRoutineIndex, open, cancelOverwriteConfirm]);

  useModalDialog({
    isOpen: open,
    onClose,
    surfaceRef,
    rootRef,
  });

  if (!open) return null;

  const displayFilename = audit?.filename ?? error?.filename ?? 'routine.fmf';
  const routines: ImportedRoutineEntryAudit[] = audit
    ? audit.routines && audit.routines.length > 0
      ? audit.routines
      : [
          {
            entryName: audit.archive.title || audit.archive.categoryLabel,
            category: audit.archive.category,
            categoryLabel: audit.archive.categoryLabel,
            extension: audit.archive.extension,
            title: audit.archive.title,
            deliveryLabel: audit.archive.deliveryLabel,
            takerFootLabel: audit.archive.takerFootLabel,
            frequency: audit.archive.frequency,
            frequencyLabel: audit.archive.frequencyLabel,
            matchedCount: audit.matchedCount,
            gapCount: audit.gapCount,
            totalSlots: audit.totalSlots,
            rows: audit.rows,
          },
        ]
    : [];
  const safeRoutineIndex =
    selectedRoutineIndex >= 0 && selectedRoutineIndex < routines.length ? selectedRoutineIndex : 0;
  const activeRoutine = routines[safeRoutineIndex] ?? null;
  const isPackOrMulti = Boolean(
    audit && (audit.archive.isPack || audit.archive.entryCount > 1 || routines.length > 1),
  );
  const entryErrors = audit?.entryErrors ?? [];
  const totalPackEntries = audit ? Math.max(audit.archive.entryCount, routines.length) : 0;
  const displayRoutineTitle = activeRoutine
    ? activeRoutine.title.trim() ||
      (!audit?.archive.isPack ? (audit?.archive.title.trim() ?? '') : '') ||
      activeRoutine.categoryLabel
    : '';
  const activeOverwriteTarget = activeRoutine
    ? (overwriteTargetByCategory?.[activeRoutine.category] ?? null)
    : null;
  const previewModeLabel = onLoadIntoEditor ? 'Audit preview' : 'Read-only';

  const handleLoadClick = () => {
    if (!onLoadIntoEditor) return;
    if (activeOverwriteTarget) {
      overwriteConfirm.arm(safeRoutineIndex);
      return;
    }
    onLoadIntoEditor(safeRoutineIndex);
  };

  const handleConfirmOverwrite = () => {
    if (!onLoadIntoEditor) return;
    overwriteConfirm.complete(
      activeOverwriteTarget
        ? `Replaced "${activeOverwriteTarget.replacedVariantName}" with "${displayRoutineTitle}".`
        : 'Imported routine loaded into editor.',
    );
    onLoadIntoEditor(safeRoutineIndex);
  };

  return (
    <div ref={rootRef} className="fixed inset-0 z-[60] flex justify-end" role="presentation">
      {/* Subtle Backdrop keeping main Set Pieces workspace visible */}
      <div
        className="fixed inset-0 bg-slate-950/75 transition-opacity"
        aria-hidden="true"
        onClick={onClose}
      />

      {/* Right-Hand Slide-Over Drawer */}
      <aside
        ref={surfaceRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="fmf-import-audit-title"
        tabIndex={-1}
        onKeyDown={(event) => trapTabKey(event, surfaceRef.current, document.activeElement)}
        className="relative z-10 flex h-full max-h-full short-viewport:max-h-full w-full sm:w-[460px] flex-col overflow-y-auto overscroll-contain bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl outline-none"
      >
        {/* Drawer Header */}
        <div className="px-5 py-4 short-viewport:py-2 pt-[calc(1rem+env(safe-area-inset-top))] short-viewport:pt-[calc(0.5rem+env(safe-area-inset-top))] border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1.5">
            <SectionHeading
              id="fmf-import-audit-title"
              level={2}
              scale="section"
              className="text-slate-900 dark:text-slate-100"
            >
              Imported Routine Audit
            </SectionHeading>
            <div className="font-mono text-xs text-slate-600 dark:text-slate-300 truncate">
              {displayFilename}
            </div>
            {audit && activeRoutine && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <StatusBadge tone="neutral" size="xs">
                  {audit.archive.isPack ? 'FM27 Routine Pack' : 'FM27 Routine'}
                </StatusBadge>
                {isPackOrMulti && (
                  <StatusBadge tone="neutral" size="xs">
                    {entryErrors.length > 0
                      ? `${routines.length} of ${totalPackEntries} Routines`
                      : `${routines.length} ${routines.length === 1 ? 'Routine' : 'Routines'}`}
                  </StatusBadge>
                )}
                <StatusBadge tone="info" size="xs">
                  {activeRoutine.categoryLabel}
                </StatusBadge>
                <StatusBadge tone="neutral" size="xs">
                  Freq: {activeRoutine.frequencyLabel}
                </StatusBadge>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close audit drawer"
            className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 min-h-[11rem] desktop-shell:min-h-0 short-viewport:min-h-[11rem] overflow-y-auto overscroll-contain p-5 short-viewport:py-2 space-y-4">
          {error ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-slate-900/70 p-4 space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <FileWarning
                  className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1 min-w-0">
                  <div className="text-sm font-semibold text-rose-800 dark:text-rose-300">
                    Could not import set-piece file
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 break-words leading-relaxed">
                    {error.message}
                  </p>
                </div>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Select a valid FM27 set-piece archive (.acspr, .dcspr, .afkspr, .dfkspr, .tispr, or
                .fmf). Your current squad and saved routines were not modified.
              </p>
              <PrimaryButton size="sm" onClick={onImportAnother} className="gap-2">
                <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Choose Another File</span>
              </PrimaryButton>
            </div>
          ) : audit && activeRoutine ? (
            <>
              {/* Partial Pack Decode Warning */}
              {entryErrors.length > 0 && (
                <div
                  role="status"
                  className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-slate-900/70 p-3 space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle
                      className="h-4 w-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="text-xs font-semibold text-amber-900 dark:text-amber-300">
                        {entryErrors.length === 1
                          ? '1 routine in this pack could not be read'
                          : `${entryErrors.length} routines in this pack could not be read`}
                      </div>
                      <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                        {entryErrors.map((entryError, idx) => (
                          <li key={`${entryError.entryName}-${idx}`} className="break-words">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {entryError.entryName}
                              {entryError.extension}
                            </span>
                            : {entryError.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {/* Pack Summary & Routine Switcher */}
              {isPackOrMulti && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Pack Routines ({routines.length} of {totalPackEntries})
                    </span>
                    <span className="font-mono type-meta text-slate-600 dark:text-slate-300 tabular-nums">
                      {audit.totalMatchedCount} of {audit.totalPackSlots} total slots matched
                    </span>
                  </div>
                  <div
                    role="group"
                    aria-label="Imported pack routines"
                    className="flex flex-wrap gap-1.5"
                  >
                    {routines.map((entry, idx) => {
                      const isSelected = idx === safeRoutineIndex;
                      return (
                        <button
                          key={`${entry.entryName}-${idx}`}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => {
                            if (idx !== safeRoutineIndex) {
                              captureEvent('set_piece_audit_routine_switched', {
                                category: entry.category,
                              });
                            }
                            setSelectedRoutineIndex(idx);
                          }}
                          className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                            isSelected
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span className="truncate max-w-[180px]">{entry.categoryLabel}</span>
                          <span
                            className={`font-mono type-meta tabular-nums ${
                              isSelected
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {entry.matchedCount}/{entry.totalSlots}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Routine Name & Read-Only Banner */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Shield
                    className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {displayRoutineTitle}
                  </span>
                </div>
                <span className="type-meta text-slate-600 dark:text-slate-400 shrink-0">
                  {previewModeLabel} · {clubName}
                </span>
              </div>

              {/* Compact 3-Column Summary Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
                <div className="space-y-0.5 min-w-0">
                  <div className="type-meta text-slate-600 dark:text-slate-400">Delivery</div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 break-words">
                    {activeRoutine.deliveryLabel}
                  </div>
                </div>
                <div className="space-y-0.5 min-w-0 sm:border-l sm:border-slate-200 dark:sm:border-slate-800 sm:pl-2.5">
                  <div className="type-meta text-slate-600 dark:text-slate-400">Taker Foot</div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 break-words">
                    {activeRoutine.takerFootLabel}
                  </div>
                </div>
                <div className="space-y-0.5 min-w-0 sm:border-l sm:border-slate-200 dark:sm:border-slate-800 sm:pl-2.5">
                  <div className="type-meta text-slate-600 dark:text-slate-400">Fit Score</div>
                  <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {activeRoutine.matchedCount} of {activeRoutine.totalSlots} Slots Matched
                  </div>
                </div>
              </div>

              {/* Side-by-Side Slot Comparison List */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Imported Role Slots vs. Squad Specialists
                  </span>
                  <span className="font-mono type-meta text-slate-600 dark:text-slate-400 tabular-nums">
                    {activeRoutine.matchedCount} Match · {activeRoutine.gapCount} Gap
                  </span>
                </div>

                {activeRoutine.rows.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-4 text-xs text-slate-600 dark:text-slate-400">
                    No active role slots were found in this routine file.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50 dark:bg-slate-900/70 overflow-hidden">
                    {activeRoutine.rows.map((row, idx) => (
                      <div
                        key={`${row.slotCode}-${row.instruction}-${idx}`}
                        className="px-4 py-3 space-y-1.5"
                      >
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0">
                                {row.slotCode}
                              </span>
                              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 break-words">
                                {row.roleGroup}
                              </span>
                            </div>
                            <div className="text-xs text-slate-600 dark:text-slate-400 break-words">
                              {row.instruction}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap sm:justify-end sm:shrink-0">
                            <div className="min-w-0 text-left sm:text-right">
                              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 break-words">
                                {row.specialistName}
                              </div>
                              <div className="font-mono type-meta text-slate-600 dark:text-slate-300 tabular-nums break-words">
                                {row.visibleMetrics}
                              </div>
                            </div>
                            <StatusBadge
                              tone={row.status === 'match' ? 'positive' : 'warning'}
                              size="xs"
                              icon={
                                row.status === 'match' ? (
                                  <CheckCircle2 className="h-3 w-3" />
                                ) : (
                                  <AlertTriangle className="h-3 w-3" />
                                )
                              }
                            >
                              {row.status === 'match' ? 'Match' : 'Gap'}
                            </StatusBadge>
                          </div>
                        </div>

                        <div className="type-meta text-slate-600 dark:text-slate-400 leading-snug break-words">
                          {row.fitReason}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>

        {/* Drawer Footer */}
        <div className="px-5 py-4 short-viewport:py-2 pb-[calc(1rem+env(safe-area-inset-bottom))] short-viewport:pb-[calc(0.5rem+env(safe-area-inset-bottom))] border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
          {overwriteConfirm.armed && activeOverwriteTarget && (
            <div
              data-testid="audit-overwrite-confirm"
              className="w-full rounded-xl border border-amber-500/45 bg-amber-500/10 px-3 py-2 space-y-2"
            >
              <p className="text-xs font-medium text-amber-900 dark:text-amber-200 leading-relaxed">
                {activeRoutine?.categoryLabel} already has {activeOverwriteTarget.variantCount}{' '}
                variants. Loading will replace &ldquo;{activeOverwriteTarget.replacedVariantName}
                &rdquo;.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <ActionButton
                  ref={overwriteConfirm.confirmRef}
                  type="button"
                  variant="warning"
                  size="sm"
                  onClick={handleConfirmOverwrite}
                  className="min-h-[44px] desktop-shell:min-h-[36px]"
                >
                  Replace Variant
                </ActionButton>
                <button
                  type="button"
                  onClick={() => overwriteConfirm.cancel()}
                  className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div {...overwriteConfirm.statusRegionProps} className="sr-only">
            {overwriteConfirm.statusMessage}
          </div>

          <button
            type="button"
            onClick={onImportAnother}
            className="flex-1 min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Import Another File</span>
          </button>
          {audit && activeRoutine && !error && onLoadIntoEditor && (
            <PrimaryButton
              ref={overwriteConfirm.triggerRef}
              size="sm"
              onClick={handleLoadClick}
              className="flex-1 gap-1.5"
            >
              <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Load into Editor</span>
            </PrimaryButton>
          )}
          <PrimaryButton size="sm" onClick={onClose} className="flex-1">
            Close Audit
          </PrimaryButton>
        </div>
      </aside>
    </div>
  );
};
