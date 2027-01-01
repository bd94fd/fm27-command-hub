import { PlayerRecord } from '../types/fm27';
import { CompetitionRegistrationRules, DivisionBenchmarks } from '../types/fmSave';
import { resolveCanonicalClubFinances, WageComplianceSeverity } from './clubFinances';
import {
  MISSING_VALUE,
  formatClubMoney,
  formatCompactAnnualMoney,
  formatCompactWeeklyWageOrZero,
  formatDisplayDate,
  formatExactMoney,
  formatMonthlyMoney,
  formatPlayedMinutes,
  formatStarRating,
  formatWeeklyWage,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from './formatting';
import { readValidAttribute } from './attributeValidity';
import { isAgeAtMost } from './ageValidity';
import { formatAge } from './displayValue';
import {
  parseContractDate as parseContractDateShared,
  resolvePlayerContractMonthsLeft,
} from './contractExpiryHelper';
import { classifyPositionGroup } from './positionGroup';
import {
  parseFmPositions,
  parseFmPositionSet,
  type CanonicalFmPositionCode,
} from './fmPositionParser';
import {
  canRenewPlayerContract,
  isIncomingLoanPlayer,
  isLoanedOutSquadPlayer,
  resolveClubWeeklyWageShare,
  resolveIncomingLoanMonthsLeft,
} from './loanSemantics';
import { isMatchdayEligibleSquadPlayer } from './analystContextGuards';
import { partitionContractClausesAndBonuses } from './recruitmentHelpers';

export type TransferActionVerdict =
  | 'Renew Now'
  | 'Protect Youth Asset'
  | 'Sell / Transfer List'
  | 'Replace Before Selling'
  | 'Loan Out'
  | 'Let Expire'
  | 'Hold';

export type SquadTier = 'senior' | 'youth_reserve' | 'on_loan' | 'loaned_out' | 'on_trial';

export type PositionBucketCode = 'GK' | 'RB' | 'CB' | 'LB' | 'DM' | 'CM' | 'AM' | 'W' | 'ST';

export interface ClubFinancialInput {
  balanceNum?: number | null;
  wagePayrollWeekly?: number | null;
  wageBudgetWeekly?: number | null;
  transferBudgetRemaining?: number | null;
  balanceLabel?: string;
  wageSpendLabel?: string;
  monthlyBurnRate?: number | null;
  currencySymbol?: CurrencySymbol;
}

export interface ClubLeagueContextInput {
  competitionName?: string | null;
  leaguePosition?: number | null;
  totalClubs?: number | null;
  points?: number | null;
  played?: number | null;
  competitionRules?: CompetitionRegistrationRules | null;
  transferWindowOpen?: boolean | null;
  boardObjectiveSummary?: string | null;
  mentoringGroups?: ReadonlyArray<{
    members?: ReadonlyArray<string | null>;
    players?: ReadonlyArray<{ name?: string | null }>;
  }> | null;
  captainNames?: ReadonlyArray<string> | null;
}

export interface TransferAuditLeagueContextSource {
  decodedPayload?: {
    leagueStanding?: {
      competitionName?: string | null;
      position?: number | null;
      totalTeams?: number | null;
      points?: number | null;
      played?: number | null;
    } | null;
    transferWindows?: { isOpen?: boolean | null } | null;
    mentoring?: ClubLeagueContextInput['mentoringGroups'];
  } | null;
  divisionBenchmarks?: DivisionBenchmarks | null;
  competitionRules?: CompetitionRegistrationRules | null;
  governance?: {
    boardObjectives?: ReadonlyArray<{ target?: string | null }> | null;
    captaincy?: {
      captainName?: string | null;
      viceCaptainName?: string | null;
    } | null;
  } | null;
}

/**
 * Builds the canonical `ClubLeagueContextInput` shared across live tactical analyst
 * context and offline briefing so both paths hit the same `TRANSFER_AUDIT_CACHE`
 * entry and reuse `SHORTLIST_EVAL_CACHE`.
 */
export function buildTransferAuditLeagueContext(
  hydratedFmSave?: TransferAuditLeagueContextSource | null,
): ClubLeagueContextInput {
  const decoded = hydratedFmSave?.decodedPayload;
  const ls = decoded?.leagueStanding;
  const bench = hydratedFmSave?.divisionBenchmarks ?? null;
  return {
    competitionName:
      ls?.competitionName ??
      bench?.competitionName ??
      hydratedFmSave?.competitionRules?.competitionName ??
      null,
    leaguePosition: ls?.position ?? null,
    totalClubs: ls?.totalTeams ?? bench?.clubCount ?? null,
    points: ls?.points ?? null,
    played: ls?.played ?? null,
    competitionRules: hydratedFmSave?.competitionRules ?? null,
    transferWindowOpen:
      typeof decoded?.transferWindows?.isOpen === 'boolean' ? decoded.transferWindows.isOpen : null,
    boardObjectiveSummary: hydratedFmSave?.governance?.boardObjectives?.[0]?.target ?? null,
    mentoringGroups: decoded?.mentoring ?? null,
    captainNames: [
      hydratedFmSave?.governance?.captaincy?.captainName,
      hydratedFmSave?.governance?.captaincy?.viceCaptainName,
    ].filter((n): n is string => Boolean(n && n.trim())),
  };
}

export interface LeagueLevelCalibration {
  competitionName: string;
  clubTierLabel: string;
  standingContextLabel: string;
  starterAttrBaseline: number;
  standoutAttrBaseline: number;
  divisionMedianWeeklyWage: number | null;
  recruitmentApproachSummary: string;
}

export interface IncomingLoanPriorityItem {
  bucketCode: PositionBucketCode;
  bucketLabel: string;
  reason: 'Need Signing' | 'Replace High-Wage Backup' | 'Thin Senior Cover';
  targetRoles: string;
  maxWeeklyWageSharePw: number;
  recommendedWageSplitLabel: string;
  rationale: string;
}

export interface ClubLoanStrategySummary {
  headline: string;
  strategyNotes: string[];
  incomingLoanPriorities: IncomingLoanPriorityItem[];
  developmentLoansOut: PlayerTransferAdvice[];
  wageReliefLoanFallbacks: PlayerTransferAdvice[];
  activeLoansMonitor: PlayerTransferAdvice[];
  doNotLoanGuardrails: PlayerTransferAdvice[];
  leagueLoanRulesNote: string;
}

export interface ClubFinancialProfile {
  clubTierLabel: string;
  currencySymbol?: CurrencySymbol;
  balanceNum: number | null;
  balanceLabel: string;
  isInDebt: boolean;
  wagePayrollWeekly: number;
  wageBudgetWeekly: number | null;
  wageHeadroomWeekly: number | null;
  wageVariancePct: number | null;
  wageComplianceSeverity: WageComplianceSeverity;
  wageComplianceLabel: string;
  isOverWageBudget: boolean;
  isMateriallyOverWageBudget: boolean;
  transferBudgetRemaining?: number | null;
  monthlyBurnRate: number | null;
  strategyHeadline: string;
  strategyBullets: string[];
}

export type AbilityReadinessTier =
  'squad_star' | 'starter_level' | 'rotation_ready' | 'developing_prospect' | 'academy_raw';

export interface PlayerTransferAdvice {
  player: PlayerRecord;
  squadTier: SquadTier;
  primaryBucketCode: PositionBucketCode;
  abilityReadinessTier: AbilityReadinessTier;
  abilityReadinessLabel: string;
  clubWidePositionRank: number;
  verdict: TransferActionVerdict;
  priority: 'High' | 'Medium' | 'Low';
  monthsLeft: number | null;
  annualWage: number;
  tags: string[];
  headline: string;
  rationale: string;
  recommendedMove: string;
}

export interface PositionalSigningNeed {
  code: PositionBucketCode;
  label: string;
  /** Senior first-team primary-position active headcount (includes active incoming loans, excludes U21/youth/surplus). */
  currentCount: number;
  /** Senior primary + active incoming loans + First-Team Ready U21/Reserve active headcount (true internal first-team depth). */
  effectiveReadyCount: number;
  /** Senior primary + active incoming loans + senior secondary versatility cover count. */
  totalWithCoverCount: number;
  idealMin: number;
  idealMax: number;
  status: 'Need Signing' | 'Promote Internal' | 'Overstocked' | 'Balanced';
  hasSuccessionGap: boolean;
  /** Senior first-team players whose primary position is this bucket. */
  seniorPrimaryPlayers: PlayerRecord[];
  /** Senior first-team players whose primary position is elsewhere, offering versatility cover here. */
  secondaryCoverPlayers: PlayerRecord[];
  /** U21 / Reserve players whose Current Ability already meets First-Team rotation/starter level relative to the squad. */
  firstTeamReadyYouthPlayers: PlayerRecord[];
  /** U21 / Academy prospects still developing below First-Team rotation ability (e.g. 1.0★-2.5★ teenagers). */
  academyProspectPlayers: PlayerRecord[];
  /** Combined U21 / Youth / Reserve players at this primary bucket (firstTeamReadyYouthPlayers + academyProspectPlayers). */
  youthReservePlayers: PlayerRecord[];
  /** Active incoming loan players whose primary position is this bucket. */
  onLoanPlayers: PlayerRecord[];
  /** Combined primary-bucket roster (sorted by squad-relative strength for club-wide awareness). */
  players: PlayerRecord[];
  scoutProfile: string;
}

export interface DynamicSquadTierBenchmarks {
  p75PaidWeeklyWage: number;
  medianPaidWeeklyWage: number;
  p75AbilityStars: number;
  /** Average Current Ability (★) of the club's top-11 players. */
  top11AvgAbility: number;
  /** Current Ability (★) floor for First-Team Starter level relative to this squad. */
  firstTeamStarterFloor: number;
  /** Current Ability (★) floor for First-Team Rotation Ready level relative to this squad. */
  firstTeamRotationFloor: number;
  /** Highest Current Ability (★) in the squad. */
  squadBestAbility: number;
  divisionCompared: boolean;
  divisionDeficits: string[];
}

export interface SquadTransferAuditSummary {
  clubProfile: ClubFinancialProfile;
  leagueLevelCalibration: LeagueLevelCalibration;
  loanAdvice: ClubLoanStrategySummary;
  totalWeeklyWage: number;
  /** Projected weekly wage savings if recommended sales/exits complete (NOT yet banked). */
  potentialWeeklySavings: number;
  projectedWeeklySavings: number;
  /** Actual banked weekly savings from completed exits (separate from projected savings). */
  actualBankedWeeklySavings: number;
  expiringWithin12mCount: number;
  actionableNeedsCount: number;
  squadTierCounts: {
    senior: number;
    youthReserve: number;
    onLoan: number;
    loanedOut?: number;
    onTrial?: number;
  };
  countsByVerdict: Record<TransferActionVerdict, number>;
  playerAdvice: PlayerTransferAdvice[];
  positionalNeeds: PositionalSigningNeed[];
  successionGapCodes: string[];
  tierBenchmarks: DynamicSquadTierBenchmarks;
}

export function parseContractDate(raw: string): Date | null {
  return parseContractDateShared(raw);
}

function isPositivePersonality(p: PlayerRecord): boolean {
  const pers = (p.personality || '').toLowerCase();
  const det = readValidAttribute(p.attributes?.determination);
  return (
    pers.includes('model') ||
    pers.includes('professional') ||
    pers.includes('driven') ||
    pers.includes('resolute') ||
    pers.includes('spirited') ||
    pers.includes('determined') ||
    (det !== null && det >= 15)
  );
}

function isWeakPersonality(p: PlayerRecord): boolean {
  const pers = (p.personality || '').toLowerCase();
  const det = readValidAttribute(p.attributes?.determination);
  return (
    pers.includes('unambitious') ||
    pers.includes('casual') ||
    pers.includes('slack') ||
    pers.includes('temperamental') ||
    (det !== null && det <= 7)
  );
}

/**
 * Splits active club roster cleanly into Senior First-Team, U21/Youth/Reserve,
 * Loaned In (borrowed incoming players), Loaned Out (club-owned players away on loan),
 * and On Trial.
 */
export function classifySquadTier(p: PlayerRecord): SquadTier {
  if (p.onTrial === true) return 'on_trial';
  if (isLoanedOutSquadPlayer(p)) return 'loaned_out';
  if (isIncomingLoanPlayer(p)) return 'on_loan';
  if (typeof p.teamSlot === 'number' && p.teamSlot > 0) return 'youth_reserve';
  if (p.status === 'Youth') return 'youth_reserve';
  if (
    /youth|u21|u19|u18|reserve/i.test(p.contractDetails?.promisedPlayingTime || '') &&
    isAgeAtMost(p.age, 21)
  ) {
    return 'youth_reserve';
  }
  return 'senior';
}

const BUCKET_ORDER: PositionBucketCode[] = ['GK', 'RB', 'CB', 'LB', 'DM', 'CM', 'AM', 'W', 'ST'];

function getBucketFamiliarity(p: PlayerRecord, code: PositionBucketCode): number | null {
  const pr = p.positionRatings;
  if (!pr || !Object.values(pr).some((v) => typeof v === 'number' && v > 1)) {
    return null;
  }
  const lower: Record<string, number> = {};
  for (const [k, v] of Object.entries(pr)) {
    if (typeof v === 'number') lower[k.toLowerCase()] = v;
  }
  const maxOf = (...keys: string[]) => Math.max(0, ...keys.map((k) => lower[k] || 0));
  switch (code) {
    case 'GK':
      return maxOf('gk');
    case 'CB':
      return maxOf('dc', 'cb');
    case 'RB':
      return maxOf('dr', 'rb', 'wbr');
    case 'LB':
      return maxOf('dl', 'lb', 'wbl');
    case 'DM':
      return maxOf('dm');
    case 'CM':
      return maxOf('mc', 'cm');
    case 'AM':
      return maxOf('amc', 'am');
    case 'W':
      return maxOf('amr', 'aml', 'mr', 'ml', 'rw', 'lw');
    case 'ST': {
      const hasStKey = 'st' in lower || 'stc' in lower || 'cf' in lower;
      return hasStKey ? maxOf('st', 'stc', 'cf') : null;
    }
  }
}

const BUCKET_CANONICAL_CODES: Readonly<
  Record<PositionBucketCode, readonly CanonicalFmPositionCode[]>
> = {
  GK: ['GK'],
  CB: ['DC'],
  RB: ['DR', 'WBR'],
  LB: ['DL', 'WBL'],
  DM: ['DM'],
  CM: ['MC'],
  AM: ['AMC'],
  W: ['AMR', 'AML', 'MR', 'ML'],
  ST: ['ST'],
};

const CANONICAL_CODE_TO_BUCKET: Readonly<Record<CanonicalFmPositionCode, PositionBucketCode>> = {
  GK: 'GK',
  DC: 'CB',
  DR: 'RB',
  WBR: 'RB',
  DL: 'LB',
  WBL: 'LB',
  DM: 'DM',
  MC: 'CM',
  AMC: 'AM',
  AMR: 'W',
  AML: 'W',
  MR: 'W',
  ML: 'W',
  ST: 'ST',
};

function matchesPositionText(posUpper: string, code: PositionBucketCode): boolean {
  const parsed = parseFmPositionSet(posUpper);
  if (parsed.size === 0) return false;
  return BUCKET_CANONICAL_CODES[code].some((canonical) => parsed.has(canonical));
}

function matchesPositionBucket(p: PlayerRecord, code: PositionBucketCode): boolean {
  const fam = getBucketFamiliarity(p, code);
  if (fam !== null) {
    return fam >= 15;
  }
  return matchesPositionText(p.position || '', code);
}

/**
 * Assigns every player EXACTLY ONE primary position bucket so versatile multi-position
 * players are never double-counted as separate bodies across multiple positional lists.
 */
export function resolvePrimaryPositionBucket(p: PlayerRecord): PositionBucketCode {
  const parsedCodes = parseFmPositions(p.position);
  const primaryBucketFromText =
    parsedCodes.length > 0 ? CANONICAL_CODE_TO_BUCKET[parsedCodes[0]] : null;

  // 1. Check natural/highest familiarity ratings when available
  let bestCode: PositionBucketCode | null = null;
  let bestScore = -1;

  for (const code of BUCKET_ORDER) {
    const fam = getBucketFamiliarity(p, code);
    if (fam === null || fam <= 0) continue;
    const matchesPrimaryToken = primaryBucketFromText === code ? 1 : 0;
    // Small tie-break bonus (0.5) if this bucket is listed first in p.position
    const weighted = fam + matchesPrimaryToken * 0.5;
    if (weighted > bestScore) {
      bestScore = weighted;
      bestCode = code;
    }
  }

  if (bestCode !== null && bestScore >= 14) {
    return bestCode;
  }

  // 2. Fall back to the FIRST canonical position code in p.position
  if (primaryBucketFromText !== null) {
    return primaryBucketFromText;
  }

  return bestCode ?? 'CM';
}

function playerStrengthScore(p: PlayerRecord): number {
  const ratingBonus = typeof p.rating === 'number' && p.rating > 0 ? p.rating * 5 : 33;
  // Long-term squad building score: ability + potential + form (never temporary match condition)
  return (p.ability || 2.5) * 32 + (p.potential || p.ability || 2.5) * 6 + ratingBonus;
}

function percentileValue(sortedAsc: number[], pct: number, fallback: number): number {
  if (sortedAsc.length === 0) return fallback;
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.floor(sortedAsc.length * pct)));
  return sortedAsc[idx];
}

