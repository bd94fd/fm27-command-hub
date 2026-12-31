/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared pure selector and per-save dismissal store for the cross-platform
 * Since-Last-Save Manager Action Radar (R801).
 *
 * Consumed by both desktop Hub (`ManagerActionRadarCard` in `AutoSyncWorkspace`)
 * and `MobileClubHome` (`buildMobileClubHomeSummary`) so both surfaces always
 * agree on urgency tiers (`Act Now`, `Soon`, `FYI`), counts, wording, and
 * one-click URL-mapped `NavigationDescriptor` destinations.
 */

import type { ActiveTab } from '../hooks/useAppNavigation';
import { publishCrossTabUpdate } from '../services/crossTabSync';
import type { DeepJourneyReport } from '../services/saveCache';
import type { PlayerRecord, StaffRecord } from '../types/fm27';
import type { ClubPromiseRecord, PlayerPromiseAudit } from '../types/fmSave';
import { isAgeAtLeast } from './ageValidity';
import {
  isMemoryStorage,
  resolveBrowserStorage,
  writeJsonStorage,
  type ReadonlyStorage,
  type WritableStorage,
} from './browserStorage';
import {
  countExpiringPlayerContracts,
  resolvePlayerContractMonthsLeft,
  resolveTargetContractExpiryMonths,
} from './contractExpiryHelper';
import { parseFmDate } from './fmDate';
import { emitStorageQuotaWarning } from './feedbackBus';
import type { HydratedSaveState } from './fmSaveHydrator';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatDisplayDate,
  formatPlayedMinutes,
  formatSignedWeeklyWageDelta,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from './formatting';
import type { LoanWatchSummary } from './loanWatch';
import { hasLoanContractExpiryRisk } from './loanSemantics';
import {
  FM27_RADAR_DISMISSALS_KEY,
  MAX_RADAR_DISMISSAL_CLUBS,
  MAX_RADAR_DISMISSAL_IDS,
  normalizeRadarDismissalsStore,
  notifyRadarDismissalsUpdated,
  parseRadarDismissalsStore,
  type ClubRadarDismissalEntry,
  type StoredRadarDismissals,
} from './managerActionRadarDismissalsSchema';
import type { MentoringOptimizationPlan } from './mentoringOptimizer';
import { formatWeeklyAmount } from './moneyFormat';
import type { HubPanel, NavigationDescriptor } from './navigationUrl';
import type { DismissedTargetRecheckReport } from './progressionDiff';
import type { ShortlistAgentQuoteMap } from './shortlistAgentQuotesSchema';
import { isLoanedOutSquadPlayer } from './squadPoolSummary';
import { countMissingNonBoardStaffRoles } from './staffStandardRoles';
import { isRecord } from './storeSchemaGuards';
import { readValidTransferValue } from './valuationGuards';

export interface ObservedMentoringGroupLike {
  groupNumber: number;
  label: string;
  members: string[];
}

export type ManagerActionRadarTier = 'act_now' | 'soon' | 'fyi';
export type ManagerActionRadarDomain =
  'promises' | 'mentoring' | 'loans' | 'contracts' | 'finances' | 'shortlist' | 'squad_staff';
export type ManagerActionRadarTone = 'rose' | 'amber' | 'sky';
export type FinancesFocusSection = 'promises_playing_time' | 'promises_club';
export type DecisionsFocusSection = 'decisions_loans' | 'decisions_expiring';
export type ManagerActionRadarFocusSection = FinancesFocusSection | DecisionsFocusSection;

export interface SectionFocusRequest<S extends string = ManagerActionRadarFocusSection> {
  section: S;
  requestId: number;
}

export type SectionFocusNavigateHandler = (
  target: NavigationDescriptor,
  focusSection?: ManagerActionRadarFocusSection,
) => void;

export interface ManagerActionRadarAlert {
  id: string;
  tier: ManagerActionRadarTier;
  domain: ManagerActionRadarDomain;
  title: string;
  detail: string;
  tone: ManagerActionRadarTone;
  target: NavigationDescriptor;
  tab: ActiveTab;
  hubPanel?: HubPanel;
  focusSection?: ManagerActionRadarFocusSection;
  ctaLabel: string;
  analystPrompt: string;
}

export interface ManagerActionRadarCounts {
  all: number;
  actNow: number;
  soon: number;
  fyi: number;
}

export type ManagerActionRadarCoverageMode = 'full' | 'fast_sync' | 'squad_view' | 'empty';

export interface ManagerActionRadarCoverage {
  mode: ManagerActionRadarCoverageMode;
  isComplete: boolean;
  skippedDomains: ManagerActionRadarDomain[];
  unverifiedPlayingTimePromiseCount: number;
}

export interface ManagerActionRadarResult {
  alerts: ManagerActionRadarAlert[];
  counts: ManagerActionRadarCounts;
  urgentCount: number;
  previousSaveDate: string | null;
  sinceLabel: string | null;
  isPartialSync: boolean;
  dismissedCount: number;
  coverage: ManagerActionRadarCoverage;
}

