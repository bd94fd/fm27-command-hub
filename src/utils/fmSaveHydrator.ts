import { MatchLogEntry, PlayerRecord, StaffJobRatings, StaffRecord } from '../types/fm27';
import { normalizeSponsorshipDeal } from './clubFinances';
import {
  ActiveSuspensionRecord,
  ActiveTransferOffer,
  AgreedIncomingDeal,
  BinaryForensicsSnapshot,
  ClubFacilitiesSummary,
  ClubGovernanceState,
  CompetitionRegistrationRules,
  ContractDetails,
  CrossLeagueValueIndex,
  DeepTacticRecord,
  DivisionBenchmarks,
  DivisionFixture,
  FinancialRunway,
  FmExtractionManifest,
  FormerPlayerRecord,
  IndividualTrainingIntensity,
  InternalReliabilityFlags,
  JobVacancyEntry,
  StaffMarketCandidate,
  DecodedLoanedOutPlayer,
  LastMatchTacticBlueprint,
  LeagueTableRow,
  MonthlyFinance,
  NextOpponentScout,
  PlayerLoanDetails,
  PlayerMatchRating,
  PatchCompatibilitySummary,
  RecruitmentTarget,
  ScoutBadge,
  SeasonHistoryEntry,
  SponsorshipDeal,
  SquadPlannerSlot,
  StaffScoutingKnowledgeEntry,
  TeamMatchStat,
  TransferWindowInfo,
  UpcomingFixtureRecord,
} from '../types/fmSave';
import { normalizePlayerName } from './displayValue';
import {
  buildClubGovernanceState,
  buildLastMatchTacticBlueprint,
} from './clubGovernanceAndTactics';
import { readValidAttribute } from './attributeValidity';
import { normalizeJobVacancy, normalizePositiveClubReputation } from './jobVacancies';
import { buildAvailabilityIndex } from './hydrateAvailability';
import {
  buildAnalystSaveContext,
  collectExtractionWarnings,
  resolveCompetitionRules,
} from './hydrateAnalystContext';
import { mergeSquadWithSave } from './hydratePlayerMerge';
import { buildMatchLog } from './hydrateMatchLog';
import { buildExecutiveLabels } from './hydrateExecutiveLabels';
import { buildFinanceSnapshot } from './hydrateFinances';
import { hydrateStaff } from './hydrateStaff';

export { calculateFinancialRunway } from './hydrateFinances';

export {
  aggregateRecentMatchProduction,
  calculateLast5Form,
  resolveSquadStatusFromPlayingTime,
  resolveSquadUnit,
} from './hydratePlayerMerge';
export { deriveQualitativeScoutBadges, clampPlayerAttributesRecord } from './hydratePlayerMerge';

export { WORKER_CACHE_BUSTER } from './decoderVersion';

export { shouldDefaultFastSync, formatStepTimingLabel } from './fmSaveUiHelpers';

export { normalizePlayerName };

