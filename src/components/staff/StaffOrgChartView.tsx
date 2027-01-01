import React, { useId, useMemo, useState } from 'react';
import { DisclosureButton } from '../DisclosureButton';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Info,
  Network,
  Star,
  Users,
  Wallet,
} from 'lucide-react';
import { StaffRecord } from '../../types/fm27';
import { formatContractExpiry } from '../../utils/displayValue';
import { formatWeeklyWage, MISSING_VALUE } from '../../utils/formatting';
import { useCurrency } from '../../context/CurrencyContext';
import { formatStars, STAFF_CONTRACT_EXPIRY_WINDOW_DAYS } from '../../utils/staffRatings';
import {
  StaffOrgChart,
  StaffOrgDepartment,
  StaffOrgPerson,
  buildStaffOrgChart,
} from '../../utils/staffOrgChart';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { getStaffStarSuitabilityTone } from '../../design/statusTokens';

interface StaffOrgChartViewProps {
  staff: StaffRecord[];
  saveDate: string;
  onSelectStaff: (member: StaffRecord) => void;
  onFindMissingRole?: (role: string, department: string) => void;
}

/** Departments longer than this start collapsed, so a phone is not a 2,000px scroll. */
const COLLAPSED_MEMBER_COUNT = 6;

const monthsLeftLabel = (person: StaffOrgPerson): string => {
  if (person.daysRemaining === null) return 'no date';
  const months = Math.round(person.daysRemaining / 30.4);
  if (months <= 0) return 'expires now';
  return months === 1 ? '1 month left' : `${months} months left`;
};

const StarsBadge: React.FC<{ stars: number | null }> = ({ stars }) =>
  stars === null ? (
    <span className="inline-flex items-center rounded-md bg-slate-800 border border-slate-700 px-2 py-0.5 font-mono text-xs font-bold text-slate-400 shrink-0">
      {MISSING_VALUE}
    </span>
  ) : (
    <StatusBadge
      tone={getStaffStarSuitabilityTone(stars)}
      size="sm"
      wrap={false}
      icon={<Star className="h-3 w-3" />}
      className="font-mono font-bold shrink-0"
    >
      {formatStars(stars)}
    </StatusBadge>
  );