export interface ManagerActionRadarInput {
  hydrated: HydratedSaveState | null;
  players: PlayerRecord[];
  staff: StaffRecord[];
  saveDate: string;
  latestJourneyReport?: DeepJourneyReport | null;
  currencySymbol?: CurrencySymbol;
  loanWatch?: LoanWatchSummary | null;
  mentoringPlan?: MentoringOptimizationPlan | null;
  previousObservedMentoringGroups?: readonly ObservedMentoringGroupLike[] | null;
  dismissedTargetRecheck?: DismissedTargetRecheckReport | null;
  shortlistAgentQuotes?: ShortlistAgentQuoteMap | null;
  dismissedAlertIds?: ReadonlySet<string> | null;
}

export const RADAR_TIER_LABELS: Readonly<Record<ManagerActionRadarTier, string>> = {
  act_now: 'Act Now',
  soon: 'Soon',
  fyi: 'FYI',
};

const TIER_ORDER: Readonly<Record<ManagerActionRadarTier, number>> = {
  act_now: 0,
  soon: 1,
  fyi: 2,
};

const DOMAIN_ORDER: Readonly<Record<ManagerActionRadarDomain, number>> = {
  promises: 0,
  mentoring: 1,
  loans: 2,
  squad_staff: 3,
  finances: 4,
  contracts: 5,
  shortlist: 6,
};

const TIER_TO_TONE: Readonly<Record<ManagerActionRadarTier, ManagerActionRadarTone>> = {
  act_now: 'rose',
  soon: 'amber',
  fyi: 'sky',
};

const MS_PER_DAY = 86_400_000;
const MENTORING_PLAN_STORAGE_KEY = 'fm27_mentoring_plan_v1';
const RISK_MENTORING_PERSONALITIES = new Set([
  'casual',
  'slack',
  'temperamental',
  'unambitious',
  'fickle',
  'mercenary',
  'spineless',
  'unsporting',
  'low determination',
  'low self-belief',
  'easily discouraged',
]);

const moreSuffix = (count: number): string => (count > 1 ? ` (+${count - 1} more)` : '');
const normName = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, ' ');

function makeAlert(
  id: string,
  tier: ManagerActionRadarTier,
  domain: ManagerActionRadarDomain,
  title: string,
  detail: string,
  target: NavigationDescriptor,
  ctaLabel: string,
  analystPrompt: string,
  toneOverride?: ManagerActionRadarTone,
  focusSection?: ManagerActionRadarFocusSection,
): ManagerActionRadarAlert {
  const tab: ActiveTab = target.tab === 'setpieces' ? 'tactics' : target.tab;
  const hubPanel: HubPanel | undefined = target.tab === 'sync' ? target.panel : undefined;
  return {
    id,
    tier,
    domain,
    title,
    detail,
    tone: toneOverride ?? TIER_TO_TONE[tier],
    target,
    tab,
    ...(hubPanel ? { hubPanel } : {}),
    ...(focusSection ? { focusSection } : {}),
    ctaLabel,
    analystPrompt,
  };
}

function daysUntil(dateRaw: string | null | undefined, refDate: Date | null): number | null {
  if (!dateRaw || !refDate) return null;
  const parsed = parseFmDate(dateRaw, { allowBareYear: false });
  return parsed ? Math.round((parsed.getTime() - refDate.getTime()) / MS_PER_DAY) : null;
}

function evaluatePromiseAlerts(
  clubPromises: readonly ClubPromiseRecord[],
  playerAudits: readonly PlayerPromiseAudit[],
  refDate: Date | null,
): ManagerActionRadarAlert[] {
  const out: ManagerActionRadarAlert[] = [];
  const breached = playerAudits.filter((a) => a.status === 'breached');
  const flaggedAudits = [...breached, ...playerAudits.filter((a) => a.status === 'at_risk')];
  if (flaggedAudits.length > 0) {
    const lead = flaggedAudits[0]!;
    const detail = `${lead.playerName} (${lead.promisedPlayingTime}, ${Math.round(lead.actualMinutesSharePct)}% mins vs ${Math.round(lead.expectedMinMinutesSharePct)}% target)${moreSuffix(flaggedAudits.length)}`;
    out.push(
      makeAlert(
        'promises-playing-time',
        breached.length > 0 ? 'act_now' : 'soon',
        'promises',
        breached.length > 0 ? 'Playing-Time Promise Breached' : 'Playing-Time Promise at Risk',
        detail,
        { tab: 'sync', panel: 'finances' },
        'Open Promises',
        `Audit playing-time promises (${detail}) and suggest rotation adjustments.`,
        undefined,
        'promises_playing_time',
      ),
    );
  }

  const urgentClub: ClubPromiseRecord[] = [];
  const soonClub: ClubPromiseRecord[] = [];
  for (const p of clubPromises) {
    if (p.status === 'met' || p.source === 'contract_playing_time') continue;
    const d = daysUntil(p.dueDate, refDate);
    if (p.status === 'breached' || (d !== null && d <= 14)) urgentClub.push(p);
    else if (p.status === 'at_risk' || (d !== null && d <= 60)) soonClub.push(p);
  }
  const flaggedClub = [...urgentClub, ...soonClub];
  if (flaggedClub.length > 0) {
    const lead = flaggedClub[0]!;
    const subject = lead.targetName ? `${lead.targetName} — ${lead.subject}` : lead.subject;
    const detail = `${subject}${lead.dueDate ? ` · due ${formatDisplayDate(lead.dueDate)}` : ''}${moreSuffix(flaggedClub.length)}`;
    out.push(
      makeAlert(
        'promises-club',
        urgentClub.length > 0 ? 'act_now' : 'soon',
        'promises',
        urgentClub.length > 0 ? 'Club Promise Urgent' : 'Club Promise at Risk',
        detail,
        { tab: 'sync', panel: 'finances' },
        'Open Promises',
        `Review active club promises (${detail}) and what I must do before their deadlines.`,
        undefined,
        'promises_club',
      ),
    );
  }
  return out;
}

