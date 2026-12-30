import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import { LazyBoundary } from './LazyBoundary';
import type { StaffPanel } from '../utils/navigationUrl';
import { useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import { useInnerTabSwipe } from '../hooks/useMobileSwipeNav';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import { getTabPanelProps } from '../hooks/useRovingTablist';
import { MobileSubTabBar } from './mobile/MobileSubTabBar';
import { MobileSummaryBar } from './mobile/MobileSummaryBar';
import { WorkspaceHeaderRow, WorkspaceViewShell } from './shell/WorkspaceViewShell';
import { TabWorkspaceSkeleton } from './WorkspaceSkeletons';
import {
  AlertTriangle,
  Briefcase,
  Clock,
  Layers,
  Network,
  Star,
  UserCheck,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { CompactListToolbar } from './CompactListToolbar';
import { DataTable, type DataTableColumn } from './DataTable';
import { FilteredEmptyState, type FilteredEmptyStateBadge } from './ui/FilteredEmptyState';
import { EmptyStatePanel } from './EmptyStatePanel';
import { KpiStrip, KpiTile } from './KpiTile';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import { getStaffStarSuitabilityTone, type SemanticTone } from '../design/statusTokens';
import {
  EMPTY_STATES,
  PARTIAL_IMPORT_EMPTY_STATES,
  type ImportCoverage,
} from '../utils/emptyStateCopy';
import { PlayerRecord, StaffRecord } from '../types/fm27';
import { formatContractExpiry } from '../utils/displayValue';
import { formatExactWeeklyWage, formatWeeklyWage, MISSING_VALUE } from '../utils/formatting';
import { nextWindowLimit, takeLeadingWindow } from '../utils/listWindow';
import { useCurrency } from '../context/CurrencyContext';
import { JobVacancyEntry, StaffMarketCandidate } from '../types/fmSave';
import { normalizeJobVacancy } from '../utils/jobVacancies';
import { StaffOrgChartView } from './staff/StaffOrgChartView';
import { StaffActionPlanPanel } from './staff/StaffActionPlanPanel';
import type { HireTargetDeepLink } from './staff/HireTargetsPanel';
import { buildStaffActionPlan } from '../utils/staffActionPlan';
import {
  captureEvent,
  type AnalystPromptSourceValue,
  type StaffAuditSurfaceValue,
} from '../utils/telemetry';
import { useSubtabTelemetry } from '../hooks/useSubtabTelemetry';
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

const JobMarketPanel = createRetryableLazy(
  () => import('./staff/JobMarketPanel'),
  'JobMarketPanel',
);
const HireTargetsPanel = createRetryableLazy(
  () => import('./staff/HireTargetsPanel'),
  'HireTargetsPanel',
);

export interface StaffDirectoryClubContext {
  reputation?: number | null;
  balance?: number | null;
  transferBudget?: number | null;
  wageBudgetWeekly?: number | null;
  leaguePosition?: number | null;
}

interface StaffDirectoryProps {
  staff: StaffRecord[];
  importCoverage?: ImportCoverage;
  clubName?: string;
  saveDate?: string;
  jobVacancies?: JobVacancyEntry[];
  staffMarket?: StaffMarketCandidate[];
  players?: readonly PlayerRecord[];
  clubContext?: StaffDirectoryClubContext;
  isFastSync?: boolean;
  onSelectStaff: (member: StaffRecord, staffList?: readonly StaffRecord[]) => void;
  onRequestImport?: () => void;
  onRequestFullSync?: () => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  isColdStartHydrated?: boolean;
  onAskAnalyst?: (prompt: string, source?: AnalystPromptSourceValue) => void;
  externalViewRequest?: { view: StaffPanel; requestId: number } | null;
  onViewChange?: (view: StaffPanel) => void;
}

type StaffDirectoryView = StaffPanel;
type StaffDirectoryFilter = 'all' | StaffDepartmentGroup | 'expiring';

const DESKTOP_STAFF_PAGE_SIZE = 25;

const FILTER_ORDER: StaffDirectoryFilter[] = [
  'all',
  'coaching',
  'scouting',
  'medical',
  'board',
  'expiring',
];

const StaffMetrics: React.FC<{ kpi: StaffKpiSummary; inline?: boolean }> = ({ kpi, inline }) => {
  const { currencySymbol } = useCurrency();
  const payrollExactTitle =
    typeof kpi.weeklyPayrollKnownWeekly === 'number' && kpi.weeklyPayrollKnownWeekly > 0
      ? `Exact: ${formatExactWeeklyWage(kpi.weeklyPayrollKnownWeekly, currencySymbol)}`
      : undefined;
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
      valueTitle: payrollExactTitle,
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
        {items.map(({ label, short, Icon, iconCls, value, valueTitle, cls, sub }) => (
          <div
            key={label}
            className="flex items-center gap-1.5 px-3 first:pl-0 last:pr-0 text-slate-300"
            title={sub}
          >
            <Icon className={`h-3.5 w-3.5 shrink-0 ${iconCls}`} />
            <span title={valueTitle} className={`font-mono font-bold tabular-nums ${cls}`}>
              {value}
            </span>
            <span className="text-slate-400">{short}</span>
          </div>
        ))}
      </div>
    );
  }
  return (
    <KpiStrip columns={4} className="@[36em]:grid-cols-4">
      {items.map(({ label, Icon, iconCls, value, valueTitle, cls, sub }) => (
        <KpiTile
          key={label}
          label={label}
          icon={<Icon className={`h-3.5 w-3.5 ${iconCls}`} />}
          value={value}
          valueTitle={valueTitle}
          valueClassName={cls}
          sublabel={sub}
          className="bg-slate-900/70"
        />
      ))}
    </KpiStrip>
  );
};

