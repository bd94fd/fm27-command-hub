/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared read-only shell chrome for v2 tactics and shortlist views.
 */

import React from 'react';
import { ArrowRight, Eye, Link2, ShieldCheck, Sparkles } from 'lucide-react';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { formatDisplayDate } from '../../utils/dateFormat';

interface SharedModeChromeProps {
  club: string;
  saveDate: string;
  created: string;
  modeLabel: string;
  isDemo?: boolean;
  maxWidthClass?: string;
  headerRight?: React.ReactNode;
  showFooterNotice?: boolean;
  onOpenOwnHub?: () => void;
  onTrySampleClub?: () => void;
  children: React.ReactNode;
}

export const SharedModeChrome: React.FC<SharedModeChromeProps> = ({
  club,
  saveDate,
  created,
  modeLabel,
  isDemo = false,
  maxWidthClass = 'max-w-5xl',
  headerRight,
  showFooterNotice = false,
  onOpenOwnHub,
  onTrySampleClub,
  children,
}) => (
  <main className="min-h-[100dvh] surface-recessed text-slate-100 flex flex-col">
    <div className={`w-full ${maxWidthClass} mx-auto px-4 sm:px-6 py-6 flex flex-col gap-5 flex-1`}>
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="flex flex-col items-start gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              tone="info"
              icon={<Eye aria-hidden="true" className="w-3.5 h-3.5" />}
              className="uppercase tracking-wider"
            >
              Shared report · read only
            </StatusBadge>
            {isDemo && (
              <StatusBadge
                tone="warning"
                data-testid="shared-demo-badge"
                className="uppercase tracking-wider"
              >
                Demo Mode · Sample club
              </StatusBadge>
            )}
          </div>
          <SectionHeading level={1} className="text-white">
            {club}
          </SectionHeading>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="tabular-nums">
              {saveDate ? formatDisplayDate(saveDate) : 'Save date not shared'}
              {created ? ` · shared ${created}` : ''}
            </span>
            <span
              data-testid="shared-mode-badge"
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/70 px-2 py-1 text-xs font-medium text-slate-200"
            >
              <Link2 aria-hidden="true" className="w-3.5 h-3.5 text-emerald-400" />
              {modeLabel}
            </span>
          </div>
        </div>
        {headerRight}
      </header>

      {children}

      {showFooterNotice && onOpenOwnHub && (
        <div className="flex flex-col gap-3 mt-auto pt-2">
          <SharedPrivacyFooter onOpenOwnHub={onOpenOwnHub} onTrySampleClub={onTrySampleClub} />
        </div>
      )}
    </div>
  </main>
);

export const SharedPrivacyFooter: React.FC<{
  onOpenOwnHub: () => void;
  onTrySampleClub?: () => void;
}> = ({ onOpenOwnHub, onTrySampleClub }) => (
  <>
    <aside
      aria-label="Privacy notice"
      className="flex items-start gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3 text-xs leading-relaxed text-slate-400"
    >
      <ShieldCheck aria-hidden="true" className="w-4 h-4 mt-0.5 shrink-0 text-emerald-400" />
      <p>
        Isolated read-only view with zero raw CA/PA or hidden attributes. No local save was read, no
        network calls were made, and opening this link changes nothing on your device.
      </p>
    </aside>
    <div className="flex flex-col sm:flex-row gap-3">
      <PrimaryButton
        onClick={onOpenOwnHub}
        className="min-h-[48px] desktop-shell:min-h-[48px] flex-1 gap-2 text-sm"
      >
        <span>Open FM27 Command Hub</span>
        <ArrowRight aria-hidden="true" className="w-4 h-4 shrink-0" />
      </PrimaryButton>
      {onTrySampleClub && (
        <button
          type="button"
          onClick={onTrySampleClub}
          className="min-h-[48px] sm:flex-1 rounded-xl border border-slate-700 bg-slate-900/70 px-4 text-sm font-semibold text-slate-100 hover:bg-slate-800 hover:border-slate-500 transition-colors cursor-pointer inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950"
        >
          <Sparkles aria-hidden="true" className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>Try Sample Club</span>
        </button>
      )}
    </div>
  </>
);