function evaluateMentoringAlerts(
  hydrated: HydratedSaveState | null,
  players: PlayerRecord[],
  saveDate: string,
  mentoringPlan: MentoringOptimizationPlan | null | undefined,
  previousObserved: readonly ObservedMentoringGroupLike[] | null | undefined,
): ManagerActionRadarAlert[] {
  const out: ManagerActionRadarAlert[] = [];
  const target: NavigationDescriptor = { tab: 'squad', panel: 'training' };
  const currentGroups = hydrated?.decodedPayload?.mentoring ?? [];

  if (previousObserved && previousObserved.length > 0) {
    const currentSet = new Set<string>();
    for (const g of currentGroups) {
      for (const m of g.members || []) currentSet.add(normName(m));
    }
    const lost: string[] = [];
    const broken: string[] = [];
    for (const prev of previousObserved) {
      const members = prev.members ?? [];
      if (members.length === 0) continue;
      const label = prev.label || `Group ${prev.groupNumber}`;
      const missing = members.filter((m) => !currentSet.has(normName(m)));
      if (missing.length === members.length) lost.push(label);
      else if (missing.length > 0) broken.push(`${label} lost ${missing[0]}`);
    }
    if (lost.length > 0 || broken.length > 0) {
      const detail =
        lost.length > 0
          ? `${lost[0]} disappeared since last save${moreSuffix(lost.length)}`
          : `${broken[0]}${moreSuffix(broken.length)}`;
      out.push(
        makeAlert(
          'mentoring-broken',
          'act_now',
          'mentoring',
          'Mentoring Group Broken',
          detail,
          target,
          'Open Training',
          `Our mentoring setup changed (${detail}). Suggest a clean replacement group.`,
        ),
      );
    }
  }

  if (mentoringPlan) {
    const bad = mentoringPlan.existingGroupAudits.find(
      (a) =>
        a.status === 'bad_influence' || a.status === 'weak_mentor' || a.status === 'undersized',
    );
    const slip = mentoringPlan.existingGroupAudits.find(
      (a) => a.status === 'det_slip_risk' || a.status === 'needs_mentee',
    );
    const dropped = mentoringPlan.lifecycleAlerts.find((a) => a.kind === 'dropped_from_group');
    const succ = mentoringPlan.lifecycleAlerts.find((a) => a.kind === 'mentor_succession');
    if (bad) {
      out.push(
        makeAlert(
          'mentoring-group-risk',
          bad.status === 'bad_influence' ? 'act_now' : 'soon',
          'mentoring',
          bad.status === 'bad_influence'
            ? 'Mentoring Bad-Influence Risk'
            : `Mentoring Group Issue · ${bad.label}`,
          bad.note,
          target,
          'Open Training',
          `Fix mentoring issue in ${bad.label}: ${bad.note}`,
        ),
      );
    } else if (dropped && !out.some((a) => a.id === 'mentoring-broken')) {
      const detail = `${dropped.name} dropped from ${dropped.previousGroupLabel || 'active group'}`;
      out.push(
        makeAlert(
          'mentoring-broken',
          'act_now',
          'mentoring',
          'Mentoring Group Broken',
          detail,
          target,
          'Open Training',
          `${detail}. Recommend how to rebalance the group.`,
        ),
      );
    } else if (slip) {
      out.push(
        makeAlert(
          'mentoring-group-risk',
          'soon',
          'mentoring',
          `Mentoring Audit · ${slip.label}`,
          slip.note,
          target,
          'Open Training',
          `Review mentoring group ${slip.label}: ${slip.note}`,
        ),
      );
    } else if (succ) {
      out.push(
        makeAlert(
          'mentoring-succession',
          'soon',
          'mentoring',
          'Mentor Succession Needed',
          `${succ.name} — ${succ.summary}`,
          target,
          'Open Training',
          `Plan mentor succession for ${succ.name} (${succ.summary}).`,
        ),
      );
    }
    return out;
  }

  if (currentGroups.length === 0 || players.length === 0) return out;
  const byName = new Map(players.map((p) => [normName(p.name), p]));
  let badHit: { name: string; label: string; pers: string } | null = null;
  const expiringMentors: string[] = [];

  for (const g of currentGroups) {
    const label = g.label || `Group ${g.groupNumber}`;
    for (const m of g.members || []) {
      const p = byName.get(normName(m));
      if (!p || !isAgeAtLeast(p.age, 24)) continue;
      const pers = (p.personality || '').trim().toLowerCase();
      const det = p.attributes?.determination;
      if (
        !badHit &&
        (RISK_MENTORING_PERSONALITIES.has(pers) || (typeof det === 'number' && det > 0 && det <= 7))
      ) {
        badHit = { name: p.name, label, pers: p.personality || 'Low Determination' };
      }
      const mLeft = resolvePlayerContractMonthsLeft(p, saveDate);
      if ((mLeft !== null && mLeft <= 6) || isAgeAtLeast(p.age, 33)) {
        expiringMentors.push(p.name);
      }
    }
  }

  const undersized = currentGroups.find((g) => (g.members?.length ?? 0) < 3);
  if (badHit) {
    out.push(
      makeAlert(
        'mentoring-group-risk',
        'act_now',
        'mentoring',
        'Mentoring Bad-Influence Risk',
        `Remove ${badHit.name} (${badHit.pers}) from ${badHit.label}.`,
        target,
        'Open Training',
        `Fix mentoring bad-influence risk: ${badHit.name} (${badHit.pers}) is in ${badHit.label}.`,
      ),
    );
  } else if (undersized) {
    const label = undersized.label || `Group ${undersized.groupNumber}`;
    out.push(
      makeAlert(
        'mentoring-group-risk',
        'soon',
        'mentoring',
        `Mentoring Group Issue · ${label}`,
        `${label} has only ${undersized.members.length} player${undersized.members.length === 1 ? '' : 's'} (FM27 requires at least 3).`,
        target,
        'Open Training',
        `Mentoring group ${label} is undersized (${undersized.members.length} members). Recommend who to add.`,
      ),
    );
  } else if (expiringMentors.length > 0) {
    const unique = [...new Set(expiringMentors)];
    out.push(
      makeAlert(
        'mentoring-succession',
        'soon',
        'mentoring',
        'Mentor Succession Watch',
        `${unique[0]}${moreSuffix(unique.length)} aging or ≤ 6m contract`,
        target,
        'Open Training',
        `Plan mentor succession for ${unique.join(', ')}.`,
      ),
    );
  }
  return out;
}

