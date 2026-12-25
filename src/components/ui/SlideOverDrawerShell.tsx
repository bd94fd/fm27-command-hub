/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef } from 'react';
import { X } from 'lucide-react';
import { useModalDialog } from '../../hooks/useModalDialog';
import { trapTabKey } from '../../utils/focusTrap';
import { SectionHeading } from './SectionHeading';

export interface SlideOverDrawerShellProps {
  isOpen: boolean;
  onClose: () => void;
  onEscapeClose?: () => void;
  titleId: string;
  title: React.ReactNode;
  headerContent?: React.ReactNode;
  closeButtonAriaLabel: string;
  widthClassName: string;
  id?: string;
  surfaceTestId?: string;
  headerTestId?: string;
  mobileSheet?: boolean;
  compactHeader?: boolean;
  children: React.ReactNode;
}

/**
 * Shared accessible modal shell for slide-over drawers (R778).
 * Centralizes z-[60] presentation overlay, backdrop dismissal, `useModalDialog`
 * focus/Escape/scroll-lock lifecycle, 3-arg `trapTabKey`, outer scroll reflow
 * classes, safe-area `SectionHeading` header, and 44px/36px close button.
 */
export const SlideOverDrawerShell: React.FC<SlideOverDrawerShellProps> = ({
  isOpen,
  onClose,
  onEscapeClose,
  titleId,
  title,
  headerContent,
  closeButtonAriaLabel,
  widthClassName,
  id,
  surfaceTestId,
  headerTestId,
  mobileSheet = false,
  compactHeader = false,
  children,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLElement | null>(null);

  useModalDialog({
    isOpen,
    onClose: onEscapeClose ?? onClose,
    surfaceRef,
    rootRef,
  });

  if (!isOpen) return null;

  const overlayClassName = mobileSheet
    ? 'fixed inset-0 z-[60] flex items-end sm:items-stretch sm:justify-end'
    : 'fixed inset-0 z-[60] flex justify-end';

  const surfaceClassName = mobileSheet
    ? `relative z-10 flex w-full max-h-[92dvh] short-viewport:max-h-full sm:h-full sm:max-h-full ${widthClassName} flex-col rounded-t-2xl sm:rounded-none border-t sm:border-t-0 sm:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl outline-none overflow-y-auto overscroll-contain`
    : `relative z-10 flex h-full max-h-full short-viewport:max-h-full w-full ${widthClassName} flex-col overflow-y-auto overscroll-contain bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl outline-none`;

  const headerClassName = mobileSheet
    ? 'flex items-start justify-between gap-3 px-5 py-4 short-viewport:py-2 sm:pt-[calc(1rem+env(safe-area-inset-top,0px))] border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 shrink-0'
    : compactHeader
      ? 'flex items-start sm:items-center justify-between gap-3 px-4 sm:px-5 py-3 short-viewport:py-1 pt-[calc(0.75rem+env(safe-area-inset-top))] short-viewport:pt-[calc(0.25rem+env(safe-area-inset-top))] border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 shrink-0'
      : 'flex items-start justify-between gap-3 px-4 sm:px-5 py-4 short-viewport:py-2 pt-[calc(1rem+env(safe-area-inset-top))] short-viewport:pt-[calc(0.5rem+env(safe-area-inset-top))] border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 shrink-0';

  return (
    <div ref={rootRef} className={overlayClassName} role="presentation">
      <div
        className="fixed inset-0 bg-slate-950/75 transition-opacity"
        aria-hidden="true"
        onClick={onClose}
      />

      <aside
        ref={surfaceRef}
        id={id}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid={surfaceTestId}
        onKeyDown={(event) => trapTabKey(event, surfaceRef.current, document.activeElement)}
        className={surfaceClassName}
      >
        {mobileSheet && (
          <div className="pt-2 pb-1 flex justify-center sm:hidden short-viewport:hidden shrink-0">
            <span
              aria-hidden="true"
              className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700"
            />
          </div>
        )}

        <div data-testid={headerTestId} className={headerClassName}>
          <div className="min-w-0 flex-1">
            <SectionHeading
              id={titleId}
              level={2}
              scale="section"
              className="text-slate-900 dark:text-white break-words"
            >
              {title}
            </SectionHeading>
            {headerContent}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={closeButtonAriaLabel}
            className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        {children}
      </aside>
    </div>
  );
};