/**
 * Pure tier-agnostic squad benchmark helper (scales smoothly from £350/wk non-league
 * squads up to Premier League payrolls without any hardcoded €40M / €100M floors).
 */
export function computeDynamicSquadTierBenchmarks(
  players: PlayerRecord[],
  divisionBenchmarks?: DivisionBenchmarks | null,
): DynamicSquadTierBenchmarks {
  const activePlayers = players.filter((p) => isMatchdayEligibleSquadPlayer(p));
  const paidWages = activePlayers
    .map((p) => resolveClubWeeklyWageShare(p) ?? 0)
    .filter((w) => w > 0)
    .sort((a, b) => a - b);
  const abilities = activePlayers.map((p) => p.ability || 2.5).sort((a, b) => a - b);

  const medianPaidWeeklyWage = percentileValue(paidWages, 0.5, 200);
  const p75PaidWeeklyWage = percentileValue(paidWages, 0.75, 350);
  const p75AbilityStars = percentileValue(abilities, 0.75, 3.5);

  // Squad-relative First-Team ability benchmarks from active squad players (including incoming loans)
  const activeAbilitiesDesc = [...abilities].reverse();
  const top11 = activeAbilitiesDesc.slice(0, Math.min(11, activeAbilitiesDesc.length));
  const squadBestAbility = top11[0] ?? 4.0;
  const top11AvgAbility =
    top11.length > 0 ? Number((top11.reduce((s, v) => s + v, 0) / top11.length).toFixed(2)) : 3.5;
  const top11Asc = [...top11].sort((a, b) => a - b);
  // 25th percentile of the top-11 (approx 8th-9th best player in squad) sets First-Team Starter floor
  const rawStarterFloor = percentileValue(top11Asc, 0.25, 3.5);
  const firstTeamStarterFloor = Number(
    Math.min(4.5, Math.max(2.5, Math.round(rawStarterFloor * 2) / 2)).toFixed(1),
  );
  const firstTeamRotationFloor = Number(Math.max(2.5, firstTeamStarterFloor - 0.5).toFixed(1));

  const divisionDeficits: string[] = [];
  if (divisionBenchmarks?.byPositionGroup && activePlayers.length > 0) {
    const groups: Array<'GK' | 'DEF' | 'MID' | 'FWD'> = ['GK', 'DEF', 'MID', 'FWD'];
    for (const grp of groups) {
      const divGrp = divisionBenchmarks.byPositionGroup[grp];
      if (!divGrp || divGrp.sampleSize === 0) continue;
      const grpPlayers = activePlayers.filter((p) => classifyPositionGroup(p.position) === grp);
      if (grpPlayers.length === 0) continue;

      const checkKey: keyof PlayerRecord['attributes'] =
        grp === 'GK'
          ? 'reflexes'
          : grp === 'DEF'
            ? 'tackling'
            : grp === 'FWD'
              ? 'finishing'
              : 'passing';
      const divMedian = divGrp.medianAttributes[checkKey];
      if (typeof divMedian === 'number' && divMedian > 0) {
        const validValues = grpPlayers
          .map((p) => readValidAttribute(p.attributes?.[checkKey]))
          .filter((v): v is number => v !== null);
        if (validValues.length === 0) continue;
        const clubAvg = validValues.reduce((sum, v) => sum + v, 0) / validValues.length;
        if (clubAvg < divMedian - 1.2) {
          divisionDeficits.push(
            `${grp} ${checkKey} avg ${clubAvg.toFixed(1)} trails ${divisionBenchmarks.competitionName} median (${divMedian.toFixed(1)})`,
          );
        }
      }
    }
  }

  return {
    p75PaidWeeklyWage,
    medianPaidWeeklyWage,
    p75AbilityStars,
    top11AvgAbility,
    firstTeamStarterFloor,
    firstTeamRotationFloor,
    squadBestAbility,
    divisionCompared: Boolean(divisionBenchmarks?.byPositionGroup),
    divisionDeficits,
  };
}

export function classifyPlayerAbilityReadiness(
  player: Pick<PlayerRecord, 'ability' | 'potential' | 'age'>,
  benchmarks: Pick<
    DynamicSquadTierBenchmarks,
    'firstTeamStarterFloor' | 'firstTeamRotationFloor' | 'squadBestAbility'
  >,
  clubWidePositionRank = 99,
  starterSlots = 1,
): { tier: AbilityReadinessTier; label: string } {
  const ab = player.ability || 0;
  const starThreshold = Math.min(
    5.0,
    Math.max(benchmarks.firstTeamStarterFloor + 0.5, benchmarks.squadBestAbility - 0.5),
  );
  if (
    ab >= starThreshold &&
    ab >= 3.5 &&
    (clubWidePositionRank <= starterSlots || ab >= benchmarks.squadBestAbility)
  ) {
    return { tier: 'squad_star', label: 'Squad Star' };
  }
  if (
    ab >= benchmarks.firstTeamStarterFloor ||
    (clubWidePositionRank <= starterSlots && ab >= benchmarks.firstTeamRotationFloor)
  ) {
    return { tier: 'starter_level', label: 'Starter Level' };
  }
  if (ab >= benchmarks.firstTeamRotationFloor) {
    return { tier: 'rotation_ready', label: 'First-Team Ready' };
  }
  const developingFloor = Math.max(2.0, benchmarks.firstTeamRotationFloor - 1.0);
  if (ab >= developingFloor) {
    return { tier: 'developing_prospect', label: 'Developing' };
  }
  return { tier: 'academy_raw', label: 'Academy / Raw' };
}

const MAX_TRANSFER_AUDIT_CACHE_ENTRIES = 4;

interface TransferAuditCacheEntry {
  readonly key: string;
  readonly divisionBenchmarks: DivisionBenchmarks | null;
  readonly result: SquadTransferAuditSummary;
}

const TRANSFER_AUDIT_CACHE = new WeakMap<PlayerRecord[], TransferAuditCacheEntry[]>();

export function buildSquadTransferAudit(
  players: PlayerRecord[],
  saveDate: string,
  finances?: ClubFinancialInput,
  divisionBenchmarks?: DivisionBenchmarks | null,
  leagueContext?: ClubLeagueContextInput | null,
): SquadTransferAuditSummary {
  const normalizedBenchmarks = divisionBenchmarks ?? null;
  const key = `${saveDate}|${finances ? JSON.stringify(finances) : ''}|${leagueContext ? JSON.stringify(leagueContext) : ''}`;
  let cacheEntries = TRANSFER_AUDIT_CACHE.get(players);
  if (cacheEntries) {
    const hit = cacheEntries.find(
      (entry) => entry.key === key && entry.divisionBenchmarks === normalizedBenchmarks,
    );
    if (hit) return hit.result;
  } else {
    cacheEntries = [];
    TRANSFER_AUDIT_CACHE.set(players, cacheEntries);
  }
  const result = computeSquadTransferAudit(
    players,
    saveDate,
    finances,
    normalizedBenchmarks,
    leagueContext,
  );
  if (cacheEntries.length >= MAX_TRANSFER_AUDIT_CACHE_ENTRIES) {
    cacheEntries.shift();
  }
  cacheEntries.push({ key, divisionBenchmarks: normalizedBenchmarks, result });
  return result;
}