function evaluateLoanAlerts(
  hydrated: HydratedSaveState | null,
  saveDate: string,
  isPartialSync: boolean,
  loanWatch: LoanWatchSummary | null | undefined,
): ManagerActionRadarAlert[] {
  const out: ManagerActionRadarAlert[] = [];
  const target: NavigationDescriptor = { tab: 'recruitment', panel: 'decisions' };

  let underusedLead: {
    name: string;
    club?: string | null;
    mins: number;
    urgent: boolean;
    kind: 'out' | 'in';
  } | null = null;
  let underusedCount = 0;
  let contractLead: string | null = null;
  let contractCount = 0;

  if (loanWatch) {
    const outUnder = loanWatch.loansOut.filter(
      (i) => !i.statsPending && i.verdict === 'Underused — Recall?',
    );
    const inUnder = loanWatch.loansIn.filter(
      (i) => !i.statsPending && i.verdict === 'Underused — Cut?',
    );
    if (outUnder.length > 0) {
      const l = outUnder[0]!;
      underusedLead = {
        name: l.name,
        club: l.otherClub,
        mins: l.minutes,
        urgent: l.urgent,
        kind: 'out',
      };
      underusedCount = outUnder.length;
    } else if (inUnder.length > 0) {
      const l = inUnder[0]!;
      underusedLead = { name: l.name, club: null, mins: l.minutes, urgent: l.urgent, kind: 'in' };
      underusedCount = inUnder.length;
    }
    const risks = [...loanWatch.loansOut, ...loanWatch.loansIn].filter(
      (i) => i.contractExpiresWithLoan,
    );
    if (risks.length > 0) {
      contractLead = risks[0]!.name;
      contractCount = risks.length;
    }
  } else {
    const loansOut = hydrated?.loansOut ?? [];
    const parsed = parseFmDate(saveDate, { allowBareYear: false });
    const settled = parsed !== null && (parsed.getUTCMonth() + 1 - 7 + 12) % 12 >= 2;
    for (const lo of loansOut) {
      const mins = typeof lo.minutes === 'number' && Number.isFinite(lo.minutes) ? lo.minutes : 0;
      const hasRating =
        typeof lo.rating === 'number' && Number.isFinite(lo.rating) && lo.rating > 0;
      if (!(isPartialSync && mins === 0 && !hasRating) && settled && mins < 90) {
        if (!underusedLead) {
          underusedLead = { name: lo.name, club: lo.loanClub, mins, urgent: true, kind: 'out' };
        }
        underusedCount += 1;
      }
      if (hasLoanContractExpiryRisk(lo.parentContractMonthsLeft, lo.loanMonthsLeft)) {
        if (!contractLead) contractLead = lo.name;
        contractCount += 1;
      }
    }
  }

  if (underusedLead) {
    const isOut = underusedLead.kind === 'out';
    const clubPart = isOut && underusedLead.club ? ` at ${underusedLead.club}` : '';
    const detail = `${underusedLead.name}${clubPart} (${formatPlayedMinutes(underusedLead.mins)} · ${isOut ? 'Recall?' : 'Cut?'})${moreSuffix(underusedCount)}`;
    out.push(
      makeAlert(
        'loans-underused',
        underusedLead.urgent ? 'act_now' : 'soon',
        'loans',
        isOut ? 'Barely-Playing Loanee' : 'Underused Loan-In',
        detail,
        target,
        'Open Loans',
        `Review underused loanee ${underusedLead.name}${clubPart} (${formatPlayedMinutes(underusedLead.mins)}) and advise next step.`,
        undefined,
        'decisions_loans',
      ),
    );
  }
  if (contractLead) {
    out.push(
      makeAlert(
        'loans-contract-risk',
        'soon',
        'loans',
        'Loan Contract Expiry Risk',
        `${contractLead} contract expires with loan${moreSuffix(contractCount)}`,
        target,
        'Open Loans',
        `${contractLead}'s contract expires alongside their loan. Should we renew or move on?`,
        undefined,
        'decisions_loans',
      ),
    );
  }
  return out;
}

