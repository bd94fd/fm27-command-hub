/**
 * R158 Loan Watch — "Is each loan working?"
 *
 * One pure selector shared by Transfers → Decisions → Loans and the Analyst
 * `league_level_and_loans` block so both always say the same thing.
 * Inputs are decoded save values only: no invented wages, no raw CA/PA.
 */
import type { PlayerRecord } from '../types/fm27';
import type { DecodedLoanedOutPlayer, PlayerMatchRating } from '../types/fmSave';
import { readValidAge } from './ageValidity';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatDisplayDate,
  formatPlayedMinutes,
  formatWeeklyAmount,
  type CurrencySymbol,
} from './formatting';
import { resolvePlayerContractMonthsLeft } from './contractExpiryHelper';
import { parseFmDate } from './fmDate';
import {
  hasLoanContractExpiryRisk,
  isIncomingLoanPlayer,
  resolveIncomingLoanMonthsLeft,
} from './loanSemantics';
import { toFiniteOrNull as finiteOrNull } from './valueGuards';

export type LoanDirection = 'out' | 'in';

export type LoanWatchVerdict =
  | 'Thriving'
  | 'Getting Minutes'
  | 'Underused — Recall?'
  | 'Key Contributor'
  | 'Useful Rotation'
  | 'Underused — Cut?'
  | 'Early Days'
  | 'Stats Pending';

export type LoanWatchTone = 'emerald' | 'sky' | 'amber' | 'rose' | 'slate';

export interface LoanWatchItem {
  key: string;
  direction: LoanDirection;
  name: string;
  position: string;
  age: number | null;
  /** Squad player id for Loans In (opens the player modal); null for Loans Out. */
  playerId: string | null;
  /** Loan club for Loans Out, parent club for Loans In. */
  otherClub: string | null;
  loanEnd: string | null;
  loanMonthsLeft: number | null;
  wageSharePct: number | null;
  wageSplitLabel: string;
  apps: string;
  minutes: number;
  rating: number | null;
  goals: number;
  assists: number;
  last5Ratings: PlayerMatchRating[];
  minutesShare: number | null;
  verdict: LoanWatchVerdict;
  tone: LoanWatchTone;
  reason: string;
  contractExpiresWithLoan: boolean;
  urgent: boolean;
  statsPending: boolean;
}

export interface LoanWatchSummary {
  loansOut: LoanWatchItem[];
  loansIn: LoanWatchItem[];
  totalActive: number;
  urgentCount: number;
  contractRiskCount: number;
  headline: string;
}

export interface LoanWatchInput {
  players: PlayerRecord[];
  loansOut?: DecodedLoanedOutPlayer[] | null;
  saveDate?: string | null;
  /** Competitive matches our club has played this season (for Loans In minutes share). */
  clubMatchesPlayed?: number | null;
  fastSync?: boolean;
  currencySymbol?: CurrencySymbol;
}

const GOOD_RATING = 6.9;
const POOR_RATING = 6.45;

function positiveOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

function wageSplitLabel(
  sharePct: number | null,
  parentWage: number | null,
  borrowerWage: number | null,
  currencySymbol: CurrencySymbol,
): string {
  if (sharePct === null) return 'Wage split unknown';
  const parts = [`Borrower pays ${Math.round(sharePct)}%`];
  if (borrowerWage !== null && parentWage !== null && parentWage > 0) {
    parts.push(
      `(${formatWeeklyAmount(borrowerWage, currencySymbol)} of ${formatWeeklyAmount(parentWage, currencySymbol)})`,
    );
  }
  return parts.join(' ');
}

/** Rough months elapsed in the season, from 1 July. */
function seasonMonthsElapsed(saveDate?: string | null): number | null {
  const parsed = parseFmDate(saveDate, { allowBareYear: false });
  if (!parsed) return null;
  const month = parsed.getUTCMonth() + 1;
  return (month - 7 + 12) % 12;
}

interface Judged {
  verdict: LoanWatchVerdict;
  tone: LoanWatchTone;
  reason: string;
}

