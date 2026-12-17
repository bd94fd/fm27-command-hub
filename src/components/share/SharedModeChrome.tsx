/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared read-only shell chrome for v2 tactics and shortlist views.
 */

import React from 'react';
import { ArrowRight, Eye, Link2, ShieldCheck } from 'lucide-react';
import { SectionHeading } from '../ui/SectionHeading';

interface SharedModeChromeProps {
  club: string;
  saveDate: string;
  created: string;
  modeLabel: string;
  maxWidthClass?: string;
  headerRight?: React.ReactNode;
  showFooterNotice?: boolean;
  onOpenOwnHub?: () => void;
  children: React.ReactNode;
}

export const SharedModeChrome: React.FC<SharedModeChromeProps> = ({
  club,
  saveDate,
  created,
  modeLabel,
  maxWidthClass = 'max-w-5xl',
  headerRight,
  showFooterNotice = false,
  onOpenOwnHub,
  children,
}) => (
  <main className="min-h-[100dvh] bg-slate-950 text-slate-100 flex flex-col">
    <div className={`w-full ${maxWidthClass} mx-auto px-4 sm:px-6 py-6 flex flex-col gap-5 flex-1`}>
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="flex flex-col items-start gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-500/15 px-3 py-1 type-label uppercase tracking-wider text-sky-200">
            <Eye aria-hidden="true" className="w-3.5 h-3.5" />
            <span>Shared report · read only</span>
          </div>
          <SectionHeading level={1} className="text-2xl font-bold tracking-tight text-white">
            {club}
          </SectionHeading>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="tabular-nums">
              {saveDate || 'Save date not shared'}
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
          <SharedPrivacyFooter onOpenOwnHub={onOpenOwnHub} />
        </div>
      )}
    </div>
  </main>
);

export const SharedPrivacyFooter: React.FC<{ onOpenOwnHub: () => void }> = ({ onOpenOwnHub }) => (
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
    <button
      type="button"
      onClick={onOpenOwnHub}
      className="min-h-[48px] w-full rounded-xl bg-emerald-500 px-4 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition-colors cursor-pointer inline-flex items-center justify-center gap-2"
    >
      <span>Open FM27 Command Hub</span>
      <ArrowRight aria-hidden="true" className="w-4 h-4" />
    </button>
  </>
);