function evaluateFinanceAlerts(
  hydrated: HydratedSaveState | null,
  latestJourneyReport: DeepJourneyReport | null | undefined,
  currencySymbol: CurrencySymbol,
): ManagerActionRadarAlert[] {
  const out: ManagerActionRadarAlert[] = [];
  const target: NavigationDescriptor = { tab: 'sync', panel: 'finances' };
  const finances = hydrated?.decodedPayload?.finances;
  const runway = hydrated?.financialRunway ?? null;
  const payroll = finances?.wagePayrollWeekly ?? null;
  const budget = finances?.wageBudgetWeekly ?? null;

  if (typeof payroll === 'number' && typeof budget === 'number' && budget > 0 && payroll > budget) {
    const overStr = formatWeeklyAmount(payroll - budget, currencySymbol);
    const runwaySuffix =
      runway?.status === 'Critical' && runway.runwayMonths < 999
        ? ` · ${runway.runwayMonths}m cash runway`
        : '';
    out.push(
      makeAlert(
        'wage-cap',
        'act_now',
        'finances',
        'Over Wage Budget',
        `${overStr} above cap${runwaySuffix}`,
        target,
        'Open Finances',
        `We are ${overStr} above our weekly wage cap. Identify the cleanest wage-bill cuts.`,
        'amber',
      ),
    );
  } else if (runway && (runway.status === 'Critical' || runway.status === 'Warning')) {
    const detail =
      runway.runwayMonths < 999
        ? `${runway.runwayMonths} months at current burn`
        : 'Monitor monthly cash flow';
    out.push(
      makeAlert(
        'runway',
        runway.status === 'Critical' ? 'act_now' : 'soon',
        'finances',
        `Cash Runway · ${runway.status}`,
        detail,
        target,
        'Open Finances',
        `Our cash runway is ${runway.status} (${detail}). Recommend ways to stabilise finances.`,
      ),
    );
  }

  const kpi = latestJourneyReport?.baseDiff?.kpiDeltas;
  const wageShift =
    kpi?.clubWagePayrollDeltaPw ??
    (typeof kpi?.totalWageDeltaPw === 'number' ? kpi.totalWageDeltaPw : null);
  if (
    typeof wageShift === 'number' &&
    Number.isFinite(wageShift) &&
    Math.abs(wageShift) >= 250 &&
    latestJourneyReport?.fromDate
  ) {
    const rose = wageShift > 0;
    const signed = formatSignedWeeklyWageDelta(wageShift, currencySymbol);
    const formattedFromDate = formatDisplayDate(latestJourneyReport.fromDate);
    out.push(
      makeAlert(
        'wage-cap-shift',
        rose ? 'soon' : 'fyi',
        'finances',
        rose ? 'Wage Bill Rose Since Last Save' : 'Wage Bill Dropped Since Last Save',
        `${signed} since ${formattedFromDate}`,
        target,
        'Open Finances',
        `Our weekly wage bill shifted by ${signed} since ${formattedFromDate}. Summarise what drove it.`,
      ),
    );
  }
  return out;
}

function evaluateContractAlerts(
  hydrated: HydratedSaveState | null,
  players: PlayerRecord[],
  saveDate: string,
): ManagerActionRadarAlert[] {
  const out: ManagerActionRadarAlert[] = [];
  const target: NavigationDescriptor = { tab: 'recruitment', panel: 'decisions' };

  const exp12 = countExpiringPlayerContracts(players, saveDate, 12);
  if (exp12.allClubCount > 0) {
    const exp6 = countExpiringPlayerContracts(players, saveDate, 6);
    const scopeParts = [
      exp12.seniorCount > 0 ? `${exp12.seniorCount} first-team` : '',
      exp12.youthCount > 0 ? `${exp12.youthCount} U21/res` : '',
    ].filter(Boolean);
    const detail = `${exp12.allClubCount} player${exp12.allClubCount === 1 ? '' : 's'} ≤ 12m${scopeParts.length > 1 ? ` (${scopeParts.join(', ')})` : ''}${exp12.onLoanCount > 0 ? ` · ${exp12.onLoanCount} loaned in` : ''}${exp6.seniorCount > 0 ? ` · ${exp6.seniorCount} ≤ 6m` : ''}`;
    out.push(
      makeAlert(
        'contracts',
        exp6.seniorCount > 0 ? 'act_now' : 'soon',
        'contracts',
        'Expiring Contracts',
        detail,
        target,
        'Open Contracts',
        `Triage our ${exp12.allClubCount} expiring contracts (≤ 12m): renew, sell, or release?`,
        exp6.seniorCount > 0 ? 'rose' : 'amber',
        'decisions_expiring',
      ),
    );
  }

  const renewals = hydrated?.governance?.pendingContractRenewals?.length ?? 0;
  const talks = hydrated?.governance?.agentContractDiscussions?.length ?? 0;
  if (renewals > 0 || talks > 0) {
    const parts = [
      renewals > 0 ? `${renewals} renewal offer${renewals === 1 ? '' : 's'}` : '',
      talks > 0 ? `${talks} agent talk${talks === 1 ? '' : 's'}` : '',
    ].filter(Boolean);
    out.push(
      makeAlert(
        'contract-talks',
        'fyi',
        'contracts',
        'Contract Negotiations',
        parts.join(' · '),
        target,
        'Open Contracts',
        `Review active contract negotiations (${parts.join(', ')}) against our wage structure.`,
        undefined,
        'decisions_expiring',
      ),
    );
  }
  return out;
}