export interface DecodedFmSavePlayer {
  uid: number;
  name: string;
  shirtNumber?: number | null;
  position: string;
  primaryPosition?: string;
  secondaryPositions?: string[];
  age: number | null;
  heightCm?: number;
  marketValue?: number | null;
  marketValueState?: 'ok' | 'capped' | 'unset' | 'zero';
  marketValueCapped?: boolean;
  potentialUncertain?: boolean;
  morale?: string | null;
  rawMorale?: number | null;
  moraleLabel?: string | null;
  weakerFootTraining?: boolean | null;
  individualTrainingIntensity?: IndividualTrainingIntensity | string | null;
  nation?: string | null;
  /** Optional internal-only fields from legacy payloads; never emitted by Pass 0 Python extractor or exposed to UI/AI */
  ca?: number;
  pa?: number;
  abilityStars?: number;
  potentialStars?: number;
  personalityLabel?: string;
  condition: number | null;
  sharpness: number | null;
  leftFoot?: number;
  rightFoot?: number;
  preferredFoot?: 'Left' | 'Right' | 'Either';
  wagePw: number | null;
  expires: string | null;
  contractExpiryMonths?: number;
  contractDetails?: ContractDetails | null;
  onLoan: boolean;
  loanDetails?: PlayerLoanDetails | null;
  onTrial?: boolean;
  homeGrownClub?: boolean;
  homeGrownNation?: boolean;
  teamSlot: number;
  teamType?: number | null;
  ownerTeamType?: number | null;
  teamName?: string | null;
  teamMaxAge?: number | null;
  apps: string;
  subApps?: number;
  minutes: number;
  rating: number | null;
  goals: number;
  xG: number;
  xGPer90: number;
  assists: number;
  xA: number;
  xAPer90: number;
  drbPer90: number;
  prPassesPer90: number;
  hdrPct: number;
  intPer90: number;
  tckPct: number;
  distanceKm: number;
  yellowCards: number;
  redCards: number;
  xGPrevented?: number | null;
  savesTotal?: number | null;
  pressuresAttempted?: number | null;
  pressuresCompleted?: number | null;
  pressuresPer90?: number | null;
  pressureSuccessPct?: number | null;
  positionRatings?: Record<string, number> | null;
  attributes: PlayerRecord['attributes'] | null;
  traits?: string[];
  scoutBadges?: ScoutBadge[];
  internalReliability?: InternalReliabilityFlags | null;
  last5Ratings?: PlayerMatchRating[];
  seasonHistory?: SeasonHistoryEntry[];
  hiddenPersonality?: {
    professionalism: number | null;
    ambition: number | null;
    pressure: number | null;
    temperament: number | null;
    loyalty: number | null;
  } | null;
  activeSuspensions?: ActiveSuspensionRecord[];
  suspensionsCount: number;
}

export interface DecodedFmSaveStaff {
  uid: number;
  name: string;
  role: string | null;
  age?: number | null;
  nation?: string | null;
  club?: string;
  wagePw?: number | null;
  expires?: string | null;
  secondaryJob?: string | null;
  jobRatings?: StaffJobRatings | null;
  scoutingKnowledge?: StaffScoutingKnowledgeEntry[] | null;
  coachingDefending?: number;
  coachingAttacking?: number;
  coachingTactical?: number;
  judgingAbility?: number;
  judgingPotential?: number;
  attributes?: StaffRecord['attributes'] | null;
}

export interface DecodedFmSaveMatch {
  matchId?: string;
  dateIso: string | null;
  dateDmy: string | null;
  competitionId?: number | null;
  competition: string;
  opponent: string;
  venue: 'H' | 'A';
  result: 'W' | 'D' | 'L';
  score: string;
  wentToExtraTime?: boolean;
  xGFor: number | null;
  xGAgainst: number | null;
  possession: number | null;
  passCompletion: number | null;
  shotsFor: string | null;
  shotsAgainst: string | null;
  cccFor: number | null;
  cccAgainst: number | null;
  distanceKm: number | null;
}

