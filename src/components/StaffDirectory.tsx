import React, { useEffect, useMemo, useState } from 'react';
import { useInnerTabSwipe } from '../hooks/useMobileSwipeNav';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import { getTabPanelProps } from '../hooks/useRovingTablist';
import { MobileSubTabBar } from './mobile/MobileSubTabBar';
import { MobileSummaryBar } from './mobile/MobileSummaryBar';
import {
  AlertTriangle,
  Briefcase,
  Clock,
  Layers,
  Network,
  Star,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { CompactListToolbar } from './CompactListToolbar';
import { DataTable, type DataTableColumn } from './DataTable';
import { EmptyStatePanel } from './EmptyStatePanel';
import { KpiStrip, KpiTile } from './KpiTile';
import { SectionHeading } from './ui/SectionHeading';
import {
  EMPTY_STATES,
  PARTIAL_IMPORT_EMPTY_STATES,
  type ImportCoverage,
} from '../utils/emptyStateCopy';
import { StaffRecord } from '../types/fm27';
import { formatContractExpiry, formatWeeklyWage } from '../utils/squadViewHelpers';
import { MISSING_VALUE } from '../utils/formatting';
import { useCurrency } from '../context/CurrencyContext';
import { JobVacancyEntry } from '../types/fmSave';
import { normalizeJobVacancy } from '../utils/jobVacancies';
import { StaffOrgChartView } from './staff/StaffOrgChartView';
import { StaffActionPlanPanel } from './staff/StaffActionPlanPanel';
import { buildStaffActionPlan } from '../utils/staffActionPlan';
import {
  getDefaultSortDir,
  SortDirection,
  sortStaffDirectory,
  STAFF_SORT_OPTIONS,
  StaffSortKey,
} from '../utils/listSortHelpers';
import {
  buildUnifiedStaffMatrix,
  classifyStaffDepartment,
  computeStaffKpiSummary,
  formatStars,
  getStaffHeadlineDisplay,
  isStaffContractExpiringSoon,
  StaffDepartmentGroup,
  StaffKpiSummary,
} from '../utils/staffRatings';

interface StaffDirectoryProps {
  staff: StaffRecord[];
  importCoverage?: ImportCoverage;
  clubName?: string;
  saveDate?: string;
  jobVacancies?: JobVacancyEntry[];
  onSelectStaff: (member: StaffRecord) => void;
  onRequestImport?: () => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  onAskAnalyst?: (prompt: string) => void;
}

type StaffDirectoryView = 'directory' | 'matrix' | 'chart';
type StaffDirectoryFilter = 'all' | StaffDepartmentGroup | 'expiring';

const FILTER_ORDER: StaffDirectoryFilter[] = [
  'all',
  'coaching',
  'scouting',
  'medical',
  'board',
  'expiring',
];

const StaffMetrics: React.FC<{ kpi: StaffKpiSummary; inline?: boolean }> = ({ kpi, inline }) => {
  const items = [
    {
      label: 'Total Staff',
      short: 'Staff',
      Icon: UserCheck,
      iconCls: 'text-sky-400',
      value: kpi.totalStaff,
      cls: 'text-white',
    },
    {
      label: 'Weekly Staff Payroll',
      short: 'Payroll',
      Icon: Wallet,
      iconCls: 'text-emerald-400',
      value: kpi.weeklyPayrollLabel,
      cls: 'text-emerald-300',
      sub:
        kpi.excludedBoardCount > 0
          ? `Excl. ${kpi.excludedBoardCount} unpaid board ${kpi.excludedBoardCount === 1 ? 'member' : 'members'}`
          : undefined,
    },
    {
      label: 'Expiring Soon',
      short: 'Expiring ≤190d',
      Icon: Clock,
      iconCls: 'text-amber-400',
      value: kpi.expiringSoonCount,
      cls: 'text-amber-300',
      sub: '≤ 190 days',
    },
    {
      label: 'Avg Staff Rating',
      short: 'Avg Rating',
      Icon: Star,
      iconCls: 'text-amber-400',
      value: kpi.averageHeadlineLabel,
      cls: 'text-amber-300',
    },
  ];
  if (inline) {
    return (
      <div className="flex flex-wrap items-center gap-y-1 text-xs divide-x divide-slate-800">
        {items.map(({ label, short, Icon, iconCls, value, cls, sub }) => (
          <div
            key={label}
            className="flex items-center gap-1.5 px-3 first:pl-0 last:pr-0 text-slate-300"
            title={sub}
          >
            <Icon className={`h-3.5 w-3.5 shrink-0 ${iconCls}`} />
            <span className={`font-mono font-bold tabular-nums ${cls}`}>{value}</span>
            <span className="text-slate-400">{short}</span>
          </div>
        ))}
      </div>
    );
  }
  return (
    <KpiStrip columns={4} className="grid grid-cols-2 sm:grid-cols-4">
      {items.map(({ label, Icon, iconCls, value, cls, sub }) => (
        <KpiTile
          key={label}
          label={label}
          icon={<Icon className={`h-3.5 w-3.5 ${iconCls}`} />}
          value={value}
          valueClassName={cls}
          sublabel={sub}
          className="bg-slate-900/70"
        />
      ))}
    </KpiStrip>
  );
};

export const StaffDirectory: React.FC<StaffDirectoryProps> = ({
  onRequestImport,
  onTrySampleClub,
  isLoadingSampleClub = false,
  importCoverage = 'none',
  staff,
  clubName,
  saveDate,
  jobVacancies = [],
  onSelectStaff,
  onAskAnalyst,
}) => {
  const { currencySymbol } = useCurrency();
  const isMobileViewport = useIsMobileViewport('compact');
  const [search, setSearch] = useState('');
  const [directoryFilter, setDirectoryFilter] = useState<StaffDirectoryFilter>('all');
  const [sortBy, setSortBy] = useState<StaffSortKey>('rating');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [mobileStaffLimit, setMobileStaffLimit] = useState(8);
  const [showMobileSummary, setShowMobileSummary] = useState(false);
  const [activeView, setActiveView] = useState<StaffDirectoryView>('directory');
  useEffect(() => {
    setShowMobileSummary(false);
  }, [activeView]);
  useEffect(() => {
    setMobileStaffLimit(8);
  }, [search, directoryFilter, sortBy, sortDir]);
  useInnerTabSwipe(['directory', 'matrix', 'chart'] as const, activeView, setActiveView);

  const counts = useMemo(() => {
    const result = {
      coaching: 0,
      scouting: 0,
      medical: 0,
      board: 0,
      expiring: 0,
    };
    for (const s of staff) {
      result[classifyStaffDepartment(s)] += 1;
      if (isStaffContractExpiringSoon(s.expires, saveDate)) {
        result.expiring += 1;
      }
    }
    return result;
  }, [staff, saveDate]);

  const kpi = useMemo(
    () => computeStaffKpiSummary(staff, saveDate, currencySymbol),
    [staff, saveDate, currencySymbol],
  );

  const actionPlan = useMemo(
    () => buildStaffActionPlan(staff, saveDate, clubName),
    [staff, saveDate, clubName],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matching = staff.filter((s) => {
      if (directoryFilter === 'expiring') {
        if (!isStaffContractExpiringSoon(s.expires, saveDate)) return false;
      } else if (directoryFilter !== 'all' && classifyStaffDepartment(s) !== directoryFilter) {
        return false;
      }
      if (!q) return true;
      return s.name.toLowerCase().includes(q) || s.role.toLowerCase().includes(q);
    });
    return sortStaffDirectory(matching, sortBy, sortDir, saveDate);
  }, [staff, search, directoryFilter, sortBy, sortDir, saveDate]);

  const unifiedMatrix = useMemo(() => buildUnifiedStaffMatrix(staff), [staff]);

  // Decoded vacancy lists often contain generic "Staff · Club" placeholders; hide them
  // rather than repeating the same meaningless pill for every club.
  const realVacancies = useMemo(
    () =>
      (jobVacancies ?? [])
        .map((v, index) => normalizeJobVacancy(v, index))
        .filter((v) => {
          const role = (v.role || '').trim();
          const club = (v.club || '').trim();
          const genericRole = !role || role === '--' || role.toLowerCase() === 'staff';
          const genericClub =
            !club ||
            club === '--' ||
            club.toLowerCase() === 'club' ||
            club.toLowerCase() === 'unknown';
          return !(genericRole && genericClub);
        }),
    [jobVacancies],
  );

  const overloadedCount = useMemo(
    () => unifiedMatrix.filter((row) => row.workload === 'Heavy / Overloaded').length,
    [unifiedMatrix],
  );

  const overloadedLeads = useMemo(() => {
    const byLead = new Map<string, { name: string; units: number }>();
    for (const row of unifiedMatrix) {
      if (row.group !== 'Pitch Training' || row.leadUnitCount < 3) continue;
      const key = `${row.leadStaffName}|${row.leadStaffRole}`;
      const existing = byLead.get(key);
      if (existing) {
        existing.units = Math.max(existing.units, row.leadUnitCount);
      } else {
        byLead.set(key, {
          name: row.leadStaffName,
          units: row.leadUnitCount,
        });
      }
    }
    return [...byLead.values()];
  }, [unifiedMatrix]);

  const staffPageTitle =
    clubName && clubName !== '--' ? `${clubName} · Backroom Staff` : 'Backroom Staff';

  if (!staff || staff.length === 0) {
    return (
      <div className="space-y-4">
        <SectionHeading
          level={1}
          scale="page"
          className="sr-only desktop-shell:not-sr-only text-slate-900 dark:text-white"
        >
          {staffPageTitle}
        </SectionHeading>
        <StaffMetrics kpi={kpi} />
        <EmptyStatePanel
          copy={
            importCoverage === 'squad_view' ? PARTIAL_IMPORT_EMPTY_STATES.staff : EMPTY_STATES.staff
          }
          onRequestImport={onRequestImport}
          onTrySampleClub={onTrySampleClub}
          isLoadingSampleClub={isLoadingSampleClub}
          icon={<UserCheck className="h-5 w-5" />}
          headingLevel={2}
        />
      </div>
    );
  }

  const filterLabels: Record<StaffDirectoryFilter, string> = {
    all: `All (${staff.length})`,
    coaching: `Coaching (${counts.coaching})`,
    scouting: `Scouting (${counts.scouting})`,
    medical: `Medical (${counts.medical})`,
    board: `Board (${counts.board})`,
    expiring: `Expiring Soon (${counts.expiring})`,
  };

  const staffTableColumns: ReadonlyArray<DataTableColumn<StaffRecord>> = useMemo(
    () => [
      {
        id: 'name',
        header: 'Name',
        align: 'left',
        cellClassName: 'font-semibold text-white whitespace-nowrap',
        render: (s) => s.name,
      },
      {
        id: 'role',
        header: 'Role / Dept',
        align: 'left',
        cellClassName: 'whitespace-nowrap',
        render: (s) => (
          <>
            <div className="text-sky-300">{s.role}</div>
            <div className="type-label uppercase tracking-wider text-slate-400">
              {classifyStaffDepartment(s)}
            </div>
          </>
        ),
      },
      {
        id: 'secondaryJob',
        header: 'Secondary Job',
        align: 'left',
        cellClassName: 'text-slate-400 whitespace-nowrap',
        render: (s) => s.secondaryJob || '--',
      },
      {
        id: 'rating',
        header: 'Dept Role Rating',
        align: 'right',
        numeric: false,
        cellClassName: 'whitespace-nowrap',
        render: (s) => {
          const headline = getStaffHeadlineDisplay(s);
          return (
            <div className="flex flex-col items-end gap-0.5">
              <div className="text-slate-300">{headline.label}</div>
              {headline.stars === null ? (
                <span className="inline-flex items-center rounded-md bg-slate-800 border border-slate-700 px-2 py-0.5 font-mono tabular-nums font-bold text-slate-400">
                  --
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 font-mono tabular-nums font-bold text-amber-300">
                  <Star className="h-3 w-3" />
                  {formatStars(headline.stars)}
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: 'wage',
        header: 'Weekly Wage',
        align: 'right',
        numeric: true,
        cellClassName: 'text-slate-300 whitespace-nowrap',
        render: (s) => formatWeeklyWage(s.wagePw, currencySymbol),
      },
      {
        id: 'expiry',
        header: 'Contract Expiry',
        align: 'right',
        numeric: true,
        cellClassName: 'text-slate-300 whitespace-nowrap',
        render: (s) => {
          const expiringSoon = isStaffContractExpiringSoon(s.expires, saveDate);
          return (
            <div className="inline-flex items-center justify-end gap-1.5">
              <span>{formatContractExpiry(s.expires)}</span>
              {expiringSoon && (
                <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/20 border border-amber-500/40 px-1.5 py-0.5 type-meta font-sans font-semibold text-amber-300">
                  <Clock className="h-2.5 w-2.5" />
                  Expiring
                </span>
              )}
            </div>
          );
        },
      },
    ],
    [saveDate, currencySymbol],
  );

  const desktopSummaryBar = (
    <div className="hidden md:block">
      <StaffActionPlanPanel
        plan={actionPlan}
        onSelectStaff={onSelectStaff}
        onOpenMatrix={() => setActiveView('matrix')}
        onAskAnalyst={onAskAnalyst}
        leadingSummary={<StaffMetrics kpi={kpi} inline />}
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-2.5 sm:gap-3">
      {/* Single-row desktop header strip: heading + Staff view sub-tabs */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 min-w-0">
        <SectionHeading
          level={1}
          scale="page"
          className="sr-only desktop-shell:not-sr-only text-slate-900 dark:text-white truncate"
        >
          {staffPageTitle}
        </SectionHeading>

        <MobileSubTabBar
          idPrefix="staff-views"
          layout="grid3"
          className="w-full md:w-auto md:shrink-0"
          ariaLabel="Staff view"
          activeId={activeView}
          onChange={setActiveView}
          items={[
            {
              id: 'directory',
              label: 'Directory',
              icon: <UserCheck className="h-3.5 w-3.5" />,
            },
            {
              id: 'matrix',
              label: 'Training & Dept Matrix',
              shortLabel: 'Matrix',
              icon: <Layers className="h-3.5 w-3.5" />,
            },
            {
              id: 'chart',
              label: 'Org Chart',
              icon: <Network className="h-3.5 w-3.5" />,
            },
          ]}
        />
      </div>

      {/* Mobile-only 1-line tap-to-expand Backroom Summary bar (sits below sub-tabs on phones) */}
      <MobileSummaryBar
        expanded={showMobileSummary}
        onToggle={() => setShowMobileSummary((prev) => !prev)}
        summaryContent={
          <span className="truncate">
            {staff.length} staff · {kpi.weeklyPayrollLabel}
            {kpi.expiringSoonCount > 0 ? ` · ${kpi.expiringSoonCount} expiring` : ''}
          </span>
        }
      />

      <div className={showMobileSummary ? 'md:hidden space-y-2.5' : 'hidden'}>
        <StaffMetrics kpi={kpi} />

        <StaffActionPlanPanel
          plan={actionPlan}
          onSelectStaff={onSelectStaff}
          onOpenMatrix={() => setActiveView('matrix')}
          onAskAnalyst={onAskAnalyst}
        />
      </div>

      <div {...getTabPanelProps('staff-views', activeView)} className="space-y-2 sm:space-y-3">
        {activeView !== 'chart' && desktopSummaryBar}
        {activeView === 'chart' ? (
          <StaffOrgChartView
            staff={staff}
            saveDate={saveDate ?? ''}
            onSelectStaff={onSelectStaff}
          />
        ) : activeView === 'directory' ? (
          <div className="space-y-2 sm:space-y-3">
            <CompactListToolbar
              accent="emerald"
              chipLayout="wrap"
              search={search}
              onSearchChange={setSearch}
              searchPlaceholder="Filter staff name or role…"
              searchAriaLabel="Filter staff name or role"
              sortBy={sortBy}
              sortDir={sortDir}
              sortOptions={STAFF_SORT_OPTIONS}
              sortAriaLabel="Sort staff directory"
              onSortChange={(nextKey) => {
                setSortBy(nextKey);
                setSortDir(getDefaultSortDir(STAFF_SORT_OPTIONS, nextKey));
              }}
              onToggleSortDir={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              chips={FILTER_ORDER.map((id) => ({
                id,
                label: filterLabels[id],
                activeTone: id === 'expiring' ? 'amber' : 'emerald',
              }))}
              activeChip={directoryFilter}
              onChipChange={setDirectoryFilter}
              chipsAriaLabel="Filter staff by department or expiring status"
            />

            <div className="md:rounded-2xl md:border md:border-slate-800 md:bg-slate-900/70 overflow-hidden">
              {filtered.length === 0 ? (
                <div className="p-10 text-center space-y-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                    No matching staff found
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Try clearing your search or department filter.
                  </p>
                </div>
              ) : isMobileViewport ? (
                /* Mobile staff cards (< md) — individual rounded-xl cards matching Player Cards (R135) */
                <div className="space-y-2">
                  {filtered.slice(0, mobileStaffLimit).map((s) => {
                    const headline = getStaffHeadlineDisplay(s);
                    const dept = classifyStaffDepartment(s);
                    const expiringSoon = isStaffContractExpiringSoon(s.expires, saveDate);
                    return (
                      <button
                        key={`m-${s.id}`}
                        type="button"
                        onClick={() => onSelectStaff(s)}
                        className="w-full min-h-[44px] text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 hover:border-emerald-500/45 active:bg-slate-50 dark:active:bg-slate-800/70 transition space-y-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {s.name}
                          </span>
                          {headline.stars === null ? (
                            <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-2 py-0.5 font-mono text-xs font-bold text-slate-500 dark:text-slate-400 shrink-0">
                              {MISSING_VALUE}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 font-mono text-xs font-bold text-amber-700 dark:text-amber-300 shrink-0">
                              <Star className="h-3 w-3" />
                              {formatStars(headline.stars)}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 type-meta min-w-0">
                          <span className="text-emerald-700 dark:text-emerald-300 font-semibold truncate">
                            {s.role}
                          </span>
                          <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 uppercase tracking-wider text-slate-600 dark:text-slate-400">
                            {dept}
                          </span>
                          <span className="text-slate-600 dark:text-slate-300 truncate">
                            <span className="sr-only">Dept Role Rating: </span>· {headline.label}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1.5 type-meta font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                          <span className="truncate">
                            {formatWeeklyWage(s.wagePw, currencySymbol)} · Exp{' '}
                            {formatContractExpiry(s.expires)}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            {actionPlan.overloadedCoachNames.has(s.name) && (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-rose-500/15 border border-rose-500/40 px-1.5 py-0.5 font-sans font-semibold text-rose-700 dark:text-rose-300">
                                <AlertTriangle className="h-2.5 w-2.5" />
                                Overloaded
                              </span>
                            )}
                            {expiringSoon && (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/15 border border-amber-500/40 px-1.5 py-0.5 font-sans font-semibold text-amber-800 dark:text-amber-300">
                                <Clock className="h-2.5 w-2.5" />
                                Expiring
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                  {filtered.length > mobileStaffLimit &&
                    (() => {
                      const remaining = filtered.length - mobileStaffLimit;
                      const nextStep = Math.min(8, remaining);
                      return (
                        <div className="p-3 flex items-center justify-between gap-2 bg-slate-950/60">
                          <span className="text-xs text-slate-400">
                            Showing {mobileStaffLimit} of {filtered.length} staff
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setMobileStaffLimit((n) => n + nextStep)}
                              className="min-h-[40px] rounded-xl border border-slate-700 bg-slate-800/70 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer"
                            >
                              Show {nextStep} more
                            </button>
                            {remaining > 8 && (
                              <button
                                type="button"
                                onClick={() => setMobileStaffLimit(filtered.length)}
                                className="min-h-[40px] rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                              >
                                Show all
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                </div>
              ) : (
                /* Desktop table (md:+) */
                <DataTable
                  label="Staff directory"
                  columns={staffTableColumns}
                  rows={filtered}
                  getRowKey={(s) => s.id}
                  rowTabIndex={0}
                  onRowClick={(s) => onSelectStaff(s)}
                  onRowKeyDown={(e, s) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectStaff(s);
                    }
                  }}
                  rowClassName="cursor-pointer hover:bg-slate-800/70 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                />
              )}
            </div>

            {realVacancies.length > 0 && (
              <details className="rounded-xl border border-slate-800 bg-slate-900/50 px-3.5 py-2.5 text-xs">
                <summary className="target-min py-2 cursor-pointer list-none flex items-center justify-between gap-2 font-semibold text-slate-300 hover:text-white">
                  <span className="inline-flex items-center gap-1.5">
                    <Briefcase className="h-3.5 w-3.5 text-sky-400" />
                    Open Market Vacancies ({realVacancies.length})
                    <span className="font-normal text-slate-400">· Other clubs</span>
                  </span>
                  <span className="type-meta font-mono text-sky-300">Show</span>
                </summary>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {realVacancies.slice(0, 12).map((v, idx) => (
                    <span
                      key={`${v.club || 'club'}-${v.role || 'role'}-${idx}`}
                      className="rounded-md bg-slate-900/95 border border-slate-700 px-2 py-0.5 text-xs text-slate-300"
                    >
                      {v.role || 'Staff'} · {v.club || 'Club'}
                    </span>
                  ))}
                </div>
              </details>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-200">
                  Training &amp; Department Matrix
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  One star scale across pitch training, scouting, and medical — only staff with a
                  real FM job in each unit are eligible as lead. Board / Executive staff are
                  excluded from every unit.
                </p>
              </div>
              {overloadedLeads.length > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/35 px-2.5 py-0.5 type-meta font-semibold text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {overloadedLeads.length === 1
                    ? `Overloaded: ${overloadedLeads[0].name} (${overloadedLeads[0].units} units)`
                    : `${overloadedLeads.length} coaches overloaded`}
                </span>
              ) : overloadedCount > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/35 px-2.5 py-0.5 type-meta font-semibold text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {overloadedCount} Overloaded Unit
                  {overloadedCount === 1 ? '' : 's'}
                </span>
              ) : (
                <span className="rounded-md bg-emerald-500/15 border border-emerald-500/35 px-2.5 py-0.5 type-meta font-semibold text-emerald-300">
                  Coaching Workload Balanced
                </span>
              )}
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              FM27 stars use an absolute global scale, not a league-relative one — the best assigned
              coach sets each unit's stars, and extra coaches only lower workload. One coach leading
              3+ pitch units is overloaded and hurts training effectiveness even though the stars
              stay the same.
            </p>

            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
              {unifiedMatrix.map((row) => {
                const workloadCls =
                  row.workload === 'Heavy / Overloaded'
                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                    : row.workload === 'Average'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                      : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';

                return (
                  <div
                    key={row.key}
                    className="rounded-xl border border-slate-800 bg-slate-950/60 p-2 sm:p-2.5 space-y-1.5 min-w-0"
                  >
                    <div className="type-label text-slate-400 break-words">{row.group}</div>
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="text-xs font-bold text-white break-words min-w-0">
                        {row.label}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 font-mono type-meta font-bold text-amber-300 shrink-0">
                        <Star className="h-3 w-3" />
                        {formatStars(row.stars)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-300 break-words">
                      Lead: <strong className="text-white">{row.leadStaffName}</strong>{' '}
                      <span className="text-slate-400">({row.leadStaffRole})</span>
                      {row.leadUnitCount >= 2 && (
                        <span className="text-amber-300"> · {row.leadUnitCount} units</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5">
                      <span className="type-meta text-slate-400">
                        {row.qualifiedCount} qualified ≥ 2.5★
                      </span>
                      {row.workload !== 'n/a' && (
                        <span
                          className={`rounded-md border px-1.5 py-0.5 type-meta font-semibold shrink-0 ${workloadCls}`}
                        >
                          {row.workload}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
