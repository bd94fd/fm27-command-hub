/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Reusable filtered empty-state panel shared across Recruitment, Charts, Staff,
 * and Rival Squad views. Displays a clear headline, optional guidance, active
 * filter badges, and a >=44px one-click Reset filters button.
 */

import React from 'react';
import { FilterX, RotateCcw, X } from 'lucide-react';
import { StatusBadge } from './StatusBadge';
import { PrimaryButton } from './PrimaryButton';
import { SectionHeading } from './SectionHeading';
import type { SemanticTone } from '../../design/statusTokens';

export interface FilteredEmptyStateBadge {
  label: string;
  tone?: 'sky' | 'emerald' | 'amber' | 'slate';
  onRemove?: () => void;
}

export interface FilteredEmptyStateProps {
  title: string;
  description?: string;
  activeFilters: readonly FilteredEmptyStateBadge[];
  onReset: () => void;
  resetLabel?: string;
  compact?: boolean;
  secondaryAction?: {
    label: string;
    onClick: () => void;
  };
}

const BADGE_STATUS_TONES: Record<NonNullable<FilteredEmptyStateBadge['tone']>, SemanticTone> = {
  sky: 'info',
  emerald: 'positive',
  amber: 'warning',
  slate: 'neutral',
};

const BADGE_TONE_CLASSES: Record<NonNullable<FilteredEmptyStateBadge['tone']>, string> = {
  sky: 'border-sky-500/40 bg-sky-500/15 text-sky-800 dark:text-sky-200',
  emerald: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200',
  amber: 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200',
  slate:
    'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200',
};

export const FilteredEmptyState: React.FC<FilteredEmptyStateProps> = ({
  title,
  description,
  activeFilters,
  onReset,
  resetLabel = 'Reset filters',
  compact = false,
  secondaryAction,
}) => (
  <div
    role="status"
    data-testid="filtered-empty-state"
    className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 flex flex-col items-center justify-center text-center ${
      compact ? 'py-6 px-4' : 'py-10 px-5'
    }`}
  >
    <div
      className={`${
        compact ? 'w-9 h-9 mb-2' : 'w-11 h-11 mb-3'
      } rounded-xl surface-recessed border border-slate-200 dark:border-slate-800 flex items-center justify-center`}
    >
      <FilterX
        aria-hidden="true"
        className={`${compact ? 'h-4 w-4' : 'h-5 w-5'} text-slate-500 dark:text-slate-400`}
      />
    </div>
    <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-white">
      {title}
    </SectionHeading>
    {description && (
      <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-md leading-relaxed">
        {description}
      </p>
    )}
    {activeFilters.length > 0 && (
      <div
        role="group"
        className={`flex flex-wrap items-center justify-center gap-1.5 ${compact ? 'mt-2' : 'mt-3'}`}
        aria-label="Active filters"
      >
        {activeFilters.map((badge, index) =>
          badge.onRemove ? (
            <button
              key={`${badge.label}-${index}`}
              type="button"
              onClick={badge.onRemove}
              aria-label={`Remove ${badge.label} filter`}
              className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-mono font-semibold transition cursor-pointer hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                BADGE_TONE_CLASSES[badge.tone ?? 'slate']
              }`}
            >
              <span>{badge.label}</span>
              <X aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            </button>
          ) : (
            <StatusBadge
              key={`${badge.label}-${index}`}
              tone={BADGE_STATUS_TONES[badge.tone ?? 'slate']}
              size="sm"
              className="font-mono"
            >
              {badge.label}
            </StatusBadge>
          ),
        )}
      </div>
    )}
    <div
      className={`${compact ? 'mt-3' : 'mt-4'} flex flex-wrap items-center justify-center gap-2`}
    >
      <PrimaryButton onClick={onReset}>
        <RotateCcw aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        <span>{resetLabel}</span>
      </PrimaryButton>
      {secondaryAction && (
        <button
          type="button"
          onClick={secondaryAction.onClick}
          className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 px-4 py-2 text-xs font-bold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <span>{secondaryAction.label}</span>
        </button>
      )}
    </div>
  </div>
);
