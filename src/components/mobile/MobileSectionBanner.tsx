/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mobile-only section banner for secondary screens (Analyst, Staff, Finances,
 * Season Journey, Save Diagnostics) so the user always sees where they are
 * and has a consistent 1-tap "← Today" return path (R135).
 */

import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { CANONICAL_LABELS } from '../../utils/sectionLabels';
import { SectionHeading, type SectionHeadingLevel } from '../ui/SectionHeading';

export interface MobileSectionBannerProps {
  title: string;
  backLabel?: string;
  onBack: () => void;
  rightSlot?: React.ReactNode;
  headingLevel?: SectionHeadingLevel;
  /** Omit default card chrome and padding when embedded inside a padded header container. */
  flush?: boolean;
  className?: string;
}

export function MobileSectionBanner({
  title,
  backLabel = CANONICAL_LABELS.hub,
  onBack,
  rightSlot,
  headingLevel = 1,
  flush = false,
  className = '',
}: MobileSectionBannerProps) {
  const surfaceCls = flush
    ? ''
    : 'rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5';

  return (
    <div
      data-mobile-section-banner="true"
      className={`desktop-shell:hidden flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 ${surfaceCls} ${className}`.trim()}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-[min(100%,12rem)] flex-1 max-w-full">
        <button
          type="button"
          onClick={onBack}
          aria-label={`Back to ${backLabel}`}
          className="inline-flex items-center gap-1 min-h-[44px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span>{backLabel}</span>
        </button>
        <SectionHeading
          level={headingLevel}
          scale="page"
          className="text-slate-900 dark:text-white min-w-0 break-words"
        >
          {title}
        </SectionHeading>
      </div>
      {rightSlot && <div className="flex items-center gap-1.5 shrink-0 ml-auto">{rightSlot}</div>}
    </div>
  );
}
