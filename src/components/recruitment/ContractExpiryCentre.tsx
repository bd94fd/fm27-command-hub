import React, { useMemo, useState } from 'react';
import { SectionHeading } from '../ui/SectionHeading';
import type {
  ContractCentreRow,
  ContractCentreSummary,
  ContractDecision,
} from '../../utils/contractExpiryCentre';
import { useCurrency } from '../../context/CurrencyContext';
import {
  CAPPED_MARKET_VALUE_MILLIONS,
  MISSING_VALUE,
  formatCompactCurrency,
  formatWeeklyWage,
  type CurrencySymbol,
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
  onClearAll: () => void;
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

const money = (value: number, currencySymbol: CurrencySymbol): string =>
  `${formatCompactCurrency(value, currencySymbol)}/wk`;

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
  onClearAll,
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

  return (
    <section aria-labelledby="contract-centre-heading" className="space-y-3">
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
        {plannedCount > 0 &&
          (confirmClear ? (
            <div
              className="flex flex-wrap items-center gap-1.5"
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
                className="min-h-11 shrink-0 rounded-lg border border-rose-500/50 bg-rose-500/20 px-3 text-xs font-semibold text-rose-200 hover:bg-rose-500/30 cursor-pointer"
              >
                Confirm clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="min-h-11 shrink-0 rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="min-h-11 shrink-0 rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Clear plan ({plannedCount})
            </button>
          ))}
      </div>

      {summary.rows.length === 0 ? null : (
        <>
          <InlineMetricStrip
            ariaLabel="Expiring contract wage summary"
            items={[
              {
                id: 'wage-at-risk',
                label: 'Wage at risk',
                value: money(summary.weeklyWageAtRisk, currencySymbol),
                valueClassName: 'text-amber-600 dark:text-amber-300',
              },
              {
                id: 'kept-renewed',
                label: 'Kept if renewed',
                value: money(summary.renewedWeeklyWage, currencySymbol),
                valueClassName: 'text-slate-800 dark:text-slate-100',
              },
              {
                id: 'freed-sold',
                label: 'Freed if sold or released',
                value: money(summary.soldWeeklyWage + summary.releasedWeeklyWage, currencySymbol),
                valueClassName: 'text-emerald-600 dark:text-emerald-300',
              },
              {
                id: 'fees-recover',
                label: 'Fees to recover',
                value: formatCompactCurrency(summary.soldValue, currencySymbol),
                valueClassName: 'text-sky-600 dark:text-sky-300',
              },
            ]}
          />

          <p className="text-xs text-slate-600 dark:text-slate-400">
            {summary.undecidedCount === 0
              ? 'Every expiring contract has a plan.'
              : `${summary.undecidedCount} still undecided, worth ${money(summary.undecidedWeeklyWage, currencySymbol)}.`}
            {summary.wageUnknownCount > 0 &&
              ` ${summary.wageUnknownCount} contract${summary.wageUnknownCount === 1 ? ' has' : 's have'} no readable wage, so the totals leave ${summary.wageUnknownCount === 1 ? 'it' : 'them'} out.`}
            {summary.cappedValueCount > 0 &&
              ` ${summary.cappedValueCount} value${summary.cappedValueCount === 1 ? ' is' : 's are'} at the save's ${currencySymbol}${CAPPED_MARKET_VALUE_MILLIONS}M ceiling, so the fee total is a minimum.`}
          </p>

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
                  <li key={row.key} className="py-3 first:pt-1 last:pb-1 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        {row.kind === 'player' && onSelectPlayer ? (
                          <button
                            type="button"
                            onClick={() => onSelectPlayer(row.id)}
                            className="text-left min-h-11 cursor-pointer"
                          >
                            <span className="text-sm font-bold text-slate-900 dark:text-white hover:text-emerald-600 dark:hover:text-emerald-300">
                              {row.name}
                            </span>
                          </button>
                        ) : (
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            {row.name}
                          </span>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="rounded-md bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 text-2xs font-mono text-slate-700 dark:text-slate-300">
                            {row.roleLabel}
                          </span>
                          {row.age !== null && (
                            <span className="text-micro font-mono text-slate-500 dark:text-slate-400">
                              {row.age}y
                            </span>
                          )}
                          <span className="text-micro font-mono text-slate-500 dark:text-slate-400">
                            Exp {row.expiresLabel}
                          </span>
                          <span
                            className={`rounded-md border px-1.5 py-0.5 text-2xs font-mono font-bold ${badge.cls}`}
                          >
                            {badge.text}
                          </span>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="font-mono text-xs font-bold text-slate-800 dark:text-slate-100 tabular-nums">
                          {formatWeeklyWage(row.weeklyWage, currencySymbol)}
                        </div>
                        {row.marketValue !== null && (
                          <div className="font-mono text-2xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatCompactCurrency(row.marketValue, currencySymbol)}
                            {row.marketValueCapped ? '+' : ''}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed min-w-0 flex-1">
                        {row.recommendation}
                      </p>

                      <div
                        role="group"
                        aria-label={`Plan for ${row.name}`}
                        className="inline-flex items-center gap-1.5 shrink-0"
                      >
                        {DECISION_LABELS.map((option) => {
                          const isActive = activeDecision === option.id;
                          const isSuggested =
                            activeDecision === null && row.suggestedDecision === option.id;
                          return (
                            <button
                              key={option.id}
                              type="button"
                              aria-pressed={isActive}
                              onClick={() => onSetDecision(row.key, isActive ? null : option.id)}
                              className={`min-h-11 sm:min-h-9 rounded-lg px-3 text-xs font-semibold transition-colors cursor-pointer ${
                                isActive
                                  ? `border ${option.active}`
                                  : isSuggested
                                    ? 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                                    : 'border border-transparent bg-slate-100/70 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                              }`}
                            >
                              {option.label}
                              {row.suggestedDecision === option.id && (
                                <span className="ml-1 text-2xs" aria-hidden="true">
                                  •
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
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
              className="min-h-11 w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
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
