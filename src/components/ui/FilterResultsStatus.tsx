/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared polite live-region primitive for deferred filter result announcements
 * (WCAG 2.2 SC 4.1.3 Status Messages, Technique ARIA22).
 *
 * Keeps `role="status"` persistently mounted in the DOM and emits an empty string
 * on initial mount so first-render page loads stay quiet, updating only after the
 * settled filter state or result count changes. Interactive controls (such as
 * Reset / Clear filters) must stay outside this container so `aria-atomic="true"`
 * never appends button labels to status announcements.
 */

import React, { useEffect, useRef, useState } from 'react';

export interface FilterResultsStatusProps {
  /** Settled status message to announce after filter state or result count changes. */
  message: string;
  /**
   * Optional key representing the settled filter state and result count.
   * When omitted, changes to `message` itself trigger announcements after initial mount.
   */
  changeKey?: string | number;
  /** CSS class names for the live-region container (defaults to visually hidden `sr-only`). */
  className?: string;
  /** Optional `data-testid` for DOM verification. */
  testId?: string;
}

export const FilterResultsStatus: React.FC<FilterResultsStatusProps> = ({
  message,
  changeKey,
  className = 'sr-only',
  testId,
}) => {
  const effectiveKey = changeKey ?? message;
  const prevKeyRef = useRef<string | number>(effectiveKey);
  const hasChangedRef = useRef(false);
  const [announcedMessage, setAnnouncedMessage] = useState<string>('');

  useEffect(() => {
    if (!hasChangedRef.current) {
      if (Object.is(prevKeyRef.current, effectiveKey)) {
        return;
      }
      hasChangedRef.current = true;
    }
    prevKeyRef.current = effectiveKey;
    setAnnouncedMessage(message);
  }, [effectiveKey, message]);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={className}
      data-testid={testId}
    >
      {announcedMessage}
    </div>
  );
};
