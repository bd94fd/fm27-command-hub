/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';

export interface InlineConfirmStatusRegionProps {
  role: 'status';
  'aria-live': 'polite';
  'aria-atomic': 'true';
}

export interface InlineConfirmCancelOptions {
  /** Move focus back to triggerRef when disarming (defaults to hook option, true). */
  restoreFocus?: boolean;
  /** Disarm without updating statusMessage (e.g. parent menu closed or data cleared externally). */
  silent?: boolean;
}

export interface UseInlineConfirmOptions<TKey = true> {
  /** Announcement emitted when confirmation arms. */
  armedMessage?: string | ((key: TKey) => string);
  /** Announcement emitted when confirmation is cancelled via Cancel or Escape. */
  cancelledMessage?: string;
  /** Announcement emitted when the destructive action completes. */
  confirmedMessage?: string;
  /** Focus confirmRef when arming (default true; disable when trigger stays mounted in-place). */
  focusConfirmOnArm?: boolean;
  /** Restore focus to triggerRef when cancelling (default true). */
  restoreFocusOnCancel?: boolean;
  /** Allow Escape key to cancel while armed (default true). */
  escapeEnabled?: boolean;
}

export interface UseInlineConfirmResult<TKey = true> {
  armed: boolean;
  armedKey: TKey | null;
  isArmed: (key?: TKey) => boolean;
  arm: (key?: TKey) => void;
  cancel: (options?: InlineConfirmCancelOptions) => void;
  complete: (message?: string) => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  confirmRef: React.RefObject<HTMLButtonElement | null>;
  statusMessage: string;
  statusRegionProps: InlineConfirmStatusRegionProps;
}

const STATUS_REGION_PROPS: InlineConfirmStatusRegionProps = {
  role: 'status',
  'aria-live': 'polite',
  'aria-atomic': 'true',
};

/**
 * Shared untimed inline confirmation hook (WCAG 2.2 SC 2.2.1, 2.4.3, 4.1.3).
 *
 * Replaces timed 5-second auto-disarm confirmations with an explicit armed state
 * that stays open until the user confirms, clicks Cancel, presses Escape, or
 * closes the enclosing menu/sheet. Manages trigger/confirm focus transfer and
 * exposes a polite status message for a persistent `role="status"` live region.
 */
export function useInlineConfirm<TKey = true>(
  options: UseInlineConfirmOptions<TKey> = {},
): UseInlineConfirmResult<TKey> {
  const {
    armedMessage = 'Confirmation active. Activate confirm to proceed, or press Escape or Cancel.',
    cancelledMessage = 'Action cancelled.',
    confirmedMessage = 'Action completed.',
    focusConfirmOnArm = true,
    restoreFocusOnCancel = true,
    escapeEnabled = true,
  } = options;

  const [armedKey, setArmedKey] = useState<TKey | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const armedKeyRef = useRef<TKey | null>(null);
  const pendingFocusTargetRef = useRef<'confirm' | 'trigger' | 'trigger-if-lost' | null>(null);

  armedKeyRef.current = armedKey;
  const armed = armedKey !== null;

  const arm = useCallback(
    (key?: TKey) => {
      const nextKey = (key === undefined ? (true as TKey) : key) as TKey;
      const nextMessage = typeof armedMessage === 'function' ? armedMessage(nextKey) : armedMessage;
      pendingFocusTargetRef.current = focusConfirmOnArm ? 'confirm' : null;
      armedKeyRef.current = nextKey;
      setArmedKey(nextKey);
      setStatusMessage(nextMessage);
    },
    [armedMessage, focusConfirmOnArm],
  );

  const cancel = useCallback(
    (cancelOptions?: InlineConfirmCancelOptions) => {
      if (armedKeyRef.current === null) return;
      const shouldRestore = cancelOptions?.restoreFocus ?? restoreFocusOnCancel;
      const silent = cancelOptions?.silent ?? false;
      pendingFocusTargetRef.current = shouldRestore ? 'trigger' : null;
      armedKeyRef.current = null;
      setArmedKey(null);
      if (!silent) {
        setStatusMessage(cancelledMessage);
      }
    },
    [cancelledMessage, restoreFocusOnCancel],
  );

  const complete = useCallback(
    (message?: string) => {
      pendingFocusTargetRef.current = 'trigger-if-lost';
      armedKeyRef.current = null;
      setArmedKey(null);
      setStatusMessage(message ?? confirmedMessage);
    },
    [confirmedMessage],
  );

  const isArmed = useCallback(
    (key?: TKey): boolean => {
      if (armedKey === null) return false;
      if (key === undefined) return true;
      return Object.is(armedKey, key);
    },
    [armedKey],
  );

  // Move focus after React commits the armed/disarmed DOM branch so newly
  // mounted Confirm or remounted Trigger buttons receive focus reliably.
  useEffect(() => {
    const target = pendingFocusTargetRef.current;
    if (!target) return;
    pendingFocusTargetRef.current = null;

    if (target === 'confirm' && armedKey !== null) {
      confirmRef.current?.focus();
    } else if (target === 'trigger' && armedKey === null) {
      triggerRef.current?.focus();
    } else if (target === 'trigger-if-lost' && armedKey === null) {
      const el = triggerRef.current;
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      const lost =
        !active ||
        !active.isConnected ||
        active === document.body ||
        active === document.documentElement;
      if (
        lost &&
        el?.isConnected &&
        !el.disabled &&
        !el.hidden &&
        el.getAttribute('aria-disabled') !== 'true'
      ) {
        el.focus();
      }
    }
  }, [armedKey]);

  // Escape key cancels active inline confirmation in capture phase so an
  // enclosing menu or sheet does not dismiss on the same keypress.
  useEffect(() => {
    if (!armed || !escapeEnabled || typeof window === 'undefined') return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || armedKeyRef.current === null) return;
      event.preventDefault();
      event.stopPropagation();
      cancel({ restoreFocus: restoreFocusOnCancel });
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [armed, escapeEnabled, cancel, restoreFocusOnCancel]);

  return {
    armed,
    armedKey,
    isArmed,
    arm,
    cancel,
    complete,
    triggerRef,
    confirmRef,
    statusMessage,
    statusRegionProps: STATUS_REGION_PROPS,
  };
}
