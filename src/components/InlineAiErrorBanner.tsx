/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AlertCircle, X } from 'lucide-react';
import { StatusBanner } from './StatusBanner';

export interface InlineAiErrorBannerProps {
  /** Plain-language error text shown inside the alert banner. */
  message: string;
  /** Optional one-click retry handler. Renders a prominent Retry button when provided. */
  onRetry?: () => void;
  /** Visible label for the Retry button (defaults to "Retry"). */
  retryLabel?: string;
  /** Disables the Retry button while a request is already running. */
  retryDisabled?: boolean;
  /** Optional secondary action element (e.g. "Decode on this device"). */
  secondaryAction?: React.ReactNode;
  /** Required dismiss handler that clears the inline alert. */
  onDismiss: () => void;
  /** Accessible label for the Dismiss icon button. */
  dismissLabel?: string;
  /** Optional additional wrapper classes. */
  className?: string;
}

/**
 * Shared inline alert banner for AI surfaces (Analyst composer, Match Debrief,
 * and Journey Briefing). Delegates to StatusBanner (role="alert",
 * aria-live="assertive", aria-atomic="true") while enforcing plain-language
 * readability in light and dark themes and >= 44px mobile / >= 36px desktop
 * touch targets.
 */
export const InlineAiErrorBanner: React.FC<InlineAiErrorBannerProps> = ({
  message,
  onRetry,
  retryLabel = 'Retry',
  retryDisabled = false,
  secondaryAction,
  onDismiss,
  dismissLabel = 'Dismiss alert',
  className = '',
}) => {
  return (
    <StatusBanner
      severity="error"
      className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3 rounded-xl border border-red-500/30 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs ${className}`.trim()}
      bodyClassName="flex items-center gap-2.5 min-w-0 flex-1"
      actionsClassName="flex shrink-0 items-center gap-2 ml-auto"
      icon={
        <AlertCircle
          className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400"
          aria-hidden="true"
        />
      }
      message={
        <p className="min-w-0 break-words font-medium leading-snug text-red-900 dark:text-red-200">
          {message}
        </p>
      }
      actions={
        <>
          {secondaryAction}
          {onRetry && (
            <button
              type="button"
              disabled={retryDisabled}
              onClick={onRetry}
              className="min-h-[44px] sm:min-h-[36px] inline-flex items-center justify-center rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              {retryLabel}
            </button>
          )}
          <button
            type="button"
            aria-label={dismissLabel}
            onClick={onDismiss}
            className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] inline-flex items-center justify-center rounded-lg text-red-700/80 dark:text-red-300/80 hover:bg-red-500/15 dark:hover:bg-red-900/50 hover:text-red-900 dark:hover:text-red-100 transition-colors cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </>
      }
    />
  );
};