function judge(
  direction: LoanDirection,
  minutes: number,
  rating: number | null,
  monthsIn: number | null,
  fastSync: boolean,
  minutesShare: number | null,
): Judged {
  if (fastSync && minutes === 0 && rating === null) {
    return {
      verdict: 'Stats Pending',
      tone: 'slate',
      reason: 'Fast Sync skips season stats — run a Full Sync to judge this loan.',
    };
  }
  const settled = monthsIn !== null && monthsIn >= 2;
  const good = direction === 'out' ? 'Thriving' : 'Key Contributor';
  const ok = direction === 'out' ? 'Getting Minutes' : 'Useful Rotation';
  const bad = direction === 'out' ? 'Underused — Recall?' : 'Underused — Cut?';
  const ratingTxt = rating !== null ? `${rating.toFixed(2)} avg` : 'no rating yet';

  if (minutes >= 270 && rating !== null && rating >= GOOD_RATING) {
    return {
      verdict: good,
      tone: 'emerald',
      reason: `${formatPlayedMinutes(minutes)} at ${ratingTxt}.`,
    };
  }
  if (minutes >= 270 && rating !== null && rating < POOR_RATING) {
    return {
      verdict: bad,
      tone: 'amber',
      reason: `Playing (${formatPlayedMinutes(minutes)}) but struggling at ${ratingTxt}.`,
    };
  }
  if (minutes >= 270) {
    return {
      verdict: ok,
      tone: 'sky',
      reason: `${formatPlayedMinutes(minutes)} at ${ratingTxt}.`,
    };
  }
  const starved = settled && (minutesShare === null ? minutes < 90 : minutesShare < 0.15);
  if (starved) {
    return {
      verdict: bad,
      tone: 'rose',
      reason:
        direction === 'out'
          ? `Only ${formatPlayedMinutes(minutes)} so far — not the development minutes agreed.`
          : `Only ${formatPlayedMinutes(minutes)} — is this loan worth the wage?`,
    };
  }
  return {
    verdict: 'Early Days',
    tone: 'slate',
    reason: `${formatPlayedMinutes(minutes)} so far — too early to judge.`,
  };
}

function sortItems(items: LoanWatchItem[]): LoanWatchItem[] {
  return [...items].sort((a, b) => {
    const ua = a.urgent || a.contractExpiresWithLoan ? 0 : 1;
    const ub = b.urgent || b.contractExpiresWithLoan ? 0 : 1;
    if (ua !== ub) return ua - ub;
    if (a.minutes !== b.minutes) return b.minutes - a.minutes;
    return a.name.localeCompare(b.name);
  });
}

