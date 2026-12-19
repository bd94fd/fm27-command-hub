/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { AlertCircle, ChevronDown, ChevronRight, X } from 'lucide-react';
import { StatusBanner } from './StatusBanner';
import { PLAYER_COPY } from '../utils/playerCopyCatalog';

export interface InlineAiErrorBannerProps {
  /** Plain-language error text shown inside the alert banner. */
  message: string;
  /** Optional raw diagnostic string revealed only inside a collapsed Technical details toggle. */
  technicalDetail?: string;
  /** Optional one-click retry handler. Renders a prominent Retry button when provided. */
  onRetry?: () => void;
  /** Visible label for the Retry button (defaults to "Retry"). */
  retryLabel?: string;
  /** Disables the Retry button while a request is already running. */
  retryDisabled?: boolean;
  /** Optional secondary action element (e.g. "Decode on this device" or "Try Fast Sync"). */
  secondaryAction?: React.ReactNode;
  /** Required dismiss handler that clears the inline alert. */
  onDismiss: () => void;
  /** Accessible label for the Dismiss icon button. */
  dismissLabel?: string;
  /** Optional additional wrapper classes. */
  className?: string;
}

/**
 * Shared inline alert banner for AI and save-import recovery surfaces.
 * Delegates to StatusBanner (role="alert", aria-live="assertive",
 * aria-atomic="true") while enforcing plain-language readability in light and
 * dark themes, collapsed technical details, and >= 44px mobile / >= 36px
 * desktop touch targets.
 */
export const InlineAiErrorBanner: React.FC<InlineAiErrorBannerProps> = ({
  message,
  technicalDetail,
  onRetry,
  retryLabel = 'Retry',
  retryDisabled = false,
  secondaryAction,
  onDismiss,
  dismissLabel = 'Dismiss alert',
  className = '',
}) => {
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);

  useEffect(() => {
    setShowTechnicalDetails(false);
  }, [message, technicalDetail]);

  const trimmedDetail = technicalDetail?.trim();

  return (
    <StatusBanner
      severity="error"
      className={`flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2.5 sm:gap-3 rounded-xl border border-rose-500/35 bg-rose-50 dark:bg-rose-950/35 px-3.5 py-3 text-xs ${className}`.trim()}
      bodyClassName="flex items-start gap-2.5 min-w-0 flex-1"
      actionsClassName="flex flex-wrap sm:flex-nowrap min-w-0 max-w-full w-full sm:w-auto sm:shrink-0 items-center justify-end gap-2 ml-auto self-end sm:self-center"
      icon={
        <AlertCircle
          className="h-4 w-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400"
          aria-hidden="true"
        />
      }
      message={
        <div className="flex flex-col gap-0.5 min-w-0 flex-1">
          <p className="min-w-0 break-words font-medium leading-snug text-rose-900 dark:text-rose-200">
            {message}
          </p>
          {trimmedDetail && (
            <div className="pt-0.5">
              <button
                type="button"
                aria-expanded={showTechnicalDetails}
                onClick={() => setShowTechnicalDetails((prev) => !prev)}
                className="min-h-[44px] desktop-shell:min-h-[36px] compact-shell:min-h-[44px] inline-flex items-center gap-1 type-meta font-medium text-rose-800 dark:text-rose-300 hover:text-rose-950 dark:hover:text-rose-100 transition-colors cursor-pointer w-fit"
              >
                <span>{PLAYER_COPY.saveImport.technicalDetailsLabel}</span>
                {showTechnicalDetails ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
              </button>
              {showTechnicalDetails && (
                <div className="mt-1 rounded-md border border-rose-500/25 dark:border-rose-900/60 bg-rose-100/70 dark:bg-rose-950/60 px-2.5 py-1.5 font-mono type-meta text-rose-900 dark:text-rose-200 break-words">
                  {trimmedDetail}
                </div>
              )}
            </div>
          )}
        </div>
      }
      actions={
        <>
          {secondaryAction}
          {onRetry && (
            <button
              type="button"
              disabled={retryDisabled}
              onClick={onRetry}
              className="min-h-[44px] desktop-shell:min-h-[36px] compact-shell:min-h-[44px] max-w-full inline-flex items-center justify-center rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-normal text-center shadow-sm"
            >
              {retryLabel}
            </button>
          )}
          <button
            type="button"
            aria-label={dismissLabel}
            onClick={onDismiss}
            className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] compact-shell:min-h-[44px] compact-shell:min-w-[44px] inline-flex items-center justify-center rounded-lg text-rose-700 dark:text-rose-300 hover:bg-rose-500/15 dark:hover:bg-rose-900/50 hover:text-rose-900 dark:hover:text-rose-100 transition-colors cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </>
      }
    />
  );
};