function evaluateDismissedShortlistAlerts(
  recheck: DismissedTargetRecheckReport | null | undefined,
  hydrated: HydratedSaveState | null,
  quotes: ShortlistAgentQuoteMap | null | undefined,
  players: PlayerRecord[],
  saveDate: string,
): ManagerActionRadarAlert[] {
  let leadName: string | null = null;
  let leadReason = '';
  let total = 0;

  if (recheck && recheck.items.length > 0) {
    leadName = recheck.items[0]!.name;
    leadReason = recheck.items[0]!.triggers[0]?.label || 'status changed';
    total = recheck.items.length;
  } else if (quotes) {
    const signedUids = new Set<number>();
    for (const p of players) {
      if (!p.onTrial && typeof p.uid === 'number' && Number.isFinite(p.uid) && p.uid > 0) {
        signedUids.add(Math.round(p.uid));
      }
    }
    const currentDate = parseFmDate(saveDate, { allowBareYear: false });
    const currentDateKey = normalizeSaveDateKey(saveDate);
    const targets = hydrated?.decodedPayload?.recruitmentTargets ?? [];
    const byUid = new Map<number, (typeof targets)[number]>();
    for (const t of targets) {
      if (typeof t.uid === 'number' && t.uid > 0) byUid.set(Math.round(t.uid), t);
    }
    for (const q of Object.values(quotes)) {
      if (!q.dismissReason && q.interest !== 'not_interested') continue;
      const uid = Math.round(q.targetUid);
      if (signedUids.has(uid)) continue;
      if (q.dismissedSaveDate) {
        const dismissedDate = parseFmDate(q.dismissedSaveDate, { allowBareYear: false });
        const dismissedKey = normalizeSaveDateKey(q.dismissedSaveDate);
        if (
          (dismissedDate && currentDate && dismissedDate.getTime() >= currentDate.getTime()) ||
          (dismissedKey !== '' && dismissedKey === currentDateKey)
        ) {
          continue;
        }
      }
      const t = byUid.get(uid);
      if (!t) continue;
      const validTransferValue = readValidTransferValue(t, { requirePositive: true });
      let reason = '';
      if (t.isFreeAgent) reason = 'now a free agent';
      else if (
        typeof q.quotedFee === 'number' &&
        Number.isFinite(q.quotedFee) &&
        q.quotedFee > 0 &&
        validTransferValue !== null &&
        validTransferValue <= q.quotedFee * 0.8
      ) {
        reason = `valuation dropped ${Math.round(((q.quotedFee - validTransferValue) / q.quotedFee) * 100)}%`;
      } else {
        const expiryMonths = resolveTargetContractExpiryMonths(t);
        if (expiryMonths !== null && expiryMonths <= 6) {
          reason = 'entered final 6m of contract';
        }
      }
      if (reason) {
        if (!leadName) {
          leadName = t.name;
          leadReason = reason;
        }
        total += 1;
      }
    }
  }

  if (!leadName) return [];
  return [
    makeAlert(
      'shortlist-reopened',
      'fyi',
      'shortlist',
      'Dismissed Target Reopened',
      `${leadName} — ${leadReason}${moreSuffix(total)}`,
      { tab: 'recruitment', panel: 'shortlist' },
      'Open Shortlist',
      `Previously dismissed shortlist target ${leadName} reopened (${leadReason}). Should we revisit them?`,
    ),
  ];
}

function evaluateSquadAndStaffAlerts(
  hydrated: HydratedSaveState | null,
  players: PlayerRecord[],
  staff: StaffRecord[],
  refDate: Date | null,
): ManagerActionRadarAlert[] {
  const out: ManagerActionRadarAlert[] = [];
  const injured = players.filter(
    (p) => p.status === 'Injured' && p.onTrial !== true && !isLoanedOutSquadPlayer(p),
  ).length;
  const suspended = hydrated?.activeSuspensions?.length ?? 0;
  if (injured > 0 || suspended > 0) {
    const parts = [
      injured > 0 ? `${injured} injured` : '',
      suspended > 0 ? `${suspended} suspended` : '',
    ].filter(Boolean);
    out.push(
      makeAlert(
        'availability',
        'act_now',
        'squad_staff',
        'Squad Availability',
        parts.join(' · '),
        { tab: 'squad', panel: 'medical' },
        'Open Medical',
        `We have ${parts.join(' and ')} ahead of the next fixture. Recommend rotation cover.`,
      ),
    );
  }

  if (staff.length > 0) {
    let expiring = 0;
    if (refDate) {
      const refMs = refDate.getTime();
      for (const m of staff) {
        const exp = parseFmDate(m.expires);
        if (!exp) continue;
        const d = Math.round((exp.getTime() - refMs) / MS_PER_DAY);
        if (d >= -30 && d <= 190) expiring += 1;
      }
    }
    const missing = countMissingNonBoardStaffRoles(staff);
    if (expiring > 0 || missing > 0) {
      const parts = [
        expiring > 0 ? `${expiring} expiring ≤ 190d` : '',
        missing > 0 ? `${missing} missing role${missing === 1 ? '' : 's'}` : '',
      ].filter(Boolean);
      out.push(
        makeAlert(
          'staff-plan',
          expiring > 0 ? 'soon' : 'fyi',
          'squad_staff',
          'Backroom Staff',
          parts.join(' · '),
          { tab: 'staff', panel: 'directory' },
          'Open Staff',
          `Audit our backroom staff plan (${parts.join(', ')}) and prioritise renewals or hires.`,
          'sky',
        ),
      );
    }
  }
  return out;
}

