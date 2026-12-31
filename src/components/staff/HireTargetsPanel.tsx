/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Bounded Free-Agent & Expiring Staff Market Hire Targets panel (R523 Part B).
 * Lazy-loaded from StaffDirectory. Reuses `calculateAllStaffRoleRatings` and
 * `formatStaffJobRatings` from `staffRatings.ts`; never blends preferred job affinity
 * into 5-star visible-attribute suitability ratings.
 */

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Clock, Search, Star, UserPlus, X } from 'lucide-react';
import type { StaffJobRatings, StaffRecord } from '../../types/fm27';
import type { StaffMarketCandidate } from '../../types/fmSave';
import { useCurrency } from '../../context/CurrencyContext';
import { useInlineFocusHandoff } from '../../hooks/useInlineFocusHandoff';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';
import { formatWeeklyWage } from '../../utils/formatting';
import { MOBILE_LIST_PAGE_SIZE, nextWindowLimit, takeLeadingWindow } from '../../utils/listWindow';
import { getStaffStarSuitabilityTone } from '../../design/statusTokens';
import {
  formatStars,
  PREFERRED_JOB_AFFINITY_CAPTION,
  type StaffRoleRatingKey,
} from '../../utils/staffRatings';
import {
  buildFilterPresetForMissingRole,
  buildFilterPresetForWeakUnit,
  countStaffMarketAvailability,
  DEFAULT_HIRE_FILTER_STATE,
  filterPreScoredStaffCandidates,
  HIRE_AFFINITY_FILTER_OPTIONS,
  HIRE_ROLE_FILTER_OPTIONS,
  HIRE_UNIT_FILTER_OPTIONS,
  preScoreStaffCandidates,
  type HireAvailabilityFilter,
  type HireTargetFilterState,
  type ScoredStaffCandidate,
} from '../../utils/staffHireTargets';
import { DataTable, type DataTableColumn } from '../DataTable';
import { FilterResultsStatus } from '../ui/FilterResultsStatus';
import { PartialSaveNotice } from '../ui/PartialSaveNotice';
import { SectionHeading } from '../ui/SectionHeading';
import {
  captureEvent,
  type StaffHireFilterControlValue,
  type StaffHireMinStarsFilterValue,
  type StaffHireRoleFilterValue,
} from '../../utils/telemetry';
import { StatusBadge } from '../ui/StatusBadge';

export type HireTargetDeepLink =
  | { kind: 'missing_role'; role: string; department: string; label: string; nonce: number }
  | { kind: 'weak_unit'; unitKey: string; unitLabel: string; label: string; nonce: number };

export interface HireTargetsPanelProps {
  candidates: readonly StaffMarketCandidate[];
  isFastSync?: boolean;
  deepLink?: HireTargetDeepLink | null;
  onClearDeepLink?: () => void;
  onSelectStaff: (member: StaffRecord, staffList?: readonly StaffRecord[]) => void;
  onRequestImport?: () => void;
  onRequestFullSync?: () => void;
}

const DESKTOP_HIRE_TARGETS_PAGE_SIZE = 25;

const MIN_STAR_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: 'Any Stars' },
  { value: 2.5, label: '2.5★+' },
  { value: 3.0, label: '3.0★+' },
  { value: 3.5, label: '3.5★+' },
  { value: 4.0, label: '4.0★+' },
];

