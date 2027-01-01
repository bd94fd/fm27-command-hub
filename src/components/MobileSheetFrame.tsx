/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useSheetHistory } from '../hooks/useHistoryNavigation';
import { useModalDialog } from '../hooks/useModalDialog';
import { trapTabKey } from '../utils/focusTrap';
import type { ModalDismissMethodValue } from '../utils/telemetry';
import { observeContainerOverflow } from './ScrollableTableRegion';

// The trap, scroll lock and focus contract live in shared modules so the
// knowledge base drawer can use the same behaviour without the sheet layout.
export {
  FOCUSABLE_SELECTOR,
  getFocusableElements,
  acquireBodyScrollLock,
  releaseBodyScrollLock,
  resetBodyScrollLockForTests,
} from '../utils/focusTrap';

export interface MobileSheetFrameClassOptions {
  maxWidthClass?: string;
  alignTopDesktop?: boolean;
  zIndexClass?: string;
}

export interface ScrollableSheetBodyAttributes {
  tabIndex?: 0;
}

/**
 * Returns `tabIndex={0}` only when the sheet body overflows so keyboard users
 * can scroll read-only modals (WCAG 2.2 SC 2.1.1) without adding extra Tab
 * stops on short sheets or unnamed landmark noise inside `role="dialog"`.
 */
export function getScrollableSheetBodyAttributes(
  isOverflowing: boolean,
): ScrollableSheetBodyAttributes {
  return isOverflowing ? { tabIndex: 0 } : {};
}

export function getMobileSheetFrameClasses(options: MobileSheetFrameClassOptions = {}): {
  overlayClass: string;
  surfaceClass: string;
  closeButtonClass: string;
} {
  const { maxWidthClass = 'sm:max-w-2xl', alignTopDesktop = false, zIndexClass = 'z-50' } = options;

  const desktopAlignClass = alignTopDesktop
    ? 'sm:items-start sm:pt-16 md:pt-20 short-viewport:items-center short-viewport:py-2'
    : 'sm:items-center short-viewport:items-center short-viewport:py-2';

  return {
    overlayClass: `fixed inset-0 ${zIndexClass} flex items-end justify-center bg-slate-950/85 backdrop-blur-sm p-0 sm:p-4 ${desktopAlignClass}`,
    surfaceClass: `relative z-10 w-full ${maxWidthClass} max-h-[92dvh] sm:max-h-[90dvh] short-viewport:max-h-full rounded-t-2xl sm:rounded-2xl border-t sm:border border-slate-700/90 bg-slate-900 text-slate-100 shadow-2xl flex flex-col overflow-y-auto overscroll-contain desktop-shell:overflow-hidden short-viewport:overflow-y-auto`,
    closeButtonClass:
      'min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-slate-800/70 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white transition-colors cursor-pointer shrink-0',
  };
}

export interface MobileSheetFrameProps {
  isOpen: boolean;
  onClose: () => void;
  /** Optional dismissal attribution invoked before onClose for escape, backdrop, close_button, or browser_back. */
  onDismiss?: (method: ModalDismissMethodValue) => void;
  ariaLabel: string;
  id?: string;
  ariaLabelledBy?: string;
  maxWidthClass?: string;
  alignTopDesktop?: boolean;
  zIndexClass?: string;
  /** Standard sticky header content rendered alongside the built-in 44px close button. */
  header?: React.ReactNode;
  /** Optional action controls placed next to the sticky 44px close button. */
  headerActions?: React.ReactNode;
  /** Optional full-width second row rendered inside the sticky header beneath the main header row. */
  headerBottom?: React.ReactNode;
  /** Fully custom sticky header (must render its own 44px close control, e.g. CommandPalette). */
  customHeader?: React.ReactNode;
  /** Optional sticky sub-header pinned directly beneath the main header (e.g. tab strip). */
  subHeader?: React.ReactNode;
  /** Optional sticky footer pinned to the bottom of the sheet (with safe-area inset). */
  footer?: React.ReactNode;
  footerClassName?: string;
  /** Hide the built-in mobile Done footer when a sheet relies on its sticky close button and backdrop tap. */
  hideMobileDoneFooter?: boolean;
  closeAriaLabel?: string;
  bodyClassName?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
  children: React.ReactNode;
}

