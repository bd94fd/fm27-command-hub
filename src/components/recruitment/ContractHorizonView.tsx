import React from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { PlayerRecord } from '../../types/fm27';
import type { ContractHorizonSummary, ContractHorizonTier } from './recruitmentTypes';
import { formatAge, formatContractExpiry, formatWeeklyWage } from '../../utils/squadViewHelpers';
import { MISSING_VALUE } from '../../utils/formatting';
import { useCurrency } from '../../context/CurrencyContext';
import { getTransferVerdictTone } from '../../design/statusTokens';
import { StatusBadge } from '../ui/StatusBadge';
import { FilterResultsStatus } from '../ui/FilterResultsStatus';
import { ToggleButton } from '../ToggleButton';
import { InlineMetricStrip } from '../shell/InlineMetricStrip';

interface ContractHorizonViewProps {
  contractHorizonSummary: ContractHorizonSummary;
  contractHorizonTier: ContractHorizonTier;
  setContractHorizonTier: Dispatch<SetStateAction<ContractHorizonTier>>;
  onSelectPlayer: (player: PlayerRecord) => void;
  fastSync?: boolean;
}

export const ContractHorizonView: React.FC<ContractHorizonViewProps> = ({
  contractHorizonSummary,
  contractHorizonTier,
  setContractHorizonTier,
  onSelectPlayer,
  fastSync = false,
}) => {
  const { currencySymbol } = useCurrency();
  const longerTermCount =
    contractHorizonSummary.watch18m.length + contractHorizonSummary.secure18mPlus.length;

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

  const filterStatusMessage =
    visibleList.length === 0
      ? '0 players in the selected contract horizon tier.'
      : activeTier === 'WATCH_18M'
        ? `${visibleList.length} ${visibleList.length === 1 ? 'player' : 'players'} in Watch (12–18 Months) tier.`
        : activeTier === 'SECURE_18M_PLUS'
          ? `${visibleList.length} ${visibleList.length === 1 ? 'player' : 'players'} in Secure (18+ Months) tier.`
          : `${visibleList.length} ${visibleList.length === 1 ? 'player' : 'players'} across all longer-term contract tiers.`;

  return (
    <details className="rounded-xl surface-recessed overflow-hidden">
      <summary className="list-none cursor-pointer surface-strip px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-200 select-none">
        <span>
          Longer-term contracts (12m+) · {contractHorizonSummary.watch18m.length} watch (12–18m) ·{' '}
          {contractHorizonSummary.secure18mPlus.length} secure (18m+)
        </span>
        <span className="type-meta font-mono text-slate-400">View details</span>
      </summary>
      <div className="p-4 space-y-3">
        {/* 2-Tier Longer-Term Horizon Matrix (12-18m and 18m+ only — <=12m lives exclusively in Expiring Soon above) */}
        <div
          role="group"
          aria-label="Contract horizon tier filter"
          className="grid grid-cols-1 sm:grid-cols-2 gap-3"
        >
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
            <ToggleButton
              key={tier.id}
              pressed={activeTier === tier.id}
              onClick={() => setContractHorizonTier((curr) => (curr === tier.id ? 'ALL' : tier.id))}
              className={`rounded-xl border p-3 text-left transition cursor-pointer ${tier.cls} ${
                activeTier === tier.id ? 'ring-2 ring-white/70' : 'opacity-90 hover:opacity-100'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold">{tier.title}</span>
                <span className="font-mono text-base font-bold">{tier.count}</span>
              </div>
              <div className="type-meta mt-1">{tier.desc}</div>
            </ToggleButton>
          ))}
        </div>

        <FilterResultsStatus
          message={filterStatusMessage}
          changeKey={`${activeTier}:${visibleList.length}`}
          testId="contract-horizon-filter-status"
        />

        {visibleList.length === 0 ? (
          <div className="rounded-xl surface-elevated p-6 text-center text-xs text-slate-400">
            No players in the selected contract horizon tier.
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {visibleList.map((item) => {
              const p = item.player;
              const horizonTone =
                item.monthsLeft !== null && item.monthsLeft <= 18 ? 'info' : 'positive';
              return (
                <div key={p.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectPlayer(p)}
                      className="text-left min-h-[44px] w-full sm:w-auto sm:flex-1 min-w-0 cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold text-white hover:text-emerald-300">
                          {p.name}
                        </span>
                        <span className="whitespace-nowrap rounded-md bg-slate-800 px-1.5 py-0.5 type-meta font-mono text-slate-300">
                          {p.position}
                        </span>
                        <span className="whitespace-nowrap type-meta font-mono text-slate-400">
                          {formatAge(p.age)}y
                        </span>
                        <span className="whitespace-nowrap type-meta font-mono font-bold text-amber-300 tabular-nums">
                          {p.ability.toFixed(1)}★/{p.potential.toFixed(1)}★
                        </span>
                      </div>
                    </button>
                    <div className="flex flex-wrap items-center justify-start sm:justify-end gap-1.5 min-w-0 max-w-full sm:shrink-0">
                      <StatusBadge tone={horizonTone} className="font-mono">
                        {item.monthsLeft !== null ? `${item.monthsLeft}m Horizon` : '18m+'}
                      </StatusBadge>
                      <StatusBadge tone={getTransferVerdictTone(item.verdict)}>
                        {item.verdict}
                      </StatusBadge>
                    </div>
                  </div>

                  <InlineMetricStrip
                    items={[
                      {
                        id: 'expires',
                        label: 'Expires',
                        value: `${formatContractExpiry(p.expires)} (${item.monthsLeft ?? MISSING_VALUE}m)`,
                        valueClassName: 'text-amber-300',
                      },
                      {
                        id: 'wage',
                        label: 'Wage',
                        value: formatWeeklyWage(p.wagePw, currencySymbol),
                      },
                      {
                        id: 'mins',
                        label: 'Season Mins',
                        value:
                          fastSync &&
                          (Number(p.minutes) || 0) === 0 &&
                          (!p.apps || String(p.apps) === '0' || String(p.apps) === '0 (0)')
                            ? 'Unavailable (Fast Sync)'
                            : `${p.minutes}m (${p.apps || 0} apps)`,
                      },
                      {
                        id: 'personality',
                        label: 'Personality',
                        value: p.personality || MISSING_VALUE,
                      },
                    ]}
                  />

                  <div className="text-xs text-slate-300 leading-relaxed">
                    {item.recommendedMove}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </details>
  );
};
