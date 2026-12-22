import React, { useMemo } from 'react';
import { Star, UserCheck } from 'lucide-react';
import { StaffAttributes, StaffJobRatings, StaffRecord } from '../types/fm27';
import {
  calculateAllStaffRoleRatings,
  formatStars,
  getStaffHeadlineDisplay,
  PREFERRED_JOB_AFFINITY_CAPTION,
  STAFF_ATTRIBUTE_LABELS,
} from '../utils/staffRatings';
import { MobileSheetFrame } from './MobileSheetFrame';
import { DetailEntitySwitcherBar } from './DetailEntitySwitcherBar';
import { formatAge, formatContractExpiry, formatNation } from '../utils/displayValue';
import { readValidAttribute } from '../utils/attributeValidity';
import { formatWeeklyWage } from '../utils/formatting';
import { formatStaffScoutingKnowledgeSummary } from '../utils/staffScoutingKnowledge';
import { useCurrency } from '../context/CurrencyContext';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';

interface StaffDetailModalProps {
  staff: StaffRecord | null;
  staffList?: StaffRecord[];
  onSelectStaff?: (staff: StaffRecord) => void;
  onClose: () => void;
}

const COACHING_KEYS: Array<keyof StaffAttributes> = [
  'attacking',
  'defending',
  'fitness',
  'goalkeeping',
  'mental',
  'possession',
  'set_pieces',
  'tactical',
  'technical',
  'working_with_youngsters',
];

const MENTAL_SCOUTING_KEYS: Array<keyof StaffAttributes> = [
  'adaptability',
  'authority',
  'determination',
  'judging_player_ability',
  'judging_player_potential',
  'judging_staff_ability',
  'man_management',
  'motivating',
  'negotiating',
  'physiotherapy',
  'sports_science',
  'tactical_knowledge',
  'analysing_data',
];

const PREFERRED_JOB_LABELS: Array<[keyof StaffJobRatings, string]> = [
  ['fitness_coach', 'Fitness Coach'],
  ['goalkeeping_coach', 'Goalkeeping Coach'],
  ['set_piece_coach', 'Set-Piece Coach'],
  ['loan_manager', 'Loan Manager'],
  ['physio', 'Physio'],
  ['sports_scientist', 'Sports Scientist'],
  ['director_of_football', 'Director of Football'],
  ['technical_director', 'Technical Director'],
  ['manager', 'Manager'],
  ['assistant_manager', 'Assistant Manager'],
  ['coach', 'Coach'],
  ['head_of_youth_development', 'Head of Youth Dev'],
  ['scout', 'Scout'],
  ['chief_data_analyst', 'Chief Data Analyst'],
];

function attrColor(val: number): string {
  if (val >= 16) return 'text-emerald-300 font-bold';
  if (val >= 13) return 'text-sky-300 font-semibold';
  if (val >= 10) return 'text-amber-200';
  return 'text-slate-400';
}

