import React from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { PlayerRecord } from '../../types/fm27';
import { verdictBadgeClass } from './recruitmentBadges';
import type { ContractHorizonSummary, ContractHorizonTier } from './recruitmentTypes';
import {
  formatAge,
  formatContractExpiry,
  formatWeeklyWage,
} from '../../utils/squadViewHelpers';
import { MISSING_VALUE } from '../../utils/formatting';
import { useCurrency } from '../../context/CurrencyContext';

interface ContractHorizonViewProps {
  contractHorizonSummary: ContractHorizonSummary;
  contractHorizonTier: ContractHorizonTier;
  setContractHorizonTier: Dispatch<SetStateAction<ContractHorizonTier>>;
  onSelectPlayer: (player: PlayerRecord) => void;
}

export const ContractHorizonView: React.FC<ContractHorizonViewProps> = ({
  contractHorizonSummary,
  contractHorizonTier,
  setContractHorizonTier,
  onSelectPlayer,
}) => {
  const { currencySymbol } = useCurrency();
  const longerTermCount =
    contractHorizonSummary.watch18m.length +
    contractHorizonSummary.secure18mPlus.length;

  if (longerTermCount === 0) return null;

  const activeTier: 'WATCH_18M' | 'SECURE_18M_PLUS' | 'ALL' =
    contractHorizonTier === 'WATCH_18M' || contractHorizonTier === 'SECURE_18M_PLUS'
      ? contractHorizonTier
      : 'ALL';

  const visibleList =
    activeTier === 'WATCH_18M'
      ? contractHorizonSummary.watch18m
      : activeTier === 'SECURE_18M_PLUS'
        ? contractHorizonSummary.secure18mPlus
        : [...contractHorizonSummary.watch18m, ...contractHorizonSummary.secure18mPlus];

  return (
    <details className="rounded-2xl border border-slate-800 bg-slate-900/70">
      <summary className="list-none cursor-pointer px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-200 select-none">
        <span>
          Longer-term contracts (12m+) · {contractHorizonSummary.watch18m.length} watch (12–18m) ·{' '}
          {contractHorizonSummary.secure18mPlus.length} secure (18m+)
        </span>
        <span className="text-micro font-mono text-slate-400">Tap to view</span>
      </summary>
      <div className="border-t border-slate-800 p-3.5 space-y-3">
        {/* 2-Tier Longer-Term Horizon Matrix (12-18m and 18m+ only — <=12m lives exclusively in Expiring Soon above) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {[
            {
              id: 'WATCH_18M' as const,
              title: 'Watch (12–18 Months)',
              count: contractHorizonSummary.watch18m.length,
              desc: 'Peak transfer-value decision window',
              cls: 'border-sky-500/35 bg-sky-950/20 text-sky-300',
            },
            {
              id: 'SECURE_18M_PLUS' as const,
              title: 'Secure (18+ Months)',
              count: contractHorizonSummary.secure18mPlus.length,
              desc: 'Long-term contract security locked',
              cls: 'border-emerald-500/35 bg-emerald-950/20 text-emerald-300',
            },
          ].map((tier) => (
            <button
              key={tier.id}
              type="button"
              onClick={() =>
                setContractHorizonTier((curr) =>
                  curr === tier.id ? 'ALL' : tier.id
                )
              }
              className={`rounded-xl border p-3 text-left transition cursor-pointer ${tier.cls} ${
                activeTier === tier.id
                  ? 'ring-2 ring-white/70'
                  : 'opacity-90 hover:opacity-100'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold">{tier.title}</span>
                <span className="font-mono text-base font-bold">
                  {tier.count}
                </span>
              </div>
              <div className="text-micro opacity-80 mt-1">
                {tier.desc}
              </div>
            </button>
          ))}
        </div>

        {visibleList.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
            No players in the selected contract horizon tier.
          </div>
        ) : (
          visibleList.map((item) => {
            const p = item.player;
            const horizonBadge =
              item.monthsLeft !== null && item.monthsLeft <= 18
                ? 'bg-sky-500/15 text-sky-300 border-sky-500/35'
                : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
          return (
            <div
              key={p.id}
              className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onSelectPlayer(p)}
                  className="text-left min-h-[44px] flex-1 min-w-0 cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-bold text-white hover:text-emerald-300">
                      {p.name}
                    </span>
                    <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-2xs font-mono text-slate-300">
                      {p.position}
                    </span>
                    <span className="text-micro font-mono text-slate-400">
                      {formatAge(p.age)}y
                    </span>
                    <span className="text-micro font-mono font-bold text-amber-300 tabular-nums">
                      {p.ability.toFixed(1)}★/{p.potential.toFixed(1)}★
                    </span>
                  </div>
                </button>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <span
                    className={`rounded-md border px-2 py-0.5 text-2xs font-mono font-bold ${horizonBadge}`}
                  >
                    {item.monthsLeft !== null
                      ? `${item.monthsLeft}m Horizon`
                      : '18m+'}
                  </span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-micro font-bold ${verdictBadgeClass(
                      item.verdict
                    )}`}
                  >
                    {item.verdict}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 min-w-0">
                  <div className="text-2xs uppercase tracking-wider text-slate-400">
                    Expires
                  </div>
                  <div className="mt-0.5 font-mono text-xs font-bold text-amber-300 tabular-nums truncate">
                    {formatContractExpiry(p.expires)} ({item.monthsLeft ?? MISSING_VALUE}m)
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 min-w-0">
                  <div className="text-2xs uppercase tracking-wider text-slate-400">
                    Wage
                  </div>
                  <div className="mt-0.5 font-mono text-xs font-bold text-slate-100 tabular-nums truncate">
                    {formatWeeklyWage(p.wagePw, currencySymbol)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 min-w-0">
                  <div className="text-2xs uppercase tracking-wider text-slate-400">
                    Season Mins
                  </div>
                  <div className="mt-0.5 font-mono text-xs font-bold text-slate-100 tabular-nums truncate">
                    {p.minutes}m ({p.apps || 0} apps)
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 min-w-0">
                  <div className="text-2xs uppercase tracking-wider text-slate-400">
                    Personality
                  </div>
                  <div className="mt-0.5 text-xs font-semibold text-slate-200 truncate">
                    {p.personality || MISSING_VALUE}
                  </div>
                </div>
              </div>

              <div className="text-xs text-slate-300 leading-relaxed">
                {item.recommendedMove}
              </div>
            </div>
          );
          })
        )}
      </div>
    </details>
  );
};
