import type { PlayerRecord } from '../types/fm27';
import {
  ActiveTransferOffer,
  AgreedIncomingDeal,
  FinancialRunway,
  MonthlyFinance,
  RecruitmentTarget,
  SponsorshipDeal,
} from '../types/fmSave';
import type { SaveHistoryPoint } from '../services/saveCache';
import { formatDisplayDate } from './dateFormat';
import { MISSING_VALUE } from './displayValue';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatCompactWeeklyWageOrZero,
  formatSignedWeeklyWageDelta,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from './formatting';
import {
  isActiveClubPlayer,
  resolveClubWeeklyWageShare,
  type LoanSemanticsPlayer,
} from './loanSemantics';
import { formatClubMoney, formatSignedClubMoney, formatWeeklyAmount } from './moneyFormat';
import { buildPostDealBudgetLedger, type PostDealBudgetLedger } from './postDealBudgetLedger';
import { computeWeeklyStaffPayroll, formatWeeklyStaffPayroll } from './staffRatings';

export { formatClubMoney, formatSignedClubMoney, formatWeeklyAmount };

export type WageComplianceSeverity = 'under' | 'minor_over' | 'over' | 'unknown';

export interface CanonicalClubFinancesInput {
  financesBalance?: number | null;
  metaBalance?: number | null;
  monthlyFinances?: MonthlyFinance[] | null;
  balanceLabel?: string | null;
  wagePayrollWeekly?: number | null;
  wageBudgetWeekly?: number | null;
  wageSpendLabel?: string | null;
  transferBudgetRemaining?: number | null;
  financialRunway?: FinancialRunway | null;
  currencySymbol?: string;
}

export interface CanonicalClubFinances {
  currencySymbol: string;
  balanceNum: number | null;
  balanceLabel: string;
  isInDebt: boolean;
  wagePayrollWeekly: number | null;
  wageBudgetWeekly: number | null;
  wageHeadroomWeekly: number | null;
  wageVariancePct: number | null;
  wageComplianceSeverity: WageComplianceSeverity;
  isOverWageBudget: boolean;
  isMateriallyOverWageBudget: boolean;
  wageComplianceLabel: string;
  transferBudgetRemaining: number | null;
  monthlyBurnRate: number | null;
  monthlyBurnLabel: string;
  runwayMonths: number | null;
  runwayStatus: 'Critical' | 'Warning' | 'Healthy' | null;
}

/**
 * Parses signed money labels like "-£749K", "£-749K", "€-802K", "(£749K)", "£1.50M", "£12,400".
 */