const PersonButton: React.FC<{
  person: StaffOrgPerson;
  onSelect: () => void;
  emphasis?: boolean;
}> = ({ person, onSelect, emphasis }) => {
  const { currencySymbol } = useCurrency();
  const expiring =
    person.daysRemaining !== null && person.daysRemaining <= STAFF_CONTRACT_EXPIRY_WINDOW_DAYS;
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`w-full min-h-11 text-left px-3 py-2 rounded-lg transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
        emphasis
          ? 'surface-recessed border border-sky-500/30 hover:bg-slate-800/70'
          : 'hover:bg-slate-800/70'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-white truncate">{person.name}</div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-sky-300">{person.role}</span>
            <span className="type-meta text-slate-400">{person.age}y</span>
            {person.secondaryJob && (
              <span className="rounded-md bg-slate-800/70 px-1.5 py-0.5 type-meta text-slate-300">
                2nd: {person.secondaryJob}
              </span>
            )}
          </div>
        </div>
        <StarsBadge stars={person.stars} />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono type-meta text-slate-400 tabular-nums">
        <span className="inline-flex items-center gap-1">
          <Wallet className="h-3 w-3" />
          {formatWeeklyWage(person.wagePw, currencySymbol)}
        </span>
        <span>Exp {formatContractExpiry(person.expires)}</span>
        <span className={expiring ? 'text-amber-300' : ''}>{monthsLeftLabel(person)}</span>
      </div>
    </button>
  );
};

const DepartmentCard: React.FC<{
  department: StaffOrgDepartment;
  staffById: Map<string, StaffRecord>;
  onSelectStaff: (member: StaffRecord) => void;
  onFindMissingRole?: (role: string, department: string) => void;
}> = ({ department, staffById, onSelectStaff, onFindMissingRole }) => {
  const { currencySymbol } = useCurrency();
  const [expanded, setExpanded] = useState(false);
  const memberListId = useId();
  const visible = expanded
    ? department.members
    : department.members.slice(0, COLLAPSED_MEMBER_COUNT);
  const hidden = department.members.length - visible.length;
  const filledRoles = department.coverage.length - department.missingRoles.length;

  const select = (person: StaffOrgPerson) => {
    const record = staffById.get(person.id);
    if (record) onSelectStaff(record);
  };

  return (
    <section
      aria-labelledby={`org-dept-${department.id}`}
      className="rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-slate-800 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <SectionHeading
            level={2}
            scale="section"
            id={`org-dept-${department.id}`}
            className="text-white flex items-center gap-1.5"
          >
            <Users className="h-4 w-4 text-sky-400 shrink-0" />
            {department.label}
          </SectionHeading>
          <p className="type-body text-slate-400 mt-0.5">
            {department.headcount === 0
              ? 'Nobody in this department'
              : `${department.headcount} ${department.headcount === 1 ? 'person' : 'people'} · ${filledRoles}/${department.coverage.length} standard jobs filled`}
          </p>
        </div>
        <div className="text-right shrink-0">
          <div className="font-mono text-xs font-bold text-slate-200 tabular-nums">
            {department.headcount === 0
              ? MISSING_VALUE
              : formatWeeklyWage(department.wageWeekly, currencySymbol)}
          </div>
          <div className="type-label text-slate-400">weekly</div>
        </div>
      </div>

      <div className="p-3 space-y-2">
        {department.lead ? (
          <div className="space-y-1">
            <div className="type-label text-sky-300">
              {department.id === 'board'
                ? 'Club leadership'
                : department.leadSource === 'title'
                  ? 'Head of department'
                  : 'Acting head (by rating)'}
            </div>
            <PersonButton
              person={department.lead}
              onSelect={() => select(department.lead!)}
              emphasis
            />
          </div>
        ) : (
          <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
            No head of department in this save.
          </div>
        )}

        {department.members.length > 0 && (
          <div className="space-y-1">
            <div className="type-label text-slate-400">
              {department.lead && department.id !== 'board'
                ? `Reports to ${department.lead.name}`
                : 'Department members'}
            </div>
            <div id={memberListId} className="divide-y divide-slate-800/70">
              {visible.map((person) => (
                <PersonButton key={person.id} person={person} onSelect={() => select(person)} />
              ))}
            </div>
          </div>
        )}

        {(hidden > 0 || expanded) && (
          <DisclosureButton
            onClick={() => setExpanded((open) => !open)}
            expanded={expanded}
            controlsId={memberListId}
            alwaysMounted
            className="min-h-11 w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-300 hover:bg-slate-800/70 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            {expanded ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" />
                Show fewer
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" />
                Show {hidden} more in {department.label}
              </>
            )}
          </DisclosureButton>
        )}

        {department.id !== 'board' && department.missingRoles.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="type-label text-slate-400">Not filled</span>
            {department.missingRoles.map((role) =>
              onFindMissingRole ? (
                <button
                  key={role}
                  type="button"
                  onClick={() => onFindMissingRole(role, department.label)}
                  aria-label={`Find hire targets for ${role} (${department.label})`}
                  className="min-h-11 desktop-shell:min-h-9 inline-flex items-center rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 px-3 py-1 text-xs font-semibold text-amber-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  {role}
                </button>
              ) : (
                <StatusBadge key={role} tone="warning" wrap={false} className="font-semibold">
                  {role}
                </StatusBadge>
              ),
            )}
          </div>
        )}

        {department.risks.length > 0 && (
          <ul className="space-y-1 pt-1">
            {department.risks.map((risk) => (
              <li
                key={risk.id}
                className={`flex items-start gap-1.5 text-xs ${
                  risk.severity === 'critical'
                    ? 'text-rose-300'
                    : risk.severity === 'warning'
                      ? 'text-amber-200'
                      : 'text-slate-400'
                }`}
              >
                {risk.severity === 'info' ? (
                  <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                )}
                <span>{risk.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};

export const StaffOrgChartView: React.FC<StaffOrgChartViewProps> = ({
  staff,
  saveDate,
  onSelectStaff,
  onFindMissingRole,
}) => {
  const chart: StaffOrgChart = useMemo(
    () => buildStaffOrgChart(staff, saveDate),
    [staff, saveDate],
  );
  const staffById = useMemo(() => new Map(staff.map((member) => [member.id, member])), [staff]);
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-2 flex flex-wrap items-center gap-y-1 text-xs divide-x divide-slate-800">
        <div className="flex items-center gap-1.5 pr-3 text-slate-300">
          <Users className="h-3.5 w-3.5 text-sky-400 shrink-0" />
          <span className="font-mono font-bold text-white tabular-nums">
            {chart.departments.filter((d) => d.leadSource === 'title').length}/
            {chart.departments.length}
          </span>
          <span className="text-slate-400">Heads in place</span>
        </div>
        <div className="flex items-center gap-1.5 pl-3 text-slate-300">
          <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
          <span className="font-mono font-bold text-white tabular-nums">{chart.gapCount}</span>
          <span className="text-slate-400">Coverage gaps</span>
        </div>
      </div>

      <div className="rounded-2xl border border-sky-500/30 bg-sky-950/20 px-4 py-3">
        <div className="type-label text-sky-300 flex items-center gap-1.5">
          <Network className="h-3.5 w-3.5 shrink-0" />
          How these reporting lines are worked out
        </div>
        <p className="text-xs text-slate-300 mt-1">{chart.rule}</p>
      </div>

      {chart.unpricedCount > 0 && (
        <p className="type-body text-slate-400 px-1">
          {chart.unpricedCount} staff{' '}
          {chart.unpricedCount === 1
            ? 'wage did not decode and is'
            : 'wages did not decode and are'}{' '}
          left out of the totals.
        </p>
      )}

      {chart.departments.map((department) => (
        <DepartmentCard
          key={department.id}
          department={department}
          staffById={staffById}
          onSelectStaff={onSelectStaff}
          onFindMissingRole={onFindMissingRole}
        />
      ))}
    </div>
  );
};