export interface DecodedFmSavePayload {
  meta: {
    game: string;
    build: string;
    knownBuild: boolean;
    saveName: string;
    gameDateIso: string | null;
    gameDateDmy: string | null;
    clubUid: number | null;
    clubName: string;
    clubCountry?: string | null;
    clubReputation?: number | null;
    managerName: string;
    balance: number | null;
    scoutingBudget?: number | null;
    scoutingBudgetRemaining?: number | null;
    fmsaveVersion: string;
    fileName?: string;
    fileSizeMb?: number;
    decodedAtIso?: string;
    importScope?: string;
    fastSync?: boolean;
    mountMode?: string;
    patchCompatibility?: PatchCompatibilitySummary | null;
  };
  clubUid?: number | null;
  players: DecodedFmSavePlayer[];
  staff?: DecodedFmSaveStaff[];
  playedMatches: DecodedFmSaveMatch[];
  upcomingFixtures: UpcomingFixtureRecord[];
  nextOpponentScout?: NextOpponentScout | null;
  leagueStanding: {
    competitionId?: number | null;
    competitionName: string;
    position: number;
    totalTeams: number;
    played: number;
    won: number;
    drawn: number;
    lost: number;
    goalsFor: number;
    goalsAgainst: number;
    goalDiff: number;
    points: number;
    homeSplit?: {
      played: number;
      won: number;
      drawn: number;
      lost: number;
      goalsFor: number;
      goalsAgainst: number;
      points: number;
    } | null;
    awaySplit?: {
      played: number;
      won: number;
      drawn: number;
      lost: number;
      goalsFor: number;
      goalsAgainst: number;
      points: number;
    } | null;
    nextOpponentStanding: {
      clubName: string;
      position: number;
      points: number;
      played: number;
      goalDiff: number;
    } | null;
    top5: Array<{
      pos: number;
      club: string;
      played: number;
      pts: number;
      gd: number;
    }>;
    rows?: LeagueTableRow[];
    fixtures?: DivisionFixture[];
  } | null;
  finances: {
    month: string | null;
    balance: number | null;
    wagePayrollWeekly: number | null;
    wageBudgetWeekly: number | null;
    transferBudgetRemaining: number | null;
  } | null;
  monthlyFinances?: MonthlyFinance[];
  activeInjuries: Array<{
    playerUid: number | null;
    playerName: string | null;
    typeName: string;
    date: string | null;
    expectedReturn?: string | null;
    severity: string | null;
    cause: string | null;
    kind: string;
  }>;
  activeSuspensions?: ActiveSuspensionRecord[];
  divisionBenchmarks?: DivisionBenchmarks | null;
  crossLeagueValueIndex?: CrossLeagueValueIndex | null;
  tactics: Array<
    DeepTacticRecord & {
      index: number;
      name: string;
      styleName: string;
      mentality: string;
    }
  >;
  governance?: Partial<ClubGovernanceState> | null;
  binaryForensics?: BinaryForensicsSnapshot | null;
  mentoring: Array<{
    groupNumber: number;
    label: string;
    members: string[];
  }>;
  // Pass 0 Groups 2–4 optional sections
  playerMatchStats?: Record<string | number, PlayerMatchRating[]>;
  teamMatchStats?: TeamMatchStat[];
  playerSeasonHistory?: Record<string | number, SeasonHistoryEntry[]>;
  facilities?: ClubFacilitiesSummary;
  sponsorships?: SponsorshipDeal[];
  transferWindows?: TransferWindowInfo;
  activeTransferOffers?: ActiveTransferOffer[];
  agreedDeals?: AgreedIncomingDeal[];
  competitionRules?: CompetitionRegistrationRules | Record<string, unknown>;
  selections?: Record<string, unknown>;
  setPieces?: Record<string, unknown>;
  training?: Record<string, unknown>;
  /** R158: club-owned players currently away on loan (never in `players`). */
  loansOut?: DecodedLoanedOutPlayer[];
  /** R716: bounded "Where Are They Now?" records for former squad players (visible fields only). */
  formerPlayers?: FormerPlayerRecord[];
  squadPlanner?: Array<{
    seasonOffset: number;
    slot: number;
    positionCode?: string | null;
    playerUids: number[];
    playerNames: string[];
  }>;
  jobVacancies?: JobVacancyEntry[];
  staffMarket?: StaffMarketCandidate[];
  recruitmentTargets?: RecruitmentTarget[];
  extractionManifest?: FmExtractionManifest;
  checkpointStage?: string;
  fastSync?: boolean;
  warnings?: string[];
  extractionWarnings?: string[];
  stepTimingsMs?: Record<string, number>;
}

