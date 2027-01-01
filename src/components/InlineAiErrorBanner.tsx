/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useId, useState } from 'react';
import { DisclosureButton } from './DisclosureButton';
import { AlertCircle, ChevronDown, ChevronRight, X } from 'lucide-react';
import { isShareLinkSession } from '../hooks/useShareSummary';
import {
  captureEvent,
  type InlineErrorBannerActionValue,
  type InlineErrorBannerSurfaceValue,
} from '../utils/telemetry';
import { getCurrentUsageSection, isUsageSignalsEnabled } from '../utils/usageSignals';
import { StatusBanner } from './StatusBanner';
import { ActionButton } from './ui/PrimaryButton';
import { TECHNICAL_DETAILS_LABEL } from '../utils/sectionLabels';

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
  /** Optional workflow surface identifier for enum-only recovery telemetry (defaults to "other"). */
  telemetrySurface?: InlineErrorBannerSurfaceValue;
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
  telemetrySurface = 'other',
  className = '',
}) => {
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const technicalDetailsPanelId = useId();

  useEffect(() => {
    setShowTechnicalDetails(false);
  }, [message, technicalDetail]);

  const trimmedDetail = technicalDetail?.trim();

  const emitBannerAction = (action: InlineErrorBannerActionValue, expanded?: boolean) => {
    if (isShareLinkSession() || !isUsageSignalsEnabled()) return;
    try {
      const section = getCurrentUsageSection();
      captureEvent('inline_error_banner_action', {
        action,
        surface: telemetrySurface,
        has_technical_details: Boolean(trimmedDetail),
        ...(typeof expanded === 'boolean' ? { expanded } : {}),
        ...(section ? { section } : {}),
      });
    } catch {
      // Telemetry failures must never interrupt inline error recovery.
    }
  };

  return (
    <StatusBanner
      severity="error"
      className={`flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-950/35 px-4 py-3 text-xs ${className}`.trim()}
      bodyClassName="flex items-start gap-3 min-w-0 flex-1"
      actionsClassName="flex flex-wrap sm:flex-nowrap min-w-0 max-w-full w-full sm:w-auto sm:shrink-0 items-center justify-end gap-2 ml-auto self-end sm:self-center"
      icon={<AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" aria-hidden="true" />}
      message={
        <div className="flex flex-col gap-0.5 min-w-0 flex-1">
          <p className="min-w-0 break-words font-medium leading-snug text-rose-200">{message}</p>
          {trimmedDetail && (
            <div className="pt-0.5">
              <DisclosureButton
                expanded={showTechnicalDetails}
                controlsId={technicalDetailsPanelId}
                onClick={() => {
                  const nextExpanded = !showTechnicalDetails;
                  setShowTechnicalDetails(nextExpanded);
                  emitBannerAction('toggle_details', nextExpanded);
                }}
                className="min-h-[44px] desktop-shell:min-h-[36px] compact-shell:min-h-[44px] inline-flex items-center gap-1 type-meta font-medium text-rose-300 hover:text-rose-100 transition-colors cursor-pointer w-fit"
              >
                <span>{TECHNICAL_DETAILS_LABEL}</span>
                {showTechnicalDetails ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
              </DisclosureButton>
              {showTechnicalDetails && (
                <div
                  id={technicalDetailsPanelId}
                  className="mt-1 rounded-md border border-rose-900/60 bg-rose-950/60 px-3 py-1.5 font-mono type-meta text-rose-200 break-words"
                >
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
            <ActionButton
              variant="danger"
              size="sm"
              disabled={retryDisabled}
              onClick={() => {
                emitBannerAction('retry');
                onRetry();
              }}
              className="compact-shell:min-h-[44px] max-w-full whitespace-normal text-center shadow-sm"
            >
              {retryLabel}
            </ActionButton>
          )}
          <button
            type="button"
            aria-label={dismissLabel}
            onClick={() => {
              emitBannerAction('dismiss');
              onDismiss();
            }}
            className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] compact-shell:min-h-[44px] compact-shell:min-w-[44px] inline-flex items-center justify-center rounded-lg text-rose-300 hover:bg-rose-900/50 hover:text-rose-100 transition-colors cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </>
      }
    />
  );
};
