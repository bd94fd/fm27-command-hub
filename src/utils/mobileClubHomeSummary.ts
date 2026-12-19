/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure selector for the live Mobile Club Home dashboard (R93).
 * Replaces the duplicate 8-tile launcher with actionable club intelligence
 * pulled strictly from the decoded .fm save (zero fake data).
 */

import type { DeepJourneyReport } from '../services/saveCache';
import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27';
import type { ActiveTab } from '../hooks/useAppNavigation';
import type { HubPanel } from './navigationUrl';
import type { HydratedSaveState } from './fmSaveHydrator';
import { buildNextMatchBriefing, type NextMatchBriefing } from './nextMatchBriefing';
import { classifyMatchEntryBucket } from './matchScopeHelpers';
import { formatWeeklyAmount } from './moneyFormat';
import { DEFAULT_CURRENCY_SYMBOL, resolveCurrencySymbol, type CurrencySymbol } from './formatting';
import { countMissingNonBoardStaffRoles } from './staffStandardRoles';
import { countExpiringPlayerContracts } from './contractExpiryHelper';
import { parseFmDate } from './fmDate';
import { CANONICAL_LABELS } from './sectionLabels';

export interface HomeRecentFormItem {
  id: string;
  result: 'W' | 'D' | 'L';
  score: string;
  opponent: string;
  venue: 'H' | 'A';
  date: string;
}

export interface HomeAttentionAlert {
  id: string;
  title: string;
  detail: string;
  tone: 'rose' | 'amber' | 'sky' | 'emerald';
  tab: ActiveTab;
  hubPanel?: HubPanel;
}

export interface HomeTopPerformer {
  player: PlayerRecord;
  ratingLabel: string;
  outputLabel: string;
}

export interface MobileClubHomeSummary {
  nextMatch: NextMatchBriefing | null;
  recentForm: HomeRecentFormItem[];
  alerts: HomeAttentionAlert[];
  topPerformers: HomeTopPerformer[];
}

export interface MobileClubHomeSummaryInput {
  hydrated: HydratedSaveState | null;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  staff: StaffRecord[];
  saveDate: string;
  currencySymbol?: CurrencySymbol;
}

