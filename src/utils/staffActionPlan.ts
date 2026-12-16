import { StaffRecord } from '../types/fm27';
import { DEFAULT_CURRENCY_SYMBOL, formatWeeklyWage, type CurrencySymbol } from './formatting';
import { buildStaffOrgChart } from './staffOrgChart';
import {
  buildUnifiedStaffMatrix,
  classifyStaffDepartment,
  formatStars,
  getStaffHeadlineDisplay,
  isStaffContractExpiringSoon,
  staffContractDaysRemaining,
} from './staffRatings';

export interface StaffMissingRole {
  department: string;
  role: string;
}

export interface StaffOverloadedCoach {
  name: string;
  role: string;
  units: number;
  unitLabels: string[];
}

export interface StaffWeakUnit {
  key: string;
  label: string;
  group: string;
  stars: number;
  leadStaffName: string;
  workload: string;
}

export interface StaffContractCall {
  member: StaffRecord;
  stars: number | null;
  daysRemaining: number | null;
  verdict: 'renew' | 'upgrade';
}

export interface StaffPayrollWatchItem {
  member: StaffRecord;
  stars: number;
  wagePw: number;
}

export interface StaffActionPlan {
  missingRoles: StaffMissingRole[];
  overloadedCoaches: StaffOverloadedCoach[];
  weakestUnits: StaffWeakUnit[];
  priorityRenewals: StaffContractCall[];
  letExpireOrUpgrade: StaffContractCall[];
  payrollWatch: StaffPayrollWatchItem[];
  overloadedCoachNames: ReadonlySet<string>;
  totalActionCount: number;
  headlineVerdict: string;
  analystPrompt: string;
}

/**
 * Builds an actionable FM27 backroom audit from a single source of truth:
 * `buildStaffOrgChart` (non-board role gaps), `buildUnifiedStaffMatrix`
 * (weakest units + overloaded coaches), and `staffRatings` (stars + 190d expiry).
 */
