import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, GitCompare, Sparkles } from 'lucide-react';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import type { TransferActionVerdict } from '../../utils/transferAudit';
import { formatAge, formatWeeklyWage } from '../../utils/squadViewHelpers';
import { formatCompactCurrency, formatContractExpiry } from '../../utils/squadViewHelpers';
import { MOBILE_LIST_PAGE_SIZE, nextWindowLimit, takeLeadingWindow } from '../../utils/listWindow';
import {
  getDefaultSortDir,
  SortDirection,
  sortSquadAdviceItems,
  SQUAD_ADVICE_SORT_OPTIONS,
  SquadAdviceSortKey,
} from '../../utils/listSortHelpers';
import { CompactListToolbar } from '../CompactListToolbar';
import { FilteredEmptyState, type FilteredEmptyStateBadge } from './FilteredEmptyState';
import { verdictBadgeClass } from './recruitmentBadges';
import type { PlayerAdviceItem } from './recruitmentTypes';
import { useCurrency } from '../../context/CurrencyContext';

interface SquadAdviceViewProps {
  scopedPlayerAdvice: PlayerAdviceItem[];
  scopedCountsByVerdict: Record<TransferActionVerdict, number>;
  verdictFilter: 'ALL' | TransferActionVerdict;
  setVerdictFilter: (value: 'ALL' | TransferActionVerdict) => void;
  search: string;
  setSearch: (value: string) => void;
  filteredAdvice: PlayerAdviceItem[];
  shortlistBySquadPlayerId?: Record<string, ShortlistTargetAdvice[]>;
  onSelectPlayer: (player: PlayerRecord) => void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  onCompareShortlistTarget?: (target: RecruitmentTarget) => void;
}