/** Builds live matchday, action-radar, and form intelligence for Mobile Club Home. */
export function buildMobileClubHomeSummary({
  hydrated,
  players,
  matches,
  staff,
  saveDate,
  currencySymbol: explicitCurrencySymbol,
}: MobileClubHomeSummaryInput): MobileClubHomeSummary {
  const currencySymbol =
    explicitCurrencySymbol ??
    resolveCurrencySymbol(hydrated?.balanceLabel, hydrated?.wageComplianceLabel) ??
    DEFAULT_CURRENCY_SYMBOL;
  const nextMatch = buildNextMatchBriefing(hydrated?.decodedPayload);

  // Recent competitive form (up to 5 most recent non-friendly matches)
  const competitiveMatches = matches.filter((m) => classifyMatchEntryBucket(m) !== 'friendly');
  const recentForm: HomeRecentFormItem[] = competitiveMatches.slice(0, 5).map((m) => ({
    id: m.id,
    result: m.result,
    score: m.score,
    opponent: m.opponent,
    venue: m.venue,
    date: m.date,
  }));

  const alerts: HomeAttentionAlert[] = [];

  // 1. Injuries & active suspensions
  const injuredCount = players.filter((p) => p.status === 'Injured').length;
  const suspendedCount = hydrated?.activeSuspensions?.length ?? 0;
  if (injuredCount > 0 || suspendedCount > 0) {
    const parts: string[] = [];
    if (injuredCount > 0) {
      parts.push(`${injuredCount} injured`);
    }
    if (suspendedCount > 0) {
      parts.push(`${suspendedCount} suspended`);
    }
    alerts.push({
      id: 'availability',
      title: 'Squad Availability',
      detail: parts.join(' · '),
      tone: 'rose',
      tab: 'squad',
    });
  }

  // 2. Wage cap / cash runway alert
  const finances = hydrated?.decodedPayload?.finances;
  const runway = hydrated?.financialRunway ?? null;
  const payroll = finances?.wagePayrollWeekly ?? null;
  const budget = finances?.wageBudgetWeekly ?? null;
  if (typeof payroll === 'number' && typeof budget === 'number' && budget > 0 && payroll > budget) {
    const overBy = payroll - budget;
    alerts.push({
      id: 'wage-cap',
      title: 'Over Wage Budget',
      detail: `${formatWeeklyAmount(overBy, currencySymbol)} above cap`,
      tone: 'amber',
      tab: 'sync',
      hubPanel: 'finances',
    });
  } else if (runway && (runway.status === 'Critical' || runway.status === 'Warning')) {
    alerts.push({
      id: 'runway',
      title: `Cash Runway · ${runway.status}`,
      detail:
        runway.runwayMonths < 999
          ? `${runway.runwayMonths} months at current burn`
          : 'Monitor monthly cash flow',
      tone: runway.status === 'Critical' ? 'rose' : 'amber',
      tab: 'sync',
      hubPanel: 'finances',
    });
  }

  // 3. Club player contracts expiring within 12 months (shared source of truth with Transfers)
  const expiringCounts = countExpiringPlayerContracts(players, saveDate, 12);
  if (expiringCounts.allClubCount > 0) {
    const scopeParts: string[] = [];
    if (expiringCounts.seniorCount > 0) {
      scopeParts.push(`${expiringCounts.seniorCount} first-team`);
    }
    if (expiringCounts.youthCount > 0) {
      scopeParts.push(`${expiringCounts.youthCount} U21/res`);
    }
    const scopeSuffix = scopeParts.length > 1 ? ` (${scopeParts.join(', ')})` : '';
    const loanSuffix =
      expiringCounts.onLoanCount > 0 ? ` · ${expiringCounts.onLoanCount} loaned in` : '';
    alerts.push({
      id: 'contracts',
      title: 'Expiring Contracts',
      detail: `${expiringCounts.allClubCount} player${expiringCounts.allClubCount === 1 ? '' : 's'} ≤ 12m${scopeSuffix}${loanSuffix}`,
      tone: 'amber',
      tab: 'recruitment',
    });
  }

  // 3b. Active contract renewal offers & agent discussions (fmsave 0.17.0+)
  const pendingRenewalsCount = hydrated?.governance?.pendingContractRenewals?.length ?? 0;
  const agentTalksCount = hydrated?.governance?.agentContractDiscussions?.length ?? 0;
  if (pendingRenewalsCount > 0 || agentTalksCount > 0) {
    const parts: string[] = [];
    if (pendingRenewalsCount > 0) {
      parts.push(`${pendingRenewalsCount} renewal offer${pendingRenewalsCount === 1 ? '' : 's'}`);
    }
    if (agentTalksCount > 0) {
      parts.push(`${agentTalksCount} agent talk${agentTalksCount === 1 ? '' : 's'}`);
    }
    alerts.push({
      id: 'contract-talks',
      title: 'Contract Negotiations',
      detail: parts.join(' · '),
      tone: 'sky',
      tab: 'recruitment',
    });
  }

  // 4. Club backroom staff alerts: expiring contracts (<= 190 days), missing non-board roles, and overloaded coaches.
  // Never count global Job Centre listings (other clubs' vacancies) as this club's own vacancies.
  if (staff.length > 0) {
    const refDate = parseFmDate(saveDate, { allowBareYear: false });
    let expiringStaffCount = 0;
    if (refDate) {
      const refMs = refDate.getTime();
      for (const member of staff) {
        const expDate = parseFmDate(member.expires);
        if (!expDate) continue;
        const days = Math.round((expDate.getTime() - refMs) / 86_400_000);
        if (days >= -30 && days <= 190) {
          expiringStaffCount += 1;
        }
      }
    }
    const missingRolesCount = countMissingNonBoardStaffRoles(staff);
    if (expiringStaffCount > 0 || missingRolesCount > 0) {
      const parts: string[] = [];
      if (expiringStaffCount > 0) {
        parts.push(`${expiringStaffCount} expiring ≤ 190d`);
      }
      if (missingRolesCount > 0) {
        parts.push(`${missingRolesCount} missing role${missingRolesCount === 1 ? '' : 's'}`);
      }
      alerts.push({
        id: 'staff-plan',
        title: 'Backroom Staff',
        detail: parts.join(' · '),
        tone: 'sky',
        tab: 'staff',
      });
    }
  }

  // Top 3 performers by real season average rating (with minutes played)
  const topPerformers: HomeTopPerformer[] = players
    .filter(
      (p) =>
        typeof p.rating === 'number' &&
        p.rating > 0 &&
        (p.minutes > 0 || p.goals > 0 || p.assists > 0),
    )
    .sort((a, b) => {
      const ratingDiff = (b.rating ?? 0) - (a.rating ?? 0);
      if (Math.abs(ratingDiff) > 0.001) return ratingDiff;
      return b.goals + b.assists - (a.goals + a.assists);
    })
    .slice(0, 3)
    .map((player) => {
      const stats: string[] = [];
      if (player.goals > 0) stats.push(`${player.goals}G`);
      if (player.assists > 0) stats.push(`${player.assists}A`);
      if (stats.length === 0 && player.minutes > 0) {
        stats.push(`${player.minutes}'`);
      }
      return {
        player,
        ratingLabel: (player.rating ?? 0).toFixed(2),
        outputLabel: stats.join(' · ') || player.position,
      };
    });

  return {
    nextMatch,
    recentForm,
    alerts: alerts.slice(0, 4),
    topPerformers,
  };
}

