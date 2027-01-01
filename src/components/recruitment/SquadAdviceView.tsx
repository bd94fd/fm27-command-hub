import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, GitCompare, Sparkles } from 'lucide-react';
import { captureEvent, type SquadAdviceVerdictValue } from '../../utils/telemetry';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import type { TransferActionVerdict } from '../../utils/transferAudit';
import { formatAge, formatContractExpiry } from '../../utils/displayValue';
import { formatCompactCurrency, formatWeeklyWage } from '../../utils/formatting';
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
import { InlineMetricStrip, type InlineMetricItem } from '../shell/InlineMetricStrip';
import { StatusPillOverflow } from '../StatusPillOverflow';
import { StatusBadge } from '../ui/StatusBadge';
import { ListWindowFooter } from '../ui/ListWindowFooter';
import {
  getTransferVerdictTone,
  STATUS_PILL_CAPS,
  STATUS_PRIORITY,
  type PrioritizedStatusPill,
  type SemanticTone,
} from '../../design/statusTokens';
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

const VERDICT_TELEMETRY_MAP: Record<'ALL' | TransferActionVerdict, SquadAdviceVerdictValue> = {
  ALL: 'all',
  'Protect Youth Asset': 'protect_youth',
  'Renew Now': 'renew_now',
  'Sell / Transfer List': 'sell_list',
  'Replace Before Selling': 'replace_before_selling',
  'Let Expire': 'let_expire',
  'Loan Out': 'loan_out',
  Hold: 'hold',
};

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
  const isMobileViewport = useIsMobileViewport('compact');
  const [sortBy, setSortBy] = useState<SquadAdviceSortKey>('priority');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [visibleLimit, setVisibleLimit] = useState(MOBILE_LIST_PAGE_SIZE);
  const prevHasSearchRef = useRef(search.trim().length > 0);
  useEffect(() => {
    prevHasSearchRef.current = search.trim().length > 0;
  }, [search]);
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
        onSearchChange={(nextValue) => {
          const nextHasSearch = nextValue.trim().length > 0;
          if (nextHasSearch !== prevHasSearchRef.current) {
            prevHasSearchRef.current = nextHasSearch;
            captureEvent('squad_advice_filtered', {
              control: 'search',
              verdict: VERDICT_TELEMETRY_MAP[verdictFilter],
              has_search: nextHasSearch,
            });
          }
          setSearch(nextValue);
        }}
        searchPlaceholder="Filter player, pos, tag…"
        searchAriaLabel="Filter squad transfer advice"
        sortBy={sortBy}
        sortDir={sortDir}
        sortOptions={SQUAD_ADVICE_SORT_OPTIONS}
        sortAriaLabel="Sort squad transfer advice"
        onSortChange={(nextKey) => {
          const nextDir = getDefaultSortDir(SQUAD_ADVICE_SORT_OPTIONS, nextKey);
          setSortBy(nextKey);
          setSortDir(nextDir);
          captureEvent('squad_advice_filtered', {
            control: 'sort_key',
            sort_key: nextKey,
            direction: nextDir,
            result_count: filteredAdvice.length,
          });
        }}
        onToggleSortDir={() => {
          const nextDir: SortDirection = sortDir === 'asc' ? 'desc' : 'asc';
          setSortDir(nextDir);
          captureEvent('squad_advice_filtered', {
            control: 'sort_dir',
            sort_key: sortBy,
            direction: nextDir,
            result_count: filteredAdvice.length,
          });
        }}
        chips={adviceChips}
        activeChip={verdictFilter}
        onChipChange={(nextVerdict) => {
          setVerdictFilter(nextVerdict);
          captureEvent('squad_advice_filtered', {
            control: 'verdict',
            verdict: VERDICT_TELEMETRY_MAP[nextVerdict],
            has_search: search.trim().length > 0,
            result_count:
              nextVerdict === 'ALL'
                ? scopedPlayerAdvice.length
                : scopedCountsByVerdict[nextVerdict],
          });
        }}
        chipsAriaLabel="Filter squad transfer advice by verdict"
        chipLayout="wrap"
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
            prevHasSearchRef.current = false;
            setVerdictFilter('ALL');
            setSearch('');
            captureEvent('squad_advice_filtered', {
              control: 'reset',
              verdict: 'all',
              has_search: false,
              result_count: scopedPlayerAdvice.length,
            });
          }}
        />
      ) : (
        <div className="space-y-3">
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
            const metricItems: InlineMetricItem[] = [
              {
                id: 'wage',
                label: 'Wage',
                value: formatWeeklyWage(p.wagePw, currencySymbol),
                className: 'md:col-span-2',
              },
              {
                id: 'contract',
                label: 'Contract',
                value: `${formatContractExpiry(p.expires)}${
                  item.monthsLeft !== null ? ` (${Math.max(0, item.monthsLeft)}m)` : ''
                }`,
                className: 'md:col-span-3',
                valueClassName: contractUrgencyCls,
              },
              {
                id: 'season-mins',
                label: 'Season Mins',
                value: `${p.apps || 0} apps · ${p.minutes}m${
                  typeof p.rating === 'number' && p.rating > 0 ? ` · ${p.rating.toFixed(2)}` : ''
                }`,
                className: 'md:col-span-4',
              },
              {
                id: 'market-value',
                label: 'Market Value',
                value: marketValueText,
                className: 'md:col-span-3',
                valueClassName: 'text-emerald-300',
              },
            ];
            const readinessTone: SemanticTone =
              item.abilityReadinessTier === 'squad_star'
                ? 'warning'
                : item.abilityReadinessTier === 'starter_level'
                  ? 'positive'
                  : item.abilityReadinessTier === 'rotation_ready' ||
                      item.abilityReadinessTier === 'developing_prospect'
                    ? 'info'
                    : 'neutral';
            const cardPills: PrioritizedStatusPill[] = [
              {
                id: 'readiness',
                label: item.abilityReadinessLabel,
                ariaLabel: item.abilityReadinessLabel,
                tone: readinessTone,
                priority: STATUS_PRIORITY.verdictOrFit,
              },
              ...item.tags.map((tag, idx): PrioritizedStatusPill => {
                const isBannedTag = tag.startsWith('BANNED');
                const isOptionTag = tag.startsWith('Club Option');
                const isClauseTag = tag.startsWith('Release Clause');
                const isPromoteTag =
                  tag === 'Promote to First Team' ||
                  tag.startsWith('Promote to Backup') ||
                  tag === 'U21 · First-Team Ready';
                const tone: SemanticTone = isBannedTag
                  ? 'critical'
                  : isPromoteTag
                    ? 'positive'
                    : isOptionTag
                      ? 'info'
                      : isClauseTag
                        ? 'warning'
                        : 'neutral';
                const priority = isBannedTag
                  ? STATUS_PRIORITY.availabilityCritical
                  : isClauseTag
                    ? STATUS_PRIORITY.contractWarning
                    : isPromoteTag
                      ? STATUS_PRIORITY.verdictOrFit + 5
                      : isOptionTag
                        ? STATUS_PRIORITY.availabilityInfo
                        : STATUS_PRIORITY.secondaryMeta + idx;
                const isPromoteBackupDetailTag = tag.startsWith('Promote to Backup (');
                return {
                  id: `tag-${idx}`,
                  label: tag,
                  compactLabel: isPromoteBackupDetailTag ? 'Promote to Backup' : undefined,
                  ariaLabel: tag,
                  title: tag,
                  tone,
                  priority,
                };
              }),
            ];
            return (
              <div
                key={p.id}
                className="rounded-xl border border-slate-800 surface-elevated p-4 sm:p-5 space-y-3 hover:border-slate-700 transition"
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      captureEvent('squad_advice_action_clicked', {
                        action: 'open_player',
                        verdict: VERDICT_TELEMETRY_MAP[item.verdict],
                        has_shortlist_upgrade: (shortlistBySquadPlayerId[p.id]?.length ?? 0) > 0,
                      });
                      onSelectPlayer(p);
                    }}
                    className="text-left group min-h-[44px] w-full sm:w-auto sm:flex-1 min-w-0 cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-white group-hover:text-emerald-300 transition">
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
                    {!isMobileViewport && (
                      <div className="type-meta text-emerald-400 mt-0.5">
                        Open full Player Card →
                      </div>
                    )}
                  </button>

                  <div className="flex flex-wrap items-center justify-start sm:justify-end gap-1.5 sm:shrink-0">
                    {(p.status === 'Surplus' ||
                      /surplus/i.test(p.contractDetails?.promisedPlayingTime || '')) && (
                      <StatusBadge
                        tone="critical"
                        title="Player is marked Surplus To Requirements in your FM27 save"
                        className="uppercase tracking-wide"
                      >
                        In-Game: Surplus
                      </StatusBadge>
                    )}
                    <StatusBadge
                      tone={getTransferVerdictTone(item.verdict)}
                      title={
                        item.verdict === 'Sell / Transfer List'
                          ? 'App recommendation based on squad depth, wages, and age'
                          : undefined
                      }
                    >
                      {item.verdict === 'Sell / Transfer List' ? 'App Advice: Sell' : item.verdict}
                    </StatusBadge>
                  </div>
                </div>

                {isMobileViewport ? (
                  /* Compact 1-line mobile stat strip (wage, contract, mins, value) */
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 type-meta font-mono tabular-nums text-slate-300">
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
                  /* Hairline-divided 4-KPI InlineMetricStrip (desktop/tablet md+ proportional 12-track grid) */
                  <InlineMetricStrip
                    ariaLabel={`${p.name} key metrics`}
                    items={metricItems}
                    gridClassName="grid-cols-2 md:grid-cols-12"
                  />
                )}

                <StatusPillOverflow
                  pills={cardPills}
                  maxVisible={STATUS_PILL_CAPS.card}
                  mobileMaxVisible={2}
                  size="sm"
                  popoverAriaLabel={`${p.name} status tags`}
                />

                <div className="space-y-1">
                  <div className="text-xs font-semibold text-slate-100">{item.headline}</div>
                  <p className="text-xs text-slate-400 leading-relaxed line-clamp-2 sm:line-clamp-none">
                    <strong className="text-slate-300">Why:</strong> {item.rationale}
                  </p>
                </div>
                <div className="border-l-2 border-emerald-500/80 pl-3 py-0.5 text-xs text-emerald-300 flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5 text-emerald-400" />
                  <span className="leading-relaxed">
                    <strong className="text-emerald-300">Action:</strong> {item.recommendedMove}
                  </span>
                </div>

                {/* Inline In-Game Shortlist Upgrade / Replacement Callout */}
                {(() => {
                  const shortlistMatches = shortlistBySquadPlayerId[p.id] || [];
                  if (shortlistMatches.length === 0) return null;
                  const best = shortlistMatches[0];
                  return (
                    <div className="rounded-lg border border-amber-500/35 bg-amber-950/20 px-3 py-2 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 heading-card text-amber-200">
                          <Sparkles className="h-3.5 w-3.5 text-amber-300 shrink-0" />
                          <span>
                            In-Game Shortlist{' '}
                            {best.tier === 'direct_xi_upgrade' ? 'Direct Upgrade' : 'Replacement'}:{' '}
                            <span className="text-white">{best.target.name}</span>{' '}
                            <span className="font-mono type-meta text-emerald-300">
                              ({best.target.primaryPosition}, {formatAge(best.target.age)}y)
                            </span>
                          </span>
                        </div>
                        <StatusBadge tone="positive">{best.budget.feeLabel}</StatusBadge>
                      </div>
                      <p className="type-body text-slate-300 leading-snug">
                        {best.whyUpgradeOrHold}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {onOpenShortlistTarget && (
                          <button
                            type="button"
                            onClick={() => {
                              captureEvent('squad_advice_action_clicked', {
                                action: 'open_shortlist_upgrade',
                                verdict: VERDICT_TELEMETRY_MAP[item.verdict],
                                has_shortlist_upgrade: true,
                              });
                              onOpenShortlistTarget(best.target);
                            }}
                            className="min-h-[44px] desktop-shell:min-h-[32px] rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-3 py-1 type-meta font-semibold text-emerald-200 transition cursor-pointer"
                          >
                            Open Shortlist Profile →
                          </button>
                        )}
                        {onCompareShortlistTarget && (
                          <button
                            type="button"
                            onClick={() => {
                              captureEvent('squad_advice_action_clicked', {
                                action: 'compare_vs_starter',
                                verdict: VERDICT_TELEMETRY_MAP[item.verdict],
                                has_shortlist_upgrade: true,
                              });
                              onCompareShortlistTarget(best.target);
                            }}
                            className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/15 hover:bg-sky-500/25 px-3 py-1 type-meta font-semibold text-sky-200 transition cursor-pointer"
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
          <ListWindowFooter
            visibleCount={visibleAdvice.length}
            totalCount={filteredAdvice.length}
            pageSize={MOBILE_LIST_PAGE_SIZE}
            itemLabel="players"
            className="pt-2 border-t border-slate-800"
            onShowMore={() => {
              const nextLimit = nextWindowLimit(
                visibleLimit,
                MOBILE_LIST_PAGE_SIZE,
                filteredAdvice.length,
              );
              setVisibleLimit(nextLimit);
              captureEvent('squad_advice_filtered', {
                control: 'expand',
                result_count: nextLimit,
              });
            }}
            onShowAll={() => {
              setVisibleLimit(filteredAdvice.length);
              captureEvent('squad_advice_filtered', {
                control: 'expand',
                result_count: filteredAdvice.length,
              });
            }}
          />
        </div>
      )}
    </div>
  );
};