const StaffDirectoryInner: React.FC<StaffDirectoryProps> = ({
  onRequestImport,
  onRequestFullSync,
  onTrySampleClub,
  isLoadingSampleClub = false,
  isColdStartHydrated = true,
  importCoverage = 'none',
  staff,
  clubName,
  saveDate,
  jobVacancies = [],
  staffMarket = [],
  players,
  clubContext,
  isFastSync = false,
  onSelectStaff,
  onAskAnalyst,
  externalViewRequest = null,
  onViewChange,
}) => {
  const { currencySymbol } = useCurrency();
  const isMobileViewport = useIsMobileViewport('compact');
  const [search, setSearch] = useState('');
  const [directoryFilter, setDirectoryFilter] = useState<StaffDirectoryFilter>('all');
  const [sortBy, setSortBy] = useState<StaffSortKey>('rating');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [mobileStaffLimit, setMobileStaffLimit] = useState(8);
  const [desktopStaffLimit, setDesktopStaffLimit] = useState(DESKTOP_STAFF_PAGE_SIZE);
  const [showMobileSummary, setShowMobileSummary] = useState(false);
  const [vacanciesOpen, setVacanciesOpen] = useState(false);
  const [activeView, setActiveView] = useState<StaffDirectoryView>(() =>
    externalViewRequest && externalViewRequest.requestId > 0
      ? externalViewRequest.view
      : 'directory',
  );
  const focusHandoff = useInlineFocusHandoff({ enabled: activeView === 'directory' });
  const lastHandledViewRequestIdRef = useRef<number>(externalViewRequest?.requestId ?? 0);
  useEffect(() => {
    if (!externalViewRequest || externalViewRequest.requestId === 0) return;
    if (externalViewRequest.requestId === lastHandledViewRequestIdRef.current) return;
    lastHandledViewRequestIdRef.current = externalViewRequest.requestId;
    setActiveView(externalViewRequest.view);
  }, [externalViewRequest]);
  useSubtabTelemetry({
    activeSubtab: activeView,
    emitOnMount: Boolean(externalViewRequest && externalViewRequest.requestId > 0),
    mountRequestKey:
      externalViewRequest && externalViewRequest.requestId > 0
        ? `staff:${externalViewRequest.requestId}`
        : null,
    emit: (view) => captureEvent('staff_view_changed', { view }),
  });
  const [hireTargetDeepLink, setHireTargetDeepLink] = useState<HireTargetDeepLink | null>(null);
  const handleSelectView = useCallback(
    (nextView: StaffDirectoryView) => {
      setActiveView(nextView);
      onViewChange?.(nextView);
    },
    [onViewChange],
  );
  const handleSelectDirectoryFilter = (nextFilter: StaffDirectoryFilter) => {
    if (nextFilter !== directoryFilter) {
      setDirectoryFilter(nextFilter);
      captureEvent('staff_filter_changed', { filter: nextFilter });
    }
  };
  const handleAskAnalystWithTelemetry = onAskAnalyst
    ? (prompt: string) => {
        captureEvent('staff_analyst_handoff', { view: activeView });
        onAskAnalyst(prompt, 'staff_audit');
      }
    : undefined;
  useEffect(() => {
    setShowMobileSummary(false);
  }, [activeView]);
  useEffect(() => {
    setMobileStaffLimit(8);
    setDesktopStaffLimit(DESKTOP_STAFF_PAGE_SIZE);
  }, [search, directoryFilter, sortBy, sortDir]);
  useInnerTabSwipe(
    ['directory', 'matrix', 'chart', 'jobs', 'targets'] as const,
    activeView,
    handleSelectView,
  );

  const handleFindMissingRole = (
    role: string,
    department: string,
    surface: StaffAuditSurfaceValue,
  ) => {
    captureEvent('staff_audit_action_clicked', {
      surface,
      action: 'find_missing_role',
      target_view: 'targets',
    });
    setHireTargetDeepLink({
      kind: 'missing_role',
      role,
      department,
      label: `${role} (${department})`,
      nonce: Date.now(),
    });
    handleSelectView('targets');
  };

  const handleFindUnitUpgrade = (
    unitKey: string,
    unitLabel: string,
    surface: StaffAuditSurfaceValue,
  ) => {
    captureEvent('staff_audit_action_clicked', {
      surface,
      action: 'find_unit_upgrade',
      target_view: 'targets',
    });
    setHireTargetDeepLink({
      kind: 'weak_unit',
      unitKey,
      unitLabel,
      label: unitLabel,
      nonce: Date.now(),
    });
    handleSelectView('targets');
  };

  const handleOpenMatrixFromActionPlan = () => {
    captureEvent('staff_audit_action_clicked', {
      surface: 'action_plan',
      action: 'open_matrix',
      target_view: 'matrix',
    });
    handleSelectView('matrix');
  };

  const handleActionPlanFindMissingRole = (role: string, department: string) => {
    handleFindMissingRole(role, department, 'action_plan');
  };

  const handleActionPlanFindUnitUpgrade = (unitKey: string, unitLabel: string) => {
    handleFindUnitUpgrade(unitKey, unitLabel, 'action_plan');
  };

  const handleOrgChartFindMissingRole = (role: string, department: string) => {
    handleFindMissingRole(role, department, 'org_chart');
  };

  const handleOpenJobMarketFromDirectory = () => {
    captureEvent('staff_audit_action_clicked', {
      surface: 'directory_vacancies',
      action: 'open_job_market',
      target_view: 'jobs',
    });
    handleSelectView('jobs');
  };

  const staffById = useMemo(() => new Map(staff.map((member) => [member.id, member])), [staff]);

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

  const visibleDesktopStaff = useMemo(
    () => takeLeadingWindow(filtered, desktopStaffLimit),
    [filtered, desktopStaffLimit],
  );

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

  const staffTableColumns: ReadonlyArray<DataTableColumn<StaffRecord>> = useMemo(
    () => [
      {
        id: 'name',
        header: 'Name',
        align: 'left',
        rowHeader: true,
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
        cellClassName: 'whitespace-nowrap tabular-nums',
        render: (s) => {
          const headline = getStaffHeadlineDisplay(s);
          return (
            <div className="flex flex-col items-end gap-0.5">
              <div className="text-slate-300">{headline.label}</div>
              {headline.stars === null ? (
                <StatusBadge tone="neutral" className="font-mono tabular-nums">
                  --
                </StatusBadge>
              ) : (
                <StatusBadge
                  tone={getStaffStarSuitabilityTone(headline.stars)}
                  icon={<Star className="h-3 w-3" />}
                  className="font-mono tabular-nums"
                >
                  {formatStars(headline.stars)}
                </StatusBadge>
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
        render: (s) => (
          <span
            title={
              typeof s.wagePw === 'number' && s.wagePw > 0
                ? `Exact: ${formatExactWeeklyWage(s.wagePw, currencySymbol)}`
                : undefined
            }
          >
            {formatWeeklyWage(s.wagePw, currencySymbol)}
          </span>
        ),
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
                <StatusBadge
                  tone="warning"
                  icon={<Clock className="h-2.5 w-2.5" />}
                  className="font-sans"
                >
                  Expiring
                </StatusBadge>
              )}
            </div>
          );
        },
      },
    ],
    [saveDate, currencySymbol],
  );

  const staffPageTitle =
    clubName && clubName !== '--' ? `${clubName} · Backroom Staff` : 'Backroom Staff';

  if (!staff || staff.length === 0) {
    return (
      <WorkspaceViewShell
        header={
          <WorkspaceHeaderRow
            leading={
              <SectionHeading
                level={1}
                scale="page"
                className="sr-only desktop-shell:not-sr-only text-white truncate"
              >
                {staffPageTitle}
              </SectionHeading>
            }
          />
        }
        bareContent
        contentClassName="space-y-4"
      >
        <EmptyStatePanel
          copy={
            importCoverage === 'squad_view' ? PARTIAL_IMPORT_EMPTY_STATES.staff : EMPTY_STATES.staff
          }
          onRequestImport={onRequestImport}
          onTrySampleClub={onTrySampleClub}
          isLoadingSampleClub={isLoadingSampleClub}
          isColdStartHydrated={isColdStartHydrated}
          icon={<UserCheck className="h-5 w-5" />}
          headingLevel={2}
        />
      </WorkspaceViewShell>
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

  const desktopSummaryBar = (
    <div className="hidden desktop-shell:block">
      <StaffActionPlanPanel
        plan={actionPlan}
        onSelectStaff={onSelectStaff}
        onOpenMatrix={handleOpenMatrixFromActionPlan}
        onFindMissingRole={handleActionPlanFindMissingRole}
        onFindUnitUpgrade={handleActionPlanFindUnitUpgrade}
        onAskAnalyst={handleAskAnalystWithTelemetry}
        leadingSummary={<StaffMetrics kpi={kpi} inline />}
      />
    </div>
  );

  const staffShellHeader = (
    <WorkspaceHeaderRow
      leading={
        <SectionHeading
          level={1}
          scale="page"
          className="sr-only desktop-shell:not-sr-only text-white truncate"
        >
          {staffPageTitle}
        </SectionHeading>
      }
      trailing={
        <MobileSubTabBar
          idPrefix="staff-views"
          layout="scroll"
          className="w-full desktop-shell:w-auto desktop-shell:shrink-0"
          ariaLabel="Staff view"
          activeId={activeView}
          onChange={handleSelectView}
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
            {
              id: 'jobs',
              label: 'Job Market',
              icon: <Briefcase className="h-3.5 w-3.5" />,
            },
            {
              id: 'targets',
              label: 'Hire Targets',
              icon: <UserPlus className="h-3.5 w-3.5" />,
            },
          ]}
        />
      }
    />
  );

  return (
    <WorkspaceViewShell
      header={staffShellHeader}
      bareContent
      contentClassName="flex flex-col gap-3"
    >
      {/* Mobile-only 1-line tap-to-expand Backroom Summary bar (sits below sub-tabs on phones) */}
      <MobileSummaryBar
        expanded={showMobileSummary}
        onToggle={() => setShowMobileSummary((prev) => !prev)}
        hideAt="none"
        className="desktop-shell:hidden"
        summaryContent={
          <span className="truncate">
            {staff.length} staff · {kpi.weeklyPayrollLabel}
            {kpi.expiringSoonCount > 0 ? ` · ${kpi.expiringSoonCount} expiring` : ''}
          </span>
        }
      />

      <div className={showMobileSummary ? 'desktop-shell:hidden space-y-3' : 'hidden'}>
        <StaffMetrics kpi={kpi} />

        <StaffActionPlanPanel
          plan={actionPlan}
          onSelectStaff={onSelectStaff}
          onOpenMatrix={handleOpenMatrixFromActionPlan}
          onFindMissingRole={handleActionPlanFindMissingRole}
          onFindUnitUpgrade={handleActionPlanFindUnitUpgrade}
          onAskAnalyst={handleAskAnalystWithTelemetry}
        />
      </div>

      <div {...getTabPanelProps('staff-views', activeView)} className="space-y-2 sm:space-y-3">
        {activeView !== 'chart' && activeView !== 'jobs' && desktopSummaryBar}
        {activeView === 'chart' ? (
          <StaffOrgChartView
            staff={staff}
            saveDate={saveDate ?? ''}
            onSelectStaff={onSelectStaff}
            onFindMissingRole={handleOrgChartFindMissingRole}
          />
        ) : activeView === 'jobs' ? (
          <LazyBoundary
            key="jobs"
            scopeLabel="Career Job Market"
            fallback={<TabWorkspaceSkeleton variant="staff" label="Career Job Market" />}
          >
            <JobMarketPanel
              jobVacancies={jobVacancies}
              players={players}
              isFastSync={isFastSync}
              onRequestImport={onRequestImport}
              onRequestFullSync={onRequestFullSync}
              onAskAnalyst={handleAskAnalystWithTelemetry}
              currentClub={{
                clubName: clubName && clubName !== '--' ? clubName : 'Current Club',
                reputation: clubContext?.reputation ?? null,
                balance: clubContext?.balance ?? null,
                transferBudget: clubContext?.transferBudget ?? null,
                wageBudgetWeekly: clubContext?.wageBudgetWeekly ?? null,
                leaguePosition: clubContext?.leaguePosition ?? null,
              }}
            />
          </LazyBoundary>
        ) : activeView === 'targets' ? (
          <LazyBoundary
            key="targets"
            scopeLabel="Hire Targets"
            fallback={<TabWorkspaceSkeleton variant="staff" label="Hire Targets" />}
          >
            <HireTargetsPanel
              candidates={staffMarket}
              isFastSync={isFastSync}
              deepLink={hireTargetDeepLink}
              onClearDeepLink={() => setHireTargetDeepLink(null)}
              onSelectStaff={onSelectStaff}
              onRequestImport={onRequestImport}
              onRequestFullSync={onRequestFullSync}
            />
          </LazyBoundary>
        ) : activeView === 'directory' ? (
          <div className="space-y-2 sm:space-y-3">
            <CompactListToolbar
              accent="emerald"
              chipLayout="wrap"
              search={search}
              onSearchChange={setSearch}
              searchInputRef={focusHandoff.registerTarget('search-input')}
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
              onChipChange={handleSelectDirectoryFilter}
              chipsAriaLabel="Filter staff by department or expiring status"
            />

            <div className="md:rounded-2xl md:border md:border-slate-800 md:bg-slate-900/70 overflow-hidden">
              {filtered.length === 0 ? (
                <FilteredEmptyState
                  title="No matching staff found"
                  description="No backroom staff match your current search or department filter."
                  activeFilters={[
                    ...(directoryFilter !== 'all'
                      ? [
                          {
                            label: `Filter: ${filterLabels[directoryFilter]}`,
                            tone: (directoryFilter === 'expiring' ? 'amber' : 'emerald') as
                              'amber' | 'emerald',
                            onRemove: () => {
                              focusHandoff.requestFocus('search-input');
                              handleSelectDirectoryFilter('all');
                            },
                          } satisfies FilteredEmptyStateBadge,
                        ]
                      : []),
                    ...(search.trim()
                      ? [
                          {
                            label: `Search: "${search.trim()}"`,
                            tone: 'slate' as const,
                            onRemove: () => {
                              focusHandoff.requestFocus('search-input');
                              setSearch('');
                            },
                          } satisfies FilteredEmptyStateBadge,
                        ]
                      : []),
                  ]}
                  onReset={() => {
                    focusHandoff.requestFocus('search-input');
                    setSearch('');
                    handleSelectDirectoryFilter('all');
                  }}
                />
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
                        ref={focusHandoff.registerTarget(`mobile-staff:${s.id}`)}
                        type="button"
                        onClick={() => onSelectStaff(s)}
                        className="w-full min-h-[44px] text-left rounded-xl border border-slate-800 bg-slate-900 px-4 py-2 hover:border-emerald-500/45 active:bg-slate-800/70 transition space-y-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-white truncate">{s.name}</span>
                          {headline.stars === null ? (
                            <StatusBadge tone="neutral" className="font-mono shrink-0">
                              {MISSING_VALUE}
                            </StatusBadge>
                          ) : (
                            <StatusBadge
                              tone={getStaffStarSuitabilityTone(headline.stars)}
                              icon={<Star className="h-3 w-3" />}
                              className="font-mono shrink-0"
                            >
                              {formatStars(headline.stars)}
                            </StatusBadge>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 type-meta min-w-0">
                          <span className="text-emerald-300 font-semibold truncate">{s.role}</span>
                          <span className="rounded-md bg-slate-800 px-1.5 py-0.5 uppercase tracking-wider text-slate-400">
                            {dept}
                          </span>
                          <span className="text-slate-300 truncate">
                            <span className="sr-only">Dept Role Rating: </span>· {headline.label}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1.5 type-meta font-mono text-slate-300 tabular-nums">
                          <span className="truncate">
                            {formatWeeklyWage(s.wagePw, currencySymbol)} · Exp{' '}
                            {formatContractExpiry(s.expires)}
                          </span>
                          <div className="flex flex-wrap items-center gap-1 min-w-0">
                            {actionPlan.overloadedCoachNames.has(s.name) && (
                              <StatusBadge
                                tone="critical"
                                icon={<AlertTriangle className="h-2.5 w-2.5" />}
                                className="font-sans"
                              >
                                Overloaded
                              </StatusBadge>
                            )}
                            {expiringSoon && (
                              <StatusBadge
                                tone="warning"
                                icon={<Clock className="h-2.5 w-2.5" />}
                                className="font-sans"
                              >
                                Expiring
                              </StatusBadge>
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
                      const expandMobileStaffWindow = (nextLimit: number) => {
                        const firstRevealed = filtered[mobileStaffLimit];
                        focusHandoff.requestFocus(
                          firstRevealed
                            ? [`mobile-staff:${firstRevealed.id}`, 'search-input']
                            : ['search-input'],
                        );
                        setMobileStaffLimit(nextLimit);
                      };
                      return (
                        <div className="p-3 flex flex-wrap items-center justify-between gap-2 surface-recessed">
                          <span className="text-xs text-slate-400">
                            Showing {mobileStaffLimit} of {filtered.length} staff
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => expandMobileStaffWindow(mobileStaffLimit + nextStep)}
                              className="min-h-[44px] desktop-shell:min-h-[32px] rounded-xl border border-slate-700 bg-slate-800/70 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer"
                            >
                              Show {nextStep} more
                            </button>
                            {remaining > 8 && (
                              <button
                                type="button"
                                onClick={() => expandMobileStaffWindow(filtered.length)}
                                className="min-h-[44px] desktop-shell:min-h-[32px] rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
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
                <>
                  <DataTable
                    label="Staff directory"
                    columns={staffTableColumns}
                    rows={visibleDesktopStaff}
                    getRowKey={(s) => s.id}
                    getRowRef={(s) => focusHandoff.registerTarget(`desktop-staff:${s.id}`)}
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
                  {filtered.length > visibleDesktopStaff.length &&
                    (() => {
                      const remaining = filtered.length - visibleDesktopStaff.length;
                      const nextStep = Math.min(DESKTOP_STAFF_PAGE_SIZE, remaining);
                      const expandDesktopStaffWindow = (nextLimit: number) => {
                        const firstRevealed = filtered[visibleDesktopStaff.length];
                        focusHandoff.requestFocus(
                          firstRevealed
                            ? [`desktop-staff:${firstRevealed.id}`, 'search-input']
                            : ['search-input'],
                        );
                        setDesktopStaffLimit(nextLimit);
                      };
                      return (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-3 py-2 surface-recessed">
                          <span className="type-meta text-slate-400">
                            Showing {visibleDesktopStaff.length} of {filtered.length} staff
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                expandDesktopStaffWindow(
                                  nextWindowLimit(
                                    desktopStaffLimit,
                                    DESKTOP_STAFF_PAGE_SIZE,
                                    filtered.length,
                                  ),
                                )
                              }
                              className="min-h-[44px] desktop-shell:min-h-[32px] rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer transition"
                            >
                              Show {nextStep} More
                            </button>
                            {remaining > DESKTOP_STAFF_PAGE_SIZE && (
                              <button
                                type="button"
                                onClick={() => expandDesktopStaffWindow(filtered.length)}
                                className="min-h-[44px] desktop-shell:min-h-[32px] rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer transition"
                              >
                                Show All ({filtered.length})
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                </>
              )}
            </div>

            {realVacancies.length > 0 && (
              <details
                open={vacanciesOpen}
                onToggle={(e) => setVacanciesOpen(e.currentTarget.open)}
                className="rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-2 text-xs"
              >
                <summary className="target-min py-2 cursor-pointer list-none flex flex-wrap items-center justify-between gap-2 min-w-0 font-semibold text-slate-300 hover:text-white">
                  <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0 flex-1">
                    <Briefcase className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    Open Market Vacancies ({realVacancies.length})
                    <span className="font-normal text-slate-400">· Other clubs</span>
                  </span>
                  <span className="type-meta font-mono text-sky-300 shrink-0">
                    {vacanciesOpen ? 'Hide' : 'Show'}
                  </span>
                </summary>
                <div className="mt-2 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {realVacancies.slice(0, 12).map((v, idx) => (
                      <span
                        key={`${v.club || 'club'}-${v.role || 'role'}-${idx}`}
                        className="rounded-md bg-slate-900/95 border border-slate-700 px-2 py-1 text-xs text-slate-300"
                      >
                        {v.role || 'Staff'} · {v.club || 'Club'}
                      </span>
                    ))}
                    {realVacancies.length > 12 && (
                      <span className="rounded-md bg-slate-800 border border-slate-700 px-2 py-1 font-mono text-xs text-slate-300 tabular-nums">
                        +{realVacancies.length - 12} more
                      </span>
                    )}
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={handleOpenJobMarketFromDirectory}
                      className="min-h-11 desktop-shell:min-h-9 inline-flex items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 px-3 py-1 text-xs font-semibold text-sky-300 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      <Briefcase className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Open Job Market</span>
                    </button>
                  </div>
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
                <StatusBadge tone="warning" icon={<AlertTriangle className="h-3.5 w-3.5" />}>
                  {overloadedLeads.length === 1
                    ? `Overloaded: ${overloadedLeads[0].name} (${overloadedLeads[0].units} units)`
                    : `${overloadedLeads.length} coaches overloaded`}
                </StatusBadge>
              ) : overloadedCount > 0 ? (
                <StatusBadge tone="warning" icon={<AlertTriangle className="h-3.5 w-3.5" />}>
                  {overloadedCount} Overloaded Unit
                  {overloadedCount === 1 ? '' : 's'}
                </StatusBadge>
              ) : (
                <StatusBadge tone="positive">Coaching Workload Balanced</StatusBadge>
              )}
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              FM27 stars use an absolute global scale, not a league-relative one — the best assigned
              coach sets each unit's stars, and extra coaches only lower workload. One coach leading
              3+ pitch units is overloaded and hurts training effectiveness even though the stars
              stay the same.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
              {unifiedMatrix.map((row) => {
                const workloadTone: SemanticTone =
                  row.workload === 'Heavy / Overloaded'
                    ? 'critical'
                    : row.workload === 'Average'
                      ? 'warning'
                      : 'positive';
                const leadMember = row.leadStaffId
                  ? (staffById.get(row.leadStaffId) ?? null)
                  : null;

                return (
                  <div
                    key={row.key}
                    className="rounded-xl border surface-recessed p-2 sm:p-3 space-y-2 min-w-0 flex flex-col justify-between"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="type-label text-slate-400 break-words">{row.group}</div>
                      <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
                        <span className="text-xs font-bold text-white break-words min-w-0">
                          {row.label}
                        </span>
                        <StatusBadge
                          tone={getStaffStarSuitabilityTone(row.stars)}
                          icon={<Star className="h-3 w-3" />}
                          className="font-mono shrink-0"
                        >
                          {formatStars(row.stars)}
                        </StatusBadge>
                      </div>
                      <div className="text-xs text-slate-300 break-words">
                        <span>Lead: </span>
                        {leadMember ? (
                          <button
                            type="button"
                            onClick={() => onSelectStaff(leadMember)}
                            className="min-h-11 desktop-shell:min-h-9 inline-flex items-center max-w-full whitespace-normal break-words text-left font-bold text-sky-300 hover:text-white underline decoration-sky-500/50 underline-offset-2 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-md"
                          >
                            {row.leadStaffName}
                          </button>
                        ) : (
                          <strong className="text-white">{row.leadStaffName}</strong>
                        )}{' '}
                        <span className="text-slate-400">({row.leadStaffRole})</span>
                        {row.leadUnitCount >= 2 && (
                          <span className="text-amber-300"> · {row.leadUnitCount} units</span>
                        )}
                      </div>
                    </div>
                    <div className="space-y-2 pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="type-meta text-slate-400">
                          {row.qualifiedCount} qualified ≥ 2.5★
                        </span>
                        {row.workload !== 'n/a' && (
                          <StatusBadge tone={workloadTone}>{row.workload}</StatusBadge>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleFindUnitUpgrade(row.key, row.label, 'training_matrix')}
                        aria-label={`Find Upgrade for ${row.label}`}
                        className="w-full min-h-11 desktop-shell:min-h-9 inline-flex flex-wrap items-center justify-center gap-1 min-w-0 text-center rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 hover:border-emerald-500/40 px-3 py-1 text-xs font-semibold text-emerald-300 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                      >
                        <UserPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Find Upgrade</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </WorkspaceViewShell>
  );
};

export const StaffDirectory = React.memo(StaffDirectoryInner);
