/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Read-only view of a shared summary. It renders only the values carried in the link,
 * never reads the local save, and never writes anything.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { Eye, ShieldCheck, Sparkles } from 'lucide-react';
import type { ShareConversionMode } from '../hooks/useShareSummary';
import { decodeSharePayload, type SharePayload } from '../utils/shareSummary';
import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  formatClubMoney,
  formatCompactWeeklyWage,
  formatCurrencyBadge,
  formatDisplayDate,
} from '../utils/formatting';
import { SharedTacticsPitchView } from './share/SharedTacticsPitchView';
import { SharedShortlistView } from './share/SharedShortlistView';
import { PrimaryButton } from './ui/PrimaryButton';
import { StatusBadge } from './ui/StatusBadge';
import { SectionHeading } from './ui/SectionHeading';

interface SharedReportViewProps {
  /** Optional pre-decoded payload (used in unit/SSR tests); decoded from rawToken when omitted. */
  summary?: SharePayload | null;
  rawToken: string;
  onOpenOwnHub: (mode?: ShareConversionMode) => void;
  onTrySampleClub?: (mode?: ShareConversionMode) => void;
}

const statCard = 'rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3';
const statLabel = 'type-label uppercase tracking-wider text-slate-400';
const statValue = 'mt-1 type-kpi-value text-white tabular-nums';

