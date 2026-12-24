/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef } from 'react';
import { Download, Loader2, X } from 'lucide-react';
import { useModalDialog } from '../hooks/useModalDialog';
import { trapTabKey } from '../utils/focusTrap';
import { SectionHeading } from './ui/SectionHeading';

export interface DestructiveConfirmExportAction {
  label: string;
  busyLabel: string;
  isExporting: boolean;
  onClick: () => void;
}

export interface DestructiveConfirmModalShellProps {
  titleId: string;
  descriptionId: string;
  title: React.ReactNode;
  description: React.ReactNode;
  maxWidthClass: string;
  isBusy: boolean;
  onCancel: () => void;
  closeButtonAriaLabel?: string;
  exportAction?: DestructiveConfirmExportAction;
  confirmAction: React.ReactNode;
  scrollBehavior?: 'pinned' | 'outer';
  children: React.ReactNode;
}

/**
 * Shared accessible shell for destructive confirmation dialogs (backup restore
 * and clear saved data). Centralizes safe-area backdrop padding, busy-guarded
 * Escape/backdrop dismissal, R678 surface initial focus, Tab focus trapping,
 * three-child header/scrollable-body/footer layout, and 44px touch targets.
 */
export const DestructiveConfirmModalShell: React.FC<DestructiveConfirmModalShellProps> = ({
  titleId,
  descriptionId,
  title,
  description,
  maxWidthClass,
  isBusy,
  onCancel,
  closeButtonAriaLabel,
  exportAction,
  confirmAction,
  scrollBehavior = 'outer',
  children,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);

  useModalDialog({
    isOpen: true,
    onClose: () => {
      if (!isBusy) onCancel();
    },
    surfaceRef,
    rootRef,
    disableEscape: isBusy,
    initialFocus: 'surface',
  });

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    trapTabKey(event, surfaceRef.current, document.activeElement);
  };

  const isOuterScroll = scrollBehavior === 'outer';
  const surfaceClassName = isOuterScroll
    ? `flex w-full ${maxWidthClass} max-h-[90dvh] short-viewport:max-h-full flex-col overflow-y-auto overscroll-contain rounded-2xl border border-slate-800 surface-elevated shadow-2xl shadow-black/70 focus:outline-none`
    : `flex w-full ${maxWidthClass} max-h-[90dvh] short-viewport:max-h-full flex-col overflow-hidden overscroll-contain rounded-2xl border border-slate-800 surface-elevated shadow-2xl shadow-black/70 focus:outline-none`;

  const bodyClassName = isOuterScroll
    ? 'flex-1 min-h-[11rem] desktop-shell:min-h-0 short-viewport:min-h-[11rem] overflow-y-auto overscroll-contain space-y-4 px-4 py-4 short-viewport:py-2 sm:px-6 sm:py-5'
    : 'flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5 space-y-4';

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm short-viewport:py-2"
      style={{
        paddingTop: 'calc(1rem + env(safe-area-inset-top, 0px))',
        paddingRight: 'calc(1rem + env(safe-area-inset-right, 0px))',
        paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))',
        paddingLeft: 'calc(1rem + env(safe-area-inset-left, 0px))',
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          onCancel();
        }
      }}
    >
      <div
        ref={surfaceRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className={surfaceClassName}
      >
        {closeButtonAriaLabel ? (
          <div className="shrink-0 flex items-start justify-between gap-3 border-b border-slate-800 px-4 py-4 short-viewport:py-2 sm:px-6 sm:py-5">
            <div className="min-w-0 flex-1">
              <SectionHeading level={2} scale="section" id={titleId} className="text-white">
                {title}
              </SectionHeading>
              <p id={descriptionId} className="mt-1 text-sm text-slate-400">
                {description}
              </p>
            </div>
            <button
              type="button"
              onClick={onCancel}
              disabled={isBusy}
              aria-label={closeButtonAriaLabel}
              className="min-w-[44px] min-h-[44px] desktop-shell:min-w-[36px] desktop-shell:min-h-[36px] shrink-0 inline-flex items-center justify-center rounded-lg border border-slate-800 bg-slate-900/70 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="shrink-0 border-b border-slate-800 px-4 py-4 short-viewport:py-2 sm:px-6 sm:py-5">
            <SectionHeading level={2} scale="section" id={titleId} className="text-white">
              {title}
            </SectionHeading>
            <p id={descriptionId} className="mt-1 text-sm text-slate-400">
              {description}
            </p>
          </div>
        )}

        <div data-scrollable-sheet-body="true" className={bodyClassName}>
          {children}
        </div>

        <div className="shrink-0 flex flex-col-reverse gap-3 border-t border-slate-800 bg-slate-900/50 px-4 py-4 short-viewport:py-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-6">
          {exportAction ? (
            <button
              type="button"
              onClick={exportAction.onClick}
              disabled={exportAction.isExporting || isBusy}
              aria-busy={exportAction.isExporting || undefined}
              className="inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2 text-center text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {exportAction.isExporting ? (
                <Loader2
                  className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-400"
                  aria-hidden="true"
                />
              ) : (
                <Download className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              )}
              <span>{exportAction.isExporting ? exportAction.busyLabel : exportAction.label}</span>
            </button>
          ) : (
            <div className="hidden sm:block" aria-hidden="true" />
          )}

          <div className="flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              onClick={onCancel}
              disabled={isBusy}
              className="min-h-11 max-w-full flex-1 sm:flex-initial rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-center text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              Cancel
            </button>

            {confirmAction}
          </div>
        </div>
      </div>
    </div>
  );
};
