/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { FolderOpen } from 'lucide-react';
import { EMPTY_STATE_ACTION_HINT, type EmptyStateCopy } from '../utils/emptyStateCopy';
import { trackOnboardingViewed } from '../utils/activationFunnel';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import { EmptyStateActionButtons } from './ui/EmptyStateActionButtons';
import { SectionHeading, type SectionHeadingLevel } from './ui/SectionHeading';

interface EmptyStatePanelProps {
  copy: EmptyStateCopy;
  /** Takes the reader to the Hub, where the save is chosen. */
  onRequestImport?: () => void;
  /** Loads the opt-in lazy sample club directly without leaving the tab. */
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  isColdStartHydrated?: boolean;
  icon?: React.ReactNode;
  headingLevel?: SectionHeadingLevel;
  className?: string;
}

export const EmptyStatePanel: React.FC<EmptyStatePanelProps> = ({
  copy,
  onRequestImport,
  onTrySampleClub,
  isLoadingSampleClub = false,
  isColdStartHydrated = true,
  icon,
  headingLevel = 2,
  className = '',
}) => {
  const isCompactShell = useIsMobileViewport('compact');

  useEffect(() => {
    if (!isColdStartHydrated || isLoadingSampleClub || (!onRequestImport && !onTrySampleClub)) {
      return;
    }
    trackOnboardingViewed({
      surface: 'non_hub_empty_state',
      viewportClass: isCompactShell ? 'mobile' : 'desktop',
    });
  }, [isColdStartHydrated, isCompactShell, isLoadingSampleClub, onRequestImport, onTrySampleClub]);

  if (!isColdStartHydrated) {
    const label = isLoadingSampleClub ? 'Loading Sample Club' : 'Loading workspace';
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={label}
        className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 sm:p-8 space-y-3 animate-pulse motion-reduce:animate-none ${className}`}
      >
        <span className="sr-only">{label}…</span>
        <div className="mx-auto h-5 w-48 max-w-full rounded-md bg-slate-200 dark:bg-slate-800" />
        <div className="mx-auto h-3.5 w-72 max-w-full rounded-md bg-slate-100 dark:bg-slate-800/70" />
        <div className="mx-auto h-11 w-40 rounded-xl bg-slate-200 dark:bg-slate-800" />
      </div>
    );
  }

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
          <EmptyStateActionButtons
            onRequestImport={onRequestImport}
            onTrySampleClub={onTrySampleClub}
            isLoadingSampleClub={isLoadingSampleClub}
            importVariant="open-hub"
            className="mt-3.5 justify-center"
          />
          <p className="mx-auto mt-1.5 max-w-xs type-body leading-relaxed text-slate-600 dark:text-slate-400">
            {EMPTY_STATE_ACTION_HINT}
          </p>
        </>
      )}
    </div>
  );
};