export const HireTargetsPanel: React.FC<HireTargetsPanelProps> = ({
  candidates,
  isFastSync = false,
  deepLink = null,
  onClearDeepLink,
  onSelectStaff,
  onRequestImport,
  onRequestFullSync,
}) => {
  const { currencySymbol } = useCurrency();
  const isMobileViewport = useIsMobileViewport('compact');
  const [filters, setFilters] = useState<HireTargetFilterState>(DEFAULT_HIRE_FILTER_STATE);
  const [desktopLimit, setDesktopLimit] = useState(DESKTOP_HIRE_TARGETS_PAGE_SIZE);
  const [mobileLimit, setMobileLimit] = useState(MOBILE_LIST_PAGE_SIZE);

  useEffect(() => {
    if (!deepLink) return;
    const preset =
      deepLink.kind === 'missing_role'
        ? buildFilterPresetForMissingRole(deepLink.role, deepLink.department)
        : buildFilterPresetForWeakUnit(deepLink.unitKey);
    setFilters({
      ...DEFAULT_HIRE_FILTER_STATE,
      ...preset,
    });
  }, [deepLink]);

  const counts = useMemo(() => countStaffMarketAvailability(candidates), [candidates]);
  const focusHandoff = useInlineFocusHandoff();

  const preScoredCandidates = useMemo(() => preScoreStaffCandidates(candidates), [candidates]);
  const deferredSearch = useDeferredValue(filters.search);

  const scoredRows = useMemo(
    () =>
      filterPreScoredStaffCandidates(preScoredCandidates, {
        availability: filters.availability,
        roleFilter: filters.roleFilter,
        unitFilter: filters.unitFilter,
        minStars: filters.minStars,
        preferredAffinityKey: filters.preferredAffinityKey,
        search: deferredSearch,
      }),
    [
      preScoredCandidates,
      filters.availability,
      filters.roleFilter,
      filters.unitFilter,
      filters.minStars,
      filters.preferredAffinityKey,
      deferredSearch,
    ],
  );

  useEffect(() => {
    setDesktopLimit(DESKTOP_HIRE_TARGETS_PAGE_SIZE);
    setMobileLimit(MOBILE_LIST_PAGE_SIZE);
  }, [
    filters.availability,
    filters.roleFilter,
    filters.unitFilter,
    filters.minStars,
    filters.preferredAffinityKey,
    deferredSearch,
    deepLink,
  ]);

  const activeCandidates = useMemo(() => scoredRows.map((row) => row.candidate), [scoredRows]);

  const visibleDesktopRows = useMemo(
    () => takeLeadingWindow(scoredRows, desktopLimit),
    [scoredRows, desktopLimit],
  );

  const visibleMobileRows = useMemo(
    () => takeLeadingWindow(scoredRows, mobileLimit),
    [scoredRows, mobileLimit],
  );

  const columns: ReadonlyArray<DataTableColumn<ScoredStaffCandidate>> = useMemo(
    () => [
      {
        id: 'name',
        header: 'Candidate',
        align: 'left',
        rowHeader: true,
        render: (row) => (
          <div className="min-w-0">
            <div className="font-semibold text-white truncate">{row.candidate.name}</div>
            <div className="type-meta text-slate-400 truncate">
              {row.candidate.role} · {row.candidate.nation} · Age {row.candidate.age}
            </div>
          </div>
        ),
      },
      {
        id: 'availability',
        header: 'Availability',
        align: 'left',
        render: (row) =>
          row.candidate.availability === 'free_agent' ? (
            <StatusBadge tone="positive">Free Agent</StatusBadge>
          ) : (
            <StatusBadge tone="warning" icon={<Clock className="h-3 w-3" />}>
              {typeof row.candidate.contractExpiryMonths === 'number'
                ? `Exp ≤${row.candidate.contractExpiryMonths}m`
                : 'Expiring'}
            </StatusBadge>
          ),
      },
      {
        id: 'suitability',
        header: '5★ Suitability',
        align: 'right',
        render: (row) => (
          <div className="flex flex-col items-end gap-1">
            <span className="type-meta text-slate-300 truncate">{row.displayLabel}</span>
            <StatusBadge
              tone={getStaffStarSuitabilityTone(row.focusedRating?.stars)}
              icon={row.focusedRating?.stars != null ? <Star className="h-3 w-3" /> : undefined}
              className="font-mono tabular-nums"
            >
              {row.focusedRating?.stars != null ? formatStars(row.displayStars) : 'Unrated'}
            </StatusBadge>
          </div>
        ),
      },
      {
        id: 'affinity',
        header: 'Preferred Job Affinity (0–20)',
        align: 'left',
        cellClassName: 'font-mono type-meta text-slate-300 whitespace-normal leading-snug',
        render: (row) => <span title={row.affinitySummary}>{row.compactAffinitySummary}</span>,
      },
      {
        id: 'clubWage',
        header: 'Club / Wage',
        align: 'right',
        numeric: true,
        render: (row) => (
          <div className="text-right font-mono tabular-nums">
            <div className="text-slate-200">
              {row.candidate.availability === 'free_agent'
                ? 'Free Agent'
                : formatWeeklyWage(row.candidate.wagePw, currencySymbol)}
            </div>
            <div className="type-meta font-sans text-slate-400 truncate">
              {row.candidate.availability === 'free_agent' ? 'Unattached' : row.candidate.club}
            </div>
          </div>
        ),
      },
    ],
    [currencySymbol],
  );

  const rawFullSyncAction = onRequestFullSync ?? onRequestImport;
  const fullSyncAction = rawFullSyncAction
    ? () => {
        captureEvent('full_sync_cta_clicked', { source: 'staff_hire_targets' });
        rawFullSyncAction();
      }
    : undefined;

  if (isFastSync && candidates.length === 0) {
    return (
      <PartialSaveNotice
        variant="card"
        tone="amber"
        ariaLabel="Backroom Staff Hire Targets"
        title="Full Sync Unlocks Free-Agent & Expiring Staff Targets"
        description="Fast Sync skips free-agent and expiring staff listings. Run Full Sync to search available coaches, scouts, and medical staff using visible 1–20 attributes and 5-star suitability."
        actionLabel="Run Full Sync"
        onAction={fullSyncAction}
        icon={<UserPlus className="h-5 w-5" aria-hidden="true" />}
        testId="hire-targets-fast-sync-notice"
      />
    );
  }

  if (candidates.length === 0) {
    return (
      <PartialSaveNotice
        variant="card"
        tone="slate"
        ariaLabel="Backroom Staff Hire Targets"
        title="No Staff Market Candidates Cached"
        description="Re-import your .fm save with Full Sync to populate free-agent and expiring staff targets with visible 1–20 attributes and preferred job ratings."
        actionLabel="Run Full Sync"
        onAction={fullSyncAction}
        icon={<UserPlus className="h-5 w-5" aria-hidden="true" />}
        testId="hire-targets-empty-notice"
      />
    );
  }

  const availabilityChips: ReadonlyArray<{ id: HireAvailabilityFilter; label: string }> = [
    { id: 'all', label: `All (${counts.all})` },
    { id: 'free_agent', label: `Free Agent (${counts.freeAgent})` },
    { id: 'expiring', label: `Expiring ≤6m (${counts.expiring})` },
  ];

  const emitHireTargetsFilter = (
    control: StaffHireFilterControlValue,
    nextFilters: HireTargetFilterState,
  ) => {
    const nextRows = filterPreScoredStaffCandidates(preScoredCandidates, {
      availability: nextFilters.availability,
      roleFilter: nextFilters.roleFilter,
      unitFilter: nextFilters.unitFilter,
      minStars: nextFilters.minStars,
      preferredAffinityKey: nextFilters.preferredAffinityKey,
      search: nextFilters.search,
    });
    captureEvent('staff_hire_targets_filtered', {
      control,
      availability: nextFilters.availability,
      role_filter: nextFilters.roleFilter as StaffHireRoleFilterValue,
      unit_filter: nextFilters.unitFilter,
      min_stars: String(nextFilters.minStars) as StaffHireMinStarsFilterValue,
      affinity: nextFilters.preferredAffinityKey,
      has_search: Boolean(nextFilters.search.trim()),
      result_count: nextRows.length,
    });
  };

  const handleResetFilters = () => {
    focusHandoff.requestFocus(['search-input', 'availability-all']);
    const hadActiveFilters =
      Boolean(deepLink) ||
      filters.availability !== DEFAULT_HIRE_FILTER_STATE.availability ||
      filters.roleFilter !== DEFAULT_HIRE_FILTER_STATE.roleFilter ||
      filters.unitFilter !== DEFAULT_HIRE_FILTER_STATE.unitFilter ||
      filters.minStars !== DEFAULT_HIRE_FILTER_STATE.minStars ||
      filters.preferredAffinityKey !== DEFAULT_HIRE_FILTER_STATE.preferredAffinityKey ||
      filters.search.trim().length > 0;
    setFilters(DEFAULT_HIRE_FILTER_STATE);
    onClearDeepLink?.();
    if (hadActiveFilters) {
      emitHireTargetsFilter('reset', DEFAULT_HIRE_FILTER_STATE);
    }
  };

  const visibleCount = isMobileViewport ? visibleMobileRows.length : visibleDesktopRows.length;

  const filterStatusMessage =
    scoredRows.length === 0
      ? 'No staff targets match these filters.'
      : visibleCount < scoredRows.length
        ? `Showing ${visibleCount} of ${scoredRows.length} staff targets.`
        : `${scoredRows.length} staff ${scoredRows.length === 1 ? 'target' : 'targets'} shown.`;

  const filterStatusKey = `${visibleCount}|${scoredRows.length}|${filters.availability}|${filters.roleFilter}|${filters.unitFilter}|${filters.minStars}|${filters.preferredAffinityKey}|${deferredSearch}`;

  return (
    <section className="space-y-3" aria-label="Backroom Staff Hire Targets">
      {deepLink && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-emerald-200 font-semibold">
            Action Plan Target: <span className="text-white">{deepLink.label}</span>
          </span>
          <button
            type="button"
            onClick={handleResetFilters}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-slate-900/70 px-3 py-1 text-xs font-semibold text-emerald-300 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Clear filter</span>
          </button>
        </div>
      )}

      {/* Filter Toolbar */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative min-w-[200px] flex-1 sm:flex-none sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
              aria-hidden="true"
            />
            <input
              ref={focusHandoff.registerTarget('search-input')}
              type="text"
              value={filters.search}
              onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
              placeholder="Search name, role, club, nation…"
              aria-label="Search staff hire targets"
              className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 pl-8 pr-3 py-1 text-xs text-white placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            />
          </div>

          <div
            role="group"
            aria-label="Filter staff candidates by availability"
            className="flex flex-wrap items-center gap-1.5"
          >
            {availabilityChips.map((chip) => {
              const active = filters.availability === chip.id;
              return (
                <button
                  key={chip.id}
                  ref={
                    chip.id === 'all' ? focusHandoff.registerTarget('availability-all') : undefined
                  }
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    if (chip.id === filters.availability) return;
                    const nextFilters = { ...filters, availability: chip.id };
                    setFilters(nextFilters);
                    emitHireTargetsFilter('availability', nextFilters);
                  }}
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
            aria-label="Filter by department or role"
            value={filters.roleFilter}
            onChange={(e) => {
              const nextRole = e.target.value;
              if (nextRole === filters.roleFilter) return;
              const nextFilters = { ...filters, roleFilter: nextRole };
              setFilters(nextFilters);
              emitHireTargetsFilter('role', nextFilters);
            }}
            className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            {HIRE_ROLE_FILTER_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by training unit focus"
            value={filters.unitFilter}
            onChange={(e) => {
              const nextUnit = e.target.value as StaffRoleRatingKey | 'all';
              if (nextUnit === filters.unitFilter) return;
              const nextFilters = { ...filters, unitFilter: nextUnit };
              setFilters(nextFilters);
              emitHireTargetsFilter('unit', nextFilters);
            }}
            className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            {HIRE_UNIT_FILTER_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by minimum star rating"
            value={String(filters.minStars)}
            onChange={(e) => {
              const nextMinStars = Number(e.target.value);
              if (nextMinStars === filters.minStars) return;
              const nextFilters = { ...filters, minStars: nextMinStars };
              setFilters(nextFilters);
              emitHireTargetsFilter('min_stars', nextFilters);
            }}
            className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            {MIN_STAR_OPTIONS.map((opt) => (
              <option key={opt.value} value={String(opt.value)}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by preferred job affinity"
            value={filters.preferredAffinityKey}
            onChange={(e) => {
              const nextAffinity = e.target.value as keyof StaffJobRatings | 'all';
              if (nextAffinity === filters.preferredAffinityKey) return;
              const nextFilters = { ...filters, preferredAffinityKey: nextAffinity };
              setFilters(nextFilters);
              emitHireTargetsFilter('affinity', nextFilters);
            }}
            className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            {HIRE_AFFINITY_FILTER_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <p className="type-meta text-slate-400">{PREFERRED_JOB_AFFINITY_CAPTION}</p>
      </section>

      {/* Candidate Table / Mobile Cards */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 overflow-hidden">
        <FilterResultsStatus
          message={filterStatusMessage}
          changeKey={filterStatusKey}
          testId="hire-targets-filter-status"
        />
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <SectionHeading level={2} scale="section" className="text-white truncate">
              Available Staff Market
            </SectionHeading>
            <span className="rounded-md bg-slate-800 px-2 py-1 font-mono type-meta text-slate-300 tabular-nums shrink-0">
              {scoredRows.length} shown
            </span>
          </div>
          <span className="type-meta text-slate-400 shrink-0">Visible 1–20 Attributes Only</span>
        </div>

        {scoredRows.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <div className="text-sm font-semibold text-slate-300">
              No staff targets match these filters
            </div>
            <p className="text-xs text-slate-400">
              Try lowering the minimum star rating or resetting the role/unit filter.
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
                {visibleMobileRows.map((row) => (
                  <button
                    key={row.candidate.id}
                    ref={focusHandoff.registerTarget(`mobile-candidate:${row.candidate.id}`)}
                    type="button"
                    onClick={() => onSelectStaff(row.candidate, activeCandidates)}
                    className="w-full min-h-[44px] text-left rounded-xl border border-slate-800 surface-recessed hover:border-emerald-500/45 px-3 py-2 space-y-1 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-white truncate">
                        {row.candidate.name}
                      </span>
                      <StatusBadge
                        tone={getStaffStarSuitabilityTone(row.focusedRating?.stars)}
                        icon={
                          row.focusedRating?.stars != null ? (
                            <Star className="h-3 w-3" />
                          ) : undefined
                        }
                        className="font-mono shrink-0"
                      >
                        {row.focusedRating?.stars != null
                          ? formatStars(row.displayStars)
                          : 'Unrated'}
                      </StatusBadge>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 type-meta">
                      <span className="text-emerald-300 font-semibold">{row.candidate.role}</span>
                      {row.candidate.availability === 'free_agent' ? (
                        <StatusBadge tone="positive">Free Agent</StatusBadge>
                      ) : (
                        <StatusBadge tone="warning">
                          {typeof row.candidate.contractExpiryMonths === 'number'
                            ? `Exp ≤${row.candidate.contractExpiryMonths}m`
                            : 'Expiring'}
                        </StatusBadge>
                      )}
                      <span className="text-slate-300 truncate">· {row.displayLabel}</span>
                    </div>
                    <div className="type-meta font-mono text-slate-400 truncate">
                      Affinity: {row.compactAffinitySummary}
                    </div>
                    <div className="flex items-center justify-between gap-2 type-meta font-mono tabular-nums text-slate-300">
                      <span>
                        {row.candidate.nation} · Age {row.candidate.age}
                      </span>
                      <span>
                        {row.candidate.availability === 'free_agent'
                          ? 'Unattached'
                          : `${row.candidate.club} · ${formatWeeklyWage(row.candidate.wagePw, currencySymbol)}`}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <DataTable
                label="Staff hire targets"
                columns={columns}
                rows={visibleDesktopRows}
                getRowKey={(row) => row.candidate.id}
                getRowRef={(row) =>
                  focusHandoff.registerTarget(`desktop-candidate:${row.candidate.id}`)
                }
                rowTabIndex={0}
                onRowClick={(row) => onSelectStaff(row.candidate, activeCandidates)}
                onRowKeyDown={(e, row) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectStaff(row.candidate, activeCandidates);
                  }
                }}
                rowClassName="cursor-pointer hover:bg-slate-800/70 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              />
            )}
            {scoredRows.length > visibleCount &&
              (() => {
                const pageSize = isMobileViewport
                  ? MOBILE_LIST_PAGE_SIZE
                  : DESKTOP_HIRE_TARGETS_PAGE_SIZE;
                const remaining = scoredRows.length - visibleCount;
                const nextStep = Math.min(pageSize, remaining);
                const setLimit = isMobileViewport ? setMobileLimit : setDesktopLimit;
                const expandCandidatesWindow = (nextLimit: number) => {
                  const firstRevealed = scoredRows[visibleCount];
                  const targetPrefix = isMobileViewport ? 'mobile-candidate' : 'desktop-candidate';
                  focusHandoff.requestFocus(
                    firstRevealed
                      ? [`${targetPrefix}:${firstRevealed.candidate.id}`, 'search-input']
                      : ['search-input'],
                  );
                  setLimit(nextLimit);
                };
                return (
                  <div
                    data-testid="hire-targets-pagination"
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-3 py-2 surface-recessed"
                  >
                    <span className="type-meta text-slate-400">
                      Showing {visibleCount} of {scoredRows.length} targets
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          expandCandidatesWindow(
                            nextWindowLimit(visibleCount, pageSize, scoredRows.length),
                          )
                        }
                        className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        Show {nextStep} more
                      </button>
                      {remaining > pageSize && (
                        <button
                          type="button"
                          onClick={() => expandCandidatesWindow(scoredRows.length)}
                          className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                        >
                          Show all ({scoredRows.length})
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
          </>
        )}
      </section>
    </section>
  );
};

export default HireTargetsPanel;