export interface TodayAdminTile {
  id: 'finances' | 'staff' | 'journey' | 'analyst';
  label: string;
  headline: string;
  sublabel: string;
  tone: 'emerald' | 'sky' | 'amber' | 'rose' | 'neutral';
  tab: ActiveTab;
  hubPanel?: HubPanel;
  badge?: string;
}

export interface TodayAdminTilesInput {
  hasSave: boolean;
  hydrated: HydratedSaveState | null;
  staff: StaffRecord[];
  matches: MatchLogEntry[];
  balance: string;
  saveDate?: string;
  latestJourneyReport?: DeepJourneyReport | null;
  hasUnreadJourneyDiff?: boolean;
}

/**
 * Builds the 4 live secondary-screen tiles for the Hub mobile home (R135/R246):
 * Finances, Staff, Season Journey, and Analyst. Primary top-bar tabs (Tactics)
 * never duplicate here. Never invents data.
 */
export function buildTodayAdminTiles({
  hasSave,
  hydrated,
  staff,
  matches,
  balance,
  latestJourneyReport = null,
  hasUnreadJourneyDiff = false,
}: TodayAdminTilesInput): TodayAdminTile[] {
  if (!hasSave) {
    return [
      {
        id: 'finances',
        label: CANONICAL_LABELS.finances,
        headline: '--',
        sublabel: 'Awaiting save',
        tone: 'neutral',
        tab: 'sync',
        hubPanel: 'finances',
      },
      {
        id: 'staff',
        label: CANONICAL_LABELS.staff,
        headline: '--',
        sublabel: 'Awaiting save',
        tone: 'neutral',
        tab: 'staff',
      },
      {
        id: 'journey',
        label: CANONICAL_LABELS.journey,
        headline: '--',
        sublabel: 'Awaiting save',
        tone: 'neutral',
        tab: 'sync',
        hubPanel: 'journey',
      },
      {
        id: 'analyst',
        label: CANONICAL_LABELS.analyst,
        headline: '--',
        sublabel: 'Awaiting save',
        tone: 'neutral',
        tab: 'sync',
        hubPanel: 'analyst',
      },
    ];
  }

  // 1. Finances tile
  const runway = hydrated?.financialRunway ?? null;
  const finSub =
    runway &&
    Number.isFinite(runway.runwayMonths) &&
    runway.runwayMonths > 0 &&
    runway.runwayMonths < 99
      ? `${runway.runwayMonths.toFixed(1)} mo runway`
      : runway?.status === 'Healthy'
        ? 'Healthy runway'
        : 'Cash & payroll';
  const finTone: TodayAdminTile['tone'] =
    runway?.status === 'Critical' ? 'rose' : runway?.status === 'Warning' ? 'amber' : 'emerald';

  // 2. Staff tile
  const missingRoles = countMissingNonBoardStaffRoles(staff);
  const staffSub =
    missingRoles > 0
      ? `${missingRoles} gap${missingRoles === 1 ? '' : 's'} to hire`
      : 'Full core team';
  const staffTone: TodayAdminTile['tone'] = missingRoles > 0 ? 'amber' : 'sky';

  // 3. Season Journey tile (highlights save-to-save diff when available; otherwise competitive W-D-L / PPG)
  const compMatches = matches.filter((m) => classifyMatchEntryBucket(m) !== 'friendly');
  const compW = compMatches.filter((m) => m.result === 'W').length;
  const compD = compMatches.filter((m) => m.result === 'D').length;
  const compL = compMatches.filter((m) => m.result === 'L').length;
  const compPpg =
    compMatches.length > 0 ? ((compW * 3 + compD) / compMatches.length).toFixed(2) : null;
  const hasJourneyDiff = Boolean(latestJourneyReport);
  const diffDateSpan = latestJourneyReport
    ? `${latestJourneyReport.fromDate} → ${latestJourneyReport.toDate}`
    : null;
  const journeyHeadline =
    hasJourneyDiff && hasUnreadJourneyDiff
      ? 'New Save Diff'
      : compMatches.length > 0
        ? `${compW}W-${compD}D-${compL}L`
        : hasJourneyDiff
          ? 'Save Diff Ready'
          : 'Season Recap';
  const journeySub =
    hasJourneyDiff && diffDateSpan
      ? hasUnreadJourneyDiff
        ? diffDateSpan
        : `Diff · ${diffDateSpan}`
      : compPpg
        ? `${compPpg} PPG · Awards`
        : 'Recap & history';
  const journeyBadge = hasJourneyDiff && hasUnreadJourneyDiff ? 'New' : undefined;

  // 4. AI Analyst tile (secondary screen; Tactics lives in primary 5-tab bar)
  const analystHeadline = 'AI Analyst';
  const analystSub = hydrated?.tacticHeadlineLabel
    ? `${hydrated.tacticHeadlineLabel} · Ask AI`
    : 'Tactics, squad & match AI';

  return [
    {
      id: 'finances',
      label: CANONICAL_LABELS.finances,
      headline: balance && balance !== '--' ? balance : '--',
      sublabel: finSub,
      tone: finTone,
      tab: 'sync',
      hubPanel: 'finances',
    },
    {
      id: 'staff',
      label: CANONICAL_LABELS.staff,
      headline: `${staff.length} staff`,
      sublabel: staffSub,
      tone: staffTone,
      tab: 'staff',
    },
    {
      id: 'journey',
      label: CANONICAL_LABELS.journey,
      headline: journeyHeadline,
      sublabel: journeySub,
      tone: 'emerald',
      tab: 'sync',
      hubPanel: 'journey',
      ...(journeyBadge ? { badge: journeyBadge } : {}),
    },
    {
      id: 'analyst',
      label: CANONICAL_LABELS.analyst,
      headline: analystHeadline,
      sublabel: analystSub,
      tone: 'emerald',
      tab: 'sync',
      hubPanel: 'analyst',
    },
  ];
}
