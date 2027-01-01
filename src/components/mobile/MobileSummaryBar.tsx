/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified mobile collapsible Summary bar (R135 Manager's Desk design system).
 * Always sits directly below the sub-tab bar on phones, uses Lucide chevrons
 * with consistent "Summary" / "Hide" wording, and respects light/dark tokens.
 */

import React from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { DisclosureButton } from '../DisclosureButton';

export type MobileSummaryTone = 'neutral' | 'emerald' | 'amber' | 'rose';

export type MobileSummaryHideAt = 'md' | 'lg' | 'desktop-shell' | 'none';

export interface MobileSummaryBarProps {
  summaryContent: React.ReactNode;
  summaryTitle?: string;
  expanded: boolean;
  controlsId?: string;
  alwaysMounted?: boolean;
  onToggle: () => void;
  tone?: MobileSummaryTone;
  ariaLabel?: string;
  className?: string;
  hideAt?: MobileSummaryHideAt;
}

const HIDE_AT_CLASSES: Record<MobileSummaryHideAt, string> = {
  md: 'md:hidden',
  lg: 'lg:hidden',
  'desktop-shell': 'desktop-shell:hidden',
  none: '',
};

const TONE_CLASSES: Record<MobileSummaryTone, string> = {
  neutral: 'border-slate-800 bg-slate-900/70 text-slate-200',
  emerald: 'border-emerald-500/35 bg-emerald-950/25 text-emerald-200',
  amber: 'border-amber-500/40 bg-amber-950/20 text-amber-200',
  rose: 'border-rose-500/40 bg-rose-950/25 text-rose-200',
};

export function MobileSummaryBar({
  summaryContent,
  summaryTitle,
  expanded,
  controlsId,
  alwaysMounted = false,
  onToggle,
  tone = 'neutral',
  ariaLabel,
  className = '',
  hideAt = 'md',
}: MobileSummaryBarProps) {
  return (
    <DisclosureButton
      onClick={onToggle}
      expanded={expanded}
      controlsId={controlsId}
      alwaysMounted={alwaysMounted}
      aria-label={ariaLabel}
      className={`${HIDE_AT_CLASSES[hideAt]} w-full min-h-[44px] rounded-xl border px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-left text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${TONE_CLASSES[tone]} ${className}`.trim()}
    >
      <span
        title={summaryTitle}
        className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0 flex-1"
      >
        {summaryContent}
      </span>
      <span className="ml-auto inline-flex items-center gap-1 text-micro font-mono shrink-0 text-emerald-300">
        {expanded ? 'Hide' : 'Summary'}
        {expanded ? (
          <ChevronUp aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        )}
      </span>
    </DisclosureButton>
  );
}
