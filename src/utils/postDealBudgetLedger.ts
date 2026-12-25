/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R764: Unified Post-Deal Budget Ledger with Prior-Snapshot Diffing.
 * Computes three canonical budget states from one pure input:
 *   1. Monthly Record (raw decoded transfer budget & weekly wage room)
 *   2. After Settled & Agreed (post-cutoff squad arrivals/departures from prior
 *      snapshot diff + decoded AgreedIncomingDeal fees & weekly wages, with
 *      double-count protection)
 *   3. If Pending Bids Complete (structured incoming ActiveTransferOffer
 *      upfront/installment/add-on/loan commitments, with outgoing offers tracked
 *      separately as unbanked proceeds)
 *
 * Strictly visible FM27 data only (zero raw CA/PA). Zero runtime dependency on
 * saveCache/IndexedDB so bundle boundaries and Demo Mode isolation remain intact.
 */

import type { PlayerRecord } from '../types/fm27';
import type {
  ActiveTransferOffer,
  AgreedIncomingDeal,
  MonthlyFinance,
  RecruitmentTarget,
} from '../types/fmSave';
import type { CompactPlayerSnapshot, SaveHistoryPoint } from '../services/saveCache';
import { filterPendingAgreedIncomingDeals } from './agreedDealsFilter';
import { parseFmDate } from './fmDate';
import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  formatCompactWeeklyWageOrZero,
  formatSignedWeeklyWageDelta,
  type CurrencySymbol,
} from './formatting';
import { isActiveClubPlayer, resolveClubWeeklyWageShare } from './loanSemantics';
import { formatClubMoney, formatSignedClubMoney } from './moneyFormat';
import { resolveTargetExpectedWagePw } from './targetWagePrecedence';

export type BudgetCommitmentStage =
  'post_cutoff' | 'agreed_incoming' | 'pending_bid' | 'outgoing_offer';

export interface PostDealBudgetCommitment {
  id: string;
  playerUid: number | null;
  playerName: string;
  otherClubName: string | null;
  stage: BudgetCommitmentStage;
  stageLabel: string;
  direction: 'incoming' | 'outgoing';
  isLoan: boolean;
  /** Net transfer budget impact (negative = outflow, positive = inflow, null = unknown/already reflected). */
  transferFeeDelta: number | null;
  upfrontFee: number;
  installmentsTotal: number;
  appearanceFeesTotal: number;
  loanMonthlyFee: number | null;
  loanWageSharePercent: number | null;
  transferFeeLabel: string;
  /** Net weekly payroll delta (positive = adds payroll / reduces room, negative = frees payroll / adds room). */
  weeklyWageDelta: number | null;
  weeklyWageIsEstimate: boolean;
  weeklyWageLabel: string;
  statusNote: string | null;
}

export interface BudgetStageSnapshot {
  transferBudget: number | null;
  transferBudgetLabel: string;
  transferDeltaFromPrevious: number;
  transferDeltaLabel: string | null;
  wageRoomWeekly: number | null;
  wageRoomLabel: string;
  wageDeltaFromPrevious: number;
}

export interface PostDealBudgetLedger {
  available: boolean;
  currencySymbol: CurrencySymbol;
  hasPriorSnapshot: boolean;
  priorSnapshotDate: string | null;
  monthlyCutoffLabel: string | null;
  reconciliationNote: string;
  monthlyRecord: BudgetStageSnapshot;
  afterSettledAndAgreed: BudgetStageSnapshot;
  ifPendingBidsComplete: BudgetStageSnapshot;
  /** Total committed transfer fees deducted between Stage 1 and Stage 2. */
  committedTransferFeesOut: number;
  /** Total weekly wage delta applied between Stage 1 and Stage 2. */
  committedWeeklyWageDelta: number;
  /** Total incoming pending bid fee exposure deducted between Stage 2 and Stage 3. */
  pendingIncomingFeesOut: number;
  /** Total incoming pending bid weekly wage exposure deducted between Stage 2 and Stage 3. */
  pendingIncomingWeeklyWageDelta: number;
  /** Unbanked outgoing offer fees (displayed in commitments table, not pre-spent). */
  pendingOutgoingFeesIn: number;
  /** Unbanked outgoing offer weekly wage relief (displayed in commitments table, not pre-spent). */
  pendingOutgoingWeeklyWageRelief: number;
  /** True when Stage 2 budget is non-negative but Stage 3 pending bids would push budget <= 0 or below Stage 2. */
  pendingBidsExhaustBudget: boolean;
  commitments: PostDealBudgetCommitment[];
  postCutoffArrivalCount: number;
  postCutoffDepartureCount: number;
  agreedIncomingCount: number;
  pendingIncomingBidCount: number;
  pendingOutgoingOfferCount: number;
}

