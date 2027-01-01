/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure selector for the live Mobile Club Home dashboard (R93).
 * Replaces the duplicate 8-tile launcher with actionable club intelligence
 * pulled strictly from the decoded .fm save (zero fake data).
 */

import type { DeepJourneyReport } from '../services/saveCache';
import type { ObservedMentoringGroupSnapshot } from '../services/mentoringPlan';
import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27';
import type { ActiveTab } from '../hooks/useAppNavigation';
import type { HubPanel, NavigationDescriptor } from './navigationUrl';
import type { HydratedSaveState } from './fmSaveHydrator';
import type { LoanWatchSummary } from './loanWatch';
import type { MentoringOptimizationPlan } from './mentoringOptimizer';
import type { DismissedTargetRecheckReport } from './progressionDiff';
import {
  buildManagerActionRadar,
  type ManagerActionRadarResult,
  type ManagerActionRadarTier,
} from './managerActionRadar';
import { buildNextMatchBriefing, type NextMatchBriefing } from './nextMatchBriefing';
import { classifyMatchEntryBucket } from './matchScopeHelpers';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatDisplayDate,
  formatPlayedMinutes,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from './formatting';
import { countMissingNonBoardStaffRoles } from './staffStandardRoles';
import { CANONICAL_LABELS } from './sectionLabels';
import { isLoanedOutSquadPlayer } from './loanSemantics';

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
  tier: ManagerActionRadarTier;
  title: string;
  detail: string;
  tone: 'rose' | 'amber' | 'sky' | 'emerald';
  target: NavigationDescriptor;
  tab: ActiveTab;
  hubPanel?: HubPanel;
  ctaLabel: string;
  analystPrompt: string;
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
  radar: ManagerActionRadarResult;
  topPerformers: HomeTopPerformer[];
}

export interface MobileClubHomeSummaryInput {
  hydrated: HydratedSaveState | null;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  staff: StaffRecord[];
  saveDate: string;
  latestJourneyReport?: DeepJourneyReport | null;
  currencySymbol?: CurrencySymbol;
  loanWatch?: LoanWatchSummary | null;
  mentoringPlan?: MentoringOptimizationPlan | null;
  previousObservedMentoringGroups?: readonly ObservedMentoringGroupSnapshot[] | null;
  dismissedTargetRecheck?: DismissedTargetRecheckReport | null;
  dismissedAlertIds?: ReadonlySet<string> | null;
}

/** Builds live matchday, action-radar, and form intelligence for Mobile Club Home. */
export function buildMobileClubHomeSummary({
  hydrated,
  players,
  matches,
  staff,
  saveDate,
  latestJourneyReport = null,
  currencySymbol: explicitCurrencySymbol,
  loanWatch = null,
  mentoringPlan = null,
  previousObservedMentoringGroups = null,
  dismissedTargetRecheck = null,
  dismissedAlertIds = null,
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

  // Shared Manager Action Radar (R801) — single source of truth with Desktop Hub
  const radar = buildManagerActionRadar({
    hydrated,
    players,
    staff,
    saveDate,
    latestJourneyReport,
    currencySymbol,
    loanWatch,
    mentoringPlan,
    previousObservedMentoringGroups,
    dismissedTargetRecheck,
    dismissedAlertIds,
  });

  const alerts: HomeAttentionAlert[] = radar.alerts.map((alert) => ({
    id: alert.id,
    tier: alert.tier,
    title: alert.title,
    detail: alert.detail,
    tone: alert.tone,
    target: alert.target,
    tab: alert.tab,
    ...(alert.hubPanel ? { hubPanel: alert.hubPanel } : {}),
    ctaLabel: alert.ctaLabel,
    analystPrompt: alert.analystPrompt,
  }));

  // Top 3 performers by real season average rating (with minutes played)
  const topPerformers: HomeTopPerformer[] = players
    .filter(
      (p) =>
        p.onTrial !== true &&
        !isLoanedOutSquadPlayer(p) &&
        typeof p.rating === 'number' &&
        Number.isFinite(p.rating) &&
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
        stats.push(formatPlayedMinutes(player.minutes));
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
    alerts,
    radar,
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
    ? `${formatDisplayDate(latestJourneyReport.fromDate)} → ${formatDisplayDate(latestJourneyReport.toDate)}`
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