export function buildManagerActionRadar(input: ManagerActionRadarInput): ManagerActionRadarResult {
  const {
    hydrated,
    players,
    staff,
    saveDate,
    latestJourneyReport = null,
    currencySymbol: explicitCurrency,
    loanWatch = null,
    mentoringPlan = null,
    previousObservedMentoringGroups = null,
    dismissedTargetRecheck = null,
    shortlistAgentQuotes = null,
    dismissedAlertIds = null,
  } = input;

  const isPartialSync = Boolean(
    hydrated?.fastSync ||
    hydrated?.decodedPayload?.fastSync ||
    hydrated?.decodedPayload?.meta?.fastSync,
  );
  const previousSaveDate = latestJourneyReport?.fromDate?.trim() || null;
  const formattedPreviousSaveDate = previousSaveDate ? formatDisplayDate(previousSaveDate) : null;
  const sinceLabel = formattedPreviousSaveDate
    ? `Compared with ${formattedPreviousSaveDate}`
    : null;

  if (!hydrated && players.length === 0 && staff.length === 0) {
    return {
      alerts: [],
      counts: { all: 0, actNow: 0, soon: 0, fyi: 0 },
      urgentCount: 0,
      previousSaveDate,
      sinceLabel,
      isPartialSync,
      dismissedCount: 0,
      coverage: {
        mode: 'empty',
        isComplete: false,
        skippedDomains: [],
        unverifiedPlayingTimePromiseCount: 0,
      },
    };
  }

  const unverifiedPlayingTimePromiseCount = (
    hydrated?.governance?.playerPromiseAudits ?? []
  ).filter((audit) => audit.status === 'unverified').length;

  const coverage: ManagerActionRadarCoverage = !hydrated
    ? {
        mode: 'squad_view',
        isComplete: false,
        skippedDomains: ['promises', 'mentoring', 'loans', 'finances', 'shortlist'],
        unverifiedPlayingTimePromiseCount: 0,
      }
    : isPartialSync
      ? {
          mode: 'fast_sync',
          isComplete: false,
          skippedDomains: ['promises', 'loans'],
          unverifiedPlayingTimePromiseCount,
        }
      : {
          mode: 'full',
          isComplete: true,
          skippedDomains: [],
          unverifiedPlayingTimePromiseCount,
        };

  const currency =
    explicitCurrency ??
    resolveCurrencySymbol(hydrated?.balanceLabel, hydrated?.wageComplianceLabel) ??
    DEFAULT_CURRENCY_SYMBOL;
  const refDate = parseFmDate(saveDate, { allowBareYear: false });

  const rawAlerts = [
    ...evaluatePromiseAlerts(
      hydrated?.governance?.clubPromises ?? [],
      hydrated?.governance?.playerPromiseAudits ?? [],
      refDate,
    ),
    ...evaluateMentoringAlerts(
      hydrated,
      players,
      saveDate,
      mentoringPlan,
      previousObservedMentoringGroups,
    ),
    ...evaluateLoanAlerts(hydrated, saveDate, isPartialSync, loanWatch),
    ...evaluateSquadAndStaffAlerts(hydrated, players, staff, refDate),
    ...evaluateFinanceAlerts(hydrated, latestJourneyReport, currency),
    ...evaluateContractAlerts(hydrated, players, saveDate),
    ...evaluateDismissedShortlistAlerts(
      dismissedTargetRecheck,
      hydrated,
      shortlistAgentQuotes,
      players,
      saveDate,
    ),
  ].sort(
    (a, b) =>
      TIER_ORDER[a.tier] - TIER_ORDER[b.tier] ||
      DOMAIN_ORDER[a.domain] - DOMAIN_ORDER[b.domain] ||
      a.id.localeCompare(b.id),
  );

  let dismissedCount = 0;
  const alerts = dismissedAlertIds
    ? rawAlerts.filter((a) => {
        if (!dismissedAlertIds.has(a.id)) return true;
        dismissedCount += 1;
        return false;
      })
    : rawAlerts;

  let actNow = 0;
  let soon = 0;
  let fyi = 0;
  for (const a of alerts) {
    if (a.tier === 'act_now') actNow += 1;
    else if (a.tier === 'soon') soon += 1;
    else fyi += 1;
  }

  return {
    alerts,
    counts: { all: alerts.length, actNow, soon, fyi },
    urgentCount: actNow,
    previousSaveDate,
    sinceLabel,
    isPartialSync,
    dismissedCount,
    coverage,
  };
}

// Per-save dismissal persistence keyed by (clubKey, saveDate, alertId)
export {
  FM27_RADAR_DISMISSALS_KEY,
  normalizeRadarDismissalsStore,
  parseRadarDismissalsStore,
  type ClubRadarDismissalEntry,
  type StoredRadarDismissals,
};