export function buildStaffActionPlan(
  staff: readonly StaffRecord[],
  saveDate?: string,
  clubName?: string,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): StaffActionPlan {
  const club = clubName && clubName !== '--' ? clubName : 'our club';
  const mutableStaff = [...staff];

  const orgChart = buildStaffOrgChart(mutableStaff, saveDate ?? '');
  const missingRoles: StaffMissingRole[] = [];
  for (const dept of orgChart.departments) {
    if (dept.id === 'board') continue;
    for (const role of dept.missingRoles) {
      missingRoles.push({ department: dept.label, role });
    }
  }

  const matrix = buildUnifiedStaffMatrix(mutableStaff);

  const overloadedMap = new Map<string, StaffOverloadedCoach>();
  for (const row of matrix) {
    if (row.group !== 'Pitch Training' || row.leadUnitCount < 3) continue;
    const key = `${row.leadStaffName}|${row.leadStaffRole}`;
    const existing = overloadedMap.get(key);
    if (existing) {
      existing.units = Math.max(existing.units, row.leadUnitCount);
      if (!existing.unitLabels.includes(row.label)) {
        existing.unitLabels.push(row.label);
      }
    } else {
      overloadedMap.set(key, {
        name: row.leadStaffName,
        role: row.leadStaffRole,
        units: row.leadUnitCount,
        unitLabels: [row.label],
      });
    }
  }
  const overloadedCoaches = [...overloadedMap.values()].sort(
    (a, b) => b.units - a.units || a.name.localeCompare(b.name),
  );
  const overloadedCoachNames = new Set(overloadedCoaches.map((c) => c.name));

  const weakestUnits: StaffWeakUnit[] = matrix
    .filter((row) => row.stars < 2.5)
    .sort((a, b) => a.stars - b.stars || a.label.localeCompare(b.label))
    .slice(0, 3)
    .map((row) => ({
      key: row.key,
      label: row.label,
      group: row.group,
      stars: row.stars,
      leadStaffName: row.leadStaffName,
      workload: row.workload,
    }));

  const priorityRenewals: StaffContractCall[] = [];
  const letExpireOrUpgrade: StaffContractCall[] = [];
  const payrollWatch: StaffPayrollWatchItem[] = [];

  for (const member of mutableStaff) {
    const dept = classifyStaffDepartment(member);
    if (dept === 'board') continue;

    const headline = getStaffHeadlineDisplay(member);
    const stars = headline.stars;
    const expiring = isStaffContractExpiringSoon(member.expires, saveDate);

    if (expiring) {
      const daysRemaining = staffContractDaysRemaining(member.expires, saveDate);
      if (stars !== null && stars >= 3.0) {
        priorityRenewals.push({
          member,
          stars,
          daysRemaining,
          verdict: 'renew',
        });
      } else if (stars !== null && stars < 2.5) {
        letExpireOrUpgrade.push({
          member,
          stars,
          daysRemaining,
          verdict: 'upgrade',
        });
      }
    }

    if (
      stars !== null &&
      stars < 2.5 &&
      typeof member.wagePw === 'number' &&
      Number.isFinite(member.wagePw) &&
      member.wagePw > 0
    ) {
      payrollWatch.push({
        member,
        stars,
        wagePw: member.wagePw,
      });
    }
  }

  priorityRenewals.sort(
    (a, b) =>
      (b.stars ?? 0) - (a.stars ?? 0) || (a.daysRemaining ?? 999) - (b.daysRemaining ?? 999),
  );
  letExpireOrUpgrade.sort((a, b) => (b.member.wagePw ?? 0) - (a.member.wagePw ?? 0));
  payrollWatch.sort((a, b) => b.wagePw - a.wagePw || a.stars - b.stars);
  const topPayrollWatch = payrollWatch.slice(0, 3);

  const totalActionCount =
    missingRoles.length +
    overloadedCoaches.length +
    weakestUnits.length +
    priorityRenewals.length +
    letExpireOrUpgrade.length;

  const summaryBits: string[] = [];
  if (missingRoles.length > 0) {
    const preview = missingRoles
      .slice(0, 2)
      .map((r) => r.role)
      .join(', ');
    summaryBits.push(
      `${missingRoles.length} missing ${missingRoles.length === 1 ? 'role' : 'roles'} (${preview})`,
    );
  }
  if (overloadedCoaches.length > 0) {
    summaryBits.push(
      `${overloadedCoaches.length} overloaded ${overloadedCoaches.length === 1 ? 'coach' : 'coaches'}`,
    );
  }
  if (weakestUnits.length > 0) {
    summaryBits.push(
      `${weakestUnits.length} weak ${weakestUnits.length === 1 ? 'unit' : 'units'} under 2.5★`,
    );
  }
  if (priorityRenewals.length > 0) {
    summaryBits.push(
      `${priorityRenewals.length} priority ${priorityRenewals.length === 1 ? 'renewal' : 'renewals'}`,
    );
  }

  const headlineVerdict =
    summaryBits.length > 0
      ? `Backroom priorities: ${summaryBits.join(' · ')}.`
      : 'Backroom coverage, coaching workload, and near-term renewals all look stable.';

  const promptParts: string[] = [`Build a practical FM27 backroom staff action plan for ${club}.`];
  if (missingRoles.length > 0) {
    promptParts.push(
      `Missing roles: ${missingRoles.map((r) => `${r.role} (${r.department})`).join(', ')}.`,
    );
  }
  if (overloadedCoaches.length > 0) {
    promptParts.push(
      `Overloaded pitch coaches: ${overloadedCoaches.map((c) => `${c.name} (${c.units} units)`).join(', ')}.`,
    );
  }
  if (weakestUnits.length > 0) {
    promptParts.push(
      `Weakest units: ${weakestUnits.map((u) => `${u.label} at ${formatStars(u.stars)}`).join(', ')}.`,
    );
  }
  if (priorityRenewals.length > 0) {
    promptParts.push(
      `Expiring key staff to consider renewing: ${priorityRenewals
        .slice(0, 4)
        .map((c) => `${c.member.name} (${c.member.role}, ${formatStars(c.stars ?? 0)})`)
        .join(', ')}.`,
    );
  }
  if (topPayrollWatch.length > 0) {
    promptParts.push(
      `Highest-paid low-rated staff: ${topPayrollWatch
        .map(
          (p) =>
            `${p.member.name} (${p.member.role}, ${formatStars(p.stars)}, ${formatWeeklyWage(p.wagePw, currencySymbol)})`,
        )
        .join(', ')}.`,
    );
  }
  promptParts.push(
    'Give me exact in-game hiring priorities, coaching assignment fixes, and who to renew vs let expire.',
  );

  return {
    missingRoles,
    overloadedCoaches,
    weakestUnits,
    priorityRenewals,
    letExpireOrUpgrade,
    payrollWatch: topPayrollWatch,
    overloadedCoachNames,
    totalActionCount,
    headlineVerdict,
    analystPrompt: promptParts.join(' '),
  };
}