export const MobileSheetFrame: React.FC<MobileSheetFrameProps> = ({
  isOpen,
  onClose,
  onDismiss,
  ariaLabel,
  id,
  ariaLabelledBy,
  maxWidthClass = 'sm:max-w-2xl',
  alignTopDesktop = false,
  zIndexClass = 'z-50',
  header,
  headerActions,
  headerBottom,
  customHeader,
  subHeader,
  footer,
  footerClassName = '',
  hideMobileDoneFooter = false,
  closeAriaLabel = 'Close dialog',
  bodyClassName = 'p-4 sm:p-5',
  onKeyDown,
  children,
}) => {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [isBodyOverflowing, setIsBodyOverflowing] = useState(false);
  const handleDismiss = (method: ModalDismissMethodValue) => {
    onDismiss?.(method);
    onClose();
  };
  useSheetHistory(isOpen, () => handleDismiss('browser_back'));
  useModalDialog({
    isOpen,
    onClose: () => handleDismiss('escape'),
    surfaceRef,
    rootRef,
  });

  useEffect(() => {
    if (!isOpen) {
      setIsBodyOverflowing(false);
      return;
    }

    const el = bodyRef.current;
    if (!el) return;

    return observeContainerOverflow(el, (nextOverflow) => {
      setIsBodyOverflowing((prev) => (prev === nextOverflow ? prev : nextOverflow));
    });
  }, [isOpen, children]);

  if (!isOpen) return null;

  const bodyAttributes = getScrollableSheetBodyAttributes(isBodyOverflowing);

  const { overlayClass, surfaceClass, closeButtonClass } = getMobileSheetFrameClasses({
    maxWidthClass,
    alignTopDesktop,
    zIndexClass,
  });

  const handleSurfaceKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    trapTabKey(e, surfaceRef.current, document.activeElement);
    onKeyDown?.(e);
  };

  return (
    <div
      ref={rootRef}
      id={id}
      role="dialog"
      aria-modal="true"
      aria-labelledby={ariaLabelledBy}
      aria-label={ariaLabelledBy ? undefined : ariaLabel}
      className={overlayClass}
      onClick={(e) => {
        e.stopPropagation();
        handleDismiss('backdrop');
      }}
    >
      <div
        ref={surfaceRef}
        tabIndex={-1}
        className={`${surfaceClass} focus:outline-none`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleSurfaceKeyDown}
      >
        {/* Mobile bottom-sheet grab handle */}
        <div className="sm:hidden short-viewport:hidden pt-2 pb-0.5 flex justify-center shrink-0 bg-slate-900">
          <span aria-hidden="true" className="w-10 h-1 rounded-full bg-slate-700" />
        </div>

        {/* Sticky 44px+ Header / Close Bar */}
        {customHeader ? (
          <div className="shrink-0 sticky top-0 z-10 sm:static short-viewport:sticky border-b border-slate-800 bg-slate-900/95 backdrop-blur">
            {customHeader}
          </div>
        ) : (
          <div className="shrink-0 sticky top-0 z-10 sm:static short-viewport:sticky border-b border-slate-800 bg-slate-900/95 px-3.5 sm:px-5 py-2 sm:py-2 short-viewport:py-1.5 backdrop-blur space-y-2 short-viewport:space-y-1">
            <div className="flex items-start sm:items-center justify-between gap-2 sm:gap-3">
              <div className="min-w-0 flex-1">{header}</div>
              <div className="flex items-center gap-2 shrink-0">
                {headerActions}
                <button
                  type="button"
                  onClick={() => handleDismiss('close_button')}
                  aria-label={closeAriaLabel}
                  className={closeButtonClass}
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            {headerBottom ? <div className="min-w-0">{headerBottom}</div> : null}
          </div>
        )}

        {/* Optional sticky sub-header (e.g. tabs) */}
        {subHeader && <div className="shrink-0">{subHeader}</div>}

        {/* Scrollable Sheet Body */}
        <div
          ref={bodyRef}
          data-scrollable-sheet-body="true"
          className="relative flex-1 min-h-[11rem] desktop-shell:min-h-0 short-viewport:min-h-[11rem] overflow-y-auto overscroll-contain"
          {...bodyAttributes}
        >
          <div
            className={bodyClassName}
            style={
              footer && !footerClassName.includes('hidden')
                ? undefined
                : {
                    paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom, 0px))',
                  }
            }
          >
            {children}
          </div>
        </div>

        {/* Sticky footer: custom footer when provided, or built-in one-thumb Close bar on mobile */}
        {footer ? (
          <div
            className={`shrink-0 border-t border-slate-800 bg-slate-900/95 px-4 sm:px-5 pt-3 short-viewport:pt-2 backdrop-blur ${footerClassName}`}
            style={{
              paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px))',
            }}
          >
            {footer}
          </div>
        ) : !hideMobileDoneFooter ? (
          <div
            className="sm:hidden shrink-0 border-t border-slate-800 bg-slate-900/95 px-4 pt-2.5 backdrop-blur"
            style={{
              paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px))',
            }}
          >
            <button
              type="button"
              onClick={() => handleDismiss('close_button')}
              className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-sm font-semibold text-slate-100 transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
};
