/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Career Job Market Advisor panel (R523 Part A).
 * Lazy-loaded from StaffDirectory to keep initial shell and Staff chunk lean.
 */

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Briefcase, CheckCircle2, Search, Sparkles, TrendingUp } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import type { JobVacancyEntry } from '../../types/fmSave';
import type { SemanticTone } from '../../design/statusTokens';
import { useCurrency } from '../../context/CurrencyContext';
import { useInlineFocusHandoff } from '../../hooks/useInlineFocusHandoff';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';
import { formatWeeklyWage, MISSING_VALUE } from '../../utils/formatting';
import { MOBILE_LIST_PAGE_SIZE, nextWindowLimit, takeLeadingWindow } from '../../utils/listWindow';
import {
  buildJobMarketAnalystPrompt,
  computeManagedClubSquadStrength,
  countJobMarketFilters,
  extractVerifiedManagerJobs,
  filterAndSortManagerJobs,
  formatJobMoney,
  formatOrdinalPosition,
  JOB_MARKET_SORT_OPTIONS,
  type CurrentClubComparisonContext,
  type JobMarketFilter,
  type JobMarketSortKey,
} from '../../utils/jobMarketAdvisor';
import { DataTable, type DataTableColumn } from '../DataTable';
import { ScrollableTableRegion } from '../ScrollableTableRegion';
import { FilterResultsStatus } from '../ui/FilterResultsStatus';
import { ActionButton, PrimaryButton } from '../ui/PrimaryButton';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { captureEvent, type JobMarketSelectionSurfaceValue } from '../../utils/telemetry';

export interface JobMarketPanelProps {
  jobVacancies: readonly JobVacancyEntry[];
  currentClub: Omit<CurrentClubComparisonContext, 'visibleSquadStrength'> & {
    visibleSquadStrength?: number | null;
  };
  players?: readonly PlayerRecord[];
  isFastSync?: boolean;
  onRequestImport?: () => void;
  onRequestFullSync?: () => void;
  onAskAnalyst?: (prompt: string) => void;
}

const DESKTOP_JOB_MARKET_PAGE_SIZE = 25;

function tierBadgeTone(tier: JobVacancyEntry['realismTier']): SemanticTone {
  if (tier === 'Step-Up') return 'positive';
  if (tier === 'Stretch') return 'warning';
  if (tier === 'Rebuilding') return 'critical';
  return 'neutral';
}

