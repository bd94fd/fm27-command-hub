/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Standardized inline or card recovery callout for partial-save / Fast Sync
 * fallbacks across ClubGovernanceBanner, HubFinancesPanel, and HireTargetsPanel.
 */

import React from 'react';
import { RefreshCw } from 'lucide-react';
import { PrimaryButton } from './PrimaryButton';
import { SectionHeading } from './SectionHeading';
import { captureEvent, type FullSyncCtaSourceValue } from '../../utils/telemetry';

export interface PartialSaveNoticeProps {
  title?: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  variant?: 'inline' | 'card';
  tone?: 'amber' | 'slate' | 'sky';
  telemetryEventName?: 'full_sync_cta_clicked';
  telemetrySource?: FullSyncCtaSourceValue;
  icon?: React.ReactNode;
  headingLevel?: 2 | 3 | 4;
  ariaLabel?: string;
  className?: string;
  testId?: string;
}

const INLINE_TONE_CLASSES: Record<NonNullable<PartialSaveNoticeProps['tone']>, string> = {
  amber: 'border-amber-500/35 bg-amber-500/10 text-amber-100',
  sky: 'border-sky-500/35 bg-sky-500/10 text-sky-100',
  slate: 'border-slate-800 bg-slate-900/70 text-slate-300',
};

const ICON_WRAPPER_TONE_CLASSES: Record<NonNullable<PartialSaveNoticeProps['tone']>, string> = {
  amber: 'bg-amber-500/15 border-amber-500/35 text-amber-300',
  sky: 'bg-sky-500/15 border-sky-500/35 text-sky-300',
  slate: 'bg-slate-800 border-slate-700 text-slate-300',
};

export const PartialSaveNotice: React.FC<PartialSaveNoticeProps> = ({
  title,
  description,
  actionLabel = 'Run Full Sync',
  onAction,
  variant = 'inline',
  tone = 'amber',
  telemetryEventName,
  telemetrySource,
  icon,
  headingLevel = 2,
  ariaLabel,
  className = '',
  testId = 'partial-save-notice',
}) => {
  const handleClick = () => {
    if (telemetryEventName === 'full_sync_cta_clicked' && telemetrySource) {
      captureEvent('full_sync_cta_clicked', { source: telemetrySource });
    }
    onAction?.();
  };

  if (variant === 'card') {
    return (
      <section
        aria-label={ariaLabel ?? title ?? 'Partial save notice'}
        data-testid={testId}
        className={`rounded-xl border border-slate-800 bg-slate-900/70 p-6 text-center space-y-3 ${className}`.trim()}
      >
        <div
          className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${ICON_WRAPPER_TONE_CLASSES[tone]}`}
        >
          {icon ?? <RefreshCw className="h-5 w-5" aria-hidden="true" />}
        </div>
        {title &&
          (headingLevel === 2 ? (
            <SectionHeading level={2} scale="section" className="text-white">
              {title}
            </SectionHeading>
          ) : (
            <SectionHeading level={headingLevel} scale="card" className="text-white">
              {title}
            </SectionHeading>
          ))}
        <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">{description}</p>
        {onAction && (
          <div className="pt-1">
            <PrimaryButton onClick={handleClick} className="gap-2">
              {icon ? null : <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              <span>{actionLabel}</span>
            </PrimaryButton>
          </div>
        )}
      </section>
    );
  }

  return (
    <div
      data-testid={testId}
      className={`rounded-xl border px-3 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${INLINE_TONE_CLASSES[tone]} ${className}`.trim()}
    >
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        aria-label={ariaLabel}
        className="flex items-start gap-2 min-w-0 sm:flex-1"
      >
        <span className="mt-0.5 shrink-0" aria-hidden="true">
          {icon ?? <RefreshCw className="h-4 w-4" />}
        </span>
        <div className="min-w-0 space-y-0.5">
          {title && <p className="text-xs font-semibold leading-snug">{title}</p>}
          <p className="text-xs opacity-90 leading-relaxed">{description}</p>
        </div>
      </div>
      {onAction && (
        <PrimaryButton
          size="sm"
          onClick={handleClick}
          className="w-full sm:w-auto whitespace-nowrap shrink-0"
        >
          <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{actionLabel}</span>
        </PrimaryButton>
      )}
    </div>
  );
};
