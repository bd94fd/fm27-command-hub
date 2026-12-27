/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { ChevronRight, Sparkles, Upload } from 'lucide-react';
import { EMPTY_STATE_ACTION } from '../../utils/emptyStateCopy';
import { PrimaryButton } from './PrimaryButton';

export interface EmptyStateActionButtonsProps {
  onRequestImport?: () => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  importVariant?: 'upload' | 'open-hub';
  importTone?: 'primary' | 'secondary';
  className?: string;
}

const SECONDARY_BUTTON_CLASS =
  'min-h-[44px] desktop-shell:min-h-[36px] max-w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-center text-slate-800 dark:text-slate-100 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-xl transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500';

/**
 * Shared empty-state CTA pair combining the primary import action (`Import .fm Save`
 * or `Open Hub to import`) with the canonical secondary `Try Sample Club` button.
 * Returns `null` when neither callback is provided (e.g., read-only or Demo Mode
 * surfaces where no action is applicable).
 */
export const EmptyStateActionButtons: React.FC<EmptyStateActionButtonsProps> = ({
  onRequestImport,
  onTrySampleClub,
  isLoadingSampleClub = false,
  importVariant = 'upload',
  importTone = 'primary',
  className = '',
}) => {
  if (!onRequestImport && !onTrySampleClub) {
    return null;
  }

  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`.trim()}>
      {onRequestImport &&
        (importVariant === 'open-hub' ? (
          <PrimaryButton
            onClick={onRequestImport}
            className="max-w-full text-center focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900"
          >
            {EMPTY_STATE_ACTION}
            <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          </PrimaryButton>
        ) : importTone === 'secondary' ? (
          <button type="button" onClick={onRequestImport} className={SECONDARY_BUTTON_CLASS}>
            <Upload aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            <span>Import .fm Save</span>
          </button>
        ) : (
          <PrimaryButton onClick={onRequestImport} className="max-w-full text-center">
            <Upload aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            <span>Import .fm Save</span>
          </PrimaryButton>
        ))}

      {onTrySampleClub && (
        <button
          type="button"
          onClick={onTrySampleClub}
          disabled={isLoadingSampleClub}
          aria-busy={isLoadingSampleClub || undefined}
          className={SECONDARY_BUTTON_CLASS}
        >
          <Sparkles
            aria-hidden="true"
            className="w-3.5 h-3.5 shrink-0 text-emerald-500 dark:text-emerald-400"
          />
          <span>{isLoadingSampleClub ? 'Loading…' : 'Try Sample Club'}</span>
        </button>
      )}
    </div>
  );
};
