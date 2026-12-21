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

export type MobileSummaryTone = 'neutral' | 'emerald' | 'amber' | 'rose';

export type MobileSummaryHideAt = 'md' | 'lg' | 'desktop-shell' | 'none';

export interface MobileSummaryBarProps {
  summaryContent: React.ReactNode;
  summaryTitle?: string;
  expanded: boolean;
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
  neutral:
    'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 text-slate-800 dark:text-slate-200',
  emerald:
    'border-emerald-500/35 bg-emerald-500/10 dark:bg-emerald-950/25 text-emerald-900 dark:text-emerald-200',
  amber:
    'border-amber-500/40 bg-amber-500/10 dark:bg-amber-950/20 text-amber-900 dark:text-amber-200',
  rose: 'border-rose-500/40 bg-rose-500/10 dark:bg-rose-950/25 text-rose-900 dark:text-rose-200',
};

export function MobileSummaryBar({
  summaryContent,
  summaryTitle,
  expanded,
  onToggle,
  tone = 'neutral',
  ariaLabel,
  className = '',
  hideAt = 'md',
}: MobileSummaryBarProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      aria-label={ariaLabel}
      className={`${HIDE_AT_CLASSES[hideAt]} w-full min-h-[44px] rounded-xl border px-3 py-1.5 flex items-center justify-between gap-2 text-left text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${TONE_CLASSES[tone]} ${className}`.trim()}
    >
      <span title={summaryTitle} className="flex items-center gap-1.5 min-w-0 truncate">
        {summaryContent}
      </span>
      <span className="inline-flex items-center gap-1 text-micro font-mono shrink-0 text-emerald-700 dark:text-emerald-300">
        {expanded ? 'Hide' : 'Summary'}
        {expanded ? (
          <ChevronUp aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        )}
      </span>
    </button>
  );
}