export function normalizeRadarClubKey(clubName?: string | null): string {
  const cleaned = (clubName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned ? `club:${cleaned}` : 'club:default';
}

export function readObservedMentoringGroupsForRadar(
  clubKey: string,
  storage?: ReadonlyStorage | null,
): ObservedMentoringGroupLike[] {
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  if (!clubKey || !resolved) return [];
  try {
    const raw = resolved.getItem(MENTORING_PLAN_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !isRecord(parsed.clubs)) return [];
    const club = parsed.clubs[clubKey];
    if (!isRecord(club) || !Array.isArray(club.lastObservedActiveGroups)) return [];
    const out: ObservedMentoringGroupLike[] = [];
    for (let i = 0; i < club.lastObservedActiveGroups.length; i += 1) {
      const g = club.lastObservedActiveGroups[i];
      if (!isRecord(g) || !Array.isArray(g.members)) continue;
      const members = g.members
        .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
        .map((m) => m.trim());
      if (members.length === 0) continue;
      const groupNumber =
        typeof g.groupNumber === 'number' && Number.isInteger(g.groupNumber) && g.groupNumber > 0
          ? g.groupNumber
          : i + 1;
      const label =
        typeof g.label === 'string' && g.label.trim().length > 0
          ? g.label.trim()
          : `Group ${groupNumber}`;
      out.push({ groupNumber, label, members });
    }
    return out;
  } catch {
    return [];
  }
}

const UNDATED_RADAR_SAVE_KEY = '__undated__';

function normalizeSaveDateKey(saveDate?: string | null): string {
  const trimmed = (saveDate || '').trim();
  if (!trimmed || trimmed === '--') return '';
  const parsed = parseFmDate(trimmed, { allowBareYear: false });
  return parsed ? parsed.toISOString().slice(0, 10) : trimmed.toLowerCase();
}

function resolveRadarDismissalDateKey(saveDate?: string | null): string {
  return normalizeSaveDateKey(saveDate) || UNDATED_RADAR_SAVE_KEY;
}

export function readDismissedRadarAlertIds(
  clubKey: string,
  saveDate: string,
  storage?: ReadonlyStorage | null,
): Set<string> {
  const dateKey = resolveRadarDismissalDateKey(saveDate);
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  if (!clubKey || !resolved) return new Set();
  try {
    const entry = parseRadarDismissalsStore(resolved.getItem(FM27_RADAR_DISMISSALS_KEY)).clubs[
      clubKey
    ];
    return entry && entry.saveDate === dateKey ? new Set(entry.alertIds) : new Set();
  } catch {
    return new Set();
  }
}

function warnRadarDismissalsFailure(storage: WritableStorage, quotaExceeded: boolean): void {
  if (!isMemoryStorage(storage)) {
    emitStorageQuotaWarning({
      storeKey: FM27_RADAR_DISMISSALS_KEY,
      featureLabel: 'Action Radar dismissals',
      quotaExceeded,
    });
  }
}

function mutateRadarDismissalsStore(
  storage: WritableStorage,
  mutate: (clubs: Record<string, ClubRadarDismissalEntry>) => boolean,
): void {
  let store: StoredRadarDismissals;
  try {
    store = parseRadarDismissalsStore(storage.getItem(FM27_RADAR_DISMISSALS_KEY));
  } catch {
    warnRadarDismissalsFailure(storage, false);
    return;
  }
  const nextClubs = { ...store.clubs };
  if (!mutate(nextClubs)) return;
  const writeResult = writeJsonStorage(
    FM27_RADAR_DISMISSALS_KEY,
    { v: 1, clubs: nextClubs },
    storage,
  );
  if (writeResult.ok) {
    notifyRadarDismissalsUpdated(storage);
    if (!isMemoryStorage(storage)) publishCrossTabUpdate('radarDismissals');
  } else {
    warnRadarDismissalsFailure(storage, writeResult.quotaExceeded);
  }
}

export function dismissRadarAlertForSave(
  clubKey: string,
  saveDate: string,
  alertId: string,
  storage?: WritableStorage | null,
): Set<string> {
  const dateKey = resolveRadarDismissalDateKey(saveDate);
  const cleanId = alertId.trim().slice(0, 80);
  if (!clubKey || !cleanId) return new Set();
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  let nextIds = [cleanId];
  if (resolved) {
    mutateRadarDismissalsStore(resolved, (nextClubs) => {
      const existing = nextClubs[clubKey];
      nextIds =
        existing && existing.saveDate === dateKey
          ? [...new Set([...existing.alertIds, cleanId])].slice(0, MAX_RADAR_DISMISSAL_IDS)
          : [cleanId];
      nextClubs[clubKey] = { saveDate: dateKey, alertIds: nextIds };
      const keys = Object.keys(nextClubs);
      if (keys.length > MAX_RADAR_DISMISSAL_CLUBS) {
        for (const stale of keys.slice(0, keys.length - MAX_RADAR_DISMISSAL_CLUBS)) {
          if (stale !== clubKey) delete nextClubs[stale];
        }
      }
      return true;
    });
  }
  return new Set(nextIds);
}

export function restoreDismissedRadarAlertsForSave(
  clubKey: string,
  saveDate: string,
  storage?: WritableStorage | null,
): Set<string> {
  const dateKey = resolveRadarDismissalDateKey(saveDate);
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  if (clubKey && dateKey && resolved) {
    mutateRadarDismissalsStore(resolved, (nextClubs) => {
      if (!nextClubs[clubKey]) return false;
      delete nextClubs[clubKey];
      return true;
    });
  }
  return new Set();
}