export const JobMarketPanel: React.FC<JobMarketPanelProps> = ({
  jobVacancies,
  currentClub: rawCurrentClub,
  players,
  isFastSync = false,
  onRequestImport,
  onRequestFullSync,
  onAskAnalyst,
}) => {
  const { currencySymbol } = useCurrency();
  const isMobileViewport = useIsMobileViewport('compact');
  const focusHandoff = useInlineFocusHandoff();
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [filter, setFilter] = useState<JobMarketFilter>('all');
  const [sortBy, setSortBy] = useState<JobMarketSortKey>('reputation');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [desktopLimit, setDesktopLimit] = useState(DESKTOP_JOB_MARKET_PAGE_SIZE);
  const [mobileLimit, setMobileLimit] = useState(MOBILE_LIST_PAGE_SIZE);

  const currentClub = useMemo<CurrentClubComparisonContext>(
    () => ({
      ...rawCurrentClub,
      visibleSquadStrength:
        rawCurrentClub.visibleSquadStrength ?? computeManagedClubSquadStrength(players),
    }),
    [rawCurrentClub, players],
  );

  const verifiedJobs = useMemo(
    () => extractVerifiedManagerJobs(jobVacancies, currentClub.reputation),
    [jobVacancies, currentClub.reputation],
  );

  const counts = useMemo(() => countJobMarketFilters(verifiedJobs), [verifiedJobs]);

  const rows = useMemo(
    () => filterAndSortManagerJobs(verifiedJobs, { filter, search: deferredSearch, sortBy }),
    [verifiedJobs, filter, deferredSearch, sortBy],
  );

  useEffect(() => {
    setDesktopLimit(DESKTOP_JOB_MARKET_PAGE_SIZE);
    setMobileLimit(MOBILE_LIST_PAGE_SIZE);
  }, [filter, deferredSearch, sortBy]);

  const visibleDesktopRows = useMemo(
    () => takeLeadingWindow(rows, desktopLimit),
    [rows, desktopLimit],
  );

  const visibleMobileRows = useMemo(
    () => takeLeadingWindow(rows, mobileLimit),
    [rows, mobileLimit],
  );

  const rowKeyOf = (job: JobVacancyEntry): string =>
    `${job.clubUid ?? job.club ?? 'club'}-${job.vacancyIndex ?? 0}`;

  useEffect(() => {
    if (rows.length === 0) {
      setSelectedKey(null);
      return;
    }
    if (!selectedKey || !rows.some((r) => rowKeyOf(r) === selectedKey)) {
      setSelectedKey(rowKeyOf(rows[0]));
    }
  }, [rows, selectedKey]);

  const selectedJob = useMemo(
    () => rows.find((r) => rowKeyOf(r) === selectedKey) ?? rows[0] ?? null,
    [rows, selectedKey],
  );

  const handleSelectFilter = (nextFilter: JobMarketFilter) => {
    if (nextFilter === filter) return;
    setFilter(nextFilter);
    const nextRows = filterAndSortManagerJobs(verifiedJobs, {
      filter: nextFilter,
      search: deferredSearch,
      sortBy,
    });
    captureEvent('job_market_filtered', {
      control: 'realism',
      filter: nextFilter,
      sort_by: sortBy,
      has_search: Boolean(search.trim()),
      result_count: nextRows.length,
    });
  };

  const handleSelectSort = (nextSort: JobMarketSortKey) => {
    if (nextSort === sortBy) return;
    setSortBy(nextSort);
    captureEvent('job_market_filtered', {
      control: 'sort',
      filter,
      sort_by: nextSort,
      has_search: Boolean(search.trim()),
      result_count: rows.length,
    });
  };

  const handleResetFilters = () => {
    focusHandoff.requestFocus(['search-input']);
    const hadActiveFilters = filter !== 'all' || search.trim().length > 0;
    setSearch('');
    setFilter('all');
    if (hadActiveFilters) {
      const nextRows = filterAndSortManagerJobs(verifiedJobs, {
        filter: 'all',
        search: '',
        sortBy,
      });
      captureEvent('job_market_filtered', {
        control: 'reset',
        filter: 'all',
        sort_by: sortBy,
        has_search: false,
        result_count: nextRows.length,
      });
    }
  };

  const handleSelectVacancy = (job: JobVacancyEntry, surface: JobMarketSelectionSurfaceValue) => {
    const key = rowKeyOf(job);
    if (selectedJob && rowKeyOf(selectedJob) === key) return;
    setSelectedKey(key);
    captureEvent('job_market_vacancy_selected', {
      realism_tier: job.realismTier ?? 'unknown',
      surface,
      is_step_up:
        job.realismTier === 'Step-Up' ||
        (typeof job.reputationDelta === 'number' && job.reputationDelta > 0),
    });
  };

  const columns: ReadonlyArray<DataTableColumn<JobVacancyEntry>> = useMemo(
    () => [
      {
        id: 'club',
        header: 'Club & League',
        align: 'left',
        rowHeader: true,
        render: (job) => (
          <div className="min-w-0">
            <div className="font-semibold text-white truncate">{job.club || 'Unknown'}</div>
            <div className="type-meta text-slate-400 truncate">
              {job.league || 'League unknown'}
              {typeof job.leaguePosition === 'number' && job.leaguePosition > 0
                ? ` · ${formatOrdinalPosition(job.leaguePosition)}`
                : ''}
            </div>
          </div>
        ),
      },
      {
        id: 'reputation',
        header: 'Reputation',
        align: 'right',
        numeric: true,
        render: (job) => {
          const rep =
            typeof job.clubReputation === 'number'
              ? job.clubReputation.toLocaleString()
              : MISSING_VALUE;
          const delta = job.reputationDelta;
          return (
            <span className="font-mono tabular-nums whitespace-nowrap">
              <span className="text-white">{rep}</span>
              {typeof delta === 'number' && (
                <span
                  className={`ml-1 ${delta >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}
                >{`(${delta >= 0 ? '+' : ''}${delta})`}</span>
              )}
            </span>
          );
        },
      },
      {
        id: 'balance',
        header: 'Balance',
        align: 'right',
        numeric: true,
        cellClassName: 'font-mono tabular-nums text-slate-200 whitespace-nowrap',
        render: (job) => formatJobMoney(job.balance, currencySymbol),
      },
      {
        id: 'transferBudget',
        header: 'Transfer Budget',
        align: 'right',
        numeric: true,
        cellClassName: 'font-mono tabular-nums text-slate-200 whitespace-nowrap',
        render: (job) => formatJobMoney(job.transferBudget, currencySymbol),
      },
      {
        id: 'squadStrength',
        header: 'Squad (1-20)',
        align: 'right',
        numeric: true,
        cellClassName: 'font-mono tabular-nums text-slate-200 whitespace-nowrap',
        render: (job) =>
          typeof job.visibleSquadStrength === 'number'
            ? `${job.visibleSquadStrength.toFixed(1)} / 20`
            : MISSING_VALUE,
      },
      {
        id: 'tier',
        header: 'Tier',
        align: 'left',
        render: (job) =>
          job.realismTier ? (
            <StatusBadge tone={tierBadgeTone(job.realismTier)}>{job.realismTier}</StatusBadge>
          ) : (
            <StatusBadge tone="neutral">{MISSING_VALUE}</StatusBadge>
          ),
      },
      {
        id: 'advertised',
        header: 'Advertised',
        align: 'right',
        numeric: true,
        cellClassName: 'font-mono tabular-nums text-slate-400 whitespace-nowrap',
        render: (job) => job.advertisedDate || MISSING_VALUE,
      },
    ],
    [currencySymbol],
  );

  const rawFullSyncAction = onRequestFullSync ?? onRequestImport;
  const fullSyncAction = rawFullSyncAction
    ? () => {
        captureEvent('full_sync_cta_clicked', { source: 'career_job_market' });
        rawFullSyncAction();
      }
    : undefined;

  if (isFastSync && verifiedJobs.length === 0) {
    return (
      <section
        aria-label="Career Job Market Advisor"
        className="rounded-xl border border-slate-800 bg-slate-900/70 p-6 text-center space-y-3"
      >
        <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 border border-sky-500/35 text-sky-300">
          <Briefcase className="h-5 w-5" aria-hidden="true" />
        </div>
        <SectionHeading level={2} scale="section" className="text-white">
          Full Sync Required for Career Job Market
        </SectionHeading>
        <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
          Fast Sync skips cross-club vacancy verification, club finances, and visible squad strength
          scans. Re-import your save with Full Sync to compare verified open first-team manager
          roles.
        </p>
        {fullSyncAction && (
          <div className="pt-1">
            <PrimaryButton onClick={fullSyncAction} className="gap-2">
              <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Run Full Sync</span>
            </PrimaryButton>
          </div>
        )}
      </section>
    );
  }

  if (verifiedJobs.length === 0) {
    return (
      <section
        aria-label="Career Job Market Advisor"
        className="rounded-xl border border-slate-800 bg-slate-900/70 p-6 text-center space-y-2"
      >
        <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-slate-800 border border-slate-700 text-slate-300">
          <Briefcase className="h-5 w-5" aria-hidden="true" />
        </div>
        <SectionHeading level={2} scale="section" className="text-white">
          No Verified Open First-Team Manager Jobs
        </SectionHeading>
        <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
          Every advertised first-team manager role in this save is currently filled or belongs to
          your managed club. Re-sync later in the season after managerial changes.
        </p>
      </section>
    );
  }

  const filterChips: ReadonlyArray<{ id: JobMarketFilter; label: string }> = [
    { id: 'all', label: `All Open (${counts.all})` },
    { id: 'step_up', label: `Step-Up Only (${counts.stepUp})` },
    { id: 'Realistic', label: `Realistic (${counts.realistic})` },
    { id: 'Stretch', label: `Stretch (${counts.stretch})` },
    { id: 'Rebuilding', label: `Rebuilding (${counts.rebuilding})` },
  ];

  const visibleCount = isMobileViewport ? visibleMobileRows.length : visibleDesktopRows.length;
  const activeSortLabel = JOB_MARKET_SORT_OPTIONS.find((opt) => opt.id === sortBy)?.label ?? sortBy;
  const filterStatusMessage =
    rows.length === 0
      ? 'No open manager roles match your filters.'
      : visibleCount < rows.length
        ? `Showing ${visibleCount} of ${rows.length} open manager jobs, sorted by ${activeSortLabel}.`
        : `${rows.length} open manager ${rows.length === 1 ? 'job' : 'jobs'} shown, sorted by ${activeSortLabel}.`;
  const filterStatusKey = `${visibleCount}|${rows.length}|${filter}|${sortBy}|${deferredSearch}`;

  return (
    <section className="space-y-3" aria-label="Career Job Market Advisor">
      {/* Compact Filter Toolbar */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="relative min-w-[200px] flex-1 sm:flex-none sm:w-60">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
              aria-hidden="true"
            />
            <input
              ref={focusHandoff.registerTarget('search-input')}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter club or league…"
              aria-label="Filter club or league"
              className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 pl-8 pr-3 py-1 text-xs text-white placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            />
          </div>
          <div
            role="group"
            aria-label="Filter open manager jobs by realism tier"
            className="flex flex-wrap items-center gap-1.5"
          >
            {filterChips.map((chip) => {
              const active = filter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectFilter(chip.id)}
                  className={`min-h-[44px] desktop-shell:min-h-[36px] rounded-lg px-3 py-1 text-xs font-semibold border transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    active
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45'
                      : 'bg-slate-900/70 text-slate-300 border-slate-800 hover:border-slate-700 hover:text-white'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Sort open manager jobs"
            value={sortBy}
            onChange={(e) => handleSelectSort(e.target.value as JobMarketSortKey)}
            className="min-w-0 max-w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            {JOB_MARKET_SORT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
          {onAskAnalyst && (
            <ActionButton
              variant="info"
              size="sm"
              onClick={() => {
                captureEvent('analyst_handoff_clicked', { surface: 'job_market_overview' });
                onAskAnalyst(buildJobMarketAnalystPrompt(null, rows, currentClub, currencySymbol));
              }}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Ask Analyst</span>
            </ActionButton>
          )}
        </div>
      </section>

      {/* Split Two-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        {/* Primary Table / Mobile Cards */}
        <section className="lg:col-span-8 rounded-xl border border-slate-800 bg-slate-900/70 overflow-hidden">
          <FilterResultsStatus
            message={filterStatusMessage}
            changeKey={filterStatusKey}
            testId="job-market-filter-status"
          />
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <SectionHeading level={2} scale="section" className="text-white truncate">
                Verified Open First-Team Roles
              </SectionHeading>
              <span className="rounded-md bg-slate-800 px-2 py-1 font-mono type-meta text-slate-300 tabular-nums shrink-0">
                {rows.length} shown
              </span>
            </div>
            <span className="type-meta text-slate-400 shrink-0">Live Save Ledger</span>
          </div>

          {rows.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <div className="text-sm font-semibold text-slate-300">
                No open manager roles match your filters
              </div>
              <p className="text-xs text-slate-400">
                Try switching back to All Open or clearing your club search.
              </p>
              <button
                type="button"
                onClick={handleResetFilters}
                className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 px-3 py-1 text-xs font-semibold text-emerald-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <>
              {isMobileViewport ? (
                <div className="p-3 space-y-2">
                  {visibleMobileRows.map((job) => {
                    const key = rowKeyOf(job);
                    const isSelected = selectedJob && rowKeyOf(selectedJob) === key;
                    return (
                      <button
                        key={key}
                        ref={focusHandoff.registerTarget(`mobile-job:${key}`)}
                        type="button"
                        aria-pressed={Boolean(isSelected)}
                        onClick={() => handleSelectVacancy(job, 'mobile_card')}
                        className={`w-full min-h-[44px] text-left rounded-xl border px-3 py-2 space-y-1 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                          isSelected
                            ? 'border-emerald-500/60 bg-emerald-500/10'
                            : 'border-slate-800 surface-recessed hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-white truncate">
                            {job.club || 'Unknown'}
                          </span>
                          {job.realismTier && (
                            <StatusBadge tone={tierBadgeTone(job.realismTier)}>
                              {job.realismTier}
                            </StatusBadge>
                          )}
                        </div>
                        <div className="type-meta text-slate-400 truncate">
                          {job.league || 'League unknown'}
                          {typeof job.leaguePosition === 'number' && job.leaguePosition > 0
                            ? ` · ${formatOrdinalPosition(job.leaguePosition)}`
                            : ''}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 type-meta font-mono tabular-nums text-slate-300">
                          <span>
                            Rep{' '}
                            {typeof job.clubReputation === 'number'
                              ? job.clubReputation.toLocaleString()
                              : MISSING_VALUE}
                            {typeof job.reputationDelta === 'number'
                              ? ` (${job.reputationDelta >= 0 ? '+' : ''}${job.reputationDelta})`
                              : ''}
                          </span>
                          <span>Bud {formatJobMoney(job.transferBudget, currencySymbol)}</span>
                          <span>
                            Squad{' '}
                            {typeof job.visibleSquadStrength === 'number'
                              ? `${job.visibleSquadStrength.toFixed(1)}/20`
                              : MISSING_VALUE}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <DataTable
                  label="Verified open first-team manager roles"
                  columns={columns}
                  rows={visibleDesktopRows}
                  getRowKey={rowKeyOf}
                  getRowRef={(job) => focusHandoff.registerTarget(`desktop-job:${rowKeyOf(job)}`)}
                  rowTabIndex={0}
                  rowAriaCurrent={(job) =>
                    selectedJob && rowKeyOf(selectedJob) === rowKeyOf(job) ? 'true' : undefined
                  }
                  onRowClick={(job) => handleSelectVacancy(job, 'desktop_row')}
                  onRowKeyDown={(e, job) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectVacancy(job, 'desktop_row');
                    }
                  }}
                  rowClassName={(job) =>
                    selectedJob && rowKeyOf(selectedJob) === rowKeyOf(job)
                      ? 'cursor-pointer bg-emerald-500/10 border-l-2 border-l-emerald-400 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500'
                      : 'cursor-pointer hover:bg-slate-800/70 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500'
                  }
                />
              )}
              {(() => {
                if (rows.length <= visibleCount) return null;
                const pageSize = isMobileViewport
                  ? MOBILE_LIST_PAGE_SIZE
                  : DESKTOP_JOB_MARKET_PAGE_SIZE;
                const remaining = rows.length - visibleCount;
                const nextStep = Math.min(pageSize, remaining);
                const setLimit = isMobileViewport ? setMobileLimit : setDesktopLimit;
                const expandJobsWindow = (nextLimit: number) => {
                  const firstRevealed = rows[visibleCount];
                  const targetPrefix = isMobileViewport ? 'mobile-job' : 'desktop-job';
                  focusHandoff.requestFocus(
                    firstRevealed
                      ? [`${targetPrefix}:${rowKeyOf(firstRevealed)}`, 'search-input']
                      : ['search-input'],
                  );
                  setLimit(nextLimit);
                };
                return (
                  <div
                    data-testid="job-market-pagination"
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-3 py-2 surface-recessed"
                  >
                    <span className="type-meta text-slate-400">
                      Showing {visibleCount} of {rows.length} jobs
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          expandJobsWindow(nextWindowLimit(visibleCount, pageSize, rows.length))
                        }
                        className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        Show {nextStep} more
                      </button>
                      {remaining > pageSize && (
                        <button
                          type="button"
                          onClick={() => expandJobsWindow(rows.length)}
                          className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                        >
                          Show all ({rows.length})
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
            </>
          )}
        </section>

        {/* Right Side-by-Side Club Comparison Panel */}
        {selectedJob && (
          <aside
            aria-label="Club comparison"
            className="lg:col-span-4 rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3"
          >
            <div className="pb-2 border-b border-slate-800">
              <SectionHeading level={2} scale="section" className="text-white">
                Club Comparison · {selectedJob.club} vs {currentClub.clubName}
              </SectionHeading>
            </div>

            <ScrollableTableRegion
              label={`Club comparison: ${selectedJob.club} vs ${currentClub.clubName}`}
            >
              <table className="w-full text-left border-collapse text-xs">
                <caption className="sr-only">
                  Club comparison: {selectedJob.club} vs {currentClub.clubName}
                </caption>
                <thead>
                  <tr className="border-b border-slate-800">
                    <th scope="col" className="pb-2 font-semibold text-slate-400">
                      Metric
                    </th>
                    <th scope="col" className="pb-2 font-semibold text-emerald-300 text-right">
                      {selectedJob.club}
                    </th>
                    <th scope="col" className="pb-2 font-semibold text-slate-400 text-right">
                      Current Club
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                  <tr>
                    <th scope="row" className="py-2 font-sans font-normal text-left text-slate-400">
                      Reputation
                    </th>
                    <td className="py-2 text-right text-white">
                      {typeof selectedJob.clubReputation === 'number'
                        ? selectedJob.clubReputation.toLocaleString()
                        : MISSING_VALUE}
                      {typeof selectedJob.reputationDelta === 'number' && (
                        <span
                          className={`ml-1 ${
                            selectedJob.reputationDelta >= 0 ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >{`(${selectedJob.reputationDelta >= 0 ? '+' : ''}${selectedJob.reputationDelta})`}</span>
                      )}
                    </td>
                    <td className="py-2 text-right text-slate-300">
                      {typeof currentClub.reputation === 'number'
                        ? currentClub.reputation.toLocaleString()
                        : MISSING_VALUE}
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-2 font-sans font-normal text-left text-slate-400">
                      Balance
                    </th>
                    <td className="py-2 text-right text-white">
                      {formatJobMoney(selectedJob.balance, currencySymbol)}
                    </td>
                    <td className="py-2 text-right text-slate-300">
                      {formatJobMoney(currentClub.balance, currencySymbol)}
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-2 font-sans font-normal text-left text-slate-400">
                      Transfer Budget
                    </th>
                    <td className="py-2 text-right text-white">
                      {formatJobMoney(selectedJob.transferBudget, currencySymbol)}
                    </td>
                    <td className="py-2 text-right text-slate-300">
                      {formatJobMoney(currentClub.transferBudget, currencySymbol)}
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-2 font-sans font-normal text-left text-slate-400">
                      Wage Budget
                    </th>
                    <td className="py-2 text-right text-white">
                      {formatWeeklyWage(selectedJob.wageBudgetWeekly ?? null, currencySymbol)}
                    </td>
                    <td className="py-2 text-right text-slate-300">
                      {formatWeeklyWage(currentClub.wageBudgetWeekly ?? null, currencySymbol)}
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-2 font-sans font-normal text-left text-slate-400">
                      League Position
                    </th>
                    <td className="py-2 text-right text-white">
                      {formatOrdinalPosition(selectedJob.leaguePosition)}
                    </td>
                    <td className="py-2 text-right text-slate-300">
                      {formatOrdinalPosition(currentClub.leaguePosition)}
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-2 font-sans font-normal text-left text-slate-400">
                      Visible Squad Strength
                    </th>
                    <td className="py-2 text-right text-white">
                      {typeof selectedJob.visibleSquadStrength === 'number'
                        ? selectedJob.visibleSquadStrength.toFixed(1)
                        : MISSING_VALUE}
                    </td>
                    <td className="py-2 text-right text-slate-300">
                      {typeof currentClub.visibleSquadStrength === 'number'
                        ? currentClub.visibleSquadStrength.toFixed(1)
                        : MISSING_VALUE}
                    </td>
                  </tr>
                </tbody>
              </table>
            </ScrollableTableRegion>

            <div className="rounded-lg border border-slate-800 surface-recessed px-3 py-2 flex items-start gap-2">
              <CheckCircle2
                className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <p className="text-xs text-slate-300 leading-relaxed">
                Verified open first-team role · No active manager in save
              </p>
            </div>

            {onAskAnalyst && (
              <ActionButton
                variant="info"
                onClick={() => {
                  captureEvent('analyst_handoff_clicked', { surface: 'job_market_vacancy' });
                  onAskAnalyst(
                    buildJobMarketAnalystPrompt(selectedJob, rows, currentClub, currencySymbol),
                  );
                }}
                className="w-full gap-2"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Ask Analyst About {selectedJob.club}</span>
              </ActionButton>
            )}
          </aside>
        )}
      </div>
    </section>
  );
};

export default JobMarketPanel;