export const StaffDetailModal: React.FC<StaffDetailModalProps> = ({
  staff,
  staffList = [],
  onSelectStaff,
  onClose,
}) => {
  const { currencySymbol } = useCurrency();
  const switcherOptions = useMemo(
    () =>
      staffList.map((member) => ({
        id: member.id,
        name: member.name,
        subtitle: `${member.role} · ${formatWeeklyWage(member.wagePw, currencySymbol)}`,
      })),
    [staffList, currencySymbol],
  );

  if (!staff) return null;

  const allRatings = calculateAllStaffRoleRatings(staff.attributes);
  const headline = getStaffHeadlineDisplay(staff);

  return (
    <MobileSheetFrame
      isOpen={Boolean(staff)}
      onClose={onClose}
      ariaLabel={`Staff profile for ${staff.name}`}
      closeAriaLabel="Close staff modal"
      maxWidthClass="sm:max-w-4xl"
      bodyClassName="p-4 sm:p-5"
      hideMobileDoneFooter
      header={
        <div className="space-y-1.5 sm:space-y-2 min-w-0">
          {onSelectStaff && switcherOptions.length > 1 && (
            <DetailEntitySwitcherBar
              entityLabel="staff member"
              items={switcherOptions}
              currentId={staff.id}
              onSelectId={(id) => {
                const next = staffList.find((m) => m.id === id);
                if (next) onSelectStaff(next);
              }}
            />
          )}
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-300">
              <UserCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <SectionHeading
                  level={2}
                  scale="section"
                  className="text-white leading-tight break-words"
                >
                  {staff.name}
                </SectionHeading>
                <span className="rounded-md bg-slate-800 px-2 py-0.5 text-xs font-medium text-sky-300">
                  {staff.role}
                </span>
                {staff.secondaryJob && (
                  <span className="rounded-md bg-slate-800/70 px-2 py-0.5 text-xs font-medium text-slate-300">
                    2nd job: {staff.secondaryJob}
                  </span>
                )}
                {headline.stars === null ? (
                  <StatusBadge tone="neutral" size="sm">
                    Dept: {headline.label}
                  </StatusBadge>
                ) : (
                  <StatusBadge tone="warning" size="sm" icon={<Star className="h-3 w-3" />}>
                    Dept: {headline.label} ({formatStars(headline.stars)})
                  </StatusBadge>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Age {formatAge(staff.age)} · {formatNation(staff.nation)} ·{' '}
                {formatWeeklyWage(staff.wagePw, currencySymbol)} (exp{' '}
                {formatContractExpiry(staff.expires)})
              </p>
            </div>
          </div>
        </div>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Coaching Attributes */}
        <div className="rounded-xl border border-slate-800 surface-recessed p-3 space-y-2">
          <SectionHeading level={3} scale="card" className="text-slate-400">
            Coaching
          </SectionHeading>
          <div className="divide-y divide-slate-800/80">
            {COACHING_KEYS.map((key) => {
              const val = readValidAttribute(staff.attributes[key]);
              return (
                <div
                  key={key}
                  className="flex items-center justify-between py-1.5 first:pt-0 last:pb-0 text-xs"
                >
                  <span className="text-slate-300">{STAFF_ATTRIBUTE_LABELS[key]}</span>
                  <span className={`font-mono ${val !== null ? attrColor(val) : 'text-slate-500'}`}>
                    {val ?? '--'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Mental, Scouting & Medical */}
        <div className="rounded-xl border border-slate-800 surface-recessed p-3 space-y-2">
          <SectionHeading level={3} scale="card" className="text-slate-400">
            Mental, Scouting &amp; Medical
          </SectionHeading>
          <div className="divide-y divide-slate-800/80">
            {MENTAL_SCOUTING_KEYS.map((key) => {
              const val = readValidAttribute(staff.attributes[key]);
              return (
                <div
                  key={key}
                  className="flex items-center justify-between py-1.5 first:pt-0 last:pb-0 text-xs"
                >
                  <span className="text-slate-300">{STAFF_ATTRIBUTE_LABELS[key]}</span>
                  <span className={`font-mono ${val !== null ? attrColor(val) : 'text-slate-500'}`}>
                    {val ?? '--'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Calculated FM27 Star Ratings */}
        <div className="rounded-xl border border-slate-800 surface-recessed p-3 space-y-2">
          <SectionHeading level={3} scale="card" className="text-slate-400">
            FM27 Specialty Star Ratings
          </SectionHeading>
          <div className="divide-y divide-slate-800/80">
            {allRatings.map((r) => (
              <div key={r.key} className="py-2 first:pt-0 last:pb-0 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-200">{r.label}</span>
                  <span className="font-mono font-bold text-amber-300">
                    {r.stars !== null ? formatStars(r.stars) : '--'}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-amber-400"
                    style={{ width: `${r.score ?? 0}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {staff.jobRatings && (
        <div className="mt-5 rounded-xl border border-slate-800 surface-recessed p-3">
          <SectionHeading level={3} scale="card" className="text-slate-400 mb-2">
            FM27 Preferred Jobs
          </SectionHeading>
          <p className="text-xs text-slate-400 mb-2">{PREFERRED_JOB_AFFINITY_CAPTION}</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-xs">
            {PREFERRED_JOB_LABELS.map(([key, label]) => {
              const val = staff.jobRatings?.[key];
              return (
                <div
                  key={key}
                  className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5"
                >
                  <span className="text-slate-300">{label}</span>
                  <span
                    className={`font-mono ${
                      typeof val === 'number' ? attrColor(val) : 'text-slate-500'
                    }`}
                  >
                    {typeof val === 'number' ? val : '--'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(() => {
        const knowledgeSummary = formatStaffScoutingKnowledgeSummary(staff.scoutingKnowledge, 5);
        if (!knowledgeSummary || !staff.scoutingKnowledge?.length) return null;
        return (
          <div className="mt-5 rounded-xl border border-slate-800 surface-recessed p-3 space-y-2">
            <SectionHeading level={3} scale="card" className="text-slate-400">
              Scouting Knowledge
            </SectionHeading>
            <p className="sr-only">{knowledgeSummary}</p>
            <div className="flex flex-wrap gap-1.5">
              {staff.scoutingKnowledge.slice(0, 5).map((entry) => (
                <span
                  key={`${entry.nation}-${entry.nationId ?? 'x'}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1 text-xs"
                >
                  <span className="text-slate-200">{entry.nation}</span>
                  <span className="font-mono font-semibold text-emerald-300 tabular-nums">
                    {entry.knowledgePct}%
                  </span>
                </span>
              ))}
            </div>
          </div>
        );
      })()}
    </MobileSheetFrame>
  );
};