function computeSquadTransferAudit(
  players: PlayerRecord[],
  saveDate: string,
  finances?: ClubFinancialInput,
  divisionBenchmarks?: DivisionBenchmarks | null,
  leagueContext?: ClubLeagueContextInput | null,
): SquadTransferAuditSummary {
  const tierBenchmarks = computeDynamicSquadTierBenchmarks(players, divisionBenchmarks);
  const squadWeeklyWageSum = players.reduce(
    (sum, p) => sum + (resolveClubWeeklyWageShare(p) ?? 0),
    0,
  );

  // Single canonical financial source of truth
  const resolvedCurrency =
    finances?.currencySymbol ??
    resolveCurrencySymbol(finances?.balanceLabel, finances?.wageSpendLabel);
  const canonicalFinances = resolveCanonicalClubFinances({
    financesBalance: finances?.balanceNum ?? null,
    balanceLabel: finances?.balanceLabel ?? null,
    wagePayrollWeekly:
      typeof finances?.wagePayrollWeekly === 'number' && finances.wagePayrollWeekly > 0
        ? finances.wagePayrollWeekly
        : squadWeeklyWageSum > 0
          ? squadWeeklyWageSum
          : null,
    wageBudgetWeekly:
      typeof finances?.wageBudgetWeekly === 'number' && finances.wageBudgetWeekly > 0
        ? finances.wageBudgetWeekly
        : null,
    wageSpendLabel: finances?.wageSpendLabel ?? null,
    transferBudgetRemaining: finances?.transferBudgetRemaining ?? null,
    currencySymbol: resolvedCurrency,
  });

  const balanceNum = canonicalFinances.balanceNum;
  const balanceLabel = canonicalFinances.balanceLabel;
  const wagePayrollWeekly = canonicalFinances.wagePayrollWeekly ?? squadWeeklyWageSum;
  const wageBudgetWeekly = canonicalFinances.wageBudgetWeekly;
  const wageHeadroomWeekly = canonicalFinances.wageHeadroomWeekly;
  const wageVariancePct = canonicalFinances.wageVariancePct;
  const wageComplianceSeverity = canonicalFinances.wageComplianceSeverity;
  const isInDebt = canonicalFinances.isInDebt;
  const isOverWageBudget = canonicalFinances.isOverWageBudget;
  const isMateriallyOverWageBudget = canonicalFinances.isMateriallyOverWageBudget;
  const monthlyBurnRate =
    typeof finances?.monthlyBurnRate === 'number' && Number.isFinite(finances.monthlyBurnRate)
      ? Math.round(finances.monthlyBurnRate)
      : null;

  const scaleRef = wageBudgetWeekly || wagePayrollWeekly;
  const clubTierLabel =
    scaleRef >= 150_000
      ? 'Top-Flight Club'
      : scaleRef >= 30_000
        ? 'Mid-Tier Professional Club'
        : scaleRef >= 6_000
          ? 'Lower-League / Semi-Pro Club'
          : 'Grassroots / Non-League Club';

  const resolvedLeagueName =
    (leagueContext?.competitionName && leagueContext.competitionName !== '--'
      ? leagueContext.competitionName
      : null) ||
    divisionBenchmarks?.competitionName ||
    leagueContext?.competitionRules?.competitionName ||
    'Domestic Division';

  // Compute dynamic attribute baseline (1–20) from Division Benchmarks & Top-11 squad starters
  // so scouting targets, role floors, and tactical/loan advice ALWAYS match this club & league level!
  const divAttrSamples: number[] = [];
  const divWageSamples: number[] = [];
  if (divisionBenchmarks?.byPositionGroup) {
    for (const grp of ['GK', 'DEF', 'MID', 'FWD'] as const) {
      const b = divisionBenchmarks.byPositionGroup[grp];
      if (!b || b.sampleSize === 0) continue;
      if (typeof b.medianWeeklyWage === 'number' && b.medianWeeklyWage > 0) {
        divWageSamples.push(b.medianWeeklyWage);
      }
      for (const v of Object.values(b.medianAttributes || {})) {
        if (typeof v === 'number' && v > 0) divAttrSamples.push(v);
      }
    }
  }
  const top11Players = [...players]
    .filter((p) => isMatchdayEligibleSquadPlayer(p))
    .sort((a, b) => (b.ability || 0) - (a.ability || 0))
    .slice(0, Math.min(11, players.length));
  const squadCoreAttrSamples: number[] = [];
  for (const sp of top11Players) {
    const a = sp.attributes;
    if (!a) continue;
    for (const k of ['pace', 'stamina', 'passing', 'tackling', 'decisions', 'finishing'] as const) {
      const val = a[k];
      if (typeof val === 'number' && val > 0) squadCoreAttrSamples.push(val);
    }
  }
  divAttrSamples.sort((a, b) => a - b);
  squadCoreAttrSamples.sort((a, b) => a - b);
  divWageSamples.sort((a, b) => a - b);

  const fallbackTierAttr =
    scaleRef >= 150_000 ? 15 : scaleRef >= 30_000 ? 13 : scaleRef >= 6_000 ? 11 : 10;
  const rawBaselineAttr =
    divAttrSamples.length > 0
      ? divAttrSamples[Math.floor(divAttrSamples.length / 2)]
      : squadCoreAttrSamples.length > 0
        ? squadCoreAttrSamples[Math.floor(squadCoreAttrSamples.length / 2)]
        : fallbackTierAttr;
  const starterAttrBaseline = Math.max(9, Math.min(16, Math.round(rawBaselineAttr)));
  const standoutAttrBaseline = Math.min(18, starterAttrBaseline + 2);
  const divisionMedianWeeklyWage =
    divWageSamples.length > 0
      ? Math.round(divWageSamples[Math.floor(divWageSamples.length / 2)])
      : null;

  const posNum = leagueContext?.leaguePosition ?? null;
  const totalClubs = leagueContext?.totalClubs ?? divisionBenchmarks?.clubCount ?? 16;
  const standingContextLabel =
    posNum !== null && posNum > 0
      ? posNum <= 2
        ? `#${posNum} of ${totalClubs} in ${resolvedLeagueName} (Title / Automatic Promotion Push)`
        : posNum <= Math.max(5, Math.ceil(totalClubs * 0.35))
          ? `#${posNum} of ${totalClubs} in ${resolvedLeagueName} (Play-Off / Upper-Table Contender)`
          : posNum >= Math.max(totalClubs - 3, Math.floor(totalClubs * 0.8))
            ? `#${posNum} of ${totalClubs} in ${resolvedLeagueName} (Survival / Relegation Margin)`
            : `#${posNum} of ${totalClubs} in ${resolvedLeagueName} (Mid-Table Consolidation)`
      : leagueContext?.boardObjectiveSummary || `${resolvedLeagueName} (${clubTierLabel})`;

  const attrTarget = (offset = 0) => Math.max(8, Math.min(17, starterAttrBaseline + offset));

  // Classify every active player into Senior First-Team vs U21/Youth/Reserve vs Loaned In vs Loaned Out vs On Trial,
  // and assign EXACTLY ONE primary position bucket per player.
  const tierById = new Map<string, SquadTier>();
  const primaryBucketById = new Map<string, PositionBucketCode>();
  let seniorCount = 0;
  let youthReserveCount = 0;
  let onLoanCount = 0;
  let loanedOutCount = 0;
  let onTrialCount = 0;

  for (const p of players) {
    const tier = classifySquadTier(p);
    tierById.set(p.id, tier);
    primaryBucketById.set(p.id, resolvePrimaryPositionBucket(p));
    if (tier === 'senior') seniorCount += 1;
    else if (tier === 'youth_reserve') youthReserveCount += 1;
    else if (tier === 'on_trial') onTrialCount += 1;
    else if (tier === 'loaned_out') loanedOutCount += 1;
    else onLoanCount += 1;
  }

  // Compute 4-3-3 positional depth cleanly split by Senior Primary, Secondary Cover, U21/Youth, and On Loan
  // with scout attribute floors dynamically calibrated to THIS team & league level!
  const bucketDefs: Array<{
    code: PositionBucketCode;
    label: string;
    idealMin: number;
    idealMax: number;
    starterSlots: number;
    scoutProfile: string;
  }> = [
    {
      code: 'GK',
      label: 'Goalkeepers',
      idealMin: 2,
      idealMax: 3,
      starterSlots: 1,
      scoutProfile: `No-Nonsense / Line-Holding GK IP + GK OOP — Reflexes ≥ ${attrTarget(0)}, Decisions ≥ ${attrTarget(-1)}, Aerial/JR ≥ ${attrTarget(0)} (${resolvedLeagueName} standard)`,
    },
    {
      code: 'RB',
      label: 'Right-Backs',
      idealMin: 2,
      idealMax: 3,
      starterSlots: 1,
      scoutProfile: `Full-Back IP / Pressing or Holding FB OOP — Pace ≥ ${attrTarget(1)}, Acc ≥ ${attrTarget(1)}, Stamina ≥ ${attrTarget(0)}, Tackling ≥ ${attrTarget(0)}`,
    },
    {
      code: 'CB',
      label: 'Centre-Backs',
      idealMin: 4,
      idealMax: 5,
      starterSlots: 2,
      scoutProfile: `CB / Ball-Playing CB IP + Stopping/Covering CB OOP — Jumping Reach ≥ ${attrTarget(1)}, Tackling ≥ ${attrTarget(0)}, Pace ≥ ${attrTarget(0)}`,
    },
    {
      code: 'LB',
      label: 'Left-Backs',
      idealMin: 2,
      idealMax: 3,
      starterSlots: 1,
      scoutProfile: `Full-Back IP / Pressing or Holding FB OOP — Left-footed, Pace ≥ ${attrTarget(1)}, Stamina ≥ ${attrTarget(0)}, Tackling ≥ ${attrTarget(0)}`,
    },
    {
      code: 'DM',
      label: 'Defensive Mids',
      idealMin: 2,
      idealMax: 3,
      starterSlots: 1,
      scoutProfile: `DM / Half-Back IP + Screening DM OOP — Tackling ≥ ${attrTarget(0)}, Positioning ≥ ${attrTarget(0)}, Stamina ≥ ${attrTarget(0)}, Passing ≥ ${attrTarget(0)}`,
    },
    {
      code: 'CM',
      label: 'Central Mids',
      idealMin: 4,
      idealMax: 6,
      starterSlots: 2,
      scoutProfile: `Channel / Box-to-Box CM IP + Pressing / Wide CM OOP — Passing ≥ ${attrTarget(0)}, First Touch ≥ ${attrTarget(0)}, Work Rate ≥ ${attrTarget(1)}, Stamina ≥ ${attrTarget(0)}`,
    },
    {
      code: 'AM',
      label: 'Attacking Mids (AMC)',
      idealMin: 0,
      idealMax: 3,
      starterSlots: 1,
      scoutProfile: `Attacking Midfielder / Advanced Playmaker IP + Tracking AM OOP — Vision ≥ ${attrTarget(0)}, Off The Ball ≥ ${attrTarget(0)}, First Touch ≥ ${attrTarget(0)}`,
    },
    {
      code: 'W',
      label: 'Wingers / IFs',
      idealMin: 4,
      idealMax: 6,
      starterSlots: 2,
      scoutProfile: `Winger / Inside Forward IP + Tracking Winger OOP — Pace ≥ ${attrTarget(1)}, Acc ≥ ${attrTarget(1)}, Stamina ≥ ${attrTarget(0)}, Work Rate ≥ ${attrTarget(0)}`,
    },
    {
      code: 'ST',
      label: 'Strikers',
      idealMin: 2,
      idealMax: 4,
      starterSlots: 1,
      scoutProfile: `Poacher / Channel Forward IP + Outlet CF OOP — Finishing ≥ ${attrTarget(0)}, Off The Ball ≥ ${attrTarget(1)}, Pace ≥ ${attrTarget(1)}`,
    },
  ];

  const isSurplusToRequirements = (p: PlayerRecord): boolean =>
    p.status === 'Surplus' || /surplus/i.test(p.contractDetails?.promisedPlayingTime || '');

  const sortBucketPlayers = (list: PlayerRecord[]) =>
    [...list].sort((a, b) => {
      const aSurplus = isSurplusToRequirements(a);
      const bSurplus = isSurplusToRequirements(b);
      if (aSurplus !== bSurplus) return aSurplus ? 1 : -1;
      return playerStrengthScore(b) - playerStrengthScore(a);
    });

  const positionalNeeds: PositionalSigningNeed[] = bucketDefs.map((d) => {
    const seniorPrimaryPlayers = sortBucketPlayers(
      players.filter(
        (p) => tierById.get(p.id) === 'senior' && primaryBucketById.get(p.id) === d.code,
      ),
    );
    const secondaryCoverPlayers = sortBucketPlayers(
      players.filter(
        (p) =>
          tierById.get(p.id) === 'senior' &&
          primaryBucketById.get(p.id) !== d.code &&
          matchesPositionBucket(p, d.code),
      ),
    );
    const youthReservePlayers = sortBucketPlayers(
      players.filter(
        (p) => tierById.get(p.id) === 'youth_reserve' && primaryBucketById.get(p.id) === d.code,
      ),
    );
    const onLoanPlayers = sortBucketPlayers(
      players.filter(
        (p) => tierById.get(p.id) === 'on_loan' && primaryBucketById.get(p.id) === d.code,
      ),
    );

    const activeSeniorPrimary = seniorPrimaryPlayers.filter((p) => !isSurplusToRequirements(p));
    const activeOnLoanPrimary = onLoanPlayers.filter((p) => !isSurplusToRequirements(p));
    const activeSecondaryCover = secondaryCoverPlayers.filter((p) => !isSurplusToRequirements(p));
    const activeYouthReserve = youthReservePlayers.filter((p) => !isSurplusToRequirements(p));

    // Split U21 / Youth / Reserve players by squad-relative Current Ability:
    // First-Team Ready (3.0★+ / meets rotation floor — e.g. 22yo 3.5★) vs Academy/Developing (e.g. 16yo 1.0★/5.0★)
    const firstTeamReadyYouthPlayers: PlayerRecord[] = [];
    const academyProspectPlayers: PlayerRecord[] = [];
    for (const yp of youthReservePlayers) {
      const readiness = classifyPlayerAbilityReadiness(yp, tierBenchmarks);
      if (
        readiness.tier === 'squad_star' ||
        readiness.tier === 'starter_level' ||
        readiness.tier === 'rotation_ready'
      ) {
        firstTeamReadyYouthPlayers.push(yp);
      } else {
        academyProspectPlayers.push(yp);
      }
    }
    const activeFirstTeamReadyYouth = firstTeamReadyYouthPlayers.filter(
      (p) => !isSurplusToRequirements(p),
    );

    // Primary-bucket roster: senior primary first, then active incoming loans, then ready U21, then academy
    const combinedPrimaryRoster = [
      ...seniorPrimaryPlayers,
      ...onLoanPlayers,
      ...firstTeamReadyYouthPlayers,
      ...academyProspectPlayers,
    ];

    const isValidU23 = (p: PlayerRecord): boolean => isAgeAtMost(p.age, 23);

    const hasU23Cover =
      activeSeniorPrimary.some(isValidU23) ||
      activeYouthReserve.some(isValidU23) ||
      activeSecondaryCover.some(isValidU23);

    const hasSuccessionGap =
      activeSeniorPrimary.length > 0 &&
      activeSeniorPrimary.every((p) => p.age >= 28) &&
      !hasU23Cover;

    const currentCount = activeSeniorPrimary.length + activeOnLoanPrimary.length;
    const effectiveReadyCount = currentCount + activeFirstTeamReadyYouth.length;
    const totalWithCoverCount = currentCount + activeSecondaryCover.length;

    const status: PositionalSigningNeed['status'] =
      players.length === 0
        ? 'Balanced'
        : currentCount < d.idealMin
          ? effectiveReadyCount >= d.idealMin
            ? 'Promote Internal'
            : 'Need Signing'
          : currentCount > d.idealMax
            ? 'Overstocked'
            : 'Balanced';

    return {
      code: d.code,
      label: d.label,
      currentCount,
      effectiveReadyCount,
      totalWithCoverCount,
      idealMin: d.idealMin,
      idealMax: d.idealMax,
      status,
      hasSuccessionGap,
      seniorPrimaryPlayers,
      secondaryCoverPlayers,
      firstTeamReadyYouthPlayers,
      academyProspectPlayers,
      youthReservePlayers: [...firstTeamReadyYouthPlayers, ...academyProspectPlayers],
      onLoanPlayers,
      players: combinedPrimaryRoster,
      scoutProfile: d.scoutProfile,
    };
  });

  const successionGapCodes = positionalNeeds.filter((b) => b.hasSuccessionGap).map((b) => b.code);
  const thinBucketCodes = positionalNeeds
    .filter((b) => b.status === 'Need Signing')
    .map((b) => b.code);
  const promoteInternalBucketCodes = positionalNeeds
    .filter((b) => b.status === 'Promote Internal')
    .map((b) => b.code);
  const overstockedBucketCodes = positionalNeeds
    .filter((b) => b.status === 'Overstocked')
    .map((b) => b.code);
  const actionableNeedsCount = positionalNeeds.filter(
    (b) => b.status === 'Need Signing' || b.hasSuccessionGap,
  ).length;

  // Compute paid-player median wage (ignoring £0 youth/amateur/zero-cost loan deals and trialists)
  const paidWages = players
    .map((p) => resolveClubWeeklyWageShare(p) ?? 0)
    .filter((w) => w > 0)
    .sort((a, b) => a - b);
  const medianPaidWage = paidWages.length > 0 ? paidWages[Math.floor(paidWages.length / 2)] : 200;
  const highWageThreshold =
    paidWages.length > 0 ? paidWages[Math.floor(paidWages.length * 0.65)] : 300;

  const bucketByCode = new Map<PositionBucketCode, PositionalSigningNeed>(
    positionalNeeds.map((b) => [b.code, b]),
  );
  const starterSlotsByCode = new Map<PositionBucketCode, number>(
    bucketDefs.map((d) => [d.code, d.starterSlots]),
  );

  // Pure ability-first club-wide rank per bucket (across Senior + Loaned In + U21/Reserve active players)
  // so an 18-year-old 4.5★ phenom is immediately recognized as #1 at his position regardless of squad slot!
  const clubWideRankByPlayerId = new Map<string, number>();
  for (const bucket of positionalNeeds) {
    const activeClubAtBucket = [
      ...bucket.seniorPrimaryPlayers,
      ...bucket.onLoanPlayers,
      ...bucket.youthReservePlayers,
    ]
      .filter((pl) => !isSurplusToRequirements(pl))
      .sort((a, b) => {
        if ((b.ability || 0) !== (a.ability || 0)) {
          return (b.ability || 0) - (a.ability || 0);
        }
        return playerStrengthScore(b) - playerStrengthScore(a);
      });
    activeClubAtBucket.forEach((pl, idx) => {
      clubWideRankByPlayerId.set(pl.id, idx + 1);
    });
  }

  const getPlayerPrimaryBucketInfo = (p: PlayerRecord) => {
    const primaryCode = primaryBucketById.get(p.id) || 'CM';
    const bestBucket = bucketByCode.get(primaryCode) || null;
    const starterSlots = starterSlotsByCode.get(primaryCode) ?? 1;
    let bestRank = 1;
    if (bestBucket) {
      const idx = bestBucket.players.findIndex((cand) => cand.id === p.id);
      bestRank = idx >= 0 ? idx + 1 : bestBucket.players.length + 1;
    }
    const clubWidePositionRank = clubWideRankByPlayerId.get(p.id) ?? bestRank;
    return { bestBucket, bestRank, clubWidePositionRank, starterSlots, primaryCode };
  };

  const maxSquadMinutes = players.reduce((max, pl) => Math.max(max, pl.minutes || 0), 0);

  const findInternalYouthSuccessor = (
    p: PlayerRecord,
    bucket: PositionalSigningNeed | null,
  ): PlayerRecord | null => {
    if (!bucket) return null;
    // Search primary-bucket youth/reserves AND young first-team options (never temporary incoming loans)
    const pool = [...bucket.youthReservePlayers, ...bucket.seniorPrimaryPlayers];
    const playerClubWage = resolveClubWeeklyWageShare(p) ?? 0;
    const youthCands = pool
      .filter(
        (cand) =>
          cand.id !== p.id &&
          tierById.get(cand.id) !== 'on_loan' &&
          tierById.get(cand.id) !== 'loaned_out' &&
          tierById.get(cand.id) !== 'on_trial' &&
          !isSurplusToRequirements(cand) &&
          isAgeAtMost(cand.age, 22) &&
          cand.potential >= 3.5 &&
          cand.ability >= (p.ability || 2.5) - 1.0 &&
          (resolveClubWeeklyWageShare(cand) ?? 0) < playerClubWage,
      )
      .sort((a, b) => {
        // Prefer true U21 / youth-reserve prospects on lower wages ahead of already-senior 22yo backups
        const aIsTrueYouth =
          tierById.get(a.id) === 'youth_reserve' || isAgeAtMost(a.age, 21) ? 1 : 0;
        const bIsTrueYouth =
          tierById.get(b.id) === 'youth_reserve' || isAgeAtMost(b.age, 21) ? 1 : 0;
        if (bIsTrueYouth !== aIsTrueYouth) return bIsTrueYouth - aIsTrueYouth;
        return (
          (b.ability || 0) - (a.ability || 0) ||
          (b.potential || 0) - (a.potential || 0) ||
          (resolveClubWeeklyWageShare(a) ?? 0) - (resolveClubWeeklyWageShare(b) ?? 0)
        );
      });
    return youthCands[0] || null;
  };

  const youthSuccessorByPlayerId = new Map<string, PlayerRecord>();
  const activeMentoringNames = new Set<string>();
  for (const group of leagueContext?.mentoringGroups ?? []) {
    for (const rawMember of group?.members ?? []) {
      const cleaned = (rawMember || '').trim().toLowerCase();
      if (cleaned) activeMentoringNames.add(cleaned);
    }
    for (const member of group?.players ?? []) {
      const cleaned = (member?.name || '').trim().toLowerCase();
      if (cleaned) activeMentoringNames.add(cleaned);
    }
  }
  const captainNameSet = new Set<string>();
  for (const rawName of leagueContext?.captainNames ?? []) {
    const cleaned = (rawName || '').trim().toLowerCase();
    if (cleaned) captainNameSet.add(cleaned);
  }

  const playerAdvice: PlayerTransferAdvice[] = players.map((p) => {
    const squadTier = tierById.get(p.id) || 'senior';
    const monthsLeft =
      resolveIncomingLoanMonthsLeft(p) ?? resolvePlayerContractMonthsLeft(p, saveDate);
    const clubWeeklyWage = resolveClubWeeklyWageShare(p);
    const annualWage = clubWeeklyWage !== null && clubWeeklyWage > 0 ? clubWeeklyWage * 52 : 0;
    const annualWageLabel =
      annualWage > 0 ? formatCompactAnnualMoney(annualWage, resolvedCurrency) : MISSING_VALUE;
    const isSurplus = isSurplusToRequirements(p);
    const positivePers = isPositivePersonality(p);
    const weakPers = isWeakPersonality(p);
    const isMentor = p.age >= 26 && positivePers && squadTier === 'senior';
    const normalizedName = p.name.trim().toLowerCase();
    const isNamedCaptain =
      Boolean(p.isCaptain || p.isViceCaptain) || captainNameSet.has(normalizedName);
    const isActiveMentoringAnchor =
      squadTier === 'senior' &&
      !isSurplus &&
      positivePers &&
      activeMentoringNames.has(normalizedName);
    const leadershipScore = Number(p.attributes?.leadership ?? 0);
    const isSquadLeader =
      !isSurplus &&
      squadTier === 'senior' &&
      (isNamedCaptain || (positivePers && p.age >= 24 && leadershipScore >= 14));
    const goalInvolvements = (p.goals || 0) + (p.assists || 0);
    const isInFormPerformer =
      squadTier === 'senior' &&
      !isSurplus &&
      (p.minutes || 0) >= 270 &&
      typeof p.rating === 'number' &&
      Number.isFinite(p.rating) &&
      (p.rating >= 7.05 || (p.rating >= 6.95 && goalInvolvements >= 3));
    const isHighPotYouth =
      isAgeAtMost(p.age, 21) && (p.potential >= 3.5 || p.potential - p.ability >= 1.0);
    const isExpiringSoon = monthsLeft !== null && monthsLeft <= 11;

    const { bestBucket, bestRank, clubWidePositionRank, starterSlots, primaryCode } =
      getPlayerPrimaryBucketInfo(p);

    // Evaluate Current Ability strictly relative to THIS squad's First-Team level
    const readiness = classifyPlayerAbilityReadiness(
      p,
      tierBenchmarks,
      clubWidePositionRank,
      starterSlots,
    );
    const abilityReadinessTier = readiness.tier;
    const abilityReadinessLabel = readiness.label;

    // An 18-year-old who is #1 at his position or Squad Star / Starter-Level MUST be treated
    // as a First-Team Starter regardless of age or whether he is currently sitting in the U21 slot!
    const isEliteYoungStarter =
      !isSurplus &&
      squadTier !== 'on_loan' &&
      squadTier !== 'loaned_out' &&
      squadTier !== 'on_trial' &&
      isAgeAtMost(p.age, 21) &&
      (abilityReadinessTier === 'squad_star' ||
        (abilityReadinessTier === 'starter_level' && clubWidePositionRank <= starterSlots));

    const isFirstTeamReadyU21 =
      !isSurplus &&
      squadTier === 'youth_reserve' &&
      (abilityReadinessTier === 'squad_star' ||
        abilityReadinessTier === 'starter_level' ||
        abilityReadinessTier === 'rotation_ready');

    const isTrueStarter =
      !isSurplus &&
      squadTier !== 'on_loan' &&
      squadTier !== 'loaned_out' &&
      squadTier !== 'on_trial' &&
      ((squadTier === 'senior' && bestRank <= starterSlots) || isEliteYoungStarter);

    const isPrimaryBackup =
      !isSurplus &&
      ((squadTier === 'senior' && bestRank <= starterSlots + 1) ||
        (squadTier === 'youth_reserve' &&
          isFirstTeamReadyU21 &&
          clubWidePositionRank <= starterSlots + 1));

    const isDeepSurplusRank =
      squadTier === 'senior' &&
      bestBucket !== null &&
      bestRank > Math.max(starterSlots + 1, bestBucket.idealMin);
    const isProtectedDynamicsAnchor =
      !isSurplus &&
      squadTier === 'senior' &&
      !isDeepSurplusRank &&
      (isInFormPerformer ||
        isNamedCaptain ||
        (isSquadLeader && (p.minutes || 0) >= 180) ||
        (isActiveMentoringAnchor && (p.minutes || 0) >= 180));
    const isThinPositionCover =
      bestBucket !== null && bestBucket.effectiveReadyCount <= bestBucket.idealMin;
    const isOverstockedPos = bestBucket !== null && bestBucket.status === 'Overstocked';
    const youthSuccessor =
      squadTier === 'senior' ? findInternalYouthSuccessor(p, bestBucket) : null;
    if (youthSuccessor) {
      youthSuccessorByPlayerId.set(p.id, youthSuccessor);
    }

    const effectiveWeeklyWage = clubWeeklyWage ?? 0;
    const isHighEarner = effectiveWeeklyWage >= highWageThreshold && effectiveWeeklyWage > 0;
    const isPaidSenior =
      squadTier === 'senior' &&
      p.age >= 22 &&
      effectiveWeeklyWage >= Math.max(100, medianPaidWage * 0.7);
    const isAgingExpensiveBackup =
      squadTier === 'senior' && p.age >= 27 && isHighEarner && !isTrueStarter;
    const isAgingDecliningStarter =
      squadTier === 'senior' && p.age >= 32 && isHighEarner && youthSuccessor !== null;
    // Only treat a high-earning backup as genuinely unused once the season has enough games played
    // (never flag a 22-year-old #2 backup as surplus because of early-September rotation minutes)
    const isUnusedHighEarnerBackup =
      isHighEarner &&
      p.age >= 24 &&
      maxSquadMinutes >= 540 &&
      (p.minutes || 0) < Math.min(180, maxSquadMinutes * 0.15);

    const tags: string[] = [];
    if (squadTier === 'on_loan') tags.push('Loaned In');
    else if (squadTier === 'loaned_out') tags.push('Loaned Out');
    else if (squadTier === 'on_trial') tags.push('On Trial');
    else if (squadTier === 'youth_reserve') {
      tags.push(isFirstTeamReadyU21 ? 'U21 · First-Team Ready' : 'U21 / Academy');
    }
    if (abilityReadinessTier === 'squad_star') tags.push('Squad Star');
    else if (abilityReadinessTier === 'starter_level' && squadTier === 'youth_reserve') {
      tags.push('Starter Level');
    } else if (abilityReadinessTier === 'academy_raw') {
      tags.push('Academy Raw');
    }
    if (isSurplus) tags.push('Surplus To Requirements');
    if (isNamedCaptain) tags.push('Captain / Leader');
    else if (isSquadLeader) tags.push(`Leader (Ldr ${leadershipScore})`);
    if (isActiveMentoringAnchor) tags.push('Active Mentor');
    if (isInFormPerformer && typeof p.rating === 'number') {
      tags.push(`In-Form (${p.rating.toFixed(2)})`);
    }
    if (bestBucket) {
      const displayRank =
        squadTier === 'youth_reserve' && clubWidePositionRank <= starterSlots + 1
          ? clubWidePositionRank
          : bestRank;
      tags.push(`#${displayRank} ${bestBucket.code}`);
    }
    if (bestBucket?.hasSuccessionGap) tags.push('Succession Gap');
    if (isHighPotYouth) tags.push('Youth Asset');
    if (
      isFirstTeamReadyU21 &&
      (bestBucket?.status === 'Promote Internal' ||
        (bestBucket !== null && bestBucket.currentCount < bestBucket.idealMin) ||
        isEliteYoungStarter)
    ) {
      tags.push('Promote to First Team');
    }
    if (youthSuccessor && (p.age >= 24 || isSurplus) && (!isTrueStarter || isSurplus)) {
      tags.push(`Youth Ready: ${youthSuccessor.name}`);
    }
    const detDisplay = readValidAttribute(p.attributes.determination) ?? MISSING_VALUE;
    if (isMentor) tags.push(`Mentor (Det ${detDisplay})`);
    else if (positivePers) tags.push(`${p.personality} (Det ${detDisplay})`);
    else if (weakPers) tags.push(`Low Det (${detDisplay})`);
    if (isThinPositionCover && squadTier === 'senior') tags.push('Thin Depth');
    if (isOverstockedPos && squadTier === 'senior') tags.push('Overstocked Pos');
    if (p.morale) tags.push(`Morale: ${p.morale}`);
    if (p.contractDetails?.optionalExtensionYears && p.contractDetails.optionalExtensionYears > 0) {
      tags.push(`Club Option +${p.contractDetails.optionalExtensionYears}y`);
    }
    if (p.contractDetails?.releaseClauses && p.contractDetails.releaseClauses.length > 0) {
      const { releaseClauses } = partitionContractClausesAndBonuses(p.contractDetails);
      const validClauseAmounts = releaseClauses
        .map((rc) => rc.amount)
        .filter((amt): amt is number => typeof amt === 'number' && Number.isFinite(amt) && amt > 0);
      if (validClauseAmounts.length > 0) {
        const lowest = Math.min(...validClauseAmounts);
        tags.push(`Release Clause ${formatClubMoney(lowest, resolvedCurrency)}`);
      }
    }
    if (Array.isArray(p.activeSuspensions) && p.activeSuspensions.length > 0) {
      tags.push(`BANNED (${p.activeSuspensions[0].matchesRemaining}m)`);
    }

    let verdict: TransferActionVerdict = 'Hold';
    let priority: 'High' | 'Medium' | 'Low' = 'Low';
    let headline = '';
    let rationale = '';
    let recommendedMove = '';
    const resolvedPlayerWage = resolveClubWeeklyWageShare(p);

    // 0. Active Incoming Loans -> Track loan form & plan replacement cover before expiry
    // (never recommend renewing a parent-club contract, selling, transfer-listing, or loaning out)
    if (squadTier === 'on_loan') {
      verdict = 'Hold';
      const parentClubNote = p.loanDetails?.parentClub ? ` from ${p.loanDetails.parentClub}` : '';
      const clubWageShare = resolveClubWeeklyWageShare(p);
      const wageShareNote =
        clubWageShare !== null
          ? `, club wage ${formatWeeklyWage(clubWageShare, resolvedCurrency)}`
          : '';
      const positionCode = bestBucket?.code || p.position;
      const leavesCoverGap =
        bestBucket !== null &&
        bestBucket.idealMin > 0 &&
        bestBucket.currentCount - 1 < bestBucket.idealMin;
      if (isExpiringSoon) {
        tags.push('Loan Expiring');
        priority = monthsLeft !== null && monthsLeft <= 6 ? 'High' : 'Medium';
        headline = `Loaned in${parentClubNote} — expires in ${monthsLeft}m; plan ${positionCode} cover`;
        rationale = `Borrowed player (Age ${formatAge(p.age)}, ${formatStarRating(p.ability)}/${formatStarRating(p.potential)}${wageShareNote}).${leavesCoverGap && bestBucket ? ` Losing him when the loan ends drops ${bestBucket.code} depth to ${Math.max(0, bestBucket.currentCount - 1)}/${bestBucket.idealMin}.` : ' Returns to parent club when the loan ends.'}`;
        recommendedMove = `Track loan form and line up a permanent signing, internal promotion, or replacement loan at ${positionCode} before expiry (parent-club contract cannot be renewed here).`;
      } else {
        priority = 'Low';
        headline = `Loaned in${parentClubNote} — track form & squad contribution`;
        rationale = `Borrowed player (Age ${formatAge(p.age)}, ${formatStarRating(p.ability)}/${formatStarRating(p.potential)}${wageShareNote}${p.expires && p.expires !== '--' ? `, loan ends ${formatDisplayDate(p.expires)}` : ''}) contributing to current-season ${positionCode} depth.`;
        recommendedMove = `Track loan form and match minutes; plan ${positionCode} cover or explore a permanent move before the loan expires.`;
      }
    }
    // 0a. Players currently On Trial -> Evaluate before trial ends (never treat as permanent contracted squad)
    else if (squadTier === 'on_trial') {
      verdict = 'Hold';
      priority = 'Low';
      headline = `Currently On Trial — evaluate before trial ends`;
      rationale = `Age ${formatAge(p.age)} (${formatStarRating(p.ability)}/${formatStarRating(p.potential)}, trial ends ${formatDisplayDate(p.expires)}) is on a temporary trial, not a permanent club contract.`;
      recommendedMove = `Assess in training and friendlies; offer a ${formatExactMoney(0, resolvedCurrency)} free transfer if he upgrades the squad, or end trial.`;
    }
    // 0a2. Club-owned players currently Loaned Out -> Monitor loan minutes & reintegration (not matchday-available)
    else if (squadTier === 'loaned_out') {
      verdict = 'Hold';
      priority = 'Low';
      const retainedWageNote =
        resolvedPlayerWage !== null
          ? `, retained club wage ${formatWeeklyWage(resolvedPlayerWage, resolvedCurrency)}`
          : '';
      headline = `Currently Loaned Out — monitor development & loan minutes`;
      rationale = `Club-owned player away on loan (Age ${formatAge(p.age)}, ${formatStarRating(p.ability)}/${formatStarRating(p.potential)}${retainedWageNote}${p.expires && p.expires !== '--' ? `, contract ends ${formatDisplayDate(p.expires)}` : ''}) — unavailable for current matchday cover until recalled or loan ends.`;
      recommendedMove = `Monitor loan minutes, match ratings, and recall/reintegration timing before next season rather than counting him as active senior cover now.`;
    }
    // 0b. Elite Young First-Team Starter (e.g. an 18-year-old who is ALREADY our #1 / best player at his position!)
    else if (isEliteYoungStarter) {
      if (isExpiringSoon) {
        verdict = 'Renew Now';
        priority = 'High';
        const wageTarget =
          isInDebt || isMateriallyOverWageBudget
            ? Math.max(resolvedPlayerWage ?? 100, 120)
            : Math.round(((resolvedPlayerWage ?? 120) * 1.15) / 10) * 10;
        headline = `Key First-Team Starter (Age ${formatAge(p.age)}, ${formatStarRating(p.ability)}) expiring in ${monthsLeft}m — lock down immediately`;
        rationale = `Already #${clubWidePositionRank} ${bestBucket?.code || p.position} in the entire club (${formatStarRating(p.ability)} current vs ${tierBenchmarks.firstTeamStarterFloor.toFixed(1)}★ starter floor, ${formatStarRating(p.potential)} ceiling). Treat as a core First-Team Starter, not raw youth.`;
        recommendedMove = `Offer a long-term deal (+ optional club extension) around ${formatCompactWeeklyWageOrZero(wageTarget, resolvedCurrency)} immediately and start him in your First XI.`;
      } else {
        verdict = 'Hold';
        priority = squadTier === 'youth_reserve' ? 'High' : 'Low';
        headline =
          squadTier === 'youth_reserve'
            ? `Promote to Starting XI immediately — #${clubWidePositionRank} ${bestBucket?.code || p.position} in club (Age ${formatAge(p.age)}, ${formatStarRating(p.ability)})`
            : `Core First-Team Starter (Age ${formatAge(p.age)}, ${formatStarRating(p.ability)}/${formatStarRating(p.potential)}) — Build Around Him`;
        rationale = `Current Ability (${formatStarRating(p.ability)}) already meets/exceeds your First-Team starter standard (${tierBenchmarks.firstTeamStarterFloor.toFixed(1)}★ floor, squad top-11 avg ${formatStarRating(tierBenchmarks.top11AvgAbility)}). Despite being Age ${formatAge(p.age)}, he belongs in the Starting XI — do NOT bury in U21s or loan out.`;
        recommendedMove =
          squadTier === 'youth_reserve'
            ? `Move into the Senior First Team squad immediately and start at ${p.ipRole} (IP) / ${p.oopRole} (OOP).`
            : `Start weekly in ${p.ipRole} (IP) / ${p.oopRole} (OOP); build your positional succession around him.`;
      }
    }
    // 1. Protect High-Potential U21 Assets (below Starter-Level CA) expiring soon
    else if (isHighPotYouth && isExpiringSoon && !isSurplus) {
      verdict = 'Protect Youth Asset';
      priority = 'High';
      const wageTarget =
        isInDebt || isMateriallyOverWageBudget
          ? Math.max(resolvedPlayerWage ?? 80, 100)
          : Math.round(((resolvedPlayerWage ?? 100) * 1.1) / 10) * 10;
      headline = `Lock down ${abilityReadinessTier === 'rotation_ready' ? 'First-Team Ready U21' : 'U21 prospect'} before Bosman window (${monthsLeft}m left)`;
      rationale = `Age ${formatAge(p.age)}, ${formatStarRating(p.ability)} → ${formatStarRating(p.potential)} (${abilityReadinessLabel} vs ${tierBenchmarks.firstTeamRotationFloor.toFixed(1)}★ first-team floor; ${p.personality}, Det ${detDisplay}). High resale & first-team value for a ${clubTierLabel.toLowerCase()}.`;
      recommendedMove = `Offer a 3-year deal (+ 1-yr optional club extension) around ${formatCompactWeeklyWageOrZero(wageTarget, resolvedCurrency)} and ${abilityReadinessTier === 'rotation_ready' ? 'integrate into senior rotation' : 'put in a 3-player mentoring group'}.`;
    }
    // 2. First-Team Ready U21 / Reserve Players (e.g. 22yo 3.5★ or 19yo 3.0★) covering a senior gap -> Promote Now!
    else if (
      isFirstTeamReadyU21 &&
      !isExpiringSoon &&
      (bestBucket?.status === 'Promote Internal' ||
        (bestBucket !== null && bestBucket.currentCount < bestBucket.idealMin))
    ) {
      verdict = 'Hold';
      priority = 'High';
      headline = `First-Team Ready (${formatStarRating(p.ability)}, Age ${formatAge(p.age)}) — Promote into Senior ${bestBucket?.code || p.position} Rotation`;
      rationale = `Current Ability (${formatStarRating(p.ability)}/${formatStarRating(p.potential)}) already meets your First-Team rotation floor (${tierBenchmarks.firstTeamRotationFloor.toFixed(1)}★). Unlike raw academy teens, he is ready to fill your senior ${bestBucket?.label || p.position} gap at ${formatWeeklyWage(p.wagePw, resolvedCurrency)} with zero transfer fee.`;
      recommendedMove = `Promote from U21/Reserves to Senior First Team immediately (${p.ipRole} IP / ${p.oopRole} OOP) — removes need for an external signing.`;
    }
    // 3. Non-Expiring High-Potential Developing/Academy U21/U23 Prospects -> Loan Out (when blocked) vs Protect & Develop
    else if (
      (isHighPotYouth ||
        (squadTier === 'youth_reserve' &&
          p.age >= 18 &&
          isAgeAtMost(p.age, 23) &&
          p.potential >= 3.5 &&
          !isExpiringSoon)) &&
      !isSurplus &&
      !isTrueStarter
    ) {
      const seniorDepthMet =
        bestBucket !== null &&
        bestBucket.idealMin > 0 &&
        bestBucket.currentCount >= bestBucket.idealMin;
      if (abilityReadinessTier === 'academy_raw') {
        verdict = 'Protect Youth Asset';
        priority = 'Low';
        headline = `Academy prospect (${formatStarRating(p.ability)} now → ${formatStarRating(p.potential)} ceiling) — long-term U18/U21 development`;
        rationale = `Age ${formatAge(p.age)} academy player (${formatStarRating(p.ability)} current vs ${tierBenchmarks.firstTeamRotationFloor.toFixed(1)}★ ${resolvedLeagueName} first-team floor). Too raw for men's loan football yet — develop patiently in U18/U21 with mentoring.`;
        recommendedMove = `Keep in U18/U21 training & matches with a high-Determination mentor; consider a development loan once he reaches ${Math.max(2.0, tierBenchmarks.firstTeamRotationFloor - 1.0).toFixed(1)}★+.`;
      } else if (
        seniorDepthMet &&
        p.age >= 18 &&
        abilityReadinessTier === 'developing_prospect' &&
        (p.minutes || 0) < 180
      ) {
        verdict = 'Loan Out';
        priority = 'Medium';
        tags.push('Dev Loan Candidate');
        headline = `Development Loan (${formatStarRating(p.ability)} → ${formatStarRating(p.potential)}) — senior ${bestBucket?.code || p.position} pathway full`;
        rationale = `Age ${formatAge(p.age)} developing prospect (${formatStarRating(p.ability)} current vs ${tierBenchmarks.firstTeamRotationFloor.toFixed(1)}★ ${resolvedLeagueName} rotation floor; ${formatStarRating(p.potential)} ceiling). Senior ${bestBucket?.label || p.position} depth is already met (${bestBucket?.currentCount}/${bestBucket?.idealMin}), so 25+ senior starts on loan will accelerate his growth far faster than reserve cameos.`;
        recommendedMove = `Offer out for loan to a club one tier below ${resolvedLeagueName}: lock 'Regular Starter' playing time in ${p.ipRole} (IP), include a Recall Clause, and accept 0%–50% wage share (never sell).`;
      } else {
        verdict = 'Protect Youth Asset';
        priority = 'Medium';
        headline =
          abilityReadinessTier === 'rotation_ready'
            ? `First-Team Ready U21 (${formatStarRating(p.ability)} → ${formatStarRating(p.potential)}) — bridge into senior minutes`
            : `Protect & develop U21 asset (${formatStarRating(p.ability)} → ${formatStarRating(p.potential)} ceiling)`;
        rationale = `Age ${formatAge(p.age)} (${abilityReadinessLabel} vs ${tierBenchmarks.firstTeamRotationFloor.toFixed(1)}★ ${resolvedLeagueName} first-team floor; ${p.personality}, Det ${detDisplay}, ${formatWeeklyWage(p.wagePw, resolvedCurrency)}). Aligns with ${clubTierLabel.toLowerCase()} strategy to develop youth into first-team starters.`;
        recommendedMove =
          abilityReadinessTier === 'rotation_ready'
            ? `Give cup starts & senior bench minutes now (${p.ipRole} IP / ${p.oopRole} OOP) — ready to step in when senior cover exits.`
            : `Keep in club development pathway (U21 matches + cup rotation + senior mentoring group) — do NOT list as surplus.`;
      }
    }
    // 4. Expiring Contracts (<= 11m): Separate True Starters & In-Form Leaders (Renew) from Backups/Aging (Let Expire)
    else if (
      isExpiringSoon &&
      !(isSurplus && (resolvedPlayerWage ?? 0) > 0 && (monthsLeft === null || monthsLeft > 6))
    ) {
      const shouldRenew =
        !isSurplus &&
        ((isTrueStarter &&
          isAgeAtMost(p.age, 30) &&
          p.ability >= tierBenchmarks.firstTeamRotationFloor) ||
          ((isTrueStarter || isPrimaryBackup) &&
            isProtectedDynamicsAnchor &&
            isAgeAtMost(p.age, 31)) ||
          (isPrimaryBackup &&
            isAgeAtMost(p.age, 25) &&
            p.ability >= tierBenchmarks.firstTeamStarterFloor &&
            !isOverstockedPos));

      if (shouldRenew) {
        verdict = 'Renew Now';
        priority = monthsLeft !== null && monthsLeft <= 6 ? 'High' : 'Medium';
        const wageCap =
          isInDebt || isMateriallyOverWageBudget
            ? (resolvedPlayerWage ?? 150)
            : Math.round(((resolvedPlayerWage ?? 150) * 1.1) / 10) * 10;
        const dynamicsReasons: string[] = [];
        if (isNamedCaptain || isSquadLeader) dynamicsReasons.push('dressing-room leadership');
        if (isActiveMentoringAnchor) dynamicsReasons.push('active mentoring influence');
        if (isInFormPerformer && typeof p.rating === 'number') {
          dynamicsReasons.push(
            `strong ${p.rating.toFixed(2)} season form (${p.goals}G/${p.assists}A)`,
          );
        }
        const dynamicsNote =
          dynamicsReasons.length > 0 ? ` Protected for ${dynamicsReasons.join(' + ')}.` : '';
        headline = `Core #${clubWidePositionRank} ${bestBucket?.code || p.position} expiring in ${monthsLeft}m — renew on disciplined terms`;
        rationale = `${formatStarRating(p.ability)}/${formatStarRating(p.potential)} (${abilityReadinessLabel} for ${resolvedLeagueName}, ${p.personality}, Det ${detDisplay}).${dynamicsNote} ${isInDebt ? 'Because the club is in debt, hold wages flat.' : 'Prevent a free Bosman exit.'}`;
        recommendedMove = `Offer a ${p.age >= 29 ? '1-year' : '2-year'} extension capped at ≤ ${formatCompactWeeklyWageOrZero(wageCap, resolvedCurrency)} (no automatic yearly wage-rise clause).`;
      } else {
        verdict = 'Let Expire';
        priority =
          isSurplus || isHighEarner || isInDebt || isMateriallyOverWageBudget ? 'High' : 'Medium';
        headline = `Keep until contract ends in ${monthsLeft}m — free ${formatWeeklyWage(p.wagePw, resolvedCurrency)} exit`;
        rationale = `#${bestRank} ${bestBucket?.code || p.position} (Age ${formatAge(p.age)}, ${formatStarRating(p.ability)}/${formatStarRating(p.potential)}, ${formatWeeklyWage(p.wagePw, resolvedCurrency)} = ${annualWageLabel}${isSurplus ? ', marked Surplus To Requirements' : ''}). ${youthSuccessor ? `${youthSuccessor.name} (Age ${formatAge(youthSuccessor.age)}, ${formatStarRating(youthSuccessor.ability)}/${formatStarRating(youthSuccessor.potential)}, ${formatWeeklyWage(youthSuccessor.wagePw, resolvedCurrency)}) is ready to step up.` : 'Not worth committing fresh wages while managing club finances.'}`;
        const succIsTrueYouth =
          youthSuccessor !== null &&
          (tierById.get(youthSuccessor.id) === 'youth_reserve' ||
            isAgeAtMost(youthSuccessor.age, 21));
        recommendedMove = youthSuccessor
          ? `Keep for squad depth until ${formatDisplayDate(p.expires)}, then let expire and ${succIsTrueYouth ? 'promote' : 'hand minutes to'} ${youthSuccessor.name} (already on payroll at ${formatWeeklyWage(youthSuccessor.wagePw, resolvedCurrency)} — clears ${formatWeeklyWage(p.wagePw, resolvedCurrency)} when ${p.name} departs).`
          : `Keep as cheap cover until ${formatDisplayDate(p.expires)}, then let contract expire (or accept any small Jan fee to clear ${formatWeeklyWage(p.wagePw, resolvedCurrency)} early).`;
      }
    }
    // 5. Sell / Transfer List vs Replace Before Selling (Surplus To Requirements OR Paid Senior Backups / Overstocked Senior Depth — protecting in-form leaders & active mentors)
    else if (
      isSurplus ||
      (!isProtectedDynamicsAnchor &&
        isPaidSenior &&
        ((!isTrueStarter &&
          (isDeepSurplusRank ||
            isAgingExpensiveBackup ||
            isOverstockedPos ||
            isUnusedHighEarnerBackup)) ||
          isAgingDecliningStarter))
    ) {
      const succIsTrueYouth =
        youthSuccessor !== null &&
        (tierById.get(youthSuccessor.id) === 'youth_reserve' ||
          isAgeAtMost(youthSuccessor.age, 21));

      if (isThinPositionCover && !youthSuccessor && !isSurplus) {
        verdict = 'Replace Before Selling';
        priority = 'High';
        headline = `Sell ${formatWeeklyWage(p.wagePw, resolvedCurrency)} backup AFTER signing cheaper ${bestBucket?.code || p.position} cover`;
        rationale = `Earning ${formatWeeklyWage(p.wagePw, resolvedCurrency)} (${annualWageLabel}) as #${bestRank} ${bestBucket?.code || p.position} (Age ${formatAge(p.age)}, ${formatStarRating(p.ability)}), which strains ${isInDebt ? 'your negative balance' : 'your wage budget'} — but ready depth is thin here (${bestBucket?.effectiveReadyCount}/${bestBucket?.idealMin}) with no U21 ready.`;
        recommendedMove = `Line up a cheaper free-agent or zero-fee parent-club loan replacement at ${bestBucket?.code || p.position} first, then sell via TransferRoom to clear ${formatWeeklyWage(p.wagePw, resolvedCurrency)}.`;
      } else {
        verdict = 'Sell / Transfer List';
        priority = 'High';
        if ((resolvedPlayerWage ?? 0) >= Math.max(120, medianPaidWage * 0.7)) {
          tags.push('Loan Wage-Relief Option');
        }
        headline = youthSuccessor
          ? succIsTrueYouth
            ? `Sell ${isSurplus ? 'surplus' : 'backup'} (${formatWeeklyWage(p.wagePw, resolvedCurrency)}) & promote youth ${youthSuccessor.name} (${formatWeeklyWage(youthSuccessor.wagePw, resolvedCurrency)})`
            : `Sell ${isSurplus ? 'surplus' : 'backup'} (${formatWeeklyWage(p.wagePw, resolvedCurrency)}) & back ${youthSuccessor.name} (${formatWeeklyWage(youthSuccessor.wagePw, resolvedCurrency)})`
          : `Transfer list ${isSurplus ? 'Surplus To Requirements player' : 'surplus senior depth'} to cut ${formatWeeklyWage(p.wagePw, resolvedCurrency)} (${annualWageLabel})`;
        rationale = `${isSurplus ? 'Marked Surplus To Requirements in squad standing. ' : ''}#${bestRank} ${bestBucket?.code || p.position} ${isTrueStarter ? 'option' : 'backup'} (Age ${formatAge(p.age)}, ${formatStarRating(p.ability)}/${formatStarRating(p.potential)}${weakPers ? `, Det ${detDisplay}` : ''}). ${isOverstockedPos ? `${bestBucket?.label} senior primary depth is overstocked (${bestBucket?.currentCount} vs ideal ${bestBucket?.idealMin}–${bestBucket?.idealMax}). ` : ''}${isInDebt || isMateriallyOverWageBudget ? 'Offloading these wages directly reduces club debt & monthly burn without weakening your Starting XI.' : 'Frees wage budget for priority upgrades.'}`;
        recommendedMove = youthSuccessor
          ? `Transfer list & offer via TransferRoom (or loan out at 50%–100% wage share if cash bids stall at ${resolvedLeagueName} level); hand his backup minutes to ${youthSuccessor.name} (${formatStarRating(youthSuccessor.ability)}/${formatStarRating(youthSuccessor.potential)}, already on payroll at ${formatWeeklyWage(youthSuccessor.wagePw, resolvedCurrency)}) to clear ${formatWeeklyWage(p.wagePw, resolvedCurrency)} (${annualWageLabel}) with no replacement fee.`
          : `Transfer list & offer via TransferRoom (if permanent buyers stall, accept a 50%–100% wage-contribution loan to clear ${formatWeeklyWage(p.wagePw, resolvedCurrency)} once completed).`;
      }
    }
    // 6. Hold (Core starters, in-form leaders/mentors, First-Team Ready U21 depth, Academy depth, or balanced senior depth)
    else {
      verdict = 'Hold';
      priority = 'Low';
      const dynamicsHighlights: string[] = [];
      if (isInFormPerformer && typeof p.rating === 'number') {
        dynamicsHighlights.push(
          `${p.rating.toFixed(2)} avg rating (${p.goals}G/${p.assists}A in ${formatPlayedMinutes(p.minutes)})`,
        );
      }
      if (isNamedCaptain || isSquadLeader) {
        dynamicsHighlights.push('dressing-room leadership');
      }
      if (isActiveMentoringAnchor) {
        dynamicsHighlights.push('active mentoring influence');
      }
      headline = isTrueStarter
        ? `Core #${clubWidePositionRank} ${bestBucket?.code || p.position} Starter — Keep (${p.expires === 'N/A' ? 'Non-contract' : `exp ${formatDisplayDate(p.expires)}`})`
        : isProtectedDynamicsAnchor && dynamicsHighlights.length > 0
          ? `Keep for form & squad dynamics (#${bestRank} ${bestBucket?.code || p.position} · ${dynamicsHighlights[0]})`
          : isMentor
            ? `Senior mentor (#${bestRank} ${bestBucket?.code || p.position} · ${p.personality})`
            : isFirstTeamReadyU21
              ? `First-Team Ready U21/Reserve (${formatStarRating(p.ability)}, Age ${formatAge(p.age)}) — ready for senior bench/rotation`
              : squadTier === 'youth_reserve'
                ? `${abilityReadinessLabel} U21/Academy (${formatStarRating(p.ability)}/${formatStarRating(p.potential)}, Age ${formatAge(p.age)})`
                : `Balanced senior depth (#${bestRank} ${bestBucket?.code || p.position} · exp ${formatDisplayDate(p.expires)})`;
      rationale = `${formatStarRating(p.ability)}/${formatStarRating(p.potential)} (${abilityReadinessLabel} vs ${tierBenchmarks.firstTeamRotationFloor.toFixed(1)}★ ${resolvedLeagueName} floor), Age ${formatAge(p.age)}, ${formatWeeklyWage(p.wagePw, resolvedCurrency)} (${p.personality}, Det ${detDisplay})${
        isTrueStarter
          ? ' — first-choice starter protected for squad stability.'
          : isProtectedDynamicsAnchor && dynamicsHighlights.length > 0
            ? ` — kept for ${dynamicsHighlights.join(', ')}; selling purely on wage would hurt pitch output and dressing-room morale.`
            : isMentor
              ? ' — strong mentoring anchor for U21 prospects.'
              : isFirstTeamReadyU21
                ? ' — already at First-Team rotation quality in U21/Reserves.'
                : ' — fits squad & budget structure.'
      }`;
      recommendedMove =
        isProtectedDynamicsAnchor && (isActiveMentoringAnchor || isMentor)
          ? `Keep in first-team rotation and mentoring leadership; review wages only next window if form dips.`
          : isMentor
            ? `Keep in squad and anchor a 3-player mentoring group with 2 U21 prospects.`
            : isFirstTeamReadyU21
              ? `Keep ready for senior matchday call-ups or promote if a senior ${bestBucket?.code || p.position} departs.`
              : abilityReadinessTier === 'academy_raw'
                ? `Keep developing in U18/U21 training — not ready for senior selection yet.`
                : `Keep in ${p.ipRole} (IP) / ${p.oopRole} (OOP) rotation; reassess next window.`;
    }

    return {
      player: p,
      squadTier,
      primaryBucketCode: primaryCode,
      abilityReadinessTier,
      abilityReadinessLabel,
      clubWidePositionRank,
      verdict,
      priority,
      monthsLeft,
      annualWage,
      tags,
      headline,
      rationale,
      recommendedMove,
    };
  });

  // Pass 2: Reconcile promoted internal successors so Transfers NEVER contradicts itself
  // (e.g. telling the manager to "promote X for departing Y" while ALSO telling them to
  // Sell, Loan Out, Replace, or Let Expire X!).
  const promotedYouthForSale = new Map<string, string[]>();
  for (const item of playerAdvice) {
    if (item.verdict !== 'Sell / Transfer List' && item.verdict !== 'Let Expire') {
      continue;
    }
    const succ = youthSuccessorByPlayerId.get(item.player.id);
    if (!succ) continue;
    const list = promotedYouthForSale.get(succ.id) || [];
    if (!list.includes(item.player.name)) {
      list.push(item.player.name);
    }
    promotedYouthForSale.set(succ.id, list);
  }

  for (const item of playerAdvice) {
    const departingNames = promotedYouthForSale.get(item.player.id);
    if (!departingNames || departingNames.length === 0) continue;
    item.tags = item.tags.filter((t) => t !== 'Dev Loan Candidate');
    const promoteTag = `Promote to Backup (${departingNames.join(', ')})`;
    if (!item.tags.includes(promoteTag)) {
      item.tags.unshift(promoteTag);
    }
    const isContradictoryExit =
      item.verdict === 'Sell / Transfer List' ||
      item.verdict === 'Replace Before Selling' ||
      item.verdict === 'Let Expire' ||
      item.verdict === 'Loan Out' ||
      (item.verdict === 'Protect Youth Asset' &&
        (item.monthsLeft === null || item.monthsLeft > 11));
    if (isContradictoryExit) {
      const expiringSoon = item.monthsLeft !== null && item.monthsLeft <= 11;
      const isU21 = isAgeAtMost(item.player.age, 21);
      item.verdict = expiringSoon ? (isU21 ? 'Protect Youth Asset' : 'Renew Now') : 'Hold';
      item.priority = expiringSoon ? 'High' : 'Medium';
      item.headline = expiringSoon
        ? `Keep & extend backup (replacing ${departingNames.join(', ')}) — do NOT sell or loan out`
        : `Promote to first-team backup (replacing ${departingNames.join(', ')}) — do NOT loan out`;
      item.rationale = `Age ${formatAge(item.player.age)} (${formatStarRating(item.player.ability)}/${formatStarRating(item.player.potential)}, ${formatWeeklyWage(item.player.wagePw, resolvedCurrency)}). Designated to step up into the backup minutes freed by moving on from ${departingNames.join(', ')}, keeping positional depth intact while clearing their wages.`;
      item.recommendedMove = expiringSoon
        ? `Keep in the first-team squad (do NOT sell or loan out), offer a disciplined renewal, and hand them the rotation minutes vacated by ${departingNames.join(', ')}.`
        : `Keep in the first-team squad as backup (do NOT sell or loan out) and give them the rotation/sub minutes vacated by ${departingNames.join(', ')}.`;
    } else if (
      item.verdict === 'Hold' &&
      !/^Core #/i.test(item.headline) &&
      !/do NOT loan out/i.test(item.headline)
    ) {
      item.priority = item.priority === 'Low' ? 'Medium' : item.priority;
      item.headline = `Promote to first-team rotation (replacing ${departingNames.join(', ')}) — do NOT loan out`;
      item.recommendedMove = `Promote into the first-team squad (do NOT loan out) and hand them the rotation/sub minutes vacated by ${departingNames.join(', ')}.`;
    }
  }

  const verdictOrder: Record<TransferActionVerdict, number> = {
    'Sell / Transfer List': 0,
    'Replace Before Selling': 1,
    'Protect Youth Asset': 2,
    'Renew Now': 3,
    'Let Expire': 4,
    'Loan Out': 5,
    Hold: 6,
  };
  const priorityOrder = { High: 0, Medium: 1, Low: 2 };

  playerAdvice.sort(
    (a, b) =>
      verdictOrder[a.verdict] - verdictOrder[b.verdict] ||
      priorityOrder[a.priority] - priorityOrder[b.priority] ||
      (resolveClubWeeklyWageShare(b.player) ?? 0) - (resolveClubWeeklyWageShare(a.player) ?? 0),
  );

  const countsByVerdict: Record<TransferActionVerdict, number> = {
    'Renew Now': 0,
    'Protect Youth Asset': 0,
    'Sell / Transfer List': 0,
    'Replace Before Selling': 0,
    'Loan Out': 0,
    'Let Expire': 0,
    Hold: 0,
  };
  for (const item of playerAdvice) {
    countsByVerdict[item.verdict] += 1;
  }

  const projectedWeeklySavings = playerAdvice
    .filter(
      (a) =>
        a.verdict === 'Sell / Transfer List' ||
        a.verdict === 'Replace Before Selling' ||
        a.verdict === 'Let Expire',
    )
    .reduce((sum, a) => sum + (resolveClubWeeklyWageShare(a.player) ?? 0), 0);

  const expiringWithin12mCount = playerAdvice.filter(
    (a) => canRenewPlayerContract(a.player) && a.monthsLeft !== null && a.monthsLeft <= 12,
  ).length;

  // Build Club & League Level Calibration + Complete Loan Strategy (Incoming + Outgoing)
  const isLowerOrSemiPro = scaleRef < 30_000;
  const maxLoanWageSharePw =
    isInDebt || isOverWageBudget
      ? Math.max(0, Math.min(200, Math.round(medianPaidWage * 0.5)))
      : wageHeadroomWeekly !== null && wageHeadroomWeekly > 0
        ? Math.min(Math.round(wageHeadroomWeekly * 0.6), Math.round(medianPaidWage * 1.15))
        : Math.round(medianPaidWage * 0.85);
  const zeroFeeLabel = formatExactMoney(0, resolvedCurrency);
  const recommendedWageSplitLabel =
    isInDebt || isOverWageBudget
      ? maxLoanWageSharePw > 0
        ? `${zeroFeeLabel} loan fee · 0%–30% wage share (≤ ${formatCompactWeeklyWageOrZero(maxLoanWageSharePw, resolvedCurrency)})`
        : `${zeroFeeLabel} loan fee · 0% wage share (parent club pays 100%)`
      : `${zeroFeeLabel} loan fee · ≤ 50% wage share (≤ ${formatCompactWeeklyWageOrZero(Math.max(100, maxLoanWageSharePw), resolvedCurrency)})`;

  const recruitmentApproachSummary = isInDebt
    ? `At ${clubTierLabel} level in ${resolvedLeagueName} with ${balanceLabel} debt, avoid cash transfer fees completely — use 2-week Free Agent trials, ${recommendedWageSplitLabel} U23 loans from higher-tier clubs, and internal U21 promotions (target starter attributes ≥ ${starterAttrBaseline}/20).`
    : isLowerOrSemiPro
      ? `At ${clubTierLabel} level in ${resolvedLeagueName}, clubs rarely recoup cash fees — build around Free Agents, higher-division U23 loans (${recommendedWageSplitLabel}), and promoting high-potential U21s (starter baseline ≥ ${starterAttrBaseline}/20).`
      : `At ${clubTierLabel} level in ${resolvedLeagueName}, target starter attributes ≥ ${starterAttrBaseline}/20 (standout ≥ ${standoutAttrBaseline}/20), blend U23 resale signings with selective loan cover (${recommendedWageSplitLabel}), and loan out blocked 18–22yo prospects.`;

  const leagueLevelCalibration: LeagueLevelCalibration = {
    competitionName: resolvedLeagueName,
    clubTierLabel,
    standingContextLabel,
    starterAttrBaseline,
    standoutAttrBaseline,
    divisionMedianWeeklyWage,
    recruitmentApproachSummary,
  };

  const incomingLoanPriorities: IncomingLoanPriorityItem[] = [];
  for (const need of positionalNeeds) {
    if (need.code === 'AM' && need.idealMin === 0) continue;
    const replaceItem = playerAdvice.find(
      (a) => a.verdict === 'Replace Before Selling' && a.primaryBucketCode === need.code,
    );
    if (need.status === 'Need Signing') {
      incomingLoanPriorities.push({
        bucketCode: need.code,
        bucketLabel: need.label,
        reason: 'Need Signing',
        targetRoles: need.scoutProfile,
        maxWeeklyWageSharePw: maxLoanWageSharePw,
        recommendedWageSplitLabel,
        rationale: `Only ${need.effectiveReadyCount}/${need.idealMin} ready options at ${need.code} for ${resolvedLeagueName}. A 1-season U23 parent-club loan (${recommendedWageSplitLabel}) plugs the gap immediately with ${zeroFeeLabel} transfer fee and zero long-term wage bloat.`,
      });
    } else if (replaceItem) {
      incomingLoanPriorities.push({
        bucketCode: need.code,
        bucketLabel: need.label,
        reason: 'Replace High-Wage Backup',
        targetRoles: need.scoutProfile,
        maxWeeklyWageSharePw: Math.min(
          maxLoanWageSharePw,
          Math.max(0, Math.round((resolveClubWeeklyWageShare(replaceItem.player) ?? 0) * 0.45)),
        ),
        recommendedWageSplitLabel,
        rationale: `Securing a low-cost loan at ${need.code} unlocks selling ${replaceItem.player.name} (${formatWeeklyWage(replaceItem.player.wagePw, resolvedCurrency)}) without leaving your ${resolvedLeagueName} matchday squad short.`,
      });
    } else if (
      need.effectiveReadyCount === need.idealMin &&
      need.hasSuccessionGap &&
      incomingLoanPriorities.length < 3
    ) {
      incomingLoanPriorities.push({
        bucketCode: need.code,
        bucketLabel: need.label,
        reason: 'Thin Senior Cover',
        targetRoles: need.scoutProfile,
        maxWeeklyWageSharePw: maxLoanWageSharePw,
        recommendedWageSplitLabel,
        rationale: `All ${need.code} starters are 28+ with zero U23 cover. A pacey higher-tier U23 loanee adds transition speed for ${resolvedLeagueName} while you scout a permanent successor.`,
      });
    }
  }

  const developmentLoansOut = playerAdvice.filter((a) => a.verdict === 'Loan Out');
  const wageReliefLoanFallbacks = playerAdvice.filter(
    (a) =>
      a.verdict === 'Sell / Transfer List' &&
      (resolveClubWeeklyWageShare(a.player) ?? 0) >= Math.max(100, medianPaidWage * 0.6),
  );
  const activeLoansMonitor = playerAdvice.filter((a) => a.squadTier === 'on_loan');
  const doNotLoanGuardrails = playerAdvice.filter(
    (a) =>
      a.tags.some((t) => t.startsWith('Promote to Backup') || t === 'Promote to First Team') ||
      (isAgeAtMost(a.player.age, 21) &&
        a.squadTier !== 'on_loan' &&
        (a.abilityReadinessTier === 'squad_star' ||
          (a.abilityReadinessTier === 'starter_level' && a.clubWidePositionRank <= 2))),
  );

  const cr = leagueContext?.competitionRules ?? null;
  const ruleNotes: string[] = [];
  if (cr?.u21Exempt) {
    ruleNotes.push(
      'U21 players are exempt from senior squad registration caps — incoming U21 loanees do not consume a senior slot',
    );
  }
  if (cr?.maxSquadSize) {
    ruleNotes.push(`Max registered squad size: ${cr.maxSquadSize}`);
  }
  if (cr?.minHomegrownNation || cr?.minHomegrownClub) {
    ruleNotes.push(
      `Prioritise domestic loanees to protect Homegrown quotas (${[
        cr.minHomegrownNation ? `HGN ≥ ${cr.minHomegrownNation}` : null,
        cr.minHomegrownClub ? `HGC ≥ ${cr.minHomegrownClub}` : null,
      ]
        .filter(Boolean)
        .join(', ')})`,
    );
  }
  if (typeof leagueContext?.transferWindowOpen === 'boolean') {
    ruleNotes.push(
      leagueContext.transferWindowOpen
        ? 'Transfer/loan window is OPEN — execute loan bids and TransferRoom loan offers now'
        : 'Window is currently CLOSED — shortlist parent-club loan targets and line up outgoing development loans for the next window',
    );
  }
  const leagueLoanRulesNote =
    ruleNotes.length > 0
      ? ruleNotes.join(' · ') + '.'
      : `Target parent clubs 1–2 divisions above ${resolvedLeagueName} for incoming loans (${recommendedWageSplitLabel}), and send outgoing development loans 1 tier below ${resolvedLeagueName} with locked Regular Starter playing time + a Recall Clause.`;

  const loanStrategyNotes: string[] = [
    incomingLoanPriorities.length > 0
      ? `Incoming Loan Targets (${resolvedLeagueName}): Prioritise ${incomingLoanPriorities.map((i) => i.bucketCode).join(', ')} from higher-division U21/B-teams on ${recommendedWageSplitLabel} (zero Unused-Sub fees).`
      : `Incoming Loans (${resolvedLeagueName}): Core 4-3-3 depth is covered internally — only add an opportunistic 0%-wage higher-tier loanee if they beat your ${tierBenchmarks.firstTeamStarterFloor.toFixed(1)}★ starter floor (attrs ≥ ${standoutAttrBaseline}/20).`,
    developmentLoansOut.length > 0
      ? `Outgoing Development Loans (${developmentLoansOut.length}): Send ${developmentLoansOut
          .slice(0, 4)
          .map((d) => `${d.player.name} (${d.primaryBucketCode})`)
          .join(
            ', ',
          )} to a club 1 tier below ${resolvedLeagueName} with locked 'Regular Starter' status + Recall Clause.`
      : `Outgoing Development Loans: No unblocked 18–22yo prospects require a loan right now — keep 15–17yo raw academy teens in U18/U21 mentoring and keep First-Team Ready U21s in senior rotation.`,
  ];
  if (wageReliefLoanFallbacks.length > 0) {
    const fallbackSum = wageReliefLoanFallbacks.reduce(
      (s, a) => s + (resolveClubWeeklyWageShare(a.player) ?? 0),
      0,
    );
    loanStrategyNotes.push(
      `Wage-Relief Loan Fallback: If permanent buyers don't pay fees at ${resolvedLeagueName} level, offer ${wageReliefLoanFallbacks
        .slice(0, 3)
        .map((w) => w.player.name)
        .join(
          ', ',
        )} via TransferRoom on 50%–100% wage-share loans (up to ${formatCompactWeeklyWageOrZero(fallbackSum, resolvedCurrency)} payroll relief).`,
    );
  }
  if (doNotLoanGuardrails.length > 0) {
    loanStrategyNotes.push(
      `Do NOT Loan Out Guardrail: Keep ${doNotLoanGuardrails
        .slice(0, 4)
        .map((g) => g.player.name)
        .join(
          ', ',
        )} in your senior squad — they are already First-Team starters or designated U21 backup successors.`,
    );
  }

  const loanAdvice: ClubLoanStrategySummary = {
    headline: `${resolvedLeagueName} Loan Playbook · ${clubTierLabel}`,
    strategyNotes: loanStrategyNotes,
    incomingLoanPriorities,
    developmentLoansOut,
    wageReliefLoanFallbacks,
    activeLoansMonitor,
    doNotLoanGuardrails,
    leagueLoanRulesNote,
  };

  // Build aligned, data-driven strategy bullets using the EXACT SAME canonical numbers
  const strategyBullets: string[] = [];
  if (isInDebt && balanceNum !== null) {
    const burnNote =
      monthlyBurnRate !== null && monthlyBurnRate > 0
        ? ` (est. burn ${formatMonthlyMoney(monthlyBurnRate, resolvedCurrency)})`
        : '';
    strategyBullets.push(
      `Bank balance is ${balanceLabel}${burnNote} — avoid cash fees in ${resolvedLeagueName}; trim high-wage senior backups, promote U21 successors, and use free transfers or ${recommendedWageSplitLabel} loans.`,
    );
  } else if (balanceNum !== null) {
    strategyBullets.push(
      `Bank balance is ${balanceLabel} (${resolvedLeagueName}, starter attr baseline ≥ ${starterAttrBaseline}/20) — maintain disciplined wage structure and prioritize value signings & targeted loans.`,
    );
  }

  if (wageComplianceSeverity === 'over' && wageHeadroomWeekly !== null) {
    strategyBullets.push(
      `Materially over weekly wage cap by ${formatCompactWeeklyWageOrZero(Math.abs(wageHeadroomWeekly), resolvedCurrency)} (${wageVariancePct ?? 0}% over ${canonicalFinances.wageComplianceLabel}) — moving 1–2 surplus earners (sale or 100%-wage loan) fixes compliance.`,
    );
  } else if (wageComplianceSeverity === 'minor_over' && wageHeadroomWeekly !== null) {
    strategyBullets.push(
      `Weekly wages are virtually at cap (${canonicalFinances.wageComplianceLabel} — minor ${wageVariancePct ?? 0}% variance); no panic sales needed, just hold net wages flat until a planned exit.`,
    );
  } else if (wageComplianceSeverity === 'under' && wageHeadroomWeekly !== null) {
    strategyBullets.push(
      `Weekly wages have ${formatCompactWeeklyWageOrZero(wageHeadroomWeekly, resolvedCurrency)} headroom (${canonicalFinances.wageComplianceLabel}).`,
    );
  }

  // Real squad depth, loan & youth alignment summary bullet
  const depthParts: string[] = [];
  if (thinBucketCodes.length > 0) {
    depthParts.push(`External signing/loan gaps: ${thinBucketCodes.join(', ')}`);
  }
  if (promoteInternalBucketCodes.length > 0) {
    depthParts.push(
      `Promote from U21/Reserves (ready now): ${promoteInternalBucketCodes.join(', ')}`,
    );
  }
  if (countsByVerdict['Loan Out'] > 0) {
    depthParts.push(`Development loans out: ${countsByVerdict['Loan Out']}`);
  }
  if (successionGapCodes.length > 0) {
    depthParts.push(`Aging succession gaps (28+, no U23): ${successionGapCodes.join(', ')}`);
  }
  if (overstockedBucketCodes.length > 0) {
    depthParts.push(`Overstocked senior roles: ${overstockedBucketCodes.join(', ')}`);
  }
  if (depthParts.length === 0 && players.length > 0) {
    depthParts.push('First-team primary depth is balanced across 4-3-3 roles');
  }
  if (countsByVerdict['Protect Youth Asset'] > 0 || youthReserveCount > 0) {
    depthParts.push(
      `${countsByVerdict['Protect Youth Asset']} U21 assets protected (${youthReserveCount} U21/Reserve${onLoanCount > 0 ? `, ${onLoanCount} on loan` : ''})`,
    );
  }
  if (depthParts.length > 0) {
    strategyBullets.push(depthParts.join(' · ') + '.');
  }

  const clubProfile: ClubFinancialProfile = {
    clubTierLabel,
    currencySymbol: resolvedCurrency,
    balanceNum,
    balanceLabel,
    isInDebt,
    wagePayrollWeekly,
    wageBudgetWeekly,
    wageHeadroomWeekly,
    wageVariancePct,
    wageComplianceSeverity,
    wageComplianceLabel: canonicalFinances.wageComplianceLabel,
    isOverWageBudget,
    isMateriallyOverWageBudget,
    transferBudgetRemaining: canonicalFinances.transferBudgetRemaining,
    monthlyBurnRate,
    strategyHeadline: isInDebt
      ? `${clubTierLabel} · ${resolvedLeagueName} · Debt Recovery Mode (${balanceLabel})`
      : isMateriallyOverWageBudget
        ? `${clubTierLabel} · ${resolvedLeagueName} · Wage Budget Trim Required`
        : wageComplianceSeverity === 'minor_over'
          ? `${clubTierLabel} · ${resolvedLeagueName} · Near Wage Cap (Minor Variance)`
          : `${clubTierLabel} · ${resolvedLeagueName} · Financially Stable`,
    strategyBullets,
  };

  return {
    clubProfile,
    leagueLevelCalibration,
    loanAdvice,
    totalWeeklyWage: squadWeeklyWageSum,
    potentialWeeklySavings: projectedWeeklySavings,
    projectedWeeklySavings,
    actualBankedWeeklySavings: 0,
    expiringWithin12mCount,
    actionableNeedsCount,
    squadTierCounts: {
      senior: seniorCount,
      youthReserve: youthReserveCount,
      onLoan: onLoanCount,
      loanedOut: loanedOutCount,
      onTrial: onTrialCount,
    },
    countsByVerdict,
    playerAdvice,
    positionalNeeds,
    successionGapCodes,
    tierBenchmarks,
  };
}
