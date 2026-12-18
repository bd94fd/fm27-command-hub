/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Read-only slide-over Squad Audit drawer for imported FM27 FMF v8 set-piece routines (R447).
 */

import React, { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, FileWarning, Shield, Upload, X } from 'lucide-react';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import type { ImportedRoutineAuditResult } from '../utils/fmfSetPieceExporter';

export interface ImportedRoutineErrorState {
  filename: string;
  message: string;
}

export interface SetPieceImportAuditDrawerProps {
  open: boolean;
  audit: ImportedRoutineAuditResult | null;
  error: ImportedRoutineErrorState | null;
  clubName: string;
  onClose: () => void;
  onImportAnother: () => void;
}

export const SetPieceImportAuditDrawer: React.FC<SetPieceImportAuditDrawerProps> = ({
  open,
  audit,
  error,
  clubName,
  onClose,
  onImportAnother,
}) => {
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const displayFilename = audit?.filename ?? error?.filename ?? 'routine.fmf';

  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="presentation">
      {/* Subtle Backdrop keeping main Set Pieces workspace visible */}
      <div
        className="fixed inset-0 bg-slate-950/60 transition-opacity"
        aria-hidden="true"
        onClick={onClose}
      />

      {/* Right-Hand Slide-Over Drawer */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="fmf-import-audit-title"
        className="relative z-10 flex h-full w-full sm:w-[460px] flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl"
      >
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1.5">
            <SectionHeading
              id="fmf-import-audit-title"
              level={2}
              scale="card"
              className="text-slate-900 dark:text-slate-100"
            >
              Imported Routine Audit
            </SectionHeading>
            <div className="font-mono text-xs text-slate-600 dark:text-slate-300 truncate">
              {displayFilename}
            </div>
            {audit && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <StatusBadge tone="neutral" size="xs">
                  FMF v{audit.archive.version} · Rev {audit.archive.revision}
                </StatusBadge>
                <StatusBadge tone="info" size="xs">
                  {audit.archive.categoryLabel}
                </StatusBadge>
                <StatusBadge tone="neutral" size="xs">
                  Freq: {audit.archive.frequencyLabel}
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
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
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
                    Unable to decode FMF v8 routine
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
              <button
                type="button"
                onClick={onImportAnother}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Choose Another File</span>
              </button>
            </div>
          ) : audit ? (
            <>
              {/* Decoded Handler & Read-Only Banner */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Shield
                    className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="font-mono text-slate-700 dark:text-slate-200 truncate">
                    {audit.archive.handler}
                  </span>
                </div>
                <span className="type-meta text-slate-600 dark:text-slate-400 shrink-0">
                  Read-only · {clubName}
                </span>
              </div>

              {/* Compact 3-Column Summary Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
                <div className="space-y-0.5 min-w-0">
                  <div className="type-meta text-slate-600 dark:text-slate-400">Delivery</div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 break-words">
                    {audit.archive.deliveryLabel}
                  </div>
                </div>
                <div className="space-y-0.5 min-w-0 sm:border-l sm:border-slate-200 dark:sm:border-slate-800 sm:pl-2.5">
                  <div className="type-meta text-slate-600 dark:text-slate-400">Taker Foot</div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 break-words">
                    {audit.archive.takerFootLabel}
                  </div>
                </div>
                <div className="space-y-0.5 min-w-0 sm:border-l sm:border-slate-200 dark:sm:border-slate-800 sm:pl-2.5">
                  <div className="type-meta text-slate-600 dark:text-slate-400">Fit Score</div>
                  <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {audit.matchedCount} of {audit.totalSlots} Slots Matched
                  </div>
                </div>
              </div>

              {/* Side-by-Side Slot Comparison List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Imported Role Slots vs. Squad Specialists
                  </span>
                  <span className="font-mono type-meta text-slate-600 dark:text-slate-400 tabular-nums">
                    {audit.matchedCount} Match · {audit.gapCount} Gap
                  </span>
                </div>

                {audit.rows.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-4 text-xs text-slate-600 dark:text-slate-400">
                    No active role slots were encoded in this routine stream.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50 dark:bg-slate-900/70 overflow-hidden">
                    {audit.rows.map((row) => (
                      <div
                        key={`${row.slotCode}-${row.instruction}`}
                        className="px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                              {row.slotCode}
                            </span>
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {row.roleGroup}
                            </span>
                          </div>
                          <div className="text-xs text-slate-600 dark:text-slate-400 truncate">
                            {row.instruction}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {row.specialistName}
                            </div>
                            <div className="font-mono type-meta text-slate-600 dark:text-slate-300 tabular-nums">
                              {row.visibleMetrics}
                            </div>
                          </div>
                          <StatusBadge
                            tone={row.status === 'match' ? 'positive' : 'warning'}
                            size="xs"
                            title={row.fitReason}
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
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>

        {/* Drawer Footer */}
        <div className="px-5 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onImportAnother}
            className="flex-1 min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Import Another File</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            Close Audit
          </button>
        </div>
      </aside>
    </div>
  );
};