export interface PostDealBudgetLedgerInput {
  transferBudgetRemaining?: number | null;
  wagePayrollWeekly?: number | null;
  wageBudgetWeekly?: number | null;
  monthlyFinances?: ReadonlyArray<MonthlyFinance> | null;
  players?: ReadonlyArray<
    Pick<PlayerRecord, 'id' | 'uid' | 'name' | 'wagePw' | 'onTrial' | 'onLoan' | 'loanDetails'>
  > | null;
  agreedDeals?: ReadonlyArray<AgreedIncomingDeal> | null;
  activeTransferOffers?: ReadonlyArray<ActiveTransferOffer> | null;
  shortlistTargets?: ReadonlyArray<
    Pick<RecruitmentTarget, 'uid' | 'name' | 'currentWagePw' | 'demandedWageEur'>
  > | null;
  priorSnapshots?: ReadonlyArray<SaveHistoryPoint> | null;
  clubName?: string | null;
  saveDate?: string | null;
  currencySymbol?: CurrencySymbol | string | null;
}

const DEFAULT_LOAN_FEE_MONTHS = 10;
const INACTIVE_OFFER_STATUS_RE = /\b(reject|withdraw|cancel|declin|collaps|expir|refus)/i;

function normalizeNameKey(name: string | null | undefined): string {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function toFiniteNonNeg(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function toFiniteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;
}

function formatWageRoomLabel(roomWeekly: number | null, sym: CurrencySymbol): string {
  if (roomWeekly === null || !Number.isFinite(roomWeekly)) return MISSING_VALUE;
  const rounded = Math.round(roomWeekly);
  if (rounded === 0) return `On cap (${sym}0/wk)`;
  const signed = formatSignedWeeklyWageDelta(rounded, sym, 'compact');
  return rounded > 0 ? `${signed} under cap` : `${signed} over cap`;
}

function formatMonthlyCutoffLabel(monthRaw: string | null | undefined): string | null {
  if (!monthRaw || !monthRaw.trim()) return null;
  const trimmed = monthRaw.trim();
  const parsed = parseFmDate(trimmed, { allowBareYear: false });
  if (!parsed) return trimmed;
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const day = String(parsed.getUTCDate()).padStart(2, '0');
  const mon = months[parsed.getUTCMonth()];
  return `${day} ${mon} ${parsed.getUTCFullYear()}`;
}

function resolveLatestMonthlyCutoffMs(
  monthlyFinances: ReadonlyArray<MonthlyFinance> | null | undefined,
): { cutoffMs: number | null; cutoffLabel: string | null } {
  if (!Array.isArray(monthlyFinances) || monthlyFinances.length === 0) {
    return { cutoffMs: null, cutoffLabel: null };
  }
  let bestMs: number | null = null;
  let bestMonthRaw: string | null = null;
  for (const row of monthlyFinances) {
    if (typeof row?.month !== 'string' || !row.month.trim()) continue;
    const parsed = parseFmDate(row.month, { allowBareYear: false });
    if (!parsed) continue;
    const ms = parsed.getTime();
    if (bestMs === null || ms > bestMs) {
      bestMs = ms;
      bestMonthRaw = row.month;
    }
  }
  return {
    cutoffMs: bestMs,
    cutoffLabel: formatMonthlyCutoffLabel(bestMonthRaw),
  };
}

/**
 * Selects the closest prior snapshot for the same club near the latest
 * `monthlyFinances` cutoff date (strictly before the active `saveDate`).
 */
export function selectPriorCutoffSnapshot(params: {
  priorSnapshots?: ReadonlyArray<SaveHistoryPoint> | null;
  clubName?: string | null;
  saveDate?: string | null;
  monthlyFinances?: ReadonlyArray<MonthlyFinance> | null;
}): SaveHistoryPoint | null {
  const { priorSnapshots, clubName, saveDate, monthlyFinances } = params;
  if (!Array.isArray(priorSnapshots) || priorSnapshots.length === 0) return null;

  const normalizedClub = normalizeNameKey(clubName);
  const saveDateMs = saveDate
    ? (parseFmDate(saveDate, { allowBareYear: false })?.getTime() ?? null)
    : null;
  const normalizedSaveDate = (saveDate || '').trim().toLowerCase();

  const candidates = priorSnapshots.filter((snap) => {
    if (!snap || !Array.isArray(snap.players)) return false;
    if (normalizedClub && normalizeNameKey(snap.clubName) !== normalizedClub) return false;
    const snapDateRaw = (snap.inGameDate || '').trim().toLowerCase();
    if (normalizedSaveDate && snapDateRaw === normalizedSaveDate) return false;
    if (saveDateMs !== null) {
      const snapMs = parseFmDate(snap.inGameDate, { allowBareYear: false })?.getTime() ?? null;
      if (snapMs !== null && snapMs >= saveDateMs) return false;
    }
    return true;
  });

  if (candidates.length === 0) return null;

  const { cutoffMs } = resolveLatestMonthlyCutoffMs(monthlyFinances);

  const ranked = [...candidates].sort((a, b) => {
    const aMs = parseFmDate(a.inGameDate, { allowBareYear: false })?.getTime() ?? null;
    const bMs = parseFmDate(b.inGameDate, { allowBareYear: false })?.getTime() ?? null;
    if (cutoffMs !== null && aMs !== null && bMs !== null) {
      const aDist = Math.abs(aMs - cutoffMs);
      const bDist = Math.abs(bMs - cutoffMs);
      if (aDist !== bDist) return aDist - bDist;
      // Tie-breaker: prefer snapshot on or before cutoff, then newer
      const aBefore = aMs <= cutoffMs ? 0 : 1;
      const bBefore = bMs <= cutoffMs ? 0 : 1;
      if (aBefore !== bBefore) return aBefore - bBefore;
    }
    if (aMs !== null && bMs !== null && aMs !== bMs) return bMs - aMs;
    return (b.capturedAt || '').localeCompare(a.capturedAt || '');
  });

  return ranked[0] ?? null;
}

function buildPlayerLookupMaps(
  players: ReadonlyArray<
    Pick<PlayerRecord, 'id' | 'uid' | 'name' | 'wagePw' | 'onTrial' | 'onLoan' | 'loanDetails'>
  >,
): {
  byUid: Map<number, (typeof players)[number]>;
  byName: Map<string, (typeof players)[number]>;
} {
  const byUid = new Map<number, (typeof players)[number]>();
  const byName = new Map<string, (typeof players)[number]>();
  for (const p of players) {
    if (typeof p.uid === 'number' && Number.isFinite(p.uid) && p.uid > 0) {
      byUid.set(p.uid, p);
    }
    const key = normalizeNameKey(p.name);
    if (key) byName.set(key, p);
  }
  return { byUid, byName };
}

function buildPriorSnapshotPlayerSets(priorPlayers: ReadonlyArray<CompactPlayerSnapshot>): {
  uids: Set<number>;
  names: Set<string>;
} {
  const uids = new Set<number>();
  const names = new Set<string>();
  for (const p of priorPlayers) {
    if (p.onTrial) continue;
    if (typeof p.uid === 'number' && Number.isFinite(p.uid)) {
      uids.add(p.uid);
    }
    const key = normalizeNameKey(p.name);
    if (key) names.add(key);
  }
  return { uids, names };
}

function resolveTargetEstimatedWage(
  offer: ActiveTransferOffer,
  shortlistByUid: Map<
    number,
    Pick<RecruitmentTarget, 'uid' | 'name' | 'currentWagePw' | 'demandedWageEur'>
  >,
  shortlistByName: Map<
    string,
    Pick<RecruitmentTarget, 'uid' | 'name' | 'currentWagePw' | 'demandedWageEur'>
  >,
): number | null {
  const match =
    (typeof offer.playerUid === 'number' ? shortlistByUid.get(offer.playerUid) : undefined) ??
    shortlistByName.get(normalizeNameKey(offer.playerName));
  return resolveTargetExpectedWagePw(match);
}

/**
 * Converts a single ActiveTransferOffer into a structured commitment row.
 */
export function parseActiveTransferOfferCommitment(params: {
  offer: ActiveTransferOffer;
  currencySymbol: CurrencySymbol;
  squadByUid: Map<
    number,
    Pick<PlayerRecord, 'id' | 'uid' | 'name' | 'wagePw' | 'onTrial' | 'onLoan' | 'loanDetails'>
  >;
  squadByName: Map<
    string,
    Pick<PlayerRecord, 'id' | 'uid' | 'name' | 'wagePw' | 'onTrial' | 'onLoan' | 'loanDetails'>
  >;
  shortlistByUid: Map<
    number,
    Pick<RecruitmentTarget, 'uid' | 'name' | 'currentWagePw' | 'demandedWageEur'>
  >;
  shortlistByName: Map<
    string,
    Pick<RecruitmentTarget, 'uid' | 'name' | 'currentWagePw' | 'demandedWageEur'>
  >;
}): PostDealBudgetCommitment | null {
  const { offer, currencySymbol, squadByUid, squadByName, shortlistByUid, shortlistByName } =
    params;
  if (!offer || !offer.playerName?.trim()) return null;
  if (offer.status && INACTIVE_OFFER_STATUS_RE.test(offer.status)) return null;

  const isOutgoing = offer.direction === 'outgoing';
  const isLoan = Boolean(offer.isLoan);
  const sign = isOutgoing ? 1 : -1;

  const upfrontFee = toFiniteNonNeg(offer.fee);
  const installmentsTotal = toFiniteNonNeg(offer.installmentsTotal);
  const appearanceFeesTotal = toFiniteNonNeg(offer.appearanceFeesTotal);
  const addOnsTotal = installmentsTotal + appearanceFeesTotal;

  const playingMonthlyFee = toFiniteNonNeg(offer.playingMonthlyFee);
  const unusedMonthlyFee = toFiniteNonNeg(offer.unusedMonthlyFee);
  const loanMonthlyFee =
    playingMonthlyFee > 0 ? playingMonthlyFee : unusedMonthlyFee > 0 ? unusedMonthlyFee : null;
  const loanWageSharePercent =
    typeof offer.playingWagePercent === 'number' &&
    Number.isFinite(offer.playingWagePercent) &&
    offer.playingWagePercent >= 0
      ? Math.round(offer.playingWagePercent)
      : typeof offer.unusedWagePercent === 'number' &&
          Number.isFinite(offer.unusedWagePercent) &&
          offer.unusedWagePercent >= 0
        ? Math.round(offer.unusedWagePercent)
        : null;

  let transferFeeDelta: number | null = null;
  let transferFeeLabel = MISSING_VALUE;

  if (isLoan) {
    const monthlyCommitment =
      loanMonthlyFee !== null ? loanMonthlyFee * DEFAULT_LOAN_FEE_MONTHS : 0;
    const totalLoanFee = upfrontFee + monthlyCommitment;
    transferFeeDelta = totalLoanFee > 0 ? sign * totalLoanFee : 0;
    if (loanMonthlyFee !== null) {
      const monthlyStr = `${isOutgoing ? '+' : '-'}${formatClubMoney(loanMonthlyFee, currencySymbol)}/mo`;
      transferFeeLabel =
        upfrontFee > 0
          ? `${isOutgoing ? '+' : '-'}${formatClubMoney(upfrontFee, currencySymbol)} + ${monthlyStr}`
          : `${monthlyStr} loan`;
    } else if (upfrontFee > 0) {
      transferFeeLabel = `${isOutgoing ? '+' : '-'}${formatClubMoney(upfrontFee, currencySymbol)} loan`;
    } else {
      transferFeeLabel = `${currencySymbol}0 loan`;
    }
  } else {
    const totalFee = upfrontFee + addOnsTotal;
    transferFeeDelta = totalFee > 0 ? sign * totalFee : 0;
    if (upfrontFee > 0 && addOnsTotal > 0) {
      transferFeeLabel = `${isOutgoing ? '+' : '-'}${formatClubMoney(upfrontFee, currencySymbol)} + ${formatClubMoney(addOnsTotal, currencySymbol)} add-ons`;
    } else if (upfrontFee > 0) {
      transferFeeLabel = `${isOutgoing ? '+' : '-'}${formatClubMoney(upfrontFee, currencySymbol)}`;
    } else if (addOnsTotal > 0) {
      transferFeeLabel = `${isOutgoing ? '+' : '-'}${formatClubMoney(addOnsTotal, currencySymbol)} add-ons`;
    } else {
      transferFeeLabel = `${currencySymbol}0`;
    }
  }

  let weeklyWageDelta: number | null = null;
  let weeklyWageIsEstimate = false;
  let weeklyWageLabel = MISSING_VALUE;

  if (isOutgoing) {
    const squadMatch =
      (typeof offer.playerUid === 'number' ? squadByUid.get(offer.playerUid) : undefined) ??
      squadByName.get(normalizeNameKey(offer.playerName));
    const squadWage = squadMatch ? resolveClubWeeklyWageShare(squadMatch) : null;
    if (squadWage !== null && squadWage > 0) {
      const effectiveWage =
        isLoan && loanWageSharePercent !== null
          ? Math.round(squadWage * (loanWageSharePercent / 100))
          : Math.round(squadWage);
      if (effectiveWage > 0) {
        weeklyWageDelta = -effectiveWage;
        weeklyWageLabel = formatSignedWeeklyWageDelta(-effectiveWage, currencySymbol, 'compact');
      } else if (isLoan && loanWageSharePercent !== null) {
        weeklyWageLabel = `${loanWageSharePercent}% wage share`;
      }
    } else if (isLoan && loanWageSharePercent !== null) {
      weeklyWageLabel = `${loanWageSharePercent}% wage share`;
    }
  } else {
    const estWage = resolveTargetEstimatedWage(offer, shortlistByUid, shortlistByName);
    if (estWage !== null && estWage > 0) {
      const effectiveWage =
        isLoan && loanWageSharePercent !== null
          ? Math.round(estWage * (loanWageSharePercent / 100))
          : estWage;
      if (effectiveWage > 0) {
        weeklyWageDelta = effectiveWage;
        weeklyWageIsEstimate = true;
        weeklyWageLabel = `Est. ${formatCompactWeeklyWageOrZero(effectiveWage, currencySymbol)}`;
      } else if (isLoan && loanWageSharePercent !== null) {
        weeklyWageLabel = `${loanWageSharePercent}% wage share`;
      }
    } else if (isLoan && loanWageSharePercent !== null) {
      weeklyWageLabel = `${loanWageSharePercent}% wage share`;
    }
  }

  return {
    id: `offer:${offer.id}:${offer.direction}:${offer.playerUid ?? normalizeNameKey(offer.playerName)}`,
    playerUid:
      typeof offer.playerUid === 'number' && Number.isFinite(offer.playerUid)
        ? offer.playerUid
        : null,
    playerName: offer.playerName.trim(),
    otherClubName: offer.otherClubName?.trim() || null,
    stage: isOutgoing ? 'outgoing_offer' : 'pending_bid',
    stageLabel: isOutgoing ? 'Outgoing Offer' : 'Pending Bid',
    direction: isOutgoing ? 'outgoing' : 'incoming',
    isLoan,
    transferFeeDelta,
    upfrontFee,
    installmentsTotal,
    appearanceFeesTotal,
    loanMonthlyFee,
    loanWageSharePercent,
    transferFeeLabel,
    weeklyWageDelta,
    weeklyWageIsEstimate,
    weeklyWageLabel,
    statusNote: offer.status?.trim() || null,
  };
}

/**
 * Pure canonical selector computing the three-stage Post-Deal Budget Ledger:
 *   1. Monthly Record
 *   2. After Settled & Agreed
 *   3. If Pending Bids Complete
 */
export function buildPostDealBudgetLedger(input: PostDealBudgetLedgerInput): PostDealBudgetLedger {
  const currencySymbol = (input.currencySymbol || DEFAULT_CURRENCY_SYMBOL) as CurrencySymbol;
  const rawTransferBudget = toFiniteOrNull(input.transferBudgetRemaining);
  const rawWagePayroll = toFiniteOrNull(input.wagePayrollWeekly);
  const rawWageBudget = toFiniteOrNull(input.wageBudgetWeekly);
  const hasWageRoom =
    rawWageBudget !== null && rawWageBudget > 0 && rawWagePayroll !== null && rawWagePayroll >= 0;
  const rawWageRoom = hasWageRoom ? Math.round(rawWageBudget - rawWagePayroll) : null;

  const activePlayers = Array.isArray(input.players)
    ? input.players.filter((p) => isActiveClubPlayer(p))
    : [];
  const { byUid: squadByUid, byName: squadByName } = buildPlayerLookupMaps(activePlayers);

  const shortlistByUid = new Map<
    number,
    Pick<RecruitmentTarget, 'uid' | 'name' | 'currentWagePw' | 'demandedWageEur'>
  >();
  const shortlistByName = new Map<
    string,
    Pick<RecruitmentTarget, 'uid' | 'name' | 'currentWagePw' | 'demandedWageEur'>
  >();
  if (Array.isArray(input.shortlistTargets)) {
    for (const t of input.shortlistTargets) {
      if (typeof t.uid === 'number' && Number.isFinite(t.uid)) shortlistByUid.set(t.uid, t);
      const key = normalizeNameKey(t.name);
      if (key) shortlistByName.set(key, t);
    }
  }

  const { cutoffLabel } = resolveLatestMonthlyCutoffMs(input.monthlyFinances);
  const priorSnapshot = selectPriorCutoffSnapshot({
    priorSnapshots: input.priorSnapshots,
    clubName: input.clubName,
    saveDate: input.saveDate,
    monthlyFinances: input.monthlyFinances,
  });

  const commitments: PostDealBudgetCommitment[] = [];
  let postCutoffArrivalCount = 0;
  let postCutoffDepartureCount = 0;
  let rawPostCutoffWageDelta = 0;

  if (priorSnapshot) {
    const priorSets = buildPriorSnapshotPlayerSets(priorSnapshot.players);

    // Detect post-cutoff squad arrivals
    for (const player of activePlayers) {
      const matchedByUid =
        typeof player.uid === 'number' &&
        Number.isFinite(player.uid) &&
        priorSets.uids.has(player.uid);
      const matchedByName = priorSets.names.has(normalizeNameKey(player.name));
      if (matchedByUid || matchedByName) continue;

      postCutoffArrivalCount += 1;
      const wage = resolveClubWeeklyWageShare(player);
      const wageDelta = wage !== null && wage > 0 ? Math.round(wage) : null;
      if (wageDelta !== null) rawPostCutoffWageDelta += wageDelta;

      commitments.push({
        id: `post-cutoff-in:${player.uid ?? player.id}`,
        playerUid:
          typeof player.uid === 'number' && Number.isFinite(player.uid) ? player.uid : null,
        playerName: player.name,
        otherClubName: player.loanDetails?.parentClub || null,
        stage: 'post_cutoff',
        stageLabel: 'Post-Cutoff',
        direction: 'incoming',
        isLoan: Boolean(player.onLoan),
        transferFeeDelta: null,
        upfrontFee: 0,
        installmentsTotal: 0,
        appearanceFeesTotal: 0,
        loanMonthlyFee: null,
        loanWageSharePercent: player.loanDetails?.wageSharePct ?? null,
        transferFeeLabel: 'Settled',
        weeklyWageDelta: wageDelta,
        weeklyWageIsEstimate: false,
        weeklyWageLabel:
          wageDelta !== null
            ? formatSignedWeeklyWageDelta(wageDelta, currencySymbol, 'compact')
            : MISSING_VALUE,
        statusNote: `Arrived since ${priorSnapshot.inGameDate}`,
      });
    }

    // Detect post-cutoff squad departures
    for (const priorPlayer of priorSnapshot.players) {
      if (priorPlayer.onTrial) continue;
      const stillInSquad =
        (typeof priorPlayer.uid === 'number' &&
          Number.isFinite(priorPlayer.uid) &&
          squadByUid.has(priorPlayer.uid)) ||
        squadByName.has(normalizeNameKey(priorPlayer.name));
      if (stillInSquad) continue;

      postCutoffDepartureCount += 1;
      const wage =
        typeof priorPlayer.wagePw === 'number' &&
        Number.isFinite(priorPlayer.wagePw) &&
        priorPlayer.wagePw > 0
          ? Math.round(priorPlayer.wagePw)
          : null;
      const wageDelta = wage !== null ? -wage : null;
      if (wageDelta !== null) rawPostCutoffWageDelta += wageDelta;

      commitments.push({
        id: `post-cutoff-out:${priorPlayer.uid ?? normalizeNameKey(priorPlayer.name)}`,
        playerUid:
          typeof priorPlayer.uid === 'number' && Number.isFinite(priorPlayer.uid)
            ? priorPlayer.uid
            : null,
        playerName: priorPlayer.name,
        otherClubName: null,
        stage: 'post_cutoff',
        stageLabel: 'Post-Cutoff',
        direction: 'outgoing',
        isLoan: Boolean(priorPlayer.onLoan),
        transferFeeDelta: null,
        upfrontFee: 0,
        installmentsTotal: 0,
        appearanceFeesTotal: 0,
        loanMonthlyFee: null,
        loanWageSharePercent: null,
        transferFeeLabel: 'Departed',
        weeklyWageDelta: wageDelta,
        weeklyWageIsEstimate: false,
        weeklyWageLabel:
          wageDelta !== null
            ? formatSignedWeeklyWageDelta(wageDelta, currencySymbol, 'compact')
            : MISSING_VALUE,
        statusNote: `Left since ${priorSnapshot.inGameDate}`,
      });
    }
  }

  // Prevent double-counting post-cutoff wage changes already reflected in `wagePayrollWeekly`.
  let unreflectedPostCutoffWageDelta = rawPostCutoffWageDelta;
  if (
    priorSnapshot &&
    rawWagePayroll !== null &&
    typeof priorSnapshot.wagePayrollWeekly === 'number' &&
    Number.isFinite(priorSnapshot.wagePayrollWeekly)
  ) {
    const observedPayrollDelta = Math.round(rawWagePayroll - priorSnapshot.wagePayrollWeekly);
    if (rawPostCutoffWageDelta > 0 && observedPayrollDelta > 0) {
      unreflectedPostCutoffWageDelta = Math.max(0, rawPostCutoffWageDelta - observedPayrollDelta);
    } else if (rawPostCutoffWageDelta < 0 && observedPayrollDelta < 0) {
      unreflectedPostCutoffWageDelta = Math.min(0, rawPostCutoffWageDelta - observedPayrollDelta);
    }
  }

  // Stage 2: Agreed Incoming Deals (excluding players already in active squad to prevent double-counting)
  const agreedDealUids = new Set<number>();
  const agreedDealNames = new Set<string>();
  let agreedIncomingCount = 0;
  let agreedFeesOut = 0;
  let agreedWeeklyWageDelta = 0;

  const pendingAgreedDeals = filterPendingAgreedIncomingDeals(input.agreedDeals, input.players);
  for (let idx = 0; idx < pendingAgreedDeals.length; idx += 1) {
    const deal = pendingAgreedDeals[idx];
    const nameKey = normalizeNameKey(deal.playerName);
    if (
      typeof deal.playerUid === 'number' &&
      Number.isFinite(deal.playerUid) &&
      deal.playerUid > 0
    ) {
      agreedDealUids.add(deal.playerUid);
    }
    if (nameKey) agreedDealNames.add(nameKey);

    agreedIncomingCount += 1;
    const fee = toFiniteNonNeg(deal.transferFee);
    const wage = toFiniteNonNeg(deal.weeklyWage);
    agreedFeesOut += fee;
    agreedWeeklyWageDelta += wage;

    commitments.push({
      id: `agreed:${deal.playerUid ?? `${nameKey}:${idx}`}`,
      playerUid:
        typeof deal.playerUid === 'number' && Number.isFinite(deal.playerUid)
          ? deal.playerUid
          : null,
      playerName: deal.playerName.trim(),
      otherClubName: deal.fromClub?.trim() || null,
      stage: 'agreed_incoming',
      stageLabel: 'Agreed Incoming',
      direction: 'incoming',
      isLoan: deal.dealType === 'loan',
      transferFeeDelta: fee > 0 ? -fee : 0,
      upfrontFee: fee,
      installmentsTotal: 0,
      appearanceFeesTotal: 0,
      loanMonthlyFee: null,
      loanWageSharePercent: null,
      transferFeeLabel: fee > 0 ? `-${formatClubMoney(fee, currencySymbol)}` : `${currencySymbol}0`,
      weeklyWageDelta: wage > 0 ? wage : null,
      weeklyWageIsEstimate: false,
      weeklyWageLabel:
        wage > 0 ? formatSignedWeeklyWageDelta(wage, currencySymbol, 'compact') : MISSING_VALUE,
      statusNote: deal.transferDate ? `Joins ${deal.transferDate}` : null,
    });
  }

  // Stage 3: Active Transfer Offers (incoming pending bids & outgoing offers)
  // Group competing offers by (direction, playerKey) so each player contributes at most
  // one fee and one weekly wage delta while keeping every individual offer visible.
  let pendingIncomingBidCount = 0;
  let pendingOutgoingOfferCount = 0;
  let pendingIncomingFeesOut = 0;
  let pendingIncomingWeeklyWageDelta = 0;
  let pendingOutgoingFeesIn = 0;
  let pendingOutgoingWeeklyWageRelief = 0;

  if (Array.isArray(input.activeTransferOffers)) {
    const offerGroups = new Map<string, PostDealBudgetCommitment[]>();
    for (const offer of input.activeTransferOffers) {
      if (!offer || !offer.playerName?.trim()) continue;
      const nameKey = normalizeNameKey(offer.playerName);
      // Avoid double-counting an incoming offer for a player already in agreedDeals or active squad
      if (offer.direction === 'incoming') {
        const hasPositiveUid =
          typeof offer.playerUid === 'number' &&
          Number.isFinite(offer.playerUid) &&
          offer.playerUid > 0;
        const alreadyAgreedOrSigned =
          (hasPositiveUid &&
            (agreedDealUids.has(offer.playerUid as number) ||
              squadByUid.has(offer.playerUid as number))) ||
          agreedDealNames.has(nameKey) ||
          squadByName.has(nameKey);
        if (alreadyAgreedOrSigned) continue;
      }

      const parsed = parseActiveTransferOfferCommitment({
        offer,
        currencySymbol,
        squadByUid,
        squadByName,
        shortlistByUid,
        shortlistByName,
      });
      if (!parsed) continue;

      commitments.push(parsed);
      if (parsed.direction === 'incoming') {
        pendingIncomingBidCount += 1;
      } else {
        pendingOutgoingOfferCount += 1;
      }

      const playerKey =
        typeof parsed.playerUid === 'number' &&
        Number.isFinite(parsed.playerUid) &&
        parsed.playerUid > 0
          ? `uid:${parsed.playerUid}`
          : `name:${normalizeNameKey(parsed.playerName)}`;
      const groupKey = `${parsed.direction}:${playerKey}`;
      const existingGroup = offerGroups.get(groupKey);
      if (existingGroup) {
        existingGroup.push(parsed);
      } else {
        offerGroups.set(groupKey, [parsed]);
      }
    }

    for (const group of offerGroups.values()) {
      const direction = group[0].direction;
      if (direction === 'incoming') {
        let maxFeeOut = 0;
        let maxWageDelta = 0;
        let primaryIndex = 0;
        let primaryFee = -1;
        let primaryWage = -1;

        for (let i = 0; i < group.length; i += 1) {
          const item = group[i];
          const feeOut =
            item.transferFeeDelta !== null && item.transferFeeDelta < 0
              ? Math.abs(item.transferFeeDelta)
              : 0;
          const wageDelta =
            item.weeklyWageDelta !== null && item.weeklyWageDelta > 0 ? item.weeklyWageDelta : 0;
          if (feeOut > maxFeeOut) maxFeeOut = feeOut;
          if (wageDelta > maxWageDelta) maxWageDelta = wageDelta;
          if (feeOut > primaryFee || (feeOut === primaryFee && wageDelta > primaryWage)) {
            primaryFee = feeOut;
            primaryWage = wageDelta;
            primaryIndex = i;
          }
        }

        pendingIncomingFeesOut += maxFeeOut;
        pendingIncomingWeeklyWageDelta += maxWageDelta;

        if (group.length > 1) {
          for (let i = 0; i < group.length; i += 1) {
            if (i === primaryIndex) continue;
            const note = 'Competing bid (highest cost counted)';
            group[i].statusNote = group[i].statusNote ? `${group[i].statusNote} · ${note}` : note;
          }
        }
      } else {
        let maxFeeIn = 0;
        let maxWageRelief = 0;
        let primaryIndex = 0;
        let primaryFee = -1;
        let primaryWage = -1;

        for (let i = 0; i < group.length; i += 1) {
          const item = group[i];
          const feeIn =
            item.transferFeeDelta !== null && item.transferFeeDelta > 0 ? item.transferFeeDelta : 0;
          const wageRelief =
            item.weeklyWageDelta !== null && item.weeklyWageDelta < 0
              ? Math.abs(item.weeklyWageDelta)
              : 0;
          if (feeIn > maxFeeIn) maxFeeIn = feeIn;
          if (wageRelief > maxWageRelief) maxWageRelief = wageRelief;
          if (feeIn > primaryFee || (feeIn === primaryFee && wageRelief > primaryWage)) {
            primaryFee = feeIn;
            primaryWage = wageRelief;
            primaryIndex = i;
          }
        }

        pendingOutgoingFeesIn += maxFeeIn;
        pendingOutgoingWeeklyWageRelief += maxWageRelief;

        if (group.length > 1) {
          for (let i = 0; i < group.length; i += 1) {
            if (i === primaryIndex) continue;
            const note = 'Competing bid (highest bid counted)';
            group[i].statusNote = group[i].statusNote ? `${group[i].statusNote} · ${note}` : note;
          }
        }
      }
    }
  }

  const committedTransferFeesOut = agreedFeesOut;
  const committedWeeklyWageDelta = unreflectedPostCutoffWageDelta + agreedWeeklyWageDelta;

  const stage2TransferBudget =
    rawTransferBudget !== null ? Math.round(rawTransferBudget - committedTransferFeesOut) : null;
  const stage2WageRoom =
    rawWageRoom !== null ? Math.round(rawWageRoom - committedWeeklyWageDelta) : null;

  const stage3TransferBudget =
    stage2TransferBudget !== null
      ? Math.round(stage2TransferBudget - pendingIncomingFeesOut)
      : null;
  const stage3WageRoom =
    stage2WageRoom !== null ? Math.round(stage2WageRoom - pendingIncomingWeeklyWageDelta) : null;

  const available = rawTransferBudget !== null || rawWageRoom !== null || commitments.length > 0;
  const hasPriorSnapshot = priorSnapshot !== null;
  const priorSnapshotDate = priorSnapshot?.inGameDate ?? null;

  const reconciliationNote = hasPriorSnapshot
    ? `Reconciled against ${priorSnapshotDate} snapshot`
    : 'No prior snapshot yet — deducting active-save agreed deals and pending offers; post-cutoff reconciliation starts after your next save sync.';

  const pendingBidsExhaustBudget =
    stage2TransferBudget !== null &&
    stage3TransferBudget !== null &&
    pendingIncomingFeesOut > 0 &&
    stage3TransferBudget <= 0;

  return {
    available,
    currencySymbol,
    hasPriorSnapshot,
    priorSnapshotDate,
    monthlyCutoffLabel: cutoffLabel,
    reconciliationNote,
    monthlyRecord: {
      transferBudget: rawTransferBudget,
      transferBudgetLabel:
        rawTransferBudget !== null
          ? formatClubMoney(rawTransferBudget, currencySymbol)
          : MISSING_VALUE,
      transferDeltaFromPrevious: 0,
      transferDeltaLabel: null,
      wageRoomWeekly: rawWageRoom,
      wageRoomLabel: formatWageRoomLabel(rawWageRoom, currencySymbol),
      wageDeltaFromPrevious: 0,
    },
    afterSettledAndAgreed: {
      transferBudget: stage2TransferBudget,
      transferBudgetLabel:
        stage2TransferBudget !== null
          ? formatClubMoney(stage2TransferBudget, currencySymbol)
          : MISSING_VALUE,
      transferDeltaFromPrevious: -committedTransferFeesOut,
      transferDeltaLabel:
        committedTransferFeesOut > 0
          ? `${formatSignedClubMoney(-committedTransferFeesOut, currencySymbol)} committed`
          : null,
      wageRoomWeekly: stage2WageRoom,
      wageRoomLabel: formatWageRoomLabel(stage2WageRoom, currencySymbol),
      wageDeltaFromPrevious: -committedWeeklyWageDelta,
    },
    ifPendingBidsComplete: {
      transferBudget: stage3TransferBudget,
      transferBudgetLabel:
        stage3TransferBudget !== null
          ? formatClubMoney(stage3TransferBudget, currencySymbol)
          : MISSING_VALUE,
      transferDeltaFromPrevious: -pendingIncomingFeesOut,
      transferDeltaLabel:
        pendingIncomingFeesOut > 0
          ? `${formatSignedClubMoney(-pendingIncomingFeesOut, currencySymbol)} open bids`
          : null,
      wageRoomWeekly: stage3WageRoom,
      wageRoomLabel: formatWageRoomLabel(stage3WageRoom, currencySymbol),
      wageDeltaFromPrevious: -pendingIncomingWeeklyWageDelta,
    },
    committedTransferFeesOut,
    committedWeeklyWageDelta,
    pendingIncomingFeesOut,
    pendingIncomingWeeklyWageDelta,
    pendingOutgoingFeesIn,
    pendingOutgoingWeeklyWageRelief,
    pendingBidsExhaustBudget,
    commitments,
    postCutoffArrivalCount,
    postCutoffDepartureCount,
    agreedIncomingCount,
    pendingIncomingBidCount,
    pendingOutgoingOfferCount,
  };
}

/**
 * Concise single-source-of-truth line for the AI Analyst prompt so Hub Finances,
 * Recruitment, and Tactical Analyst always quote identical post-deal numbers.
 */
export function formatPostDealBudgetLedgerForAnalyst(
  ledger: PostDealBudgetLedger | null | undefined,
): string | null {
  if (!ledger || !ledger.available) return null;
  if (ledger.monthlyRecord.transferBudget === null && ledger.commitments.length === 0) {
    return null;
  }

  const parts: string[] = [
    `Monthly Record ${ledger.monthlyRecord.transferBudgetLabel} (${ledger.monthlyRecord.wageRoomLabel})`,
    `After Settled & Agreed ${ledger.afterSettledAndAgreed.transferBudgetLabel} (${ledger.afterSettledAndAgreed.wageRoomLabel})`,
    `If Pending Bids Complete ${ledger.ifPendingBidsComplete.transferBudgetLabel} (${ledger.ifPendingBidsComplete.wageRoomLabel})`,
  ];

  const metaBits: string[] = [];
  if (ledger.agreedIncomingCount > 0) {
    metaBits.push(`${ledger.agreedIncomingCount} agreed incoming`);
  }
  if (ledger.postCutoffArrivalCount > 0) {
    metaBits.push(
      `${ledger.postCutoffArrivalCount} post-cutoff arrival${ledger.postCutoffArrivalCount === 1 ? '' : 's'}`,
    );
  }
  if (ledger.pendingIncomingBidCount > 0) {
    metaBits.push(
      `${ledger.pendingIncomingBidCount} pending incoming bid${ledger.pendingIncomingBidCount === 1 ? '' : 's'} (${formatClubMoney(ledger.pendingIncomingFeesOut, ledger.currencySymbol)})`,
    );
  }
  if (ledger.pendingOutgoingOfferCount > 0) {
    metaBits.push(
      `${ledger.pendingOutgoingOfferCount} outgoing offer${ledger.pendingOutgoingOfferCount === 1 ? '' : 's'} (${formatClubMoney(ledger.pendingOutgoingFeesIn, ledger.currencySymbol)} unbanked)`,
    );
  }

  const suffix = metaBits.length > 0 ? ` [${metaBits.join(' · ')}]` : '';
  return `Post-Deal Budget Ledger: ${parts.join(' -> ')}${suffix} (${ledger.reconciliationNote})`;
}