export const SharedReportView: React.FC<SharedReportViewProps> = ({
  summary,
  rawToken,
  onOpenOwnHub,
  onTrySampleClub,
}) => {
  const invalidHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const resolved = useMemo<SharePayload | null>(
    () => (summary !== undefined ? summary : decodeSharePayload(rawToken)),
    [summary, rawToken],
  );

  useEffect(() => {
    if (!resolved) {
      invalidHeadingRef.current?.focus();
    }
  }, [resolved]);

  if (!resolved) {
    return (
      <main className="min-h-[100dvh] surface-recessed text-slate-100 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-xl rounded-xl border border-slate-800 bg-slate-900/70 p-6 space-y-4">
          <SectionHeading
            level={1}
            scale="page"
            ref={invalidHeadingRef}
            tabIndex={-1}
            className="text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-md"
          >
            This link is not valid
          </SectionHeading>
          <p className="text-sm text-slate-300">
            The shared report could not be read. It may have been cut short by the app it was sent
            through. Ask the sender for a fresh link.
          </p>
          <p className="type-meta text-slate-400 break-all">Link data: {rawToken.slice(0, 24)}…</p>
          <PrimaryButton
            onClick={() => onOpenOwnHub()}
            className="min-h-[48px] desktop-shell:min-h-[48px] w-full text-sm"
          >
            Open FM27 Command Hub
          </PrimaryButton>
        </div>
      </main>
    );
  }

  if (resolved.v === 2 && resolved.mode === 'tactics') {
    return (
      <SharedTacticsPitchView
        payload={resolved}
        onOpenOwnHub={() => onOpenOwnHub('tactics')}
        onTrySampleClub={onTrySampleClub ? () => onTrySampleClub('tactics') : undefined}
      />
    );
  }

  if (resolved.v === 2 && resolved.mode === 'shortlist') {
    return (
      <SharedShortlistView
        payload={resolved}
        onOpenOwnHub={() => onOpenOwnHub('shortlist')}
        onTrySampleClub={onTrySampleClub ? () => onTrySampleClub('shortlist') : undefined}
      />
    );
  }

  const clubSummary = resolved;
  const hasExplicitCurrency = Boolean(clubSummary.currency);
  const currencySymbol =
    clubSummary.currency ?? clubSummary.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;
  const currencyBadge = formatCurrencyBadge(currencySymbol);
  const stats: Array<{ label: string; value: string }> = [
    { label: 'Squad', value: String(clubSummary.squad) },
    { label: 'Staff', value: String(clubSummary.staff) },
    {
      label: 'Wage bill',
      value:
        clubSummary.wageBillPw === null
          ? MISSING_VALUE
          : formatCompactWeeklyWage(clubSummary.wageBillPw, currencySymbol),
    },
    {
      label: 'Wage budget',
      value:
        clubSummary.wageBudgetPw === null
          ? MISSING_VALUE
          : formatCompactWeeklyWage(clubSummary.wageBudgetPw, currencySymbol),
    },
    { label: 'Balance', value: formatClubMoney(clubSummary.balance, currencySymbol) },
    { label: 'Runway', value: clubSummary.runway || MISSING_VALUE },
  ];

  return (
    <main className="min-h-[100dvh] surface-recessed text-slate-100 flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-xl flex flex-col gap-5">
        <header className="flex flex-col items-start gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              tone="info"
              icon={<Eye aria-hidden="true" className="w-3.5 h-3.5" />}
              className="uppercase tracking-wider"
            >
              Shared report · read only
            </StatusBadge>
            {'demo' in clubSummary && clubSummary.demo === true && (
              <StatusBadge
                tone="warning"
                data-testid="shared-demo-badge"
                className="uppercase tracking-wider"
              >
                Demo Mode · Sample club
              </StatusBadge>
            )}
            {'fastSync' in clubSummary && clubSummary.fastSync === true && (
              <StatusBadge
                tone="warning"
                data-testid="shared-fast-sync-badge"
                className="uppercase tracking-wider"
              >
                Fast Sync · Partial save
              </StatusBadge>
            )}
          </div>
          <SectionHeading level={1} scale="page" className="text-white mt-1">
            {clubSummary.club}
          </SectionHeading>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span>
              {clubSummary.saveDate
                ? formatDisplayDate(clubSummary.saveDate)
                : 'Save date not shared'}
              {clubSummary.created ? ` · shared ${clubSummary.created}` : ''}
            </span>
            <StatusBadge tone="neutral" data-testid="shared-currency-badge">
              {currencyBadge}
            </StatusBadge>
          </div>
          {!hasExplicitCurrency && (
            <p className="text-xs text-slate-400">
              Older share link without currency metadata. Amounts default to pounds (
              {DEFAULT_CURRENCY_SYMBOL}).
            </p>
          )}
        </header>

        <section aria-label="Club summary" className="grid grid-cols-2 gap-3">
          {stats.map((stat) => (
            <div key={stat.label} className={statCard}>
              <div className={statLabel}>{stat.label}</div>
              <div className={statValue}>{stat.value}</div>
            </div>
          ))}
        </section>

        {clubSummary.tactic && (
          <section aria-label="Active tactic" className="space-y-2">
            <SectionHeading level={2} scale="section" className="text-slate-300">
              Active tactic
            </SectionHeading>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white">
                  {clubSummary.tactic.f}
                  {clubSummary.tactic.p ? (
                    <span className="ml-2 text-xs font-medium text-emerald-300">
                      {clubSummary.tactic.p}
                    </span>
                  ) : null}
                </div>
                {clubSummary.tactic.m && (
                  <p className="text-xs text-slate-400 mt-0.5">{clubSummary.tactic.m}</p>
                )}
              </div>
              {clubSummary.tactic.rd !== null && (
                <div className="text-right shrink-0">
                  <div className="text-xs font-semibold text-emerald-300 tabular-nums">
                    Rest-Defence {clubSummary.tactic.rd}/100
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {clubSummary.top.length > 0 && (
          <section aria-label="Highest rated players" className="space-y-2">
            <SectionHeading level={2} scale="section" className="text-slate-300">
              Highest rated players
            </SectionHeading>
            <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/70">
              {clubSummary.top.map((player) => (
                <li
                  key={`${player.n}-${player.r}`}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <span className="min-w-0 truncate text-sm font-medium text-slate-200">
                    {player.n}
                  </span>
                  <span className="shrink-0 flex items-baseline gap-1.5">
                    <span className="text-sm font-bold text-emerald-400 tabular-nums">
                      {player.r}
                    </span>
                    <span className="type-meta font-medium text-slate-400 uppercase">
                      {player.p}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <aside
          aria-label="Privacy notice"
          className="flex items-start gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3 text-xs leading-relaxed text-slate-400"
        >
          <ShieldCheck aria-hidden="true" className="w-4 h-4 mt-0.5 shrink-0 text-emerald-400" />
          <p>
            Isolated read-only view. No local save was read, no network calls were made, and opening
            this link changes nothing on your device.
          </p>
        </aside>

        <div className="flex flex-col sm:flex-row gap-3">
          <PrimaryButton
            onClick={() => onOpenOwnHub('club')}
            className="min-h-[48px] desktop-shell:min-h-[48px] flex-1 text-sm"
          >
            Open FM27 Command Hub
          </PrimaryButton>
          {onTrySampleClub && (
            <button
              type="button"
              onClick={() => onTrySampleClub('club')}
              className="min-h-[48px] sm:flex-1 rounded-xl border border-slate-700 bg-slate-900/70 px-4 text-sm font-semibold text-slate-100 hover:bg-slate-800 hover:border-slate-500 transition-colors cursor-pointer inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950"
            >
              <Sparkles aria-hidden="true" className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Try Sample Club</span>
            </button>
          )}
        </div>
      </div>
    </main>
  );
};