export function buildLoanWatchSummary(input: LoanWatchInput): LoanWatchSummary {
  const fastSync = input.fastSync === true;
  const currencySymbol = input.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;
  const monthsIn = seasonMonthsElapsed(input.saveDate);
  const clubMatches = finiteOrNull(input.clubMatchesPlayed);

  const loansOut: LoanWatchItem[] = (input.loansOut ?? []).map((lo) => {
    const minutes = finiteOrNull(lo.minutes) ?? 0;
    const rating = positiveOrNull(lo.rating);
    const loanMonthsLeft = finiteOrNull(lo.loanMonthsLeft);
    const parentMonths = finiteOrNull(lo.parentContractMonthsLeft);
    const j = judge('out', minutes, rating, monthsIn, fastSync, null);
    const contractExpiresWithLoan = hasLoanContractExpiryRisk(parentMonths, loanMonthsLeft);
    return {
      key: `out-${lo.uid}`,
      direction: 'out',
      name: lo.name,
      position: lo.position || '--',
      age: readValidAge(lo.age),
      playerId: null,
      otherClub: lo.loanClub ?? null,
      loanEnd: lo.loanEnd ?? null,
      loanMonthsLeft,
      wageSharePct: finiteOrNull(lo.wageSharePct),
      wageSplitLabel: wageSplitLabel(
        finiteOrNull(lo.wageSharePct),
        finiteOrNull(lo.parentWagePw),
        finiteOrNull(lo.borrowerWagePw),
        currencySymbol,
      ),
      apps: lo.apps || '0',
      minutes,
      rating,
      goals: finiteOrNull(lo.goals) ?? 0,
      assists: finiteOrNull(lo.assists) ?? 0,
      last5Ratings: Array.isArray(lo.last5Ratings) ? lo.last5Ratings.slice(0, 5) : [],
      minutesShare: null,
      verdict: j.verdict,
      tone: j.tone,
      reason: contractExpiresWithLoan
        ? `${j.reason} Parent contract ends with the loan — renew or sell.`
        : j.reason,
      contractExpiresWithLoan,
      urgent: j.tone === 'rose' || j.tone === 'amber',
      statsPending: j.verdict === 'Stats Pending',
    };
  });

  const loansIn: LoanWatchItem[] = input.players
    .filter((p) => isIncomingLoanPlayer(p))
    .map((p) => {
      const minutes = finiteOrNull(p.minutes) ?? 0;
      const rating = positiveOrNull(p.rating);
      const ld = p.loanDetails ?? null;
      const minutesShare =
        clubMatches !== null && clubMatches > 0 ? minutes / (clubMatches * 90) : null;
      const j = judge('in', minutes, rating, monthsIn, fastSync, minutesShare);
      const loanMonthsLeft =
        resolveIncomingLoanMonthsLeft(p) ?? resolvePlayerContractMonthsLeft(p, input.saveDate);
      return {
        key: `in-${p.id}`,
        direction: 'in',
        name: p.name,
        position: p.position || '--',
        age: readValidAge(p.age),
        playerId: p.id,
        otherClub: ld?.parentClub ?? null,
        loanEnd: ld?.loanEnd ?? null,
        loanMonthsLeft,
        wageSharePct: finiteOrNull(ld?.wageSharePct),
        wageSplitLabel: wageSplitLabel(
          finiteOrNull(ld?.wageSharePct),
          finiteOrNull(ld?.parentWagePw),
          finiteOrNull(ld?.borrowerWagePw),
          currencySymbol,
        ),
        apps: p.apps || '0',
        minutes,
        rating,
        goals: finiteOrNull(p.goals) ?? 0,
        assists: finiteOrNull(p.assists) ?? 0,
        last5Ratings: Array.isArray(p.last5Ratings) ? p.last5Ratings.slice(0, 5) : [],
        minutesShare,
        verdict: j.verdict,
        tone: j.tone,
        reason: j.reason,
        contractExpiresWithLoan: false,
        urgent: j.tone === 'rose' || j.tone === 'amber',
        statsPending: j.verdict === 'Stats Pending',
      };
    });

  const all = [...loansOut, ...loansIn];
  const urgentCount = all.filter((i) => i.urgent).length;
  const contractRiskCount = loansOut.filter((i) => i.contractExpiresWithLoan).length;
  const totalActive = all.length;
  const headline =
    totalActive === 0
      ? 'No active loans in this save'
      : `${loansOut.length} out · ${loansIn.length} in${urgentCount > 0 ? ` · ${urgentCount} need a decision` : ''}`;

  return {
    loansOut: sortItems(loansOut),
    loansIn: sortItems(loansIn),
    totalActive,
    urgentCount,
    contractRiskCount,
    headline,
  };
}

function analystLine(i: LoanWatchItem): string {
  const club = i.otherClub ?? 'unknown club';
  const rel = i.direction === 'out' ? `at ${club}` : `from ${club}`;
  const ends =
    i.loanMonthsLeft !== null
      ? `, ${i.loanMonthsLeft} mo left`
      : i.loanEnd
        ? `, ends ${formatDisplayDate(i.loanEnd)}`
        : '';
  const risk = i.contractExpiresWithLoan ? ' [parent contract ends with loan]' : '';
  if (i.statsPending) {
    return `- ${i.name} (${i.position}) ${rel}${ends}; ${i.wageSplitLabel}; stats pending (Fast Sync) → ${i.verdict}${risk}`;
  }
  const rating = i.rating !== null ? i.rating.toFixed(2) : '--';
  return `- ${i.name} (${i.position}) ${rel}${ends}; ${i.wageSplitLabel}; ${i.apps} apps, ${formatPlayedMinutes(i.minutes)}, rating ${rating}, ${i.goals}G ${i.assists}A → ${i.verdict}${risk}`;
}

/** Plain-text block for the Analyst prompt; mirrors the Loan Watch cards exactly. */
export function formatLoanWatchForAnalyst(summary: LoanWatchSummary): string {
  const lines = [`Loan Watch: ${summary.headline}`];
  if (summary.loansOut.length > 0) {
    lines.push('Loans Out (our players away):');
    summary.loansOut.forEach((i) => lines.push(analystLine(i)));
  }
  if (summary.loansIn.length > 0) {
    lines.push('Loans In (borrowed players):');
    summary.loansIn.forEach((i) => lines.push(analystLine(i)));
  }
  return lines.join('\n');
}
