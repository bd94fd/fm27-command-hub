/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef } from 'react';
import {
  DEFAULT_ARMED_CONFIRM_TIMEOUT_MS,
  useArmedConfirm,
  type UseArmedConfirmOptions,
} from '../../hooks/useArmedConfirm';
import { ActionButton } from './PrimaryButton';

export interface ArmedConfirmButtonProps extends UseArmedConfirmOptions {
  /** Label shown on the initial trigger button. */
  triggerLabel: string;
  /** Label shown on the confirm button while armed. */
  confirmLabel: string;
  /** Label shown on the Cancel button while armed (default "Cancel"). */
  cancelLabel?: string;
  /** Optional leading icon rendered on the trigger button. */
  triggerIcon?: React.ReactNode;
  /** Callback executed when the user confirms the armed action. */
  onConfirm: () => void;
  /** Disables the trigger button and silently disarms if currently armed. */
  disabled?: boolean;
  /** Changing this key silently disarms any active confirmation (e.g. club/session switch). */
  resetKey?: string | number;
  /** Optional CSS classes applied to the unarmed trigger button. */
  triggerClassName?: string;
  /** Optional CSS classes applied to the armed confirm button. */
  confirmClassName?: string;
  /** Optional CSS classes applied to the armed cancel button. */
  cancelClassName?: string;
  /** Optional height classes applied to buttons (default `min-h-[44px]`). */
  heightClassName?: string;
  /** Optional test ID prefix for the guardrail container. */
  'data-testid'?: string;
}

const BTN_BASE =
  'inline-flex items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2';

const DEFAULT_TRIGGER_CLASSES = `${BTN_BASE} gap-1.5 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 focus-visible:ring-amber-500 disabled:opacity-45 disabled:cursor-not-allowed`;

const DEFAULT_CANCEL_CLASSES = `${BTN_BASE} border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 focus-visible:ring-slate-400`;

/**
 * Inline armed-confirm guardrail control (R580).
 *
 * Keeps 44px minimum touch targets on mobile (`min-h-[44px]`), renders an
 * explicit Confirm + Cancel pair when armed, and disarms via Cancel, Escape,
 * or the configured timeout (~5 seconds).
 */
export function ArmedConfirmButton({
  triggerLabel,
  confirmLabel,
  cancelLabel = 'Cancel',
  triggerIcon,
  onConfirm,
  disabled = false,
  resetKey,
  triggerClassName,
  confirmClassName,
  cancelClassName,
  heightClassName = 'min-h-[44px]',
  timeoutMs = DEFAULT_ARMED_CONFIRM_TIMEOUT_MS,
  armedMessage,
  cancelledMessage,
  confirmedMessage,
  focusConfirmOnArm,
  restoreFocusOnCancel,
  escapeEnabled,
  'data-testid': dataTestId,
}: ArmedConfirmButtonProps) {
  const armedConfirm = useArmedConfirm({
    timeoutMs,
    armedMessage,
    cancelledMessage,
    confirmedMessage,
    focusConfirmOnArm,
    restoreFocusOnCancel,
    escapeEnabled,
  });

  const { armed, arm, cancel, confirm, triggerRef, confirmRef, statusMessage, statusRegionProps } =
    armedConfirm;

  const lastResetKeyRef = useRef(resetKey);

  useEffect(() => {
    if (disabled && armed) {
      cancel({ restoreFocus: false, silent: true });
    }
  }, [disabled, armed, cancel]);

  useEffect(() => {
    if (lastResetKeyRef.current !== resetKey) {
      lastResetKeyRef.current = resetKey;
      if (armed) {
        cancel({ restoreFocus: false, silent: true });
      }
    }
  }, [resetKey, armed, cancel]);

  const heightClasses = heightClassName.trim();

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5" data-testid={dataTestId}>
      {armed ? (
        <>
          {confirmClassName ? (
            <button
              ref={confirmRef}
              type="button"
              onClick={() => confirm(onConfirm)}
              className={`${heightClasses} ${confirmClassName}`.trim()}
            >
              {confirmLabel}
            </button>
          ) : (
            <ActionButton
              ref={confirmRef}
              variant="danger"
              size="sm"
              onClick={() => confirm(onConfirm)}
              className={`border border-rose-500/60 ${heightClasses}`.trim()}
            >
              {confirmLabel}
            </ActionButton>
          )}
          <button
            type="button"
            onClick={() => cancel()}
            className={`${heightClasses} ${cancelClassName ?? DEFAULT_CANCEL_CLASSES}`.trim()}
          >
            {cancelLabel}
          </button>
        </>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          onClick={arm}
          className={`${heightClasses} ${triggerClassName ?? DEFAULT_TRIGGER_CLASSES}`.trim()}
        >
          {triggerIcon}
          {triggerLabel}
        </button>
      )}
      <span {...statusRegionProps} className="sr-only">
        {statusMessage}
      </span>
    </span>
  );
}