export interface HydratedSaveState {
  updatedSquad: PlayerRecord[];
  updatedStaff: StaffRecord[];
  updatedMatches: MatchLogEntry[];
  removedPlayers: PlayerRecord[];
  newMatchesCount: number;
  changedPlayers: Array<{ name: string; changes: string[] }>;
  saveDateLabel: string;
  nextFixtureLabel: string | null;
  leagueRecordLabel: string | null;
  leagueStandingLabel: string | null;
  squadOutputLabel: string | null;
  squadOutputSubLabel: string | null;
  tacticHeadlineLabel: string | null;
  tacticSubLabel: string | null;
  wageComplianceLabel: string | null;
  balanceLabel: string | null;
  canonicalBalanceNum: number | null;
  clubCountry?: string | null;
  clubReputation?: number | null;
  financialRunway: FinancialRunway | null;
  recruitmentTargets: RecruitmentTarget[];
  activeSuspensions: ActiveSuspensionRecord[];
  competitionRules: CompetitionRegistrationRules | null;
  divisionBenchmarks: DivisionBenchmarks | null;
  crossLeagueValueIndex?: CrossLeagueValueIndex | null;
  governance?: ClubGovernanceState | null;
  lastMatchTactic?: LastMatchTacticBlueprint | null;
  squadPlanner?: SquadPlannerSlot[];
  /** R158: sanitised Loans Out list (no raw CA/PA). */
  loansOut?: DecodedLoanedOutPlayer[];
  /** R524: decoded agreed future incoming transfers/loans from contract.chain. */
  agreedDeals?: AgreedIncomingDeal[];
  extractionWarnings: string[];
  fastSync: boolean;
  stepTimingsMs: Record<string, number>;
  analystPromptContext: string;
  decodedPayload?: DecodedFmSavePayload;
}

/**
 * Hydrates the entire FM27 Command Hub (Squad Database, Staff Directory, Match Log,
 * Recruitment Targets, Financial Runway, Executive KPI strip, and AI Tactical Analyst context)
 * directly from a decoded Pass 0 .fm save.
 * Uses UID-first matching with stale removal preview and NEVER exposes raw CA/PA or hidden numbers.
 */
