import React, { useMemo, useState } from 'react';
import { SectionHeading } from '../ui/SectionHeading';
import {
  isContractDecisionAllowed,
  type ContractCentreRow,
  type ContractCentreSummary,
  type ContractDecision,
} from '../../utils/contractExpiryCentre';
import { useCurrency } from '../../context/CurrencyContext';
import {
  CAPPED_MARKET_VALUE_MILLIONS,
  MISSING_VALUE,
  formatCompactCurrency,
  formatCompactWeeklyWageOrZero,
  formatExactWeeklyWage,
  formatWeeklyWage,
} from '../../utils/formatting';
import {
  CONTRACT_EXPIRY_SORT_OPTIONS,
  ContractExpiryKindFilter,
  ContractExpirySortKey,
  filterAndSortContractExpiryRows,
  getDefaultSortDir,
  SortDirection,
} from '../../utils/listSortHelpers';
import { CompactListToolbar } from '../CompactListToolbar';
import { InlineMetricStrip } from '../shell/InlineMetricStrip';
import { FilteredEmptyState, type FilteredEmptyStateBadge } from './FilteredEmptyState';

interface ContractExpiryCentreProps {
  summary: ContractCentreSummary;
  onSetDecision: (rowKey: string, decision: ContractDecision | null) => void;
  onSelectPlayer?: (playerId: string) => void;
  onFindSimilar?: (playerId: string) => void;
  onClearAll: () => void;
  embedded?: boolean;
}

const DECISION_LABELS: Array<{ id: ContractDecision; label: string; active: string }> = [
  {
    id: 'renew',
    label: 'Renew',
    active: 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60',
  },
  { id: 'sell', label: 'Sell', active: 'bg-sky-500/25 text-sky-200 border-sky-400/60' },
  { id: 'release', label: 'Release', active: 'bg-rose-500/25 text-rose-200 border-rose-400/60' },
];

/** A phone should not scroll past thirty rows to reach the rest of the Contracts view. */
const COLLAPSED_ROW_COUNT = 6;

const urgencyBadge = (row: ContractCentreRow): { text: string; cls: string } => {
  if (row.kind === 'staff' && row.daysLeft !== null && row.daysLeft <= 0) {
    return { text: 'Expired', cls: 'border-rose-500/45 bg-rose-500/15 text-rose-300' };
  }
  const months = row.monthsLeft;
  const text = months === null ? MISSING_VALUE : `${months} month${months === 1 ? '' : 's'}`;
  return row.urgency === 'critical'
    ? { text, cls: 'border-rose-500/45 bg-rose-500/15 text-rose-300' }
    : { text, cls: 'border-amber-500/45 bg-amber-500/15 text-amber-300' };
};

