import React, { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  Sparkles,
  UserPlus,
  Wallet,
  Wrench,
} from 'lucide-react';
import type { StaffRecord } from '../../types/fm27';
import type { StaffActionPlan } from '../../utils/staffActionPlan';
import { formatWeeklyWage } from '../../utils/squadViewHelpers';
import { formatStars } from '../../utils/staffRatings';
import { useCurrency } from '../../context/CurrencyContext';

export interface StaffActionPlanPanelProps {
  plan: StaffActionPlan;
  onSelectStaff: (member: StaffRecord) => void;
  onOpenMatrix: () => void;
  onAskAnalyst?: (prompt: string) => void;
}

export const StaffActionPlanPanel: React.FC<StaffActionPlanPanelProps> = ({
  plan,
  onSelectStaff,
  onOpenMatrix,
  onAskAnalyst,
}) => {
  const { currencySymbol } = useCurrency();
  const [expanded, setExpanded] = useState(
    () => typeof window === 'undefined' || window.innerWidth >= 768
  );

  const hasCards =
    plan.missingRoles.length > 0 ||
    plan.overloadedCoaches.length > 0 ||
    plan.weakestUnits.length > 0 ||
    plan.priorityRenewals.length > 0 ||
    plan.letExpireOrUpgrade.length > 0 ||
    plan.payrollWatch.length > 0;

  return (
    <section
      aria-label="Backroom Staff Action Plan"
      className="rounded-xl sm:rounded-2xl border border-slate-800 bg-slate-900/70 p-2.5 sm:p-4 space-y-2 sm:space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <Wrench className="h-4 w-4 text-emerald-400 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-white">
              Backroom Action Plan
            </h2>
            {plan.totalActionCount > 0 && (
              <span className="rounded-md bg-amber-500/15 border border-amber-500/35 px-1.5 py-0.5 font-mono text-micro font-bold text-amber-300 tabular-nums">
                {plan.totalActionCount}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-300 leading-snug">
            {plan.headlineVerdict}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onAskAnalyst && (
            <button
              type="button"
              onClick={() => onAskAnalyst(plan.analystPrompt)}
              className="min-h-[38px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg sm:rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 px-2.5 sm:px-3 py-1 text-xs font-semibold text-emerald-300 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>Ask Analyst</span>
            </button>
          )}
          {hasCards && (
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={expanded ? 'Hide action plan details' : 'Show action plan details'}
              onClick={() => setExpanded((prev) => !prev)}
              className="min-h-[38px] min-w-[38px] sm:min-h-[36px] sm:min-w-[36px] inline-flex items-center justify-center rounded-lg sm:rounded-xl border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-slate-300 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            >
              {expanded ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </button>
          )}
        </div>
      </div>

      {hasCards && expanded && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {plan.missingRoles.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-micro font-bold uppercase tracking-wider text-amber-300">
                  <UserPlus className="h-3.5 w-3.5 shrink-0" />
                  <span>Missing Roles to Hire</span>
                </div>
                <span className="font-mono text-micro text-slate-400 tabular-nums">
                  {plan.missingRoles.length}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {plan.missingRoles.map((item) => (
                  <span
                    key={`${item.department}-${item.role}`}
                    className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-xs font-medium text-amber-200"
                  >
                    {item.role}{' '}
                    <span className="text-micro text-slate-400">
                      ({item.department})
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {(plan.overloadedCoaches.length > 0 || plan.weakestUnits.length > 0) && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-micro font-bold uppercase tracking-wider text-rose-300">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>Training Bottlenecks</span>
                </div>
                <button
                  type="button"
                  onClick={onOpenMatrix}
                  className="min-h-[36px] rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 px-2.5 text-micro font-semibold text-sky-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                >
                  Open Matrix
                </button>
              </div>
              <div className="space-y-1.5 text-xs text-slate-300">
                {plan.overloadedCoaches.map((coach) => (
                  <div key={`${coach.name}-${coach.role}`} className="leading-snug">
                    <span className="font-semibold text-white">{coach.name}</span>{' '}
                    leads{' '}
                    <span className="font-mono font-bold text-rose-300">
                      {coach.units} pitch units
                    </span>{' '}
                    <span className="text-slate-400">
                      — hire or reassign a coach to lift workload
                    </span>
                  </div>
                ))}
                {plan.weakestUnits.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {plan.weakestUnits.map((unit) => (
                      <span
                        key={unit.key}
                        className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-micro font-semibold text-rose-200"
                      >
                        {unit.label} · {formatStars(unit.stars)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {(plan.priorityRenewals.length > 0 || plan.letExpireOrUpgrade.length > 0) && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2 min-w-0">
              <div className="flex items-center gap-1.5 text-micro font-bold uppercase tracking-wider text-sky-300">
                <Clock className="h-3.5 w-3.5 shrink-0" />
                <span>Contract Calls (≤ 190d)</span>
              </div>
              <div className="space-y-1.5">
                {plan.priorityRenewals.slice(0, 3).map((call) => (
                  <button
                    key={`renew-${call.member.id}`}
                    type="button"
                    onClick={() => onSelectStaff(call.member)}
                    className="w-full min-h-[40px] flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 px-2.5 py-1.5 text-left text-xs transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                  >
                    <span className="min-w-0 truncate">
                      <span className="font-semibold text-white">
                        {call.member.name}
                      </span>{' '}
                      <span className="text-slate-300">· {call.member.role}</span>
                    </span>
                    <span className="shrink-0 font-mono text-micro font-bold text-emerald-300">
                      Renew · {formatStars(call.stars ?? 0)}
                    </span>
                  </button>
                ))}
                {plan.letExpireOrUpgrade.slice(0, 3).map((call) => (
                  <button
                    key={`upgrade-${call.member.id}`}
                    type="button"
                    onClick={() => onSelectStaff(call.member)}
                    className="w-full min-h-[40px] flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1.5 text-left text-xs transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    <span className="min-w-0 truncate">
                      <span className="font-semibold text-white">
                        {call.member.name}
                      </span>{' '}
                      <span className="text-slate-300">· {call.member.role}</span>
                    </span>
                    <span className="shrink-0 font-mono text-micro font-bold text-amber-300">
                      Upgrade · {formatStars(call.stars ?? 0)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {plan.payrollWatch.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2 min-w-0">
              <div className="flex items-center gap-1.5 text-micro font-bold uppercase tracking-wider text-slate-300">
                <Wallet className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span>Payroll Watch (High Wage, &lt; 2.5★)</span>
              </div>
              <div className="space-y-1.5">
                {plan.payrollWatch.map((item) => (
                  <button
                    key={`pay-${item.member.id}`}
                    type="button"
                    onClick={() => onSelectStaff(item.member)}
                    className="w-full min-h-[40px] flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 hover:bg-slate-800/70 px-2.5 py-1.5 text-left text-xs transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                  >
                    <span className="min-w-0 truncate">
                      <span className="font-semibold text-white">
                        {item.member.name}
                      </span>{' '}
                      <span className="text-slate-400">· {item.member.role}</span>
                    </span>
                    <span className="shrink-0 font-mono text-micro text-slate-300 tabular-nums">
                      {formatWeeklyWage(item.wagePw, currencySymbol)} · {formatStars(item.stars)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