export function hydrateAppFromDecodedFmSave(
  decoded: DecodedFmSavePayload,
  currentSquad: PlayerRecord[],
  currentMatches: MatchLogEntry[],
): HydratedSaveState {
  const byUid = new Map<number, DecodedFmSavePlayer>();
  const byNorm = new Map<string, DecodedFmSavePlayer>();
  for (const p of decoded.players) {
    if (p.uid && p.uid > 0) {
      byUid.set(p.uid, p);
    }
    byNorm.set(normalizePlayerName(p.name), p);
  }

  const availability = buildAvailabilityIndex(decoded);
  const activeSuspensionsList = availability.suspensions;

  const {
    squad: finalSquad,
    changedPlayers,
    removedPlayers,
  } = mergeSquadWithSave({
    decoded,
    currentSquad,
    availability,
  });

  // 2. Build honest Match Log from .fm save enriched with Group 2 teamMatchStats
  const { matches: updatedMatches, newlyAddedCount } = buildMatchLog({ decoded, currentMatches });

  // 3. Executive strip labels (save date, fixture, league, squad output, tactics)
  const {
    saveDateLabel,
    nextFixtureLabel,
    leagueRecordLabel,
    leagueStandingLabel,
    squadOutputLabel,
    squadOutputSubLabel,
    tacticHeadlineLabel,
    tacticSubLabel,
  } = buildExecutiveLabels({ decoded, finalSquad, updatedMatches });

  const { canonicalBalanceNum, balanceLabel, wageComplianceLabel, financialRunway } =
    buildFinanceSnapshot(decoded);

  // Group 4: Sanitized recruitment targets (zero raw CA/PA)
  const recruitmentTargets: RecruitmentTarget[] = (decoded.recruitmentTargets || [])
    .slice(0, 500)
    .map((t) => {
      const cleanRecord = { ...(t as unknown as Record<string, unknown>) };
      delete cleanRecord.ca;
      delete cleanRecord.pa;
      delete cleanRecord.internalReliability;
      delete cleanRecord.currentAbility;
      delete cleanRecord.potentialAbility;
      delete cleanRecord.hiddenPersonality;
      const rawCohort = cleanRecord.marketCohort;
      if (
        rawCohort === 'expiring' ||
        rawCohort === 'release_clause' ||
        rawCohort === 'surplus_pool'
      ) {
        cleanRecord.marketCohort = rawCohort;
      } else if (cleanRecord.shortlistOrigin === 'save_market_scan') {
        cleanRecord.marketCohort = 'expiring';
      } else {
        delete cleanRecord.marketCohort;
      }
      return cleanRecord as unknown as RecruitmentTarget;
    });

  const updatedStaff: StaffRecord[] = hydrateStaff(decoded);

  // 4. Build Rich Ground-Truth Context for Tactical Analyst (ZERO raw CA/PA or raw hidden numbers!)
  const typedRules = resolveCompetitionRules(decoded);
  const mergedWarnings = collectExtractionWarnings(decoded);
  const usedFastSync = Boolean(decoded.fastSync ?? decoded.meta?.fastSync ?? false);
  const divisionBenchmarks = decoded.divisionBenchmarks || null;

  const analystPromptContext = buildAnalystSaveContext({
    decoded,
    saveDateLabel,
    nextFixtureLabel,
    leagueStandingLabel,
    wageComplianceLabel,
    balanceLabel,
    financialRunway,
    changedPlayers,
    removedPlayers,
    newlyAddedCount,
    recruitmentTargets,
    suspensions: activeSuspensionsList,
  });

  const governance = buildClubGovernanceState(decoded, finalSquad);
  const lastMatchTactic = buildLastMatchTacticBlueprint(decoded, finalSquad, 0);
  const squadPlanner: SquadPlannerSlot[] = Array.isArray(decoded.squadPlanner)
    ? decoded.squadPlanner
    : [];
  const loansOut = sanitizeLoansOut(decoded.loansOut);
  const agreedDeals = sanitizeAgreedDeals(decoded.agreedDeals);

  return {
    updatedSquad: finalSquad,
    updatedStaff,
    updatedMatches,
    removedPlayers,
    newMatchesCount: newlyAddedCount,
    changedPlayers,
    saveDateLabel,
    nextFixtureLabel,
    leagueRecordLabel,
    leagueStandingLabel,
    squadOutputLabel,
    squadOutputSubLabel,
    tacticHeadlineLabel,
    tacticSubLabel,
    wageComplianceLabel,
    balanceLabel,
    canonicalBalanceNum,
    clubCountry:
      typeof decoded.meta?.clubCountry === 'string' && decoded.meta.clubCountry.trim().length > 0
        ? decoded.meta.clubCountry.trim()
        : null,
    clubReputation: normalizePositiveClubReputation(decoded.meta?.clubReputation),
    financialRunway,
    recruitmentTargets,
    activeSuspensions: activeSuspensionsList,
    competitionRules: typedRules,
    divisionBenchmarks,
    crossLeagueValueIndex: decoded.crossLeagueValueIndex ?? null,
    governance,
    lastMatchTactic,
    squadPlanner,
    loansOut,
    agreedDeals,
    extractionWarnings: mergedWarnings,
    fastSync: usedFastSync,
    stepTimingsMs:
      decoded.stepTimingsMs && typeof decoded.stepTimingsMs === 'object'
        ? { ...decoded.stepTimingsMs }
        : {},
    analystPromptContext,
    decodedPayload: {
      ...decoded,
      sponsorships: (decoded.sponsorships ?? []).map((deal, index) =>
        normalizeSponsorshipDeal(deal, index),
      ),
      jobVacancies: (decoded.jobVacancies ?? []).map((vacancy, index) =>
        normalizeJobVacancy(
          vacancy,
          index,
          normalizePositiveClubReputation(decoded.meta?.clubReputation),
        ),
      ),
      staffMarket: sanitizeStaffMarket(decoded.staffMarket),
      agreedDeals,
    },
  };
}