export const ContractExpiryCentre: React.FC<ContractExpiryCentreProps> = ({
  summary,
  onSetDecision,
  onSelectPlayer,
  onFindSimilar,
  onClearAll,
  embedded = false,
}) => {
  const { currencySymbol } = useCurrency();
  const plannedCount = summary.renewedCount + summary.soldCount + summary.releasedCount;
  const [expanded, setExpanded] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [kindFilter, setKindFilter] = useState<ContractExpiryKindFilter>('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<ContractExpirySortKey>('expiry');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');

  const filteredRows = useMemo(
    () => filterAndSortContractExpiryRows(summary.rows, kindFilter, search, sortBy, sortDir),
    [summary.rows, kindFilter, search, sortBy, sortDir],
  );

  const visibleRows = expanded ? filteredRows : filteredRows.slice(0, COLLAPSED_ROW_COUNT);
  const hiddenCount = filteredRows.length - visibleRows.length;

  const kindChips = useMemo(
    () =>
      [
        { id: 'all' as const, label: `All (${summary.rows.length})` },
        { id: 'player' as const, label: `Players (${summary.playerCount})` },
        { id: 'staff' as const, label: `Staff (${summary.staffCount})` },
      ] as const,
    [summary.rows.length, summary.playerCount, summary.staffCount],
  );

  const undecidedSublabel =
    summary.undecidedCount === 0
      ? 'All planned'
      : `${summary.undecidedCount} undecided (${formatCompactWeeklyWageOrZero(summary.undecidedWeeklyWage, currencySymbol)})`;
  const wageAtRiskSublabel =
    summary.wageUnknownCount > 0
      ? `${undecidedSublabel} · ${summary.wageUnknownCount} wage unknown`
      : undecidedSublabel;
  const feesSublabel =
    summary.cappedValueCount > 0
      ? `Min (${summary.cappedValueCount} at ${currencySymbol}${CAPPED_MARKET_VALUE_MILLIONS}M cap)`
      : undefined;

  const clearPlanControls =
    plannedCount > 0 ? (
      confirmClear ? (
        <div
          className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full desktop-shell:shrink-0"
          role="group"
          aria-label="Confirm clearing contract plan"
        >
          <span className="text-xs text-rose-300 font-medium">
            Clear {plannedCount} decision{plannedCount === 1 ? '' : 's'}?
          </span>
          <button
            type="button"
            onClick={() => {
              onClearAll();
              setConfirmClear(false);
            }}
            className="min-h-11 desktop-shell:min-h-8 max-w-full desktop-shell:shrink-0 rounded-lg border border-rose-500/50 bg-rose-500/20 px-3 md:px-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/30 cursor-pointer"
          >
            Confirm clear
          </button>
          <button
            type="button"
            onClick={() => setConfirmClear(false)}
            className="min-h-11 desktop-shell:min-h-8 max-w-full desktop-shell:shrink-0 rounded-lg border border-slate-700 px-3 md:px-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirmClear(true)}
          className="min-h-11 desktop-shell:min-h-8 shrink-0 rounded-lg border border-slate-300 dark:border-slate-700 px-3 md:px-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
        >
          Clear plan ({plannedCount})
        </button>
      )
    ) : null;

  return (
    <section aria-labelledby="contract-centre-heading" className="space-y-2">
      {embedded ? (
        <SectionHeading level={2} scale="section" id="contract-centre-heading" className="sr-only">
          Expiring soon — players and staff
        </SectionHeading>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <SectionHeading
              level={2}
              scale="section"
              id="contract-centre-heading"
              className="text-slate-900 dark:text-white"
            >
              Expiring soon — players and staff
            </SectionHeading>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              {summary.rows.length === 0
                ? 'Nobody is inside the warning window in this save.'
                : `${summary.playerCount} player${summary.playerCount === 1 ? '' : 's'} and ${summary.staffCount} staff member${summary.staffCount === 1 ? '' : 's'} are inside 12 months. Pick Renew, Sell or Release and the money below updates.`}
            </p>
          </div>
          {clearPlanControls}
        </div>
      )}

      {summary.rows.length === 0 ? null : (
        <>
          <div className="flex flex-col md:flex-row md:items-center gap-2">
            <InlineMetricStrip
              ariaLabel="Expiring contract wage summary"
              size="summary"
              className="flex-1 min-w-0"
              items={[
                {
                  id: 'wage-at-risk',
                  label: 'Wage at risk',
                  value: formatCompactWeeklyWageOrZero(summary.weeklyWageAtRisk, currencySymbol),
                  valueTitle: `Exact: ${formatExactWeeklyWage(summary.weeklyWageAtRisk, currencySymbol)}`,
                  sublabel: wageAtRiskSublabel,
                  valueClassName: 'text-amber-600 dark:text-amber-300',
                },
                {
                  id: 'kept-renewed',
                  label: 'Kept if renewed',
                  value: formatCompactWeeklyWageOrZero(summary.renewedWeeklyWage, currencySymbol),
                  valueTitle: `Exact: ${formatExactWeeklyWage(summary.renewedWeeklyWage, currencySymbol)}`,
                  valueClassName: 'text-slate-800 dark:text-slate-100',
                },
                {
                  id: 'freed-sold',
                  label: 'Freed if sold or released',
                  value: formatCompactWeeklyWageOrZero(
                    summary.soldWeeklyWage + summary.releasedWeeklyWage,
                    currencySymbol,
                  ),
                  valueTitle: `Exact: ${formatExactWeeklyWage(
                    summary.soldWeeklyWage + summary.releasedWeeklyWage,
                    currencySymbol,
                  )}`,
                  valueClassName: 'text-emerald-600 dark:text-emerald-300',
                },
                {
                  id: 'fees-recover',
                  label: 'Fees to recover',
                  value: formatCompactCurrency(summary.soldValue, currencySymbol),
                  sublabel: feesSublabel,
                  valueClassName: 'text-sky-600 dark:text-sky-300',
                },
              ]}
            />
            {embedded && clearPlanControls}
          </div>

          <CompactListToolbar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search expiring player or staff…"
            searchAriaLabel="Search expiring contracts"
            sortBy={sortBy}
            sortDir={sortDir}
            sortOptions={CONTRACT_EXPIRY_SORT_OPTIONS}
            sortAriaLabel="Sort expiring contracts"
            onSortChange={(nextKey) => {
              setSortBy(nextKey);
              setSortDir(getDefaultSortDir(CONTRACT_EXPIRY_SORT_OPTIONS, nextKey));
            }}
            onToggleSortDir={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            chips={kindChips}
            activeChip={kindFilter}
            onChipChange={(nextKind) => {
              setKindFilter(nextKind);
              setExpanded(false);
            }}
            chipsAriaLabel="Filter expiring contracts by players or staff"
            inlineChips
          />

          {filteredRows.length === 0 ? (
            <FilteredEmptyState
              title="No expiring contracts match your active filters"
              description="Reset the players/staff filter or search query to review all contracts expiring within 12 months."
              activeFilters={
                [
                  ...(kindFilter !== 'all'
                    ? [
                        {
                          label: kindFilter === 'player' ? 'Players' : 'Staff',
                          tone: 'sky' as const,
                        },
                      ]
                    : []),
                  ...(search.trim()
                    ? [{ label: `Search: "${search.trim()}"`, tone: 'amber' as const }]
                    : []),
                ] satisfies FilteredEmptyStateBadge[]
              }
              onReset={() => {
                setKindFilter('all');
                setSearch('');
                setExpanded(false);
              }}
            />
          ) : (
            <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
              {visibleRows.map((row) => {
                const badge = urgencyBadge(row);
                const activeDecision = row.decision;
                return (
                  <li
                    key={row.key}
                    className="py-2 first:pt-1 last:pb-1 space-y-1.5 desktop-shell:space-y-0 desktop-shell:flex desktop-shell:items-center desktop-shell:justify-between desktop-shell:gap-3"
                  >
                    <div className="flex items-start justify-between gap-2 desktop-shell:contents">
                      <div className="min-w-0 flex-1 space-y-1 desktop-shell:space-y-0.5">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          {row.kind === 'player' && onSelectPlayer ? (
                            <button
                              type="button"
                              onClick={() => onSelectPlayer(row.id)}
                              className="inline-flex items-center text-left min-h-11 desktop-shell:min-h-7 min-w-[44px] desktop-shell:min-w-0 -my-2 desktop-shell:my-0 cursor-pointer"
                            >
                              <span className="text-sm font-bold text-slate-900 dark:text-white hover:text-emerald-600 dark:hover:text-emerald-300">
                                {row.name}
                              </span>
                            </button>
                          ) : (
                            <span className="inline-flex items-center text-sm font-bold text-slate-900 dark:text-white">
                              {row.name}
                            </span>
                          )}
                          <span className="rounded-md bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 type-meta font-mono text-slate-700 dark:text-slate-300">
                            {row.roleLabel}
                          </span>
                          {row.age !== null && (
                            <span className="type-meta font-mono text-slate-500 dark:text-slate-400">
                              {row.age}y
                            </span>
                          )}
                          <span className="type-meta font-mono text-slate-500 dark:text-slate-400">
                            Exp {row.expiresLabel}
                          </span>
                          <span
                            className={`rounded-md border px-1.5 py-0.5 type-meta font-mono font-bold ${badge.cls}`}
                          >
                            {badge.text}
                          </span>
                        </div>
                        <p
                          title={row.recommendation}
                          className="hidden desktop-shell:block text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2"
                        >
                          {row.recommendation}
                        </p>
                      </div>

                      <div className="shrink-0 text-right desktop-shell:w-24">
                        <div
                          title={
                            row.weeklyWage !== null && row.weeklyWage > 0
                              ? `Exact: ${formatExactWeeklyWage(row.weeklyWage, currencySymbol)}`
                              : undefined
                          }
                          className="font-mono text-xs font-bold text-slate-800 dark:text-slate-100 tabular-nums"
                        >
                          {formatWeeklyWage(row.weeklyWage, currencySymbol)}
                        </div>
                        {row.marketValue !== null && (
                          <div className="font-mono type-meta text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatCompactCurrency(row.marketValue, currencySymbol)}
                            {row.marketValueCapped ? '+' : ''}
                          </div>
                        )}
                      </div>
                    </div>

                    <p
                      title={row.recommendation}
                      className="desktop-shell:hidden text-xs text-slate-600 dark:text-slate-300 leading-snug line-clamp-2"
                    >
                      {row.recommendation}
                    </p>

                    <div className="flex flex-col gap-1.5 desktop-shell:flex-row desktop-shell:items-center min-w-0 desktop-shell:shrink-0">
                      <div
                        role="group"
                        aria-label={`Plan for ${row.name}`}
                        className={`grid ${row.kind === 'staff' ? 'grid-cols-2' : 'grid-cols-[repeat(auto-fit,minmax(min(100%,6.5rem),1fr))]'} desktop-shell:inline-flex items-center gap-1.5 min-w-0 desktop-shell:shrink-0`}
                      >
                        {DECISION_LABELS.filter((option) =>
                          isContractDecisionAllowed(row.kind, option.id),
                        ).map((option) => {
                          const isActive = activeDecision === option.id;
                          const isSuggested =
                            activeDecision === null && row.suggestedDecision === option.id;
                          return (
                            <button
                              key={option.id}
                              type="button"
                              aria-pressed={isActive}
                              onClick={() => onSetDecision(row.key, isActive ? null : option.id)}
                              className={`min-h-11 desktop-shell:min-h-8 min-w-0 rounded-lg px-2 text-xs font-semibold transition-colors cursor-pointer desktop-shell:whitespace-nowrap ${
                                isActive
                                  ? `border ${option.active}`
                                  : isSuggested
                                    ? 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                                    : 'border border-transparent bg-slate-100/70 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                              }`}
                            >
                              {option.label}
                              {row.suggestedDecision === option.id && (
                                <span className="ml-1 type-meta" aria-hidden="true">
                                  •
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                      {row.kind === 'player' &&
                        onFindSimilar &&
                        (activeDecision === 'sell' || activeDecision === 'release') && (
                          <button
                            type="button"
                            onClick={() => onFindSimilar(row.id)}
                            aria-label={`Find similar replacements for ${row.name}`}
                            className="min-h-11 desktop-shell:min-h-8 shrink-0 rounded-lg border border-emerald-500/45 bg-emerald-500/15 hover:bg-emerald-500/25 px-3 desktop-shell:px-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            Find Similar
                          </button>
                        )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {(hiddenCount > 0 || expanded) && filteredRows.length > COLLAPSED_ROW_COUNT && (
            <button
              type="button"
              onClick={() => setExpanded((open) => !open)}
              aria-expanded={expanded}
              className="min-h-11 desktop-shell:min-h-8 w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {expanded
                ? `Show fewer (${COLLAPSED_ROW_COUNT} of ${filteredRows.length})`
                : `Show all ${filteredRows.length} expiring contracts (${hiddenCount} more)`}
            </button>
          )}
        </>
      )}
    </section>
  );
};