export const SquadAdviceView: React.FC<SquadAdviceViewProps> = ({
  scopedPlayerAdvice,
  scopedCountsByVerdict,
  verdictFilter,
  setVerdictFilter,
  search,
  setSearch,
  filteredAdvice,
  shortlistBySquadPlayerId = {},
  onSelectPlayer,
  onOpenShortlistTarget,
  onCompareShortlistTarget,
}) => {
  const { currencySymbol } = useCurrency();
  const isMobileViewport = useIsMobileViewport('sm');
  const [sortBy, setSortBy] = useState<SquadAdviceSortKey>('priority');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [visibleLimit, setVisibleLimit] = useState(MOBILE_LIST_PAGE_SIZE);
  useEffect(() => {
    setVisibleLimit(MOBILE_LIST_PAGE_SIZE);
  }, [verdictFilter, search, sortBy, sortDir]);

  const sortedAdvice = useMemo(
    () => sortSquadAdviceItems(filteredAdvice, sortBy, sortDir),
    [filteredAdvice, sortBy, sortDir],
  );

  const visibleAdvice = useMemo(
    () => takeLeadingWindow(sortedAdvice, visibleLimit),
    [sortedAdvice, visibleLimit],
  );

  const adviceChips = useMemo(
    () =>
      [
        { id: 'ALL' as const, label: `All (${scopedPlayerAdvice.length})` },
        {
          id: 'Protect Youth Asset' as const,
          label: `Youth (${scopedCountsByVerdict['Protect Youth Asset']})`,
        },
        {
          id: 'Renew Now' as const,
          label: `Renew (${scopedCountsByVerdict['Renew Now']})`,
        },
        {
          id: 'Sell / Transfer List' as const,
          label: `Sell (${scopedCountsByVerdict['Sell / Transfer List']})`,
        },
        {
          id: 'Replace Before Selling' as const,
          label: `Replace 1st (${scopedCountsByVerdict['Replace Before Selling']})`,
        },
        {
          id: 'Let Expire' as const,
          label: `Let Expire (${scopedCountsByVerdict['Let Expire']})`,
        },
        {
          id: 'Loan Out' as const,
          label: `Loan (${scopedCountsByVerdict['Loan Out']})`,
        },
        {
          id: 'Hold' as const,
          label: `Hold (${scopedCountsByVerdict['Hold']})`,
        },
      ] as const,
    [scopedPlayerAdvice.length, scopedCountsByVerdict],
  );

  return (
    <div className="space-y-3">
      <CompactListToolbar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Filter player, pos, tag…"
        searchAriaLabel="Filter squad transfer advice"
        sortBy={sortBy}
        sortDir={sortDir}
        sortOptions={SQUAD_ADVICE_SORT_OPTIONS}
        sortAriaLabel="Sort squad transfer advice"
        onSortChange={(nextKey) => {
          setSortBy(nextKey);
          setSortDir(getDefaultSortDir(SQUAD_ADVICE_SORT_OPTIONS, nextKey));
        }}
        onToggleSortDir={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
        chips={adviceChips}
        activeChip={verdictFilter}
        onChipChange={setVerdictFilter}
        chipsAriaLabel="Filter squad transfer advice by verdict"
      />

      {/* Player Advice Cards */}
      {filteredAdvice.length === 0 ? (
        <FilteredEmptyState
          title="No squad players match your active filters"
          description="Clear or widen your verdict chip or search query to inspect the full squad audit."
          activeFilters={
            [
              ...(verdictFilter !== 'ALL'
                ? [{ label: verdictFilter, tone: 'emerald' as const }]
                : []),
              ...(search.trim()
                ? [{ label: `Search: "${search.trim()}"`, tone: 'amber' as const }]
                : []),
            ] satisfies FilteredEmptyStateBadge[]
          }
          onReset={() => {
            setVerdictFilter('ALL');
            setSearch('');
          }}
        />
      ) : (
        <div className="space-y-2.5">
          {visibleAdvice.map((item) => {
            const p = item.player;
            const marketValueText =
              p.marketValueCapped || p.marketValueState === 'capped'
                ? 'Not for sale'
                : formatCompactCurrency(p.marketValue, currencySymbol);
            const contractUrgencyCls =
              item.monthsLeft !== null && item.monthsLeft <= 6
                ? 'text-rose-300'
                : item.monthsLeft !== null && item.monthsLeft <= 12
                  ? 'text-amber-300'
                  : 'text-slate-200';
            return (
              <div
                key={p.id}
                className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 sm:p-4 space-y-2 hover:border-slate-700 transition"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectPlayer(p)}
                    className="text-left group min-h-[44px] flex-1 min-w-0 cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-white group-hover:text-emerald-300 transition">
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
                    {!isMobileViewport && (
                      <div className="text-micro text-emerald-400/80 mt-0.5">
                        Tap for full Player Card →
                      </div>
                    )}
                  </button>

                  <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                    {(p.status === 'Surplus' ||
                      /surplus/i.test(p.contractDetails?.promisedPlayingTime || '')) && (
                      <span
                        title="Player is marked Surplus To Requirements in your FM27 save"
                        className="rounded-full border border-rose-500/60 bg-rose-500/20 px-2 py-0.5 text-2xs font-bold uppercase tracking-wide text-rose-200"
                      >
                        In-Game: Surplus
                      </span>
                    )}
                    <span
                      title={
                        item.verdict === 'Sell / Transfer List'
                          ? 'App recommendation based on squad depth, wages, and age'
                          : undefined
                      }
                      className={`rounded-full border px-2.5 py-0.5 text-micro font-bold ${verdictBadgeClass(
                        item.verdict,
                      )}`}
                    >
                      {item.verdict === 'Sell / Transfer List' ? 'App Advice: Sell' : item.verdict}
                    </span>
                  </div>
                </div>

                {isMobileViewport ? (
                  /* Compact 1-line mobile stat strip (wage, contract, mins, value) */
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-micro font-mono tabular-nums text-slate-300">
                    <span className="font-semibold text-slate-100">
                      {formatWeeklyWage(p.wagePw, currencySymbol)}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className={contractUrgencyCls}>
                      Exp {formatContractExpiry(p.expires)}
                      {item.monthsLeft !== null ? ` (${Math.max(0, item.monthsLeft)}m)` : ''}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span>
                      {p.apps || 0}g/{p.minutes}m
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-emerald-300">{marketValueText}</span>
                  </div>
                ) : (
                  /* Complete 4-KPI Block (desktop/tablet sm+) */
                  <div className="grid grid-cols-4 gap-1.5">
                    <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 min-w-0">
                      <div className="text-2xs uppercase tracking-wider text-slate-400">Wage</div>
                      <div className="mt-0.5 font-mono text-xs font-bold text-slate-100 tabular-nums truncate">
                        {formatWeeklyWage(p.wagePw, currencySymbol)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 min-w-0">
                      <div className="text-2xs uppercase tracking-wider text-slate-400">
                        Contract
                      </div>
                      <div
                        className={`mt-0.5 font-mono text-xs font-bold tabular-nums truncate ${contractUrgencyCls}`}
                      >
                        {formatContractExpiry(p.expires)}
                        {item.monthsLeft !== null ? ` (${Math.max(0, item.monthsLeft)}m)` : ''}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 min-w-0">
                      <div className="text-2xs uppercase tracking-wider text-slate-400">
                        Season Mins
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-bold text-slate-100 tabular-nums truncate">
                        {p.apps || 0} apps · {p.minutes}m
                        {typeof p.rating === 'number' && p.rating > 0
                          ? ` · ${p.rating.toFixed(2)}`
                          : ''}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 min-w-0">
                      <div className="text-2xs uppercase tracking-wider text-slate-400">
                        Market Value
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-bold text-emerald-300 tabular-nums truncate">
                        {marketValueText}
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1">
                  <span
                    className={`rounded-md border px-2 py-0.5 text-2xs font-bold ${
                      item.abilityReadinessTier === 'squad_star'
                        ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                        : item.abilityReadinessTier === 'starter_level'
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : item.abilityReadinessTier === 'rotation_ready'
                            ? 'bg-teal-500/15 border-teal-500/40 text-teal-300'
                            : item.abilityReadinessTier === 'developing_prospect'
                              ? 'bg-sky-500/10 border-sky-500/30 text-sky-300'
                              : 'bg-purple-500/15 border-purple-500/35 text-purple-300'
                    }`}
                  >
                    {item.abilityReadinessLabel}
                  </span>
                  {item.tags.map((tag, idx) => {
                    const isBannedTag = tag.startsWith('BANNED');
                    const isOptionTag = tag.startsWith('Club Option');
                    const isClauseTag = tag.startsWith('Release Clause');
                    const isPromoteTag =
                      tag === 'Promote to First Team' ||
                      tag.startsWith('Promote to Backup') ||
                      tag === 'U21 · First-Team Ready';
                    return (
                      <span
                        key={idx}
                        className={`rounded-md border px-2 py-0.5 text-2xs font-medium ${
                          isBannedTag
                            ? 'bg-rose-500/20 border-rose-500/50 text-rose-300 font-bold'
                            : isPromoteTag
                              ? 'bg-teal-500/20 border-teal-500/50 text-teal-200 font-semibold'
                              : isOptionTag
                                ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                                : isClauseTag
                                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                  : 'bg-slate-800/70 border-slate-700/80 text-slate-300'
                        }`}
                      >
                        {tag}
                      </span>
                    );
                  })}
                </div>

                <div className="text-xs font-semibold text-slate-100">{item.headline}</div>
                <p className="text-xs text-slate-400 leading-relaxed line-clamp-2 sm:line-clamp-none">
                  <strong className="text-slate-300">Why:</strong> {item.rationale}
                </p>
                <div className="rounded-lg border border-slate-800/90 bg-slate-950/60 px-3 py-2 text-xs text-emerald-300/95 flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5 text-emerald-400" />
                  <span>
                    <strong className="text-emerald-300">Action:</strong> {item.recommendedMove}
                  </span>
                </div>

                {/* Inline In-Game Shortlist Upgrade / Replacement Callout */}
                {(() => {
                  const shortlistMatches = shortlistBySquadPlayerId[p.id] || [];
                  if (shortlistMatches.length === 0) return null;
                  const best = shortlistMatches[0];
                  return (
                    <div className="rounded-lg border border-amber-500/35 bg-amber-950/20 px-3 py-2.5 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-bold text-amber-200">
                          <Sparkles className="h-3.5 w-3.5 text-amber-300 shrink-0" />
                          <span>
                            In-Game Shortlist{' '}
                            {best.tier === 'direct_xi_upgrade' ? 'Direct Upgrade' : 'Replacement'}:{' '}
                            <span className="text-white">{best.target.name}</span>{' '}
                            <span className="font-mono text-micro text-emerald-300">
                              ({best.target.primaryPosition}, {formatAge(best.target.age)}y)
                            </span>
                          </span>
                        </div>
                        <span className="rounded-md bg-emerald-500/20 border border-emerald-500/40 px-1.5 py-0.5 text-2xs font-semibold text-emerald-200">
                          {best.budget.feeLabel}
                        </span>
                      </div>
                      <p className="type-body text-slate-300 leading-snug">
                        {best.whyUpgradeOrHold}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {onOpenShortlistTarget && (
                          <button
                            type="button"
                            onClick={() => onOpenShortlistTarget(best.target)}
                            className="target-min lg:min-h-[32px] rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-2.5 py-1 text-micro font-semibold text-emerald-200 transition cursor-pointer"
                          >
                            Open Shortlist Profile →
                          </button>
                        )}
                        {onCompareShortlistTarget && (
                          <button
                            type="button"
                            onClick={() => onCompareShortlistTarget(best.target)}
                            className="target-min lg:min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/15 hover:bg-sky-500/25 px-2.5 py-1 text-micro font-semibold text-sky-200 transition cursor-pointer"
                          >
                            <GitCompare className="h-3 w-3" />
                            Compare vs {p.name.split(' ').slice(-1)[0]}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })}
          {filteredAdvice.length > visibleAdvice.length &&
            (() => {
              const remaining = filteredAdvice.length - visibleAdvice.length;
              const nextStep = Math.min(MOBILE_LIST_PAGE_SIZE, remaining);
              return (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                  <span className="text-micro text-slate-400">
                    Showing {visibleAdvice.length} of {filteredAdvice.length} players
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setVisibleLimit((prev) =>
                          nextWindowLimit(prev, MOBILE_LIST_PAGE_SIZE, filteredAdvice.length),
                        )
                      }
                      className="min-h-[44px] sm:min-h-[32px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer transition"
                    >
                      Show {nextStep} More
                    </button>
                    {remaining > MOBILE_LIST_PAGE_SIZE && (
                      <button
                        type="button"
                        onClick={() => setVisibleLimit(filteredAdvice.length)}
                        className="min-h-[44px] sm:min-h-[32px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 hover:bg-emerald-500/25 cursor-pointer transition"
                      >
                        Show All ({filteredAdvice.length})
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
        </div>
      )}
    </div>
  );
};