/** Defensively strip any raw CA/PA fields from decoded agreed incoming deals. */
export function sanitizeAgreedDeals(raw: unknown): AgreedIncomingDeal[] {
  if (!Array.isArray(raw)) return [];
  const out: AgreedIncomingDeal[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const playerName = typeof rec.playerName === 'string' ? rec.playerName.trim() : '';
    if (!playerName) continue;
    const rawWage =
      typeof rec.weeklyWage === 'number' && Number.isFinite(rec.weeklyWage) && rec.weeklyWage > 0
        ? Math.round(rec.weeklyWage)
        : null;
    const rawFee =
      typeof rec.transferFee === 'number' && Number.isFinite(rec.transferFee) && rec.transferFee > 0
        ? Math.round(rec.transferFee)
        : null;
    const rawAge =
      typeof rec.age === 'number' && Number.isFinite(rec.age) && rec.age >= 14 && rec.age <= 55
        ? Math.round(rec.age)
        : null;
    out.push({
      playerUid:
        typeof rec.playerUid === 'number' && Number.isFinite(rec.playerUid) ? rec.playerUid : null,
      playerName,
      position:
        typeof rec.position === 'string' && rec.position.trim() ? rec.position.trim() : null,
      age: rawAge,
      fromClub:
        typeof rec.fromClub === 'string' && rec.fromClub.trim() ? rec.fromClub.trim() : null,
      dealType: rec.dealType === 'loan' ? 'loan' : 'transfer',
      weeklyWage: rawWage,
      transferDate:
        typeof rec.transferDate === 'string' && rec.transferDate.trim()
          ? rec.transferDate.trim()
          : null,
      contractEnd:
        typeof rec.contractEnd === 'string' && rec.contractEnd.trim()
          ? rec.contractEnd.trim()
          : null,
      transferFee: rawFee,
    });
  }
  return out;
}

/** Defensively strip any raw CA/PA fields from decoded Staff Market candidates. */
export function sanitizeStaffMarket(raw: unknown): StaffMarketCandidate[] {
  if (!Array.isArray(raw)) return [];
  const out: StaffMarketCandidate[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = { ...(item as Record<string, unknown>) };
    delete rec.ca;
    delete rec.pa;
    delete rec.current_ability;
    delete rec.potential_ability;
    if (typeof rec.name !== 'string' || !rec.name.trim()) continue;
    const rawAttrs =
      rec.attributes && typeof rec.attributes === 'object'
        ? (rec.attributes as Record<string, unknown>)
        : {};
    const sanitizedAttrs: Record<string, number> = {};
    for (const [k, v] of Object.entries(rawAttrs)) {
      if (k === 'ca' || k === 'pa' || k === 'current_ability' || k === 'potential_ability') {
        continue;
      }
      const valid = readValidAttribute(v);
      if (valid !== null) {
        sanitizedAttrs[k] = valid;
      }
    }
    rec.attributes = sanitizedAttrs;
    rec.availability = rec.availability === 'expiring' ? 'expiring' : 'free_agent';
    out.push(rec as unknown as StaffMarketCandidate);
  }
  return out;
}

/** R158: defensively strip hidden ability numbers from decoded Loans Out rows. */
export function sanitizeLoansOut(raw: unknown): DecodedLoanedOutPlayer[] {
  if (!Array.isArray(raw)) return [];
  const out: DecodedLoanedOutPlayer[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = { ...(item as Record<string, unknown>) };
    delete rec.ca;
    delete rec.pa;
    delete rec.internalReliability;
    if (typeof rec.name !== 'string' || !rec.name) continue;
    out.push(rec as unknown as DecodedLoanedOutPlayer);
  }
  return out;
}
