/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Read-only view of a shared summary. It renders only the values carried in the link,
 * never reads the local save, and never writes anything.
 */

import React, { useEffect, useRef } from 'react';
import { Eye, ShieldCheck } from 'lucide-react';
import type { ShareSummary } from '../utils/shareSummary';
import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  formatClubMoney,
  formatCompactWeeklyWage,
  formatCurrencyBadge,
} from '../utils/formatting';

interface SharedReportViewProps {
  summary: ShareSummary | null;
  rawToken: string;
  onOpenOwnHub: () => void;
}

const statCard = 'rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3';
const statLabel = 'type-label uppercase tracking-wider text-slate-400';
const statValue = 'mt-1 type-kpi-value text-white tabular-nums';

export const SharedReportView: React.FC<SharedReportViewProps> = ({
  summary,
  rawToken,
  onOpenOwnHub,
}) => {
  const invalidHeadingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    if (!summary) {
      invalidHeadingRef.current?.focus();
    }
  }, [summary]);

  if (!summary) {
    return (
      <main className="min-h-[100dvh] bg-slate-950 text-slate-100 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-xl rounded-xl border border-slate-800 bg-slate-900/70 p-6 space-y-4">
          <h1
            ref={invalidHeadingRef}
            tabIndex={-1}
            className="text-lg font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-md"
          >
            This link is not valid
          </h1>
          <p className="text-sm text-slate-300">
            The shared report could not be read. It may have been cut short by the app it was sent
            through. Ask the sender for a fresh link.
          </p>
          <p className="type-meta text-slate-400 break-all">Link data: {rawToken.slice(0, 24)}…</p>
          <button
            type="button"
            onClick={onOpenOwnHub}
            className="min-h-[48px] w-full rounded-xl bg-emerald-500 px-4 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition-colors cursor-pointer"
          >
            Open FM27 Command Hub
          </button>
        </div>
      </main>
    );
  }

  const hasExplicitCurrency = Boolean(summary.currency);
  const currencySymbol = summary.currency ?? summary.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;
  const currencyBadge = formatCurrencyBadge(currencySymbol);
  const stats: Array<{ label: string; value: string }> = [
    { label: 'Squad', value: String(summary.squad) },
    { label: 'Staff', value: String(summary.staff) },
    {
      label: 'Wage bill',
      value:
        summary.wageBillPw === null
          ? MISSING_VALUE
          : formatCompactWeeklyWage(summary.wageBillPw, currencySymbol),
    },
    {
      label: 'Wage budget',
      value:
        summary.wageBudgetPw === null
          ? MISSING_VALUE
          : formatCompactWeeklyWage(summary.wageBudgetPw, currencySymbol),
    },
    { label: 'Balance', value: formatClubMoney(summary.balance, currencySymbol) },
    { label: 'Runway', value: summary.runway || MISSING_VALUE },
  ];

  return (
    <main className="min-h-[100dvh] bg-slate-950 text-slate-100 flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-xl flex flex-col gap-5">
        <header className="flex flex-col items-start gap-1.5">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 type-label uppercase tracking-wider text-sky-200">
            <Eye aria-hidden="true" className="w-3.5 h-3.5" />
            <span>Shared report · read only</span>
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white mt-1">{summary.club}</h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span>
              {summary.saveDate || 'Save date not shared'}
              {summary.created ? ` · shared ${summary.created}` : ''}
            </span>
            <span
              data-testid="shared-currency-badge"
              className="inline-flex items-center px-2 py-0.5 rounded-full type-meta font-medium bg-slate-800/70 text-slate-200 border border-slate-700"
            >
              {currencyBadge}
            </span>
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

        {summary.tactic && (
          <section aria-label="Active tactic" className="space-y-2">
            <h2 className="heading-card uppercase tracking-wider text-slate-400">Active tactic</h2>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white">
                  {summary.tactic.f}
                  {summary.tactic.p ? (
                    <span className="ml-2 text-xs font-medium text-emerald-300">
                      {summary.tactic.p}
                    </span>
                  ) : null}
                </div>
                {summary.tactic.m && (
                  <p className="text-xs text-slate-400 mt-0.5">{summary.tactic.m}</p>
                )}
              </div>
              {summary.tactic.rd !== null && (
                <div className="text-right shrink-0">
                  <div className="text-xs font-semibold text-emerald-300 tabular-nums">
                    Rest-Defence {summary.tactic.rd}/100
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {summary.top.length > 0 && (
          <section aria-label="Highest rated players" className="space-y-2">
            <h2 className="heading-card uppercase tracking-wider text-slate-400">
              Highest rated players
            </h2>
            <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/70">
              {summary.top.map((player) => (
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

        <button
          type="button"
          onClick={onOpenOwnHub}
          className="min-h-[48px] w-full rounded-xl bg-emerald-500 px-4 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition-colors cursor-pointer"
        >
          Open FM27 Command Hub
        </button>
      </div>
    </main>
  );
};
