/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { ChevronRight, FolderOpen, Sparkles } from 'lucide-react';
import {
  EMPTY_STATE_ACTION,
  EMPTY_STATE_ACTION_HINT,
  type EmptyStateCopy,
} from '../utils/emptyStateCopy';
import { trackOnboardingViewed } from '../utils/activationFunnel';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import { SectionHeading, type SectionHeadingLevel } from './ui/SectionHeading';

interface EmptyStatePanelProps {
  copy: EmptyStateCopy;
  /** Takes the reader to the Hub, where the save is chosen. */
  onRequestImport?: () => void;
  /** Loads the opt-in lazy sample club directly without leaving the tab. */
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  icon?: React.ReactNode;
  headingLevel?: SectionHeadingLevel;
  className?: string;
}

export const EmptyStatePanel: React.FC<EmptyStatePanelProps> = ({
  copy,
  onRequestImport,
  onTrySampleClub,
  isLoadingSampleClub = false,
  icon,
  headingLevel = 2,
  className = '',
}) => {
  const isCompactShell = useIsMobileViewport('compact');

  useEffect(() => {
    if (!onRequestImport && !onTrySampleClub) return;
    trackOnboardingViewed({
      surface: 'non_hub_empty_state',
      viewportClass: isCompactShell ? 'mobile' : 'desktop',
    });
  }, [isCompactShell, onRequestImport, onTrySampleClub]);

  return (
    <div
      className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 sm:p-8 text-center ${className}`}
    >
      <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
        {icon ?? <FolderOpen className="h-5 w-5" />}
      </div>
      <SectionHeading
        level={headingLevel}
        scale="card"
        className="text-slate-900 dark:text-slate-100"
      >
        {copy.title}
      </SectionHeading>
      <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-600 dark:text-slate-400">
        {copy.detail}
      </p>
      {(onRequestImport || onTrySampleClub) && (
        <>
          <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
            {onRequestImport && (
              <button
                type="button"
                onClick={onRequestImport}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950 transition cursor-pointer hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900"
              >
                {EMPTY_STATE_ACTION}
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              </button>
            )}
            {onTrySampleClub && (
              <button
                type="button"
                onClick={onTrySampleClub}
                disabled={isLoadingSampleClub}
                aria-busy={isLoadingSampleClub || undefined}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-4 text-xs font-semibold text-slate-800 dark:text-slate-100 transition cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900"
              >
                <Sparkles
                  className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
                <span>{isLoadingSampleClub ? 'Loading Sample Club…' : 'Try Sample Club'}</span>
              </button>
            )}
          </div>
          <p className="mx-auto mt-1.5 max-w-xs type-body leading-relaxed text-slate-600 dark:text-slate-400">
            {EMPTY_STATE_ACTION_HINT}
          </p>
        </>
      )}
    </div>
  );
};