export function parseSignedMoneyValue(label?: string | null): number | null {
  if (!label || label === '--') return null;
  const trimmed = label.trim();
  const isNeg = /^\(/.test(trimmed) || /^(?:[£€$]\s*)?[-−]/.test(trimmed);
  const cleaned = trimmed.replace(/[£€$,\s()]/g, '').replace(/^[-−+]/, '');
  const m = cleaned.match(/^([\d.]+)\s*([KMB])?$/i);
  if (!m) return null;
  let val = Number(m[1]);
  if (!Number.isFinite(val)) return null;
  const unit = (m[2] || '').toUpperCase();
  if (unit === 'B') val *= 1_000_000_000;
  else if (unit === 'M') val *= 1_000_000;
  else if (unit === 'K') val *= 1_000;
  return isNeg ? -val : val;
}

function scaleWageNumber(raw: string, unit?: string): number | null {
  const base = Number(raw.replace(/,/g, ''));
  if (!Number.isFinite(base)) return null;
  const suffix = (unit || '').toUpperCase();
  if (suffix === 'B') return Math.round(base * 1_000_000_000);
  if (suffix === 'M') return Math.round(base * 1_000_000);
  if (suffix === 'K') return Math.round(base * 1_000);
  return base;
}

/**
 * Parses weekly wage spend labels like "£10,257 / £10,203/wk (-£54/wk)",
 * legacy "£10,257 / £10,203 p/w (-£54 p/w)", or compact "€248K/wk".
 */
export function parseWageSpendTriple(label?: string | null): {
  payroll: number | null;
  budget: number | null;
} {
  if (!label) return { payroll: null, budget: null };
  const pairMatch = label.match(
    /[£€$]?\s*([\d,]+(?:\.\d+)?)\s*([KMB])?\s*\/\s*[£€$]?\s*([\d,]+(?:\.\d+)?)\s*([KMB])?/i,
  );
  if (pairMatch) {
    return {
      payroll: scaleWageNumber(pairMatch[1], pairMatch[2]),
      budget: scaleWageNumber(pairMatch[3], pairMatch[4]),
    };
  }
  const singleMatch = label.match(/[£€$]\s*([\d,]+(?:\.\d+)?)\s*([KMB])?/i);
  if (singleMatch) {
    return {
      payroll: scaleWageNumber(singleMatch[1], singleMatch[2]),
      budget: null,
    };
  }
  return { payroll: null, budget: null };
}

/**
 * Weekly wage formatting lives in `squadViewHelpers.formatWeeklyWage` (single source for UI and
 * Analyst). Do not add a second one here — that duplication is what audit §1 was about.
 */

/**
 * Resolves ONE canonical numeric balance so KPI cards, financial runway,
 * strategy bullets, and AI analyst prompts NEVER display conflicting numbers
 * (e.g., -£802K from save meta vs -£749K from club finances).
 *
 * Priority:
 * 1. Authoritative club finances table balance (`finances.balance`) — matches wage cap/payroll record.
 * 2. Latest monthly finance ledger balance (`monthlyFinances[last].balance`).
 * 3. Save header `meta.balance`.
 * 4. Parsed fallback `balanceLabel`.
 */
export function resolveCanonicalBalanceNum(input: {
  financesBalance?: number | null;
  metaBalance?: number | null;
  monthlyFinances?: MonthlyFinance[] | null;
  balanceLabel?: string | null;
}): number | null {
  if (typeof input.financesBalance === 'number' && Number.isFinite(input.financesBalance)) {
    return input.financesBalance;
  }
  if (input.monthlyFinances && input.monthlyFinances.length > 0) {
    const lastBal = input.monthlyFinances[input.monthlyFinances.length - 1]?.balance;
    if (typeof lastBal === 'number' && Number.isFinite(lastBal)) {
      return lastBal;
    }
  }
  if (typeof input.metaBalance === 'number' && Number.isFinite(input.metaBalance)) {
    return input.metaBalance;
  }
  return parseSignedMoneyValue(input.balanceLabel);
}

/**
 * Determines whether a weekly wage overrun is a tiny rounding/variance (e.g., -£54/wk = 0.5% of £10,203)
 * vs a genuine material wage-budget breach requiring player sales.
 */
export function classifyWageCompliance(
  wagePayrollWeekly: number | null,
  wageBudgetWeekly: number | null,
): {
  wageHeadroomWeekly: number | null;
  wageVariancePct: number | null;
  severity: WageComplianceSeverity;
  isOverWageBudget: boolean;
  isMateriallyOverWageBudget: boolean;
} {
  if (
    typeof wagePayrollWeekly !== 'number' ||
    !Number.isFinite(wagePayrollWeekly) ||
    typeof wageBudgetWeekly !== 'number' ||
    !Number.isFinite(wageBudgetWeekly)
  ) {
    return {
      wageHeadroomWeekly: null,
      wageVariancePct: null,
      severity: 'unknown',
      isOverWageBudget: false,
      isMateriallyOverWageBudget: false,
    };
  }

  const wageHeadroomWeekly = Math.round(wageBudgetWeekly - wagePayrollWeekly);
  const wageVariancePct =
    wageBudgetWeekly > 0
      ? Number(((Math.abs(wageHeadroomWeekly) / wageBudgetWeekly) * 100).toFixed(1))
      : null;

  if (wageHeadroomWeekly >= 0) {
    return {
      wageHeadroomWeekly,
      wageVariancePct,
      severity: 'under',
      isOverWageBudget: false,
      isMateriallyOverWageBudget: false,
    };
  }

  // Materiality threshold: <= max(£150/wk, 3% of cap) is a minor near-cap variance, not a fire-sale emergency
  const minorVarianceCeiling = Math.max(150, Math.round(wageBudgetWeekly * 0.03));
  const isMaterial = Math.abs(wageHeadroomWeekly) > minorVarianceCeiling;

  return {
    wageHeadroomWeekly,
    wageVariancePct,
    severity: isMaterial ? 'over' : 'minor_over',
    isOverWageBudget: true,
    isMateriallyOverWageBudget: isMaterial,
  };
}

export function formatWageComplianceSummary(
  wagePayrollWeekly: number | null,
  wageBudgetWeekly: number | null,
  currencySymbol: string = DEFAULT_CURRENCY_SYMBOL,
): string {
  const sym = (currencySymbol || DEFAULT_CURRENCY_SYMBOL) as CurrencySymbol;
  if (
    typeof wagePayrollWeekly === 'number' &&
    Number.isFinite(wagePayrollWeekly) &&
    typeof wageBudgetWeekly === 'number' &&
    Number.isFinite(wageBudgetWeekly)
  ) {
    const payrollCompact = formatCompactWeeklyWageOrZero(wagePayrollWeekly, sym).replace(
      /\/wk$/,
      '',
    );
    const budgetCompact = formatCompactWeeklyWageOrZero(wageBudgetWeekly, sym);
    const diffStr = formatSignedWeeklyWageDelta(
      Math.round(wageBudgetWeekly - wagePayrollWeekly),
      sym,
      'compact',
    );
    return `${payrollCompact} / ${budgetCompact} (${diffStr})`;
  }
  if (typeof wagePayrollWeekly === 'number' && Number.isFinite(wagePayrollWeekly)) {
    return formatCompactWeeklyWageOrZero(wagePayrollWeekly, sym);
  }
  return MISSING_VALUE;
}

export function resolveCanonicalClubFinances(
  input: CanonicalClubFinancesInput,
): CanonicalClubFinances {
  const currencySymbol =
    input.currencySymbol || resolveCurrencySymbol(input.balanceLabel, input.wageSpendLabel);
  const balanceNum = resolveCanonicalBalanceNum({
    financesBalance: input.financesBalance,
    metaBalance: input.metaBalance,
    monthlyFinances: input.monthlyFinances,
    balanceLabel: input.balanceLabel,
  });

  const parsedWages = parseWageSpendTriple(input.wageSpendLabel);
  const wagePayrollWeekly =
    typeof input.wagePayrollWeekly === 'number' && Number.isFinite(input.wagePayrollWeekly)
      ? input.wagePayrollWeekly
      : parsedWages.payroll;
  const wageBudgetWeekly =
    typeof input.wageBudgetWeekly === 'number' && Number.isFinite(input.wageBudgetWeekly)
      ? input.wageBudgetWeekly
      : parsedWages.budget;

  const compliance = classifyWageCompliance(wagePayrollWeekly, wageBudgetWeekly);
  const wageComplianceLabel =
    wagePayrollWeekly !== null
      ? formatWageComplianceSummary(wagePayrollWeekly, wageBudgetWeekly, currencySymbol)
      : input.wageSpendLabel && input.wageSpendLabel !== '--'
        ? input.wageSpendLabel
        : '--';

  const balanceLabel =
    balanceNum !== null
      ? formatClubMoney(balanceNum, currencySymbol)
      : input.balanceLabel && input.balanceLabel !== '--'
        ? input.balanceLabel
        : '--';

  const monthlyBurnRate =
    input.financialRunway && Number.isFinite(input.financialRunway.monthlyBurnRate)
      ? Math.round(input.financialRunway.monthlyBurnRate)
      : null;

  return {
    currencySymbol,
    balanceNum,
    balanceLabel,
    isInDebt: balanceNum !== null && balanceNum < 0,
    wagePayrollWeekly,
    wageBudgetWeekly,
    wageHeadroomWeekly: compliance.wageHeadroomWeekly,
    wageVariancePct: compliance.wageVariancePct,
    wageComplianceSeverity: compliance.severity,
    isOverWageBudget: compliance.isOverWageBudget,
    isMateriallyOverWageBudget: compliance.isMateriallyOverWageBudget,
    wageComplianceLabel,
    transferBudgetRemaining:
      typeof input.transferBudgetRemaining === 'number' &&
      Number.isFinite(input.transferBudgetRemaining)
        ? input.transferBudgetRemaining
        : null,
    monthlyBurnRate,
    monthlyBurnLabel:
      monthlyBurnRate !== null ? `${currencySymbol}${monthlyBurnRate.toLocaleString()}/mo` : '--',
    runwayMonths: input.financialRunway?.runwayMonths ?? null,
    runwayStatus: input.financialRunway?.status ?? null,
  };
}

export interface SquadWageSubtotal {
  count: number;
  knownWeekly: number;
  missingWageCount: number;
  /** Never presented as club payroll — it is the sum of individual player contracts. */
  label: string;
}

/**
 * Sum of individual player contracts, labelled as a squad subtotal only. FM27's finance
 * table Player Wage Bill is the canonical player wage figure; staff wages are separate.
 * This helper must never be rendered under a total-club-payroll label.
 */
export function computeSquadWageSubtotal(
  wages: ReadonlyArray<number | null | undefined> | null | undefined,
  currencySymbol: string = DEFAULT_CURRENCY_SYMBOL,
): SquadWageSubtotal {
  const list = wages ?? [];
  let knownWeekly = 0;
  let missingWageCount = 0;
  for (const wage of list) {
    if (typeof wage === 'number' && Number.isFinite(wage) && wage > 0) {
      knownWeekly += wage;
    } else {
      missingWageCount += 1;
    }
  }
  const sym = (currencySymbol || DEFAULT_CURRENCY_SYMBOL) as CurrencySymbol;
  const compactKnown = formatCompactWeeklyWageOrZero(knownWeekly, sym);
  const label =
    list.length === 0
      ? MISSING_VALUE
      : missingWageCount > 0
        ? `${compactKnown} known (${missingWageCount} of ${list.length} with no weekly wage — youth/amateur/loan)`
        : compactKnown;
  return { count: list.length, knownWeekly, missingWageCount, label };
}

export interface ClubFinancesPanelInput extends CanonicalClubFinancesInput {
  staff?: ReadonlyArray<{ wagePw?: number | null }> | null;
  playerWages?: ReadonlyArray<number | null | undefined> | null;
  sponsorships?: SponsorshipDeal[] | null;
  scoutingBudget?: number | null;
  scoutingBudgetRemaining?: number | null;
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
}

export interface SponsorshipPanelRow {
  name: string;
  type: string;
  annualValueLabel: string;
  start: string;
  expires: string;
  datesReordered: boolean;
}

export interface CashflowLedgerMonth {
  month: string;
  monthLabel: string;
  balance: number;
  balanceLabel: string;
  netCashflow: number;
  netLabel: string;
  totalIncome: number | null;
  totalIncomeLabel: string;
  totalExpenditure: number | null;
  totalExpenditureLabel: string;
  incomeExTransfers: number | null;
  incomeExTransfersLabel: string;
  expenditureExTransfers: number | null;
  netTransfers: number | null;
  netTransfersLabel: string;
  monthlyWageBill: number | null;
  monthlyWageBillLabel: string;
  nonWageCosts: number | null;
  nonWageCostsLabel: string;
  isLumpSumMonth: boolean;
}

export interface CashflowLumpSumMonth {
  monthLabel: string;
  totalIncome: number;
  totalIncomeLabel: string;
  netLabel: string;
}

export interface CashflowLedgerSummary {
  monthCount: number;
  hasDetailedBreakdown: boolean;
  latest: CashflowLedgerMonth | null;
  months: CashflowLedgerMonth[];
  totalNet: number | null;
  totalNetLabel: string;
  averageMonthlyNet: number | null;
  averageMonthlyNetLabel: string;
  ordinaryMonthsAvgNet: number | null;
  ordinaryMonthsAvgNetLabel: string;
  lumpSumMonths: CashflowLumpSumMonth[];
  /** Concise single-source-of-truth summary for the AI Analyst prompt. */
  analystSummaryLine: string | null;
}

export interface ClubFinancesPanelData {
  currencySymbol: string;
  cash: {
    balanceLabel: string;
    /** Raw canonical balance, for calculators that need a number rather than a label. */
    balanceAmount: number | null;
    isInDebt: boolean;
    monthlyNetAmount: number | null;
    monthlyBurnRate: number | null;
    monthlyNetLabel: string;
    averageMonthlyNetAmount: number | null;
    averageMonthlyNetLabel: string;
    runwayStatus: 'Critical' | 'Warning' | 'Healthy' | null;
    runwayMonths: number | null;
    runwayLabel: string;
    runwayWarning: string | null;
    scoutingBudgetLabel?: string;
    scoutingBudgetRemaining?: number | null;
  };
  cashflowLedger: CashflowLedgerSummary;
  payroll: {
    clubPayrollLabel: string;
    wagePayrollWeekly: number | null;
    wageBudgetLabel: string;
    wageBudgetWeekly: number | null;
    wageComplianceLabel: string;
    wageHeadroomLabel: string;
    wageHeadroomWeekly: number | null;
    wageSeverity: WageComplianceSeverity;
    staffPayrollLabel: string;
    staffPayrollWeekly: number | null;
    staffMissingWageCount: number;
    squadWageSubtotalLabel: string;
    squadWageSubtotalWeekly?: number | null;
    squadWageMissingCount: number;
    combinedKnownWeeklyPayroll: number | null;
    combinedKnownWeeklyPayrollLabel: string;
  };
  sponsorships: SponsorshipPanelRow[];
  postDealBudgetLedger?: PostDealBudgetLedger;
}

const SHORT_MONTH_NAMES = [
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
] as const;

/** Formats an ISO month date (`2027-08-01`) as `Aug 2027`. Leaves non-ISO labels unchanged. */
export function formatFinanceMonthLabel(month: string): string {
  const m = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(month.trim());
  if (!m) return month || '--';
  const idx = Number(m[2]) - 1;
  if (idx < 0 || idx > 11) return month;
  return `${SHORT_MONTH_NAMES[idx]} ${m[1]}`;
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;
}

/**
 * Builds the 12-month Money In vs Money Out cashflow ledger used by both the Hub Finances
 * panel and the AI Analyst context. Never invents missing income/expenditure numbers: when
 * an older cached save lacks detailed fields, `hasDetailedBreakdown` is false and missing
 * figures remain null / `--`.
 */
export function buildCashflowLedgerSummary(
  monthlyFinances: ReadonlyArray<MonthlyFinance> | null | undefined,
  currencySymbol: string = DEFAULT_CURRENCY_SYMBOL,
): CashflowLedgerSummary {
  const rawList = (monthlyFinances ?? []).filter(
    (m) => m && Number.isFinite(m.balance) && Number.isFinite(m.netCashflow),
  );
  if (rawList.length === 0) {
    return {
      monthCount: 0,
      hasDetailedBreakdown: false,
      latest: null,
      months: [],
      totalNet: null,
      totalNetLabel: '--',
      averageMonthlyNet: null,
      averageMonthlyNetLabel: '--',
      ordinaryMonthsAvgNet: null,
      ordinaryMonthsAvgNetLabel: '--',
      lumpSumMonths: [],
      analystSummaryLine: null,
    };
  }

  const incomeSamples = rawList
    .map((m) => finiteOrNull(m.totalIncome))
    .filter((v): v is number => v !== null && v >= 0)
    .sort((a, b) => a - b);
  const medianIncome =
    incomeSamples.length >= 3 ? incomeSamples[Math.floor(incomeSamples.length / 2)] : null;
  const lumpSumThreshold =
    medianIncome !== null ? Math.max(medianIncome * 3, medianIncome + 50_000) : null;

  let hasDetailedBreakdown = false;
  const months: CashflowLedgerMonth[] = rawList.map((m) => {
    const totalIncome = finiteOrNull(m.totalIncome);
    const totalExpenditure = finiteOrNull(m.totalExpenditure);
    const incomeExTransfers = finiteOrNull(m.incomeExTransfers);
    const expenditureExTransfers = finiteOrNull(m.expenditureExTransfers);
    const netTransfers = finiteOrNull(m.netTransfers);
    const monthlyWageBill = finiteOrNull(m.monthlyWageBill);
    if (totalIncome !== null || totalExpenditure !== null || monthlyWageBill !== null) {
      hasDetailedBreakdown = true;
    }

    const baseExpForNonWage =
      expenditureExTransfers ??
      (totalExpenditure !== null && (netTransfers === null || netTransfers === 0)
        ? totalExpenditure
        : null);
    const nonWageCosts =
      baseExpForNonWage !== null && monthlyWageBill !== null
        ? Math.max(0, baseExpForNonWage - monthlyWageBill)
        : null;

    const isLumpSumMonth =
      lumpSumThreshold !== null &&
      totalIncome !== null &&
      totalIncome > 0 &&
      totalIncome >= lumpSumThreshold;

    const netCashflow = Math.round(m.netCashflow);
    const balance = Math.round(m.balance);

    return {
      month: m.month,
      monthLabel: formatFinanceMonthLabel(m.month),
      balance,
      balanceLabel: formatClubMoney(balance, currencySymbol),
      netCashflow,
      netLabel: formatSignedClubMoney(netCashflow, currencySymbol),
      totalIncome,
      totalIncomeLabel: formatClubMoney(totalIncome, currencySymbol),
      totalExpenditure,
      totalExpenditureLabel: formatClubMoney(totalExpenditure, currencySymbol),
      incomeExTransfers,
      incomeExTransfersLabel: formatClubMoney(incomeExTransfers, currencySymbol),
      expenditureExTransfers,
      netTransfers,
      netTransfersLabel:
        netTransfers === null
          ? '--'
          : netTransfers === 0
            ? `${currencySymbol}0`
            : netTransfers > 0
              ? `-${formatClubMoney(netTransfers, currencySymbol)} spend`
              : `+${formatClubMoney(Math.abs(netTransfers), currencySymbol)} in`,
      monthlyWageBill,
      monthlyWageBillLabel: formatClubMoney(monthlyWageBill, currencySymbol),
      nonWageCosts,
      nonWageCostsLabel: formatClubMoney(nonWageCosts, currencySymbol),
      isLumpSumMonth,
    };
  });

  const latest = months[months.length - 1] ?? null;
  const totalNet = months.reduce((sum, m) => sum + m.netCashflow, 0);
  const averageMonthlyNet = Math.round(totalNet / months.length);
  const averageMonthlyNetLabel = `${formatSignedClubMoney(averageMonthlyNet, currencySymbol)}/mo`;

  const lumpSumMonths: CashflowLumpSumMonth[] = months
    .filter((m) => m.isLumpSumMonth && m.totalIncome !== null)
    .map((m) => ({
      monthLabel: m.monthLabel,
      totalIncome: m.totalIncome as number,
      totalIncomeLabel: m.totalIncomeLabel,
      netLabel: m.netLabel,
    }));

  const ordinaryMonths = months.filter((m) => !m.isLumpSumMonth);
  const ordinaryMonthsAvgNet =
    lumpSumMonths.length > 0 && ordinaryMonths.length > 0
      ? Math.round(
          ordinaryMonths.reduce((sum, m) => sum + m.netCashflow, 0) / ordinaryMonths.length,
        )
      : null;
  const ordinaryMonthsAvgNetLabel =
    ordinaryMonthsAvgNet !== null
      ? `${formatSignedClubMoney(ordinaryMonthsAvgNet, currencySymbol)}/mo`
      : '--';

  let analystSummaryLine: string | null = null;
  if (latest) {
    const parts: string[] = [];
    if (hasDetailedBreakdown && latest.totalIncome !== null && latest.totalExpenditure !== null) {
      const wageBits = [
        latest.monthlyWageBill !== null
          ? `Total Wages ${latest.monthlyWageBillLabel} (players+staff)`
          : null,
        latest.nonWageCosts !== null ? `Other Costs ${latest.nonWageCostsLabel}` : null,
      ].filter(Boolean);
      parts.push(
        `Cashflow (${latest.monthLabel}): In ${latest.totalIncomeLabel}, Out ${latest.totalExpenditureLabel}${
          wageBits.length > 0 ? ` [${wageBits.join(', ')}]` : ''
        }, Net ${latest.netLabel}`,
      );
    } else {
      parts.push(`Cashflow (${latest.monthLabel}): Net ${latest.netLabel}`);
    }
    parts.push(`${months.length}m Avg Net ${averageMonthlyNetLabel}`);
    if (lumpSumMonths.length > 0) {
      parts.push(
        `Lump-Sum Income Months (already in balance): ${lumpSumMonths
          .map((l) => `${l.monthLabel} (${l.totalIncomeLabel})`)
          .join(', ')}`,
      );
    }
    analystSummaryLine = parts.join(' | ');
  }

  return {
    monthCount: months.length,
    hasDetailedBreakdown,
    latest,
    months,
    totalNet,
    totalNetLabel: formatSignedClubMoney(totalNet, currencySymbol),
    averageMonthlyNet,
    averageMonthlyNetLabel,
    ordinaryMonthsAvgNet,
    ordinaryMonthsAvgNetLabel,
    lumpSumMonths,
    analystSummaryLine,
  };
}

const SPONSOR_PLACEHOLDERS = new Set(['', '--', 'unknown', 'n/a', 'none']);

const SPONSOR_TYPE_BY_CODE: Record<number, string> = {
  1: 'Main Kit',
  3: 'Stadium',
  4: 'General',
  6: 'Other Income',
  8: 'Away Kit',
  9: 'Additional Kit Sponsor',
  11: 'Back of Shirt',
  12: 'Shorts',
  13: 'Training Kit',
  19: 'Shirt Sleeve',
  22: 'Kit Manufacturer',
};

const SPONSOR_TYPE_BY_NAME: Record<string, string> = {
  MAIN_KIT: 'Main Kit',
  STADIUM: 'Stadium',
  GENERAL: 'General',
  OTHER_INCOME: 'Other Income',
  AWAY_KIT: 'Away Kit',
  ADDITIONAL_KIT_SPONSOR: 'Additional Kit Sponsor',
  BACK_OF_SHIRT: 'Back of Shirt',
  SHORTS: 'Shorts',
  TRAINING_KIT: 'Training Kit',
  SHIRT_SLEEVE: 'Shirt Sleeve',
  KIT_MANUFACTURER: 'Kit Manufacturer',
};

/** Maps fmsave's `SponsorType` IntEnum code or string label into plain English. */
export function formatSponsorKindLabel(kind: unknown): string | null {
  if (typeof kind === 'number' && Number.isFinite(kind)) {
    return SPONSOR_TYPE_BY_CODE[kind] ?? null;
  }
  if (typeof kind === 'string') {
    const trimmed = kind.trim();
    if (!trimmed || SPONSOR_PLACEHOLDERS.has(trimmed.toLowerCase())) return null;
    const mapped = SPONSOR_TYPE_BY_NAME[trimmed.toUpperCase()];
    if (mapped) return mapped;
    return trimmed;
  }
  if (kind && typeof kind === 'object') {
    const rec = kind as { label?: unknown; raw?: unknown };
    return formatSponsorKindLabel(rec.label) ?? formatSponsorKindLabel(rec.raw);
  }
  return null;
}

function isSponsorPlaceholder(value: unknown): boolean {
  return typeof value !== 'string' || SPONSOR_PLACEHOLDERS.has(value.trim().toLowerCase());
}

/**
 * fmsave emits sponsorship rows with snake_case dataclass fields (`annual_value`, `end`,
 * `dates_reordered`), while the app reads camelCase. Normalize once at this boundary so
 * the Hub panel and its usability filter see the same decoded deal.
 */
export function normalizeSponsorshipDeal(deal: SponsorshipDeal, index = 0): SponsorshipDeal {
  const raw = deal as Record<string, unknown>;
  const annualValue =
    typeof deal.annualValue === 'number'
      ? deal.annualValue
      : typeof raw.annual_value === 'number'
        ? raw.annual_value
        : null;
  const expires = !isSponsorPlaceholder(deal.expires)
    ? deal.expires
    : typeof raw.end === 'string' && raw.end.trim()
      ? raw.end
      : null;
  const start =
    typeof deal.start === 'string' ? deal.start : typeof raw.start === 'string' ? raw.start : null;
  const sponsor = typeof raw.sponsor === 'string' ? raw.sponsor.trim() : '';
  const decodedKind = formatSponsorKindLabel(raw.kind);
  const rawType = formatSponsorKindLabel(deal.type);
  const type = rawType || decodedKind || 'Sponsorship';
  const defaultName = type !== 'Sponsorship' ? type : `Sponsorship ${index + 1}`;

  return {
    ...deal,
    name: deal.name || sponsor || defaultName,
    type,
    annualValue,
    expires,
    start,
    dates_reordered: deal.dates_reordered === true || raw.dates_reordered === true,
  };
}

const UNREADABLE_SPONSOR_DATE = new Set(['', '--', 'unknown', 'n/a', 'none']);

/**
 * Keeps a sponsorship row only when it carries a real annual value or a real expiry.
 * Decoded saves often contain placeholder rows with neither, which used to render as
 * empty "Sponsorship 1 — exp --" cards.
 */
export function isUsableSponsorshipDeal(deal: SponsorshipDeal): boolean {
  const normalized = normalizeSponsorshipDeal(deal);
  const amount = normalized.annualValue;
  const hasAmount = typeof amount === 'number' && Number.isFinite(amount) && amount > 0;
  const expires = (normalized.expires ?? '').trim().toLowerCase();
  return hasAmount || !UNREADABLE_SPONSOR_DATE.has(expires);
}

export function filterUsableSponsorshipDeals(
  deals: readonly SponsorshipDeal[] | null | undefined,
): SponsorshipDeal[] | null {
  if (!deals) return null;
  return deals
    .map((deal, index) => normalizeSponsorshipDeal(deal, index))
    .filter(isUsableSponsorshipDeal);
}

/**
 * One row shape for the Hub Finances panel and the Analyst context, so a sponsorship
 * question gets the same names, amounts, expiry dates, and date-order warning.
 */
export function buildSponsorshipPanelRows(
  deals: readonly SponsorshipDeal[] | null | undefined,
  currencySymbol: string = DEFAULT_CURRENCY_SYMBOL,
): SponsorshipPanelRow[] {
  return (deals ?? []).map((deal, index) => {
    const normalized = normalizeSponsorshipDeal(deal, index);
    return {
      name: normalized.name || `Sponsorship ${index + 1}`,
      type: normalized.type || 'Sponsorship',
      annualValueLabel: formatClubMoney(normalized.annualValue ?? null, currencySymbol),
      start: formatDisplayDate(typeof normalized.start === 'string' ? normalized.start : null),
      expires: formatDisplayDate(normalized.expires),
      datesReordered: Boolean(normalized.dates_reordered),
    };
  });
}

/**
 * Sources a Finances panel can be built from, in the shape the app already holds after a
 * decode. Both the Hub panel and the share/export modal use this so a report can never
 * quote a different balance from the card on screen.
 */
export interface FinancesPanelSaveSources {
  hydratedSave?: {
    balanceLabel?: string | null;
    wageComplianceLabel?: string | null;
    financialRunway?: FinancialRunway | null;
    updatedStaff?: ReadonlyArray<{ wagePw?: number | null }> | null;
    agreedDeals?: ReadonlyArray<AgreedIncomingDeal> | null;
    activeTransferOffers?: ReadonlyArray<ActiveTransferOffer> | null;
    saveDateLabel?: string | null;
    decodedPayload?: {
      finances?: {
        balance?: number | null;
        wagePayrollWeekly?: number | null;
        wageBudgetWeekly?: number | null;
        transferBudgetRemaining?: number | null;
      } | null;
      meta?: {
        clubName?: string | null;
        balance?: number | null;
        scoutingBudget?: number | null;
        scoutingBudgetRemaining?: number | null;
      } | null;
      monthlyFinances?: MonthlyFinance[] | null;
      sponsorships?: ReadonlyArray<SponsorshipDeal> | null;
      agreedDeals?: ReadonlyArray<AgreedIncomingDeal> | null;
      activeTransferOffers?: ReadonlyArray<ActiveTransferOffer> | null;
      shortlistTargets?: ReadonlyArray<
        Pick<RecruitmentTarget, 'uid' | 'name' | 'currentWagePw' | 'demandedWageEur'>
      > | null;
    } | null;
  } | null;
  players: ReadonlyArray<
    Omit<LoanSemanticsPlayer, 'wagePw'> & {
      id?: string;
      uid?: number;
      name?: string;
      wagePw?: number | null;
    }
  >;
  staff?: ReadonlyArray<{ wagePw?: number | null }> | null;
  balanceLabel?: string | null;
  wageSpendLabel?: string | null;
  currencySymbol?: CurrencySymbol | null;
  priorSnapshots?: ReadonlyArray<SaveHistoryPoint> | null;
  saveDate?: string | null;
  clubName?: string | null;
}

/** Formats decoded club scouting budget & remaining headroom cleanly; returns `--` when absent. */
export function formatScoutingBudgetLabel(
  scoutingBudget?: number | null,
  scoutingBudgetRemaining?: number | null,
  currencySymbol: string = DEFAULT_CURRENCY_SYMBOL,
): string {
  const hasTotal =
    typeof scoutingBudget === 'number' && Number.isFinite(scoutingBudget) && scoutingBudget > 0;
  const hasRemaining =
    typeof scoutingBudgetRemaining === 'number' && Number.isFinite(scoutingBudgetRemaining);
  if (hasRemaining && hasTotal) {
    return `${formatClubMoney(scoutingBudgetRemaining, currencySymbol)} left of ${formatClubMoney(scoutingBudget, currencySymbol)}`;
  }
  if (hasRemaining) {
    return `${formatClubMoney(scoutingBudgetRemaining, currencySymbol)} left`;
  }
  if (hasTotal) {
    return formatClubMoney(scoutingBudget, currencySymbol);
  }
  return '--';
}

export function buildFinancesPanelFromSave(
  sources: FinancesPanelSaveSources,
): ClubFinancesPanelData {
  const decoded = sources.hydratedSave?.decodedPayload ?? null;
  return buildClubFinancesPanel({
    financesBalance: decoded?.finances?.balance ?? null,
    metaBalance: decoded?.meta?.balance ?? null,
    monthlyFinances: decoded?.monthlyFinances ?? null,
    balanceLabel: sources.hydratedSave?.balanceLabel ?? sources.balanceLabel ?? null,
    wagePayrollWeekly: decoded?.finances?.wagePayrollWeekly ?? null,
    wageBudgetWeekly: decoded?.finances?.wageBudgetWeekly ?? null,
    wageSpendLabel: sources.hydratedSave?.wageComplianceLabel ?? sources.wageSpendLabel ?? null,
    transferBudgetRemaining: decoded?.finances?.transferBudgetRemaining ?? null,
    financialRunway: sources.hydratedSave?.financialRunway ?? null,
    staff:
      (sources.staff && sources.staff.length > 0
        ? sources.staff
        : sources.hydratedSave?.updatedStaff) ?? [],
    playerWages: sources.players
      .map((player): LoanSemanticsPlayer => ({
        onLoan: player.onLoan,
        onTrial: player.onTrial,
        loanDetails: player.loanDetails,
        wagePw: player.wagePw ?? undefined,
      }))
      .filter(isActiveClubPlayer)
      .map(resolveClubWeeklyWageShare),
    sponsorships: filterUsableSponsorshipDeals(decoded?.sponsorships),
    scoutingBudget: decoded?.meta?.scoutingBudget ?? null,
    scoutingBudgetRemaining: decoded?.meta?.scoutingBudgetRemaining ?? null,
    currencySymbol: sources.currencySymbol ?? undefined,
    players: sources.players
      .filter(
        (p): p is typeof p & { name: string } => typeof p.name === 'string' && p.name.length > 0,
      )
      .map((p, idx) => ({
        id: p.id ?? String(p.uid ?? idx),
        uid: p.uid,
        name: p.name,
        wagePw: p.wagePw ?? 0,
        onTrial: p.onTrial,
        onLoan: p.onLoan,
        loanDetails: p.loanDetails,
      })),
    agreedDeals: sources.hydratedSave?.agreedDeals ?? decoded?.agreedDeals ?? null,
    activeTransferOffers:
      decoded?.activeTransferOffers ?? sources.hydratedSave?.activeTransferOffers ?? null,
    shortlistTargets: decoded?.shortlistTargets ?? null,
    priorSnapshots: sources.priorSnapshots ?? null,
    clubName: sources.clubName ?? decoded?.meta?.clubName ?? null,
    saveDate: sources.saveDate ?? sources.hydratedSave?.saveDateLabel ?? null,
  });
}

/**
 * Builds every number the Hub Finances panel shows. Both the UI and the Analyst read the
 * same `resolveCanonicalClubFinances` and `staffRatings` payroll selectors, so a wage or
 * balance question cannot get two answers.
 */
export function buildClubFinancesPanel(input: ClubFinancesPanelInput): ClubFinancesPanelData {
  const canonical = resolveCanonicalClubFinances(input);
  const currencySymbol = canonical.currencySymbol;
  const cashflowLedger = buildCashflowLedgerSummary(input.monthlyFinances, currencySymbol);
  const latestMonth = input.monthlyFinances?.[input.monthlyFinances.length - 1] ?? null;
  const monthlyNetAmount =
    latestMonth && Number.isFinite(latestMonth.netCashflow)
      ? Math.round(latestMonth.netCashflow)
      : null;
  const monthlyNetLabel =
    monthlyNetAmount === null
      ? '--'
      : `${monthlyNetAmount >= 0 ? '+' : ''}${formatClubMoney(
          monthlyNetAmount,
          currencySymbol,
        )}/mo`;

  const runwayStatus = canonical.runwayStatus;
  const runwayMonths = canonical.runwayMonths;
  const runwayLabel =
    runwayStatus === null
      ? '--'
      : `${runwayStatus}${
          runwayMonths !== null && runwayMonths < 999 ? ` · ${runwayMonths} months` : ''
        }`;
  const runwayWarning =
    runwayStatus === 'Critical'
      ? `Critical runway${runwayMonths !== null ? ` — ${runwayMonths} months left` : ''}. Cut wages or sell players now.`
      : runwayStatus === 'Warning'
        ? `Runway warning${runwayMonths !== null ? ` — ${runwayMonths} months remaining` : ''}. Plan sales or wage relief.`
        : null;

  const staffPayroll = computeWeeklyStaffPayroll(input.staff ?? []);
  const squadWages = computeSquadWageSubtotal(input.playerWages ?? [], currencySymbol);
  const combinedKnownWeeklyPayroll =
    canonical.wagePayrollWeekly !== null && staffPayroll.knownWeekly > 0
      ? Math.round(canonical.wagePayrollWeekly + staffPayroll.knownWeekly)
      : null;
  const sym = (currencySymbol || DEFAULT_CURRENCY_SYMBOL) as CurrencySymbol;
  const combinedKnownWeeklyPayrollLabel = formatCompactWeeklyWageOrZero(
    combinedKnownWeeklyPayroll,
    sym,
  );

  const wageHeadroomLabel =
    canonical.wageHeadroomWeekly === null
      ? '--'
      : canonical.wageHeadroomWeekly >= 0
        ? `${formatCompactWeeklyWageOrZero(canonical.wageHeadroomWeekly, sym)} under cap`
        : `${formatCompactWeeklyWageOrZero(Math.abs(canonical.wageHeadroomWeekly), sym)} over cap`;

  const sponsorships = buildSponsorshipPanelRows(input.sponsorships, currencySymbol);
  const scoutingBudgetRemaining =
    typeof input.scoutingBudgetRemaining === 'number' &&
    Number.isFinite(input.scoutingBudgetRemaining)
      ? Math.round(input.scoutingBudgetRemaining)
      : null;
  const scoutingBudgetLabel = formatScoutingBudgetLabel(
    input.scoutingBudget,
    scoutingBudgetRemaining,
    currencySymbol,
  );
  const postDealBudgetLedger = buildPostDealBudgetLedger({
    transferBudgetRemaining: canonical.transferBudgetRemaining,
    wagePayrollWeekly: canonical.wagePayrollWeekly,
    wageBudgetWeekly: canonical.wageBudgetWeekly,
    monthlyFinances: input.monthlyFinances ?? null,
    players: input.players ?? null,
    agreedDeals: input.agreedDeals ?? null,
    activeTransferOffers: input.activeTransferOffers ?? null,
    shortlistTargets: input.shortlistTargets ?? null,
    priorSnapshots: input.priorSnapshots ?? null,
    clubName: input.clubName ?? null,
    saveDate: input.saveDate ?? null,
    currencySymbol: sym,
  });

  return {
    currencySymbol,
    cash: {
      balanceLabel: canonical.balanceLabel,
      balanceAmount: canonical.balanceNum,
      isInDebt: canonical.isInDebt,
      monthlyNetAmount,
      monthlyBurnRate: canonical.monthlyBurnRate,
      monthlyNetLabel,
      averageMonthlyNetAmount: cashflowLedger.averageMonthlyNet,
      averageMonthlyNetLabel: cashflowLedger.averageMonthlyNetLabel,
      runwayStatus,
      runwayMonths,
      runwayLabel,
      runwayWarning,
      scoutingBudgetLabel,
      scoutingBudgetRemaining,
    },
    cashflowLedger,
    payroll: {
      clubPayrollLabel: formatCompactWeeklyWageOrZero(canonical.wagePayrollWeekly, sym),
      wagePayrollWeekly: canonical.wagePayrollWeekly,
      wageBudgetLabel: formatCompactWeeklyWageOrZero(canonical.wageBudgetWeekly, sym),
      wageBudgetWeekly: canonical.wageBudgetWeekly,
      wageComplianceLabel: canonical.wageComplianceLabel,
      wageHeadroomLabel,
      wageHeadroomWeekly: canonical.wageHeadroomWeekly,
      wageSeverity: canonical.wageComplianceSeverity,
      staffPayrollLabel: formatWeeklyStaffPayroll(staffPayroll, currencySymbol),
      staffPayrollWeekly: staffPayroll.knownWeekly > 0 ? staffPayroll.knownWeekly : null,
      staffMissingWageCount: staffPayroll.missingWageCount,
      squadWageSubtotalLabel: squadWages.label,
      squadWageSubtotalWeekly: squadWages.count > 0 ? squadWages.knownWeekly : null,
      squadWageMissingCount: squadWages.missingWageCount,
      combinedKnownWeeklyPayroll,
      combinedKnownWeeklyPayrollLabel,
    },
    sponsorships,
    postDealBudgetLedger,
  };
}
