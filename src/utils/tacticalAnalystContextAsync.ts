import { MatchLogEntry, PlayerRecord, RecruitmentCase, StaffRecord } from '../types/fm27';
import type {
  buildFixtureRunInSummary as BuildFixtureRunInSummaryFn,
  formatMatchPrepContextForAnalyst as FormatMatchPrepContextForAnalystFn,
  isMatchPrepQuery as IsMatchPrepQueryFn,
} from './fixtureRunIn';
import { loadPersistedClubDnaWeights } from './clubDnaEngine';
import { sanitizeAnalystPlayerUpdate, type AnalystPlayerUpdate } from './analystResponse';
import { isSurplusPlayer } from './fm27RoleMatcher';
import { computeCompetitiveSummary } from './competitiveSummary';
import type { buildDynamicSetPieceRoutines as BuildDynamicSetPieceRoutinesFn } from './fmSyncEngine';
import { ClubGovernanceState, LastMatchTacticBlueprint, RecruitmentTarget } from '../types/fmSave';
import { HydratedSaveState } from './fmSaveHydrator';
import type {
  buildSquadTransferAudit as BuildSquadTransferAuditFn,
  buildTransferAuditLeagueContext as BuildTransferAuditLeagueContextFn,
  SquadTransferAuditSummary as SquadTransferAudit,
} from './transferAudit';
import type { hasWarmShortlistEvaluationCache as HasWarmShortlistEvaluationCacheFn } from './shortlistAdviceEngine';
import type {
  buildAnalystWindowTransferPlan as BuildAnalystWindowTransferPlanFn,
  evaluateAndEnrichAnalystShortlist as EvaluateAndEnrichAnalystShortlistFn,
  evaluateAndEnrichAnalystShortlistAsync as EvaluateAndEnrichAnalystShortlistAsyncFn,
  resolveAnalystBudgetLedger as ResolveAnalystBudgetLedgerFn,
  resolveAnalystShortlistPool as ResolveAnalystShortlistPoolFn,
  EvaluateAndEnrichAnalystShortlistInput,
} from './analystRecruitmentHelpers';
import type {
  buildCompactShortlistSummaryBlock as BuildCompactShortlistSummaryBlockFn,
  buildShortlistAnalystBlock as BuildShortlistAnalystBlockFn,
  detectShortlistQueryContext as DetectShortlistQueryContextFn,
} from './shortlistAnalystContext';
import type {
  buildLoanWatchSummary as BuildLoanWatchSummaryFn,
  formatLoanWatchForAnalyst as FormatLoanWatchForAnalystFn,
} from './loanWatch';
import type {
  buildPlayVsInstructionsReport as BuildPlayVsInstructionsReportFn,
  buildThreeTierSquadDepth as BuildThreeTierSquadDepthFn,
  formatPlayVsInstructionsForAnalyst as FormatPlayVsInstructionsForAnalystFn,
  formatThreeTierDepthForAnalyst as FormatThreeTierDepthForAnalystFn,
} from './tacticalPlayAndDepth';
import type {
  buildSquadPressingLeaderboard as BuildSquadPressingLeaderboardFn,
  formatSquadPressingForAnalyst as FormatSquadPressingForAnalystFn,
} from './pressingAndPositionInsights';
import { formatRollingXgTrendSummary } from './rollingXgTrend';
import type {
  buildMentoringOptimizationPlan as BuildMentoringOptimizationPlanFn,
  formatMentoringPlanForAnalyst as FormatMentoringPlanForAnalystFn,
  hasMentoringBadInfluences as HasMentoringBadInfluencesFn,
} from './mentoringOptimizer';
import type {
  buildCaptaincyAudit as BuildCaptaincyAuditFn,
  formatCaptaincyAuditForAnalyst as FormatCaptaincyAuditForAnalystFn,
} from './captaincyAudit';
import type {
  buildSeasonRecapReport as BuildSeasonRecapReportFn,
  formatSeasonRecapForAnalyst as FormatSeasonRecapForAnalystFn,
} from './seasonRecapAwards';
import type {
  buildProjectedWageRoomSummary as BuildProjectedWageRoomSummaryFn,
  formatProjectedWageRoomForAnalyst as FormatProjectedWageRoomForAnalystFn,
} from './projectedWageRoom';
import type {
  applyCustomSlotOverrides as ApplyCustomSlotOverridesFn,
  BestXiResult,
  CustomSlotOverride,
  FormationPresetKey,
  isSuspensionActiveForCompetition as IsSuspensionActiveForCompetitionFn,
  solveBestXiWarRoomAndFullFit as SolveBestXiWarRoomAndFullFitFn,
} from './bestXiSolver';
import { resolveClubWeeklyWageShare, resolveIncomingLoanMonthsLeft } from './loanSemantics';
import { buildAiResearchContextBlock } from './fmfShortlistExporter';
import type { DeepJourneyReport, SaveHistoryPoint } from '../services/saveCache';
import type { CustomTacticPreset } from '../services/fmStorage';
import { filterMeaningfulInstructions, resolveSquadPlannerSlotMeta } from './squadPlannerHelper';
import type {
  buildTacticOverrideKey as BuildTacticOverrideKeyFn,
  getSlotPositionBucket as GetSlotPositionBucketFn,
  loadTacticRoleOverrides as LoadTacticRoleOverridesFn,
} from './fm27TacticRoleInference';
import { TACTIC_ROLE_OVERRIDES_STORAGE_KEY } from './tacticRoleOverridesSchema';
import type {
  buildClubGovernanceState as BuildClubGovernanceStateFn,
  buildLastMatchTacticBlueprint as BuildLastMatchTacticBlueprintFn,
  formatActiveTransferOffersSummary as FormatActiveTransferOffersSummaryFn,
  formatAgentContractDiscussionsSummary as FormatAgentContractDiscussionsSummaryFn,
  formatBoardRequestsSummary as FormatBoardRequestsSummaryFn,
  formatCaptaincySummary as FormatCaptaincySummaryFn,
  formatPendingContractRenewalsSummary as FormatPendingContractRenewalsSummaryFn,
  formatPlayerPressingSummary as FormatPlayerPressingSummaryFn,
  formatPlayerTrainingPlanBadge as FormatPlayerTrainingPlanBadgeFn,
  formatStaffScoutingKnowledgeSummary as FormatStaffScoutingKnowledgeSummaryFn,
} from './clubGovernanceAndTactics';
import { formatAgreedDealsSummary } from './activeTransferOffersSummary';
import type { loadFm27BinaryDictionary as LoadFm27BinaryDictionaryFn } from './fm27BinaryDictionary';
import { FM27_DICTIONARY_STORAGE_KEY } from './fm27BinaryDictionarySchema';
import { resolveBrowserStorage, type StorageLike } from './browserStorage';
import type { resolveActiveSavedTacticIndex as ResolveActiveSavedTacticIndexFn } from './pitchTacticHelpers';
import type {
  normalizeJobVacancy as NormalizeJobVacancyFn,
  normalizePositiveClubReputation as NormalizePositiveClubReputationFn,
} from './jobVacancies';
import type {
  formatSaveCompatibilityForAnalyst as FormatSaveCompatibilityForAnalystFn,
  resolveFm27PatchLabel as ResolveFm27PatchLabelFn,
  resolveFmsaveVersion as ResolveFmsaveVersionFn,
  resolveSaveCompatibility as ResolveSaveCompatibilityFn,
  SaveCompatibilityLevel,
} from './fm27SaveCompatibility';
import type {
  formatActivePlaybookForAnalyst as FormatActivePlaybookForAnalystFn,
  getActivePlaybook as GetActivePlaybookFn,
  readPersonalPlaybookStore as ReadPersonalPlaybookStoreFn,
} from './personalPlaybook';
import { PERSONAL_PLAYBOOK_STORAGE_KEY } from './personalPlaybookSchema';
import { scrubRawCaPaTokens } from './caPaPrivacy';
import type { FM27_GUIDANCE_REGISTRY as Fm27GuidanceRegistryType } from '../data/fm27GuidanceRegistry';
import type {
  applyAgentQuotesToTargets as ApplyAgentQuotesToTargetsFn,
  formatAgentQuotesForAnalyst as FormatAgentQuotesForAnalystFn,
  readShortlistAgentQuotes as ReadShortlistAgentQuotesFn,
} from './shortlistAgentQuotes';
import {
  SHORTLIST_AGENT_QUOTES_KEY,
  type ShortlistAgentQuoteMap,
} from './shortlistAgentQuotesSchema';
import type {
  buildCashflowLedgerSummary as BuildCashflowLedgerSummaryFn,
  buildSponsorshipPanelRows as BuildSponsorshipPanelRowsFn,
  filterUsableSponsorshipDeals as FilterUsableSponsorshipDealsFn,
} from './clubFinances';
import type {
  buildUnifiedStaffMatrix as BuildUnifiedStaffMatrixFn,
  classifyStaffDepartment as ClassifyStaffDepartmentFn,
  computeWeeklyStaffPayroll as ComputeWeeklyStaffPayrollFn,
  formatStaffJobRatings as FormatStaffJobRatingsFn,
  formatStars as FormatStarsFn,
  formatWeeklyStaffPayroll as FormatWeeklyStaffPayrollFn,
  getStaffHeadlineDisplay as GetStaffHeadlineDisplayFn,
  isStaffContractExpiringSoon as IsStaffContractExpiringSoonFn,
} from './staffRatings';
import {
  classifyMatchCompetitionBucket,
  deriveFootballSeasonLabel,
  extractMatchSeasons,
  formatAnalystMatchOutcomeSuffix,
  formatBucketCompactSummary,
  formatCompactMatchStatsSummary,
  formatCompetitionBucketTag,
  formatLeagueHomeAwaySplit,
  normalizeManagerNote,
  summarizeMatchesByScope,
} from './matchScopeHelpers';
import { foldLatinText } from './playerSurname';
import type {
  buildDecodedTrainingSummary as BuildDecodedTrainingSummaryFn,
  formatDecodedSetPiecesSummary as FormatDecodedSetPiecesSummaryFn,
} from './trainingPlanner';
import type {
  buildLiveKnowledgeGroundingBlock as BuildLiveKnowledgeGroundingBlockFn,
  LiveKnowledgeSignals,
} from './knowledgeGrounding';
import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  formatClubMoney,
  formatCompactAnnualMoney,
  formatCompactWeeklyWageOrZero,
  formatDisplayDate,
  formatExactWeeklyWage,
  formatMonthlyMoney,
  formatSignedWeeklyWageDelta,
  formatStarRating,
  formatWeeklyWage,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from './formatting';
import { formatAge, formatContractExpiry, formatShortContractExpiry } from './displayValue';
import { countSquadPool, describeSquadPool, hasPlayerMatchStats } from './squadPoolSummary';
import type { getBestIpRoleFitForPlayer as GetBestIpRoleFitForPlayerFn } from './playerCardAnalysis';
import { readValidAttribute } from './attributeValidity';
import {
  formatAnalystConditionToken,
  formatFinancialRunwayMonthsLabel,
  formatLoanedOutStatusTag,
  isMatchdayEligibleSquadPlayer,
  isVerifiedIncomingLoanPlayer,
  partitionAnalystSquad,
  resolveAnalystInGameShortlist,
  resolveAnalystLoansOut,
  resolveLoanedOutStandingLabel,
  selectActiveFirstTeamSolverPool,
  SHORTLIST_FAST_PATH_TARGET_LIMIT,
} from './analystContextGuards';
import type { hydrateStaff as HydrateStaffFn } from './hydrateStaff';
import type {
  buildSquadMedicalFitnessReport as BuildSquadMedicalFitnessReportFn,
  formatMedicalInjurySummary as FormatMedicalInjurySummaryFn,
  formatMedicalReadinessForAnalyst as FormatMedicalReadinessForAnalystFn,
  normalizeFitnessPercent as NormalizeFitnessPercentFn,
} from './squadMedicalFitness';

export interface LiveAnalystDomainDeps {
  buildDynamicSetPieceRoutines?: typeof BuildDynamicSetPieceRoutinesFn;
  buildPlayVsInstructionsReport?: typeof BuildPlayVsInstructionsReportFn;
  formatPlayVsInstructionsForAnalyst?: typeof FormatPlayVsInstructionsForAnalystFn;
  buildThreeTierSquadDepth?: typeof BuildThreeTierSquadDepthFn;
  formatThreeTierDepthForAnalyst?: typeof FormatThreeTierDepthForAnalystFn;
  buildSquadPressingLeaderboard?: typeof BuildSquadPressingLeaderboardFn;
  formatSquadPressingForAnalyst?: typeof FormatSquadPressingForAnalystFn;
  buildMentoringOptimizationPlan?: typeof BuildMentoringOptimizationPlanFn;
  formatMentoringPlanForAnalyst?: typeof FormatMentoringPlanForAnalystFn;
  hasMentoringBadInfluences?: typeof HasMentoringBadInfluencesFn;
  buildCaptaincyAudit?: typeof BuildCaptaincyAuditFn;
  formatCaptaincyAuditForAnalyst?: typeof FormatCaptaincyAuditForAnalystFn;
  buildSeasonRecapReport?: typeof BuildSeasonRecapReportFn;
  formatSeasonRecapForAnalyst?: typeof FormatSeasonRecapForAnalystFn;
  buildProjectedWageRoomSummary?: typeof BuildProjectedWageRoomSummaryFn;
  formatProjectedWageRoomForAnalyst?: typeof FormatProjectedWageRoomForAnalystFn;
  formatSaveCompatibilityForAnalyst?: typeof FormatSaveCompatibilityForAnalystFn;
  resolveFm27PatchLabel?: typeof ResolveFm27PatchLabelFn;
  resolveFmsaveVersion?: typeof ResolveFmsaveVersionFn;
  resolveSaveCompatibility?: typeof ResolveSaveCompatibilityFn;
  buildCashflowLedgerSummary?: typeof BuildCashflowLedgerSummaryFn;
  buildSponsorshipPanelRows?: typeof BuildSponsorshipPanelRowsFn;
  filterUsableSponsorshipDeals?: typeof FilterUsableSponsorshipDealsFn;
  buildUnifiedStaffMatrix?: typeof BuildUnifiedStaffMatrixFn;
  classifyStaffDepartment?: typeof ClassifyStaffDepartmentFn;
  computeWeeklyStaffPayroll?: typeof ComputeWeeklyStaffPayrollFn;
  formatStaffJobRatings?: typeof FormatStaffJobRatingsFn;
  formatStars?: typeof FormatStarsFn;
  formatWeeklyStaffPayroll?: typeof FormatWeeklyStaffPayrollFn;
  getStaffHeadlineDisplay?: typeof GetStaffHeadlineDisplayFn;
  isStaffContractExpiringSoon?: typeof IsStaffContractExpiringSoonFn;
  PREFERRED_JOB_AFFINITY_CAPTION?: string;
  hydrateStaff?: typeof HydrateStaffFn;
  buildDecodedTrainingSummary?: typeof BuildDecodedTrainingSummaryFn;
  formatDecodedSetPiecesSummary?: typeof FormatDecodedSetPiecesSummaryFn;
  buildLiveKnowledgeGroundingBlock?: typeof BuildLiveKnowledgeGroundingBlockFn;
  getBestIpRoleFitForPlayer?: typeof GetBestIpRoleFitForPlayerFn;
  normalizeJobVacancy?: typeof NormalizeJobVacancyFn;
  normalizePositiveClubReputation?: typeof NormalizePositiveClubReputationFn;
  buildSquadMedicalFitnessReport?: typeof BuildSquadMedicalFitnessReportFn;
  formatMedicalInjurySummary?: typeof FormatMedicalInjurySummaryFn;
  formatMedicalReadinessForAnalyst?: typeof FormatMedicalReadinessForAnalystFn;
  normalizeFitnessPercent?: typeof NormalizeFitnessPercentFn;
  // Recruitment engines
  hasWarmShortlistEvaluationCache?: typeof HasWarmShortlistEvaluationCacheFn;
  buildAnalystWindowTransferPlan?: typeof BuildAnalystWindowTransferPlanFn;
  evaluateAndEnrichAnalystShortlist?: typeof EvaluateAndEnrichAnalystShortlistFn;
  evaluateAndEnrichAnalystShortlistAsync?: typeof EvaluateAndEnrichAnalystShortlistAsyncFn;
  resolveAnalystBudgetLedger?: typeof ResolveAnalystBudgetLedgerFn;
  resolveAnalystShortlistPool?: typeof ResolveAnalystShortlistPoolFn;
  buildCompactShortlistSummaryBlock?: typeof BuildCompactShortlistSummaryBlockFn;
  buildShortlistAnalystBlock?: typeof BuildShortlistAnalystBlockFn;
  detectShortlistQueryContext?: typeof DetectShortlistQueryContextFn;
  buildLoanWatchSummary?: typeof BuildLoanWatchSummaryFn;
  formatLoanWatchForAnalyst?: typeof FormatLoanWatchForAnalystFn;
  applyAgentQuotesToTargets?: typeof ApplyAgentQuotesToTargetsFn;
  formatAgentQuotesForAnalyst?: typeof FormatAgentQuotesForAnalystFn;
  readShortlistAgentQuotes?: typeof ReadShortlistAgentQuotesFn;
  // Tactics binary & governance
  buildClubGovernanceState?: typeof BuildClubGovernanceStateFn;
  buildLastMatchTacticBlueprint?: typeof BuildLastMatchTacticBlueprintFn;
  formatActiveTransferOffersSummary?: typeof FormatActiveTransferOffersSummaryFn;
  formatAgentContractDiscussionsSummary?: typeof FormatAgentContractDiscussionsSummaryFn;
  formatBoardRequestsSummary?: typeof FormatBoardRequestsSummaryFn;
  formatCaptaincySummary?: typeof FormatCaptaincySummaryFn;
  formatPendingContractRenewalsSummary?: typeof FormatPendingContractRenewalsSummaryFn;
  formatPlayerPressingSummary?: typeof FormatPlayerPressingSummaryFn;
  formatPlayerTrainingPlanBadge?: typeof FormatPlayerTrainingPlanBadgeFn;
  formatStaffScoutingKnowledgeSummary?: typeof FormatStaffScoutingKnowledgeSummaryFn;
  buildTacticOverrideKey?: typeof BuildTacticOverrideKeyFn;
  getSlotPositionBucket?: typeof GetSlotPositionBucketFn;
  loadTacticRoleOverrides?: typeof LoadTacticRoleOverridesFn;
  loadFm27BinaryDictionary?: typeof LoadFm27BinaryDictionaryFn;
  // Transfer audit
  buildSquadTransferAudit?: typeof BuildSquadTransferAuditFn;
  buildTransferAuditLeagueContext?: typeof BuildTransferAuditLeagueContextFn;
  // Best XI solver & tactic slot helper
  applyCustomSlotOverrides?: typeof ApplyCustomSlotOverridesFn;
  isSuspensionActiveForCompetition?: typeof IsSuspensionActiveForCompetitionFn;
  solveBestXiWarRoomAndFullFit?: typeof SolveBestXiWarRoomAndFullFitFn;
  resolveActiveSavedTacticIndex?: typeof ResolveActiveSavedTacticIndexFn;
  // Guidance registry, fixture run-in & personal playbook
  guidanceRegistry?: typeof Fm27GuidanceRegistryType;
  buildFixtureRunInSummary?: typeof BuildFixtureRunInSummaryFn;
  formatMatchPrepContextForAnalyst?: typeof FormatMatchPrepContextForAnalystFn;
  isMatchPrepQuery?: typeof IsMatchPrepQueryFn;
  formatActivePlaybookForAnalyst?: typeof FormatActivePlaybookForAnalystFn;
  getActivePlaybook?: typeof GetActivePlaybookFn;
  readPersonalPlaybookStore?: typeof ReadPersonalPlaybookStoreFn;
}

const SEASON_RECAP_QUERY_PATTERN =
  /\b(season\s*(?:recap|review|summary|awards?|grades?|report\s*card)|end[- ]of[- ]season|player\s+of\s+the\s+(?:season|year)|young\s+player\s+of\s+the\s+(?:season|year)|golden\s+boot|top\s+(?:performers?|graded)|manager\s+report\s+card|club\s+awards?|awards?\s+(?:summary|review|list|winners?)|loanee\s+(?:review|grades?|recap|summary|standouts?)|loaned[- ]out\s+(?:review|grades?|performers?|standouts?))\b/i;

function isSeasonRecapQueryLocal(userQuery?: string | null): boolean {
  const trimmed = (userQuery || '').trim();
  return trimmed.length > 0 && SEASON_RECAP_QUERY_PATTERN.test(trimmed);
}

export function formatCompactPositionRatings(player: PlayerRecord): string {
  const ratings = player.positionRatings;
  if (!ratings) return '';
  const rawEntries = Object.entries(ratings).filter(
    ([, v]) => typeof v === 'number' && Number.isFinite(v) && v > 0,
  ) as Array<[string, number]>;
  if (rawEntries.length === 0 || !rawEntries.some(([, v]) => v > 1)) return '';
  const entries = rawEntries.map(([k, v]) => [k.toUpperCase(), Math.round(v)] as [string, number]);

  const upperMap = new Map<string, number>(entries);
  const notable = entries.filter(([, v]) => v >= 12).sort((a, b) => b[1] - a[1]);

  // Explicitly expose low MC familiarity when an AMC/Winger has AMC >= 15 so
  // the analyst never mistakes an AMC-only creator (e.g. AMC:20, MC:2) for a CM.
  const amcVal = upperMap.get('AMC') ?? 0;
  const mcVal = upperMap.get('MC');
  if (amcVal >= 15 && typeof mcVal === 'number' && mcVal < 12) {
    notable.push(['MC', mcVal]);
  }
  const stVal = upperMap.get('ST') ?? upperMap.get('STC');
  if (
    amcVal >= 15 &&
    typeof stVal === 'number' &&
    stVal >= 12 &&
    !notable.some(([k]) => k === 'ST' || k === 'STC')
  ) {
    notable.push(['ST', stVal]);
  }

  if (notable.length === 0) {
    const topTwo = [...entries].sort((a, b) => b[1] - a[1]).slice(0, 2);
    return `PosFam[${topTwo.map(([k, v]) => `${k}:${v}`).join(',')}]`;
  }
  return `PosFam[${notable
    .slice(0, 6)
    .map(([k, v]) => `${k}:${v}`)
    .join(',')}]`;
}

export type AnalystReasoningMode = 'deep_high' | 'max_xhigh' | 'fast_lite';

export interface AnalystChatHistoryTurn {
  id: string;
  role: 'user' | 'assistant';
  userText?: string;
  imageNames?: string[];
  screenDetected?: string;
  inGameDate?: string;
  analysisMarkdown?: string;
  immediateClicks?: string[];
  targetSheetTable?: string;
  chronicleTitle?: string;
  chronicleOutcomeMetric?: string;
  playerUpdatesApplied?: string[];
  followUpQuestions?: string[];
  sourceCitations?: string[];
}

export interface ExtendedPlayerAutoUpdate {
  name: string;
  rating?: number;
  goalsAdded?: number;
  assistsAdded?: number;
  minutesAdded?: number;
  ipRole?: string;
  oopRole?: string;
  status?: PlayerRecord['status'];
  condition?: number;
  notes?: string;
}

export interface ActiveLineupOverrideSlot {
  slotId: string;
  playerName: string;
  ipRole: string;
  oopRole: string;
  condition?: number | null;
}

export interface ActiveLineupOverride {
  shape: string;
  applyToAnalystOnly?: boolean;
  slots: ActiveLineupOverrideSlot[];
}

export interface LiveAnalystStateInput {
  clubName: string;
  managerName: string;
  saveDate: string;
  nextFixture: string;
  leagueStandingSub: string;
  wageSpend: string;
  balance: string;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  hydratedFmSave: HydratedSaveState | null;
  staff?: StaffRecord[];
  recruitmentCases?: RecruitmentCase[];
  trackedTargets?: RecruitmentTarget[];
  importedScoutingTargets?: RecruitmentTarget[];
  latestJourneyReport?: DeepJourneyReport | null;
  userQuery?: string;
  recentHistory?: Array<{ role: 'user' | 'assistant'; text: string }>;
  activeShape?: FormationPresetKey;
  customSlots?: CustomSlotOverride[];
  customTacticPresets?: CustomTacticPreset[];
  activeTacticPresetId?: string;
  selectedSavedTacticIndex?: number;
  applyToAnalystOnly?: boolean;
  activeLineupOverride?: ActiveLineupOverride | null;
  // Live recomputed governance / last-match tactic (Calibration Lab overrides) take
  // precedence over values re-derived from the decoded payload.
  liveGovernance?: ClubGovernanceState | null;
  liveLastMatchTactic?: LastMatchTacticBlueprint | null;
  /** Optional session-scoped storage adapter (e.g. Demo Mode memory storage). */
  storage?: StorageLike | null;
  /** Optional prior save history points for R764 post-cutoff budget reconciliation. */
  priorSnapshots?: ReadonlyArray<SaveHistoryPoint> | null;
  /** Optional explicit currency symbol (e.g. from structured exports without wage/balance labels). */
  currencySymbol?: CurrencySymbol;
}

/**
 * Compiles the live, deterministic ground-truth snapshot of the entire FM27 Command Hub
 * so the Tactical Analyst uses the EXACT same Best XI solver, competition-aware suspension
 * logic, Transfers positional depth chart, and Set-Piece rankings as every other tab.
 */
export type ContextPriorityTier = 'P0' | 'P1' | 'P2' | 'P3';

export interface LazyPriorityBlockContent {
  fullText: string;
  compactText?: string;
  renderToFit?: (availableChars: number) => string;
}

export interface PriorityContextBlock {
  id: string;
  tier: ContextPriorityTier;
  fullText: string;
  compactText?: string;
  renderToFit?: (availableChars: number) => string;
  /**
   * Optional lazy builder for P3 blocks (R825). Only invoked when non-P3 blocks
   * (and any preceding P3 blocks) leave budget room under `softMaxChars ?? maxChars`.
   */
  resolveLazy?: () => LazyPriorityBlockContent | null;
}

export { scrubRawCaPaTokens };

function appendOptionalCompactSuffix(
  compactText: string | undefined,
  suffix: string,
): string | undefined {
  if (!compactText || compactText.trim().length === 0) return undefined;
  return `${compactText}${suffix}`;
}

function resolveValidCompactText(
  compactText: string | undefined,
  currentText: string | null | undefined,
): string | null {
  if (typeof compactText !== 'string') return null;
  if (compactText.trim().length === 0) return null;
  if (!currentText || compactText.length >= currentText.length) return null;
  return compactText;
}

/**
 * Deterministically assembles priority-tiered context sections strictly within `maxChars`
 * without brute-force tail slicing that would chop critical P0 blocks (PosFam, IP/OOP
 * blueprint, competition-scoped bans, playing-time promises, season G/xG/A/xA, Journey).
 */
const isFinitePos = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0;
const fmtStat = (v: unknown, suffix: string, digits?: number): string =>
  typeof v === 'number' && Number.isFinite(v)
    ? `${digits !== undefined ? v.toFixed(digits) : v}${suffix}`
    : `${MISSING_VALUE}${suffix}`;

export function assemblePriorityBudgetedContext(
  blocks: PriorityContextBlock[],
  maxChars: number = MAX_LIVE_ANALYST_CONTEXT_CHARS,
  softMaxChars?: number,
): string {
  // Pre-measure non-P3 blocks so lazy P3 blocks are skipped when higher-priority blocks
  // already reach `softMaxChars ?? maxChars` (R825).
  const p3Cap = softMaxChars ?? maxChars;
  let runningTotal = 0;
  let runningCount = 0;
  for (const b of blocks) {
    if (b.tier !== 'P3' && b.fullText.trim().length > 0) {
      runningTotal += b.fullText.length + (runningCount++ > 0 ? 2 : 0);
    }
  }
  const nonEmpty: PriorityContextBlock[] = [];
  for (const b of blocks) {
    const resolved =
      b.tier === 'P3' && b.resolveLazy ? (runningTotal >= p3Cap ? null : b.resolveLazy()) : b;
    if (!resolved || resolved.fullText.trim().length === 0) continue;
    nonEmpty.push(resolved === b ? b : { id: b.id, tier: b.tier, ...resolved });
    if (b.tier === 'P3') {
      runningTotal += resolved.fullText.length + (runningCount++ > 0 ? 2 : 0);
    }
  }
  if (nonEmpty.length === 0) return '';

  const activeText = new Map<string, string | null>(nonEmpty.map((b) => [b.id, b.fullText]));

  const measureCurrent = (): number => {
    let total = 0;
    let count = 0;
    for (const b of nonEmpty) {
      const txt = activeText.get(b.id);
      if (txt && txt.length > 0) {
        total += txt.length + (count > 0 ? 2 : 0);
        count++;
      }
    }
    return total;
  };

  const joinCurrent = (): string =>
    nonEmpty
      .map((b) => activeText.get(b.id))
      .filter((txt): txt is string => Boolean(txt && txt.length > 0))
      .join('\n\n');

  // P3 appendices (live diagnostics & FM-Arena research) are optional under the soft mobile envelope.
  // Trim them gradually in reverse order (fit/compact before dropping) so higher-priority diagnostics
  // survive whenever compaction fits within `softMaxChars` and P0/P1/P2 blocks are never sacrificed.
  const finalize = (): string => {
    if (softMaxChars && measureCurrent() > softMaxChars) {
      for (let i = nonEmpty.length - 1; i >= 0 && measureCurrent() > softMaxChars; i--) {
        const b = nonEmpty[i];
        if (b.tier !== 'P3') continue;
        const currentTxt = activeText.get(b.id);
        if (!currentTxt) continue;
        const avail = softMaxChars - (measureCurrent() - currentTxt.length);
        const validCompact = resolveValidCompactText(b.compactText, currentTxt);
        if (b.renderToFit && avail > 180) {
          const fitted = b.renderToFit(avail);
          activeText.set(b.id, fitted.length > 0 ? fitted : null);
        } else if (validCompact) {
          activeText.set(b.id, validCompact);
        } else {
          activeText.set(b.id, null);
        }
      }
      for (let i = nonEmpty.length - 1; i >= 0 && measureCurrent() > softMaxChars; i--) {
        const b = nonEmpty[i];
        if (b.tier !== 'P3') continue;
        if (!activeText.get(b.id)) continue;
        activeText.set(b.id, null);
      }
    }
    return scrubRawCaPaTokens(joinCurrent());
  };

  if (measureCurrent() <= maxChars) {
    return finalize();
  }

  // Step 1: Trim or omit optional P3 appendices first (e.g. FM27 research appendix)
  for (let i = nonEmpty.length - 1; i >= 0 && measureCurrent() > maxChars; i--) {
    const b = nonEmpty[i];
    if (b.tier !== 'P3') continue;
    const currentTxt = activeText.get(b.id) ?? '';
    const withoutThis = measureCurrent() - currentTxt.length - 2;
    const avail = maxChars - withoutThis - 2;
    const validCompact = resolveValidCompactText(b.compactText, currentTxt);
    if (b.renderToFit && avail > 180) {
      const fitted = b.renderToFit(avail);
      activeText.set(b.id, fitted.length > 0 ? fitted : null);
    } else if (validCompact && withoutThis + 2 + validCompact.length <= maxChars) {
      activeText.set(b.id, validCompact);
    } else {
      activeText.set(b.id, null);
    }
  }

  // Step 2: Compact, then drop P2 supplementary blocks (recruitment, staff, squad planner)
  for (let i = nonEmpty.length - 1; i >= 0 && measureCurrent() > maxChars; i--) {
    const b = nonEmpty[i];
    if (b.tier !== 'P2') continue;
    const validCompact = resolveValidCompactText(b.compactText, activeText.get(b.id));
    if (!validCompact) continue;
    activeText.set(b.id, validCompact);
  }
  for (let i = nonEmpty.length - 1; i >= 0 && measureCurrent() > maxChars; i--) {
    const b = nonEmpty[i];
    if (b.tier !== 'P2') continue;
    activeText.set(b.id, null);
  }

  // Step 3: Compact P1 high-priority blocks (preserving core signals)
  for (let i = nonEmpty.length - 1; i >= 0 && measureCurrent() > maxChars; i--) {
    const b = nonEmpty[i];
    if (b.tier !== 'P1') continue;
    const validCompact = resolveValidCompactText(b.compactText, activeText.get(b.id));
    if (!validCompact) continue;
    activeText.set(b.id, validCompact);
  }

  // Step 4: If still over budget under extreme saves, compact P0 optional sub-details
  // (never drops PosFam, IP/OOP blueprint, competition-scoped bans, promises, G/xG/A/xA, or Journey deltas)
  for (let i = nonEmpty.length - 1; i >= 0 && measureCurrent() > maxChars; i--) {
    const b = nonEmpty[i];
    if (b.tier !== 'P0') continue;
    const validCompact = resolveValidCompactText(b.compactText, activeText.get(b.id));
    if (!validCompact) continue;
    activeText.set(b.id, validCompact);
  }

  // Step 5: Dynamically size any P0 renderToFit block (e.g. Squad Profiles tail rows) before
  // deleting compacted P1 blocks (Personal Playbook, FM27 grounding, agent quotes, recent matches)
  const refitDynamicP0 = () => {
    for (const b of nonEmpty) {
      if (b.tier !== 'P0' || !b.renderToFit) continue;
      if (measureCurrent() <= maxChars) break;
      const cur = activeText.get(b.id) ?? '';
      const otherChars = measureCurrent() - cur.length;
      const avail = Math.max(0, maxChars - otherChars);
      if (avail > 0) {
        activeText.set(b.id, b.renderToFit(avail));
      }
    }
  };
  refitDynamicP0();

  // Step 6: Fallback — drop lowest-priority P1 blocks only if still over budget after refitDynamicP0
  for (let i = nonEmpty.length - 1; i >= 0 && measureCurrent() > maxChars; i--) {
    const b = nonEmpty[i];
    if (b.tier !== 'P1') continue;
    activeText.set(b.id, null);
  }
  if (measureCurrent() > maxChars) {
    refitDynamicP0();
  }

  const assembled = finalize();
  if (assembled.length <= maxChars) {
    return assembled;
  }
  return `${assembled.slice(0, Math.max(0, maxChars - 20)).trimEnd()}\n[Context trimmed]`;
}

export const MAX_LIVE_ANALYST_CONTEXT_CHARS = 15500;

/**
 * How many players the single canonical squad table profiles. The rest of the pool is counted in the
 * header and in the block's "+N omitted" note, and every other squad block (XI, depth chart, action
 * plan) still covers the whole pool.
 */
export const SQUAD_PROFILE_LIMIT = 26;

/**
 * Preferred size of the live context on a phone. P3 appendices are dropped to honour it; squad,
 * staff and finance blocks are never sacrificed for it.
 */
export const LIVE_ANALYST_SOFT_MAX_CHARS = 10_000;

function buildKnowledgeGroundingContextBlock(
  options: {
    userQuery?: string;
    signals?: LiveKnowledgeSignals;
    activeBuild?: string | null;
    compatibilityLevel?: SaveCompatibilityLevel | null;
    maxEntries?: number;
    maxChars?: number;
  },
  buildLiveKnowledgeGroundingBlockFn?: typeof BuildLiveKnowledgeGroundingBlockFn,
): PriorityContextBlock | null {
  if (!buildLiveKnowledgeGroundingBlockFn) return null;
  const hasExplicitQuery = Boolean(options.userQuery && options.userQuery.trim().length > 0);
  const knowledgeBlock = buildLiveKnowledgeGroundingBlockFn({
    userQuery: options.userQuery,
    signals: options.signals,
    activeBuild: options.activeBuild ?? null,
    compatibilityLevel: options.compatibilityLevel ?? null,
    maxEntries: options.maxEntries ?? (hasExplicitQuery ? 2 : 1),
    maxChars: options.maxChars ?? (hasExplicitQuery ? 900 : 480),
  });
  if (!knowledgeBlock) return null;

  const compactKnowledgeBlock =
    buildLiveKnowledgeGroundingBlockFn({
      userQuery: options.userQuery,
      signals: options.signals,
      activeBuild: options.activeBuild ?? null,
      compatibilityLevel: options.compatibilityLevel ?? null,
      maxEntries: 1,
      maxChars: 420,
    }) ?? undefined;

  return {
    id: 'fm27_knowledge_grounding',
    tier: hasExplicitQuery ? 'P1' : 'P2',
    fullText: knowledgeBlock,
    compactText: compactKnowledgeBlock,
  };
}

function formatPlayerClubWeeklyWage(player: PlayerRecord, currencySymbol: CurrencySymbol): string {
  const clubWage = resolveClubWeeklyWageShare(player);
  if (clubWage === null) return MISSING_VALUE;
  return formatCompactWeeklyWageOrZero(clubWage, currencySymbol);
}

function formatPlayerSquadProfileExpiry(player: PlayerRecord): string {
  if (isVerifiedIncomingLoanPlayer(player)) {
    const loanEnd = player.loanDetails?.loanEnd?.trim();
    const monthsLeft = resolveIncomingLoanMonthsLeft(player);
    if (loanEnd) {
      const shortEnd = formatShortContractExpiry(loanEnd);
      return monthsLeft !== null ? `Loan ${shortEnd}(${monthsLeft}m)` : `Loan ${shortEnd}`;
    }
    if (monthsLeft !== null) {
      return `Loan ${monthsLeft}m`;
    }
    return `Loan ${MISSING_VALUE}`;
  }
  return formatShortContractExpiry(player.expires);
}

const ANALYST_STORAGE_KEYS = [
  PERSONAL_PLAYBOOK_STORAGE_KEY,
  FM27_DICTIONARY_STORAGE_KEY,
  TACTIC_ROLE_OVERRIDES_STORAGE_KEY,
  SHORTLIST_AGENT_QUOTES_KEY,
] as const;

interface AnalystSnapshotCacheKey {
  scalars: readonly unknown[];
  customSlots: readonly CustomSlotOverride[];
  storageValues: readonly (string | null)[];
}

export interface LiveAnalystModuleLoaders {
  loadShortlistAdviceEngine?: () => Promise<typeof import('./shortlistAdviceEngine')>;
  loadShortlistAnalystContext?: () => Promise<typeof import('./shortlistAnalystContext')>;
  loadAnalystRecruitmentHelpers?: () => Promise<typeof import('./analystRecruitmentHelpers')>;
  loadShortlistAgentQuotes?: () => Promise<typeof import('./shortlistAgentQuotes')>;
  loadLoanWatch?: () => Promise<typeof import('./loanWatch')>;
  loadClubGovernanceAndTactics?: () => Promise<typeof import('./clubGovernanceAndTactics')>;
  loadTacticRoleInference?: () => Promise<typeof import('./fm27TacticRoleInference')>;
  loadBinaryDictionary?: () => Promise<typeof import('./fm27BinaryDictionary')>;
  loadTransferAudit?: () => Promise<typeof import('./transferAudit')>;
  loadBestXiSolver?: () => Promise<typeof import('./bestXiSolver')>;
  loadPitchTacticHelpers?: () => Promise<typeof import('./pitchTacticHelpers')>;
  loadGuidanceRegistry?: () => Promise<typeof import('../data/fm27GuidanceRegistry')>;
  loadFixtureRunIn?: () => Promise<typeof import('./fixtureRunIn')>;
  loadPersonalPlaybook?: () => Promise<typeof import('./personalPlaybook')>;
}

export interface LiveAnalystContextAsyncOptions {
  signal?: AbortSignal;
  sliceBudgetMs?: number;
  /** Optional dependency loader overrides for unit and regression tests. */
  moduleLoaders?: LiveAnalystModuleLoaders;
}

interface CachedAnalystAssembler {
  deps: LiveAnalystDomainDeps;
  assemble: (queryState: LiveAnalystStateInput) => string;
  assembleAsync: (
    queryState: LiveAnalystStateInput,
    asyncOptions?: LiveAnalystContextAsyncOptions,
  ) => Promise<string | null>;
}

interface CachedAnalystSnapshotEntry {
  key: AnalystSnapshotCacheKey;
  assemble: CachedAnalystAssembler;
}

const analystSnapshotCacheByStorage = new WeakMap<StorageLike, CachedAnalystSnapshotEntry>();
let defaultNoStorageSnapshotCache: CachedAnalystSnapshotEntry | null = null;

function readRawStorageKey(adapter: StorageLike | null, key: string): string | null {
  if (!adapter) return null;
  try {
    return adapter.getItem(key);
  } catch {
    return null;
  }
}

function createPrefetchedStorage(
  adapter: StorageLike | null,
  storageValues: readonly (string | null)[],
): StorageLike | null {
  if (!adapter) return null;
  const prefetched = new Map<string, string | null>(
    ANALYST_STORAGE_KEYS.map((k, i) => [k, storageValues[i]]),
  );
  return {
    getItem: (key) => (prefetched.has(key) ? (prefetched.get(key) ?? null) : adapter.getItem(key)),
    setItem: (key, value) => {
      prefetched.set(key, String(value));
      adapter.setItem(key, value);
    },
    removeItem: (key) => {
      prefetched.set(key, null);
      adapter.removeItem(key);
    },
  };
}

function isSameAnalystSnapshotKey(
  prev: AnalystSnapshotCacheKey,
  next: AnalystSnapshotCacheKey,
): boolean {
  if (
    prev.scalars.some((v, i) => v !== next.scalars[i]) ||
    prev.storageValues.some((v, i) => v !== next.storageValues[i])
  ) {
    return false;
  }
  const a = prev.customSlots;
  const b = next.customSlots;
  return (
    a === b ||
    (a.length === b.length &&
      a.every(
        (x, i) =>
          x.slotId === b[i].slotId &&
          x.ipRole === b[i].ipRole &&
          x.oopRole === b[i].oopRole &&
          x.playerId === b[i].playerId,
      ))
  );
}

const RECENT_MATCH_NOTE_FULL_MAX_CHARS = 100;
const RECENT_MATCH_NOTE_COMPACT_MAX_CHARS = 72;

function formatRecentMatchManagerNote(note: string | null | undefined, maxChars: number): string {
  const normalized = normalizeManagerNote(note);
  if (!normalized) return '';
  const scrubbed = scrubRawCaPaTokens(normalized).replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
  if (!scrubbed) return '';
  const bounded =
    scrubbed.length > maxChars ? `${scrubbed.slice(0, maxChars - 1).trimEnd()}…` : scrubbed;
  return ` [Note: ${bounded}]`;
}

const MENTORING_QUERY_PATTERN =
  /\b(mentor(?:ing|s|ed)?|mentees?|bad\s+influences?|dressing[- ]?room\s+influences?|personalit(?:y|ies)\s+(?:groups?|mentoring|influences?|audit)|tutor(?:ing|s)?)\b/i;

const PRESSING_LEADERS_QUERY_PATTERN =
  /\b(pressing\s*(?:leaders?|leaderboard|stats?|numbers?|metrics?|output|intensity|rank(?:ing|s)?|audit)|(?:top|best|most|highest)\s*press(?:ers?|ing)|pressures?\s*(?:per\s*90|\/90|attempted|completed|success)|who\s+press(?:es)?\s+(?:the\s+)?most)\b/i;

const CAPTAINCY_QUERY_PATTERN =
  /\b(captain(?:cy|s)?|vice[- ]?captain(?:cy|s)?|armband|leadership\s*(?:group|audit|rank(?:ing|s)?|succession|candidates?))\b/i;

const THREE_TIER_DEPTH_QUERY_PATTERN =
  /\b((?:3|three)[- ]?tier\s*depth|squad\s*depth|positional\s*depth|position(?:al)?\s*cover|depth\s*(?:chart|audit|verdicts?|gaps?|breakdown|review|tiers?)|thin\s*(?:positions?|backup|depth)|backup\s*depth)\b/i;

const PLAY_VS_INSTRUCTIONS_QUERY_PATTERN =
  /\b(play\s*(?:vs\.?|versus)\s*instructions?|tactical\s*(?:alignment|execution|drift)|instructions?\s*(?:alignment|check|audit|drift|mismatch)|following\s+(?:our\s+)?(?:team\s+)?instructions?|executing\s+(?:our\s+)?(?:tactics?|instructions?))\b/i;

const MEDICAL_FITNESS_QUERY_PATTERN =
  /\b(injur(?:y|ies|ed|y[- ]?prone)|medical|fitness|fatigu(?:e|ed)|sharpness|condition|rotat(?:e|ion|ing)|workload|load\s*risk|match\s*load|recovery|physio|return\s*(?:date|dates|timeline|fixture)|training(?:\s*(?:focus|load|intensity|schedule|plan|recovery))?)\b/i;

function matchesQueryPattern(pattern: RegExp, userQuery?: string | null): boolean {
  const trimmed = (userQuery || '').trim();
  return trimmed.length > 0 && pattern.test(trimmed);
}

export function isMentoringQuery(userQuery?: string | null): boolean {
  return matchesQueryPattern(MENTORING_QUERY_PATTERN, userQuery);
}

export function isPressingLeadersQuery(userQuery?: string | null): boolean {
  return matchesQueryPattern(PRESSING_LEADERS_QUERY_PATTERN, userQuery);
}

export function isCaptaincyQuery(userQuery?: string | null): boolean {
  return matchesQueryPattern(CAPTAINCY_QUERY_PATTERN, userQuery);
}

export function isThreeTierDepthQuery(userQuery?: string | null): boolean {
  return matchesQueryPattern(THREE_TIER_DEPTH_QUERY_PATTERN, userQuery);
}

export function isPlayVsInstructionsQuery(userQuery?: string | null): boolean {
  return matchesQueryPattern(PLAY_VS_INSTRUCTIONS_QUERY_PATTERN, userQuery);
}

export function isMedicalFitnessQuery(userQuery?: string | null): boolean {
  return matchesQueryPattern(MEDICAL_FITNESS_QUERY_PATTERN, userQuery);
}

const PROMOTABLE_P3_BLOCK_MATCHERS: Readonly<
  Record<string, (userQuery?: string | null) => boolean>
> = {
  play_vs_instructions: isPlayVsInstructionsQuery,
  pressing_leaders: isPressingLeadersQuery,
  three_tier_depth: isThreeTierDepthQuery,
  mentoring_optimizer: isMentoringQuery,
  captaincy_audit: isCaptaincyQuery,
  medical_fitness_readiness: isMedicalFitnessQuery,
};

function memoizeLazyP3Block(
  id: string,
  builder: () => LazyPriorityBlockContent | null,
  isReady: () => boolean = () => true,
): PriorityContextBlock {
  let evaluated = false;
  let cached: LazyPriorityBlockContent | null = null;
  return {
    id,
    tier: 'P3',
    fullText: '',
    resolveLazy: () => {
      if (!isReady()) return null;
      if (!evaluated) {
        evaluated = true;
        cached = builder();
      }
      return cached;
    },
  };
}

function buildSquadProfilesBlockFromOrder(
  profiledSquad: PlayerRecord[],
  squadPool: ReturnType<typeof countSquadPool>,
  getLine: (p: PlayerRecord) => string,
): PriorityContextBlock {
  const squadLines = profiledSquad.map(getLine);
  const hasTrialistsInPool = profiledSquad.some((p) => p.onTrial);
  const trialistGuardrail = hasTrialistsInPool
    ? ' — [ON TRIAL] players are NOT signed club players; never pair or start them as permanent squad options unless explicitly advising to sign them'
    : '';
  const squadProfileHeader = `=== SQUAD PROFILES & SEASON STATS (${profiledSquad.length} OF ${squadPool.fullPool} FULL POOL · ${squadPool.firstTeam} FIRST TEAM) — BF=Best Fit %${trialistGuardrail} ===`;

  const renderSquadProfilesToFit = (availableChars: number): string => {
    const headerBase = squadProfileHeader;
    const fullBlock = `${headerBase}\n${squadLines.join('\n')}`;
    if (fullBlock.length <= availableChars) {
      return fullBlock;
    }
    const kept: string[] = [];
    // Reserve space for header + overflow note
    const reserve = headerBase.length + 64;
    let used = reserve;
    for (const line of squadLines) {
      const needed = line.length + (kept.length > 0 ? 1 : 0);
      if (used + needed <= availableChars) {
        kept.push(line);
        used += needed;
      } else {
        break;
      }
    }
    if (kept.length === 0 && squadLines.length > 0) {
      kept.push(squadLines[0]);
    }
    const omitted = Math.max(0, squadPool.fullPool - kept.length);
    const dynamicHeader = `=== SQUAD PROFILES & SEASON STATS (${kept.length} OF ${squadPool.fullPool} FULL POOL · ${squadPool.firstTeam} FIRST TEAM) — BF=Best Fit %${trialistGuardrail} ===`;
    return `${dynamicHeader}\n${kept.join('\n')}${
      omitted > 0 ? `\n(+${omitted} additional squad players omitted for context budget)` : ''
    }`;
  };

  return {
    id: 'squad_profiles',
    tier: 'P0',
    fullText: `${squadProfileHeader}\n${squadLines.join('\n')}`,
    renderToFit: renderSquadProfilesToFit,
  };
}

function createCachedAnalystAssembler(
  state: LiveAnalystStateInput,
  currencySymbol: CurrencySymbol,
  initialBlocks: PriorityContextBlock[],
  initialDeps: LiveAnalystDomainDeps,
): CachedAnalystAssembler {
  const deps: LiveAnalystDomainDeps = { ...initialDeps };
  const {
    clubName,
    managerName,
    saveDate,
    nextFixture,
    leagueStandingSub,
    wageSpend,
    balance,
    players,
    matches,
    hydratedFmSave,
    staff = [],
    trackedTargets = [],
    latestJourneyReport = null,
    activeShape = '4-3-3 DM Wide',
    customSlots = [],
  } = state;

  const blocks: PriorityContextBlock[] = [...initialBlocks];
  const decoded = hydratedFmSave?.decodedPayload;
  const { activeSquad, loanedOut, trialists } = partitionAnalystSquad(players);
  const summary = computeCompetitiveSummary(matches, saveDate);
  const setPiecePlan =
    activeSquad.length > 0 && deps.buildDynamicSetPieceRoutines
      ? deps.buildDynamicSetPieceRoutines(activeSquad)
      : { aerialThreats: [], leftFootTakers: [], rightFootTakers: [] };
  const sponsorshipRows =
    decoded?.sponsorships?.length &&
    deps.buildSponsorshipPanelRows &&
    deps.filterUsableSponsorshipDeals
      ? deps.buildSponsorshipPanelRows(
          deps.filterUsableSponsorshipDeals(decoded?.sponsorships) ?? [],
          currencySymbol,
        )
      : [];
  const sponsorshipSummary =
    sponsorshipRows.length > 0
      ? ` | Sponsors: ${sponsorshipRows
          .slice(0, 4)
          .map((row) =>
            row.annualValueLabel === '--'
              ? '--'
              : `${formatCompactAnnualMoney(row.annualValue, currencySymbol)}${
                  row.expires !== '--' ? ` (to ${formatDisplayDate(row.expires)})` : ''
                }${row.datesReordered ? ' (dates reordered)' : ''}`,
          )
          .join(', ')}`
      : '';
  const rawClubReputation = decoded?.meta?.clubReputation;
  const normalizedClubReputation = deps.normalizePositiveClubReputation
    ? deps.normalizePositiveClubReputation(rawClubReputation)
    : typeof rawClubReputation === 'number' &&
        Number.isFinite(rawClubReputation) &&
        rawClubReputation > 0
      ? rawClubReputation
      : null;
  const normalizedVacancies =
    decoded?.jobVacancies?.length && deps.normalizeJobVacancy
      ? decoded.jobVacancies.map((vacancy, index) =>
          deps.normalizeJobVacancy!(vacancy, index, normalizedClubReputation),
        )
      : [];
  const verifiedOpenManagers = normalizedVacancies.filter(
    (vacancy) =>
      vacancy.verifiedOpenManager === true || (vacancy.roleCode === 16 && vacancy.teamSlot === 0),
  );
  const jobCentreSummary =
    verifiedOpenManagers.length > 0
      ? ` | Open Manager Jobs: ${verifiedOpenManagers.length} verified (${verifiedOpenManagers
          .slice(0, 3)
          .map((vacancy) => {
            const rep =
              typeof vacancy.clubReputation === 'number'
                ? ` Rep ${vacancy.clubReputation}${
                    typeof vacancy.reputationDelta === 'number'
                      ? ` (${vacancy.reputationDelta > 0 ? '+' : ''}${vacancy.reputationDelta})`
                      : ''
                  }`
                : '';
            const bud = isFinitePos(vacancy.transferBudget)
              ? ` Bud ${formatClubMoney(vacancy.transferBudget, currencySymbol)}`
              : '';
            return `${vacancy.club}${rep}${bud}`;
          })
          .join(', ')})`
      : normalizedVacancies.length > 0
        ? ` | Job Centre: ${normalizedVacancies.length} roles (${normalizedVacancies
            .slice(0, 2)
            .map((vacancy) => `${vacancy.role} @ ${vacancy.club}`)
            .join(', ')}; may include filled)`
        : '';

  const nextFixtureObj = decoded?.upcomingFixtures?.[0] || null;
  const nextCompetitionName = nextFixtureObj?.competition || null;

  // Use the exact same First-Team pool as InteractivePitchBuilder / TacticalWarRoom,
  // excluding trialists and loaned-out players before evaluating the 11-player threshold.
  const solverPool = selectActiveFirstTeamSolverPool(activeSquad);

  const activeSuspensions =
    hydratedFmSave?.activeSuspensions && hydratedFmSave.activeSuspensions.length > 0
      ? hydratedFmSave.activeSuspensions
      : activeSquad.flatMap((p) => p.activeSuspensions || []);

  const squadPool = countSquadPool(players);
  const resolvedCompatibility =
    decoded?.meta && deps.resolveSaveCompatibility
      ? deps.resolveSaveCompatibility(decoded.meta)
      : null;
  if (resolvedCompatibility && deps.formatSaveCompatibilityForAnalyst) {
    blocks.push({
      id: 'save_compatibility',
      tier: 'P1',
      fullText: `=== SAVE COMPATIBILITY ===\n${deps.formatSaveCompatibilityForAnalyst(resolvedCompatibility)}`,
    });
  }
  const payrollIsCanonical = Boolean(hydratedFmSave?.wageComplianceLabel);
  const runway = hydratedFmSave?.financialRunway;
  const runwayLabel = runway
    ? ` | Runway: ${runway.status} (${formatFinancialRunwayMonthsLabel(runway.runwayMonths, 'short')}, net ${formatMonthlyMoney(runway.monthlyBurnRate, currencySymbol)})`
    : '';
  const cashflowLedger =
    decoded?.monthlyFinances?.length && deps.buildCashflowLedgerSummary
      ? deps.buildCashflowLedgerSummary(decoded?.monthlyFinances ?? null, currencySymbol)
      : { latest: null, analystSummaryLine: null };
  const agreedDeals = decoded?.agreedDeals ?? hydratedFmSave?.agreedDeals ?? null;
  const {
    postDealBudgetLedger,
    postDealLedgerLine,
    reconciledTransferBudgetRemaining,
    pendingBidsTransferBudgetRemaining,
  } = deps.resolveAnalystBudgetLedger
    ? deps.resolveAnalystBudgetLedger({
        decoded,
        hydratedFmSave,
        players,
        priorSnapshots: state.priorSnapshots ?? null,
        clubName,
        saveDate,
        currencySymbol,
      })
    : {
        postDealBudgetLedger: null,
        postDealLedgerLine: null,
        reconciledTransferBudgetRemaining: null,
        pendingBidsTransferBudgetRemaining: null,
      };
  const projectedWageRoomLine =
    deps.formatProjectedWageRoomForAnalyst && deps.buildProjectedWageRoomSummary
      ? deps.formatProjectedWageRoomForAnalyst(
          deps.buildProjectedWageRoomSummary({
            players,
            agreedDeals,
            saveDate,
            wagePayrollWeekly: decoded?.finances?.wagePayrollWeekly ?? null,
            wageBudgetWeekly: decoded?.finances?.wageBudgetWeekly ?? null,
            balance: decoded?.finances?.balance ?? null,
            monthlyNet: cashflowLedger.latest?.netCashflow ?? null,
            monthlyBurnRate: runway?.monthlyBurnRate ?? null,
            currencySymbol,
          }),
        )
      : null;
  const clubLines: string[] = [
    '=== LIVE CLUB SNAPSHOT ===',
    `Club: ${clubName !== '--' ? clubName : decoded?.meta.clubName || 'Managed Club'} | Mgr: ${managerName !== '--' ? managerName : decoded?.meta.managerName || 'Human Manager'} | Date: ${formatDisplayDate(saveDate)}`,
    `Squad Pool: ${describeSquadPool(squadPool)}`,
    `Standing: ${hydratedFmSave?.leagueRecordLabel || `${summary.played}GP (${summary.wins}W-${summary.draws}D-${summary.losses}L, ${summary.points}Pts)`} · ${leagueStandingSub}`,
    `Next: ${nextFixture}${nextCompetitionName ? ` [${nextCompetitionName}]` : ''}`,
    `Finances: Bal ${balance} | Player Wage Bill ${wageSpend}${runwayLabel}${sponsorshipSummary}${jobCentreSummary}`,
    ...(postDealLedgerLine ? [postDealLedgerLine] : []),
    ...(cashflowLedger.analystSummaryLine ? [cashflowLedger.analystSummaryLine] : []),
    ...(projectedWageRoomLine ? [projectedWageRoomLine] : []),
    payrollIsCanonical
      ? 'Payroll Scope: "Player Wage Bill" is finance-table player wages only; Staff wages are separate and can exceed it. Never present it as total club payroll; per-player wages are individual contracts.'
      : 'Payroll Scope: no player wage bill decoded; per-player wages are individual contracts only — do not sum them as club payroll or staff wages.',
  ];

  if (decoded?.upcomingFixtures && decoded.upcomingFixtures.length > 0) {
    const upPreview = decoded.upcomingFixtures
      .slice(0, 3)
      .map(
        (f) =>
          `${formatDisplayDate(f.dateDmy || f.dateIso)} [${f.competition}] vs ${f.opponent}(${f.venue})`,
      )
      .join(' | ');
    clubLines.push(`Upcoming: ${upPreview}`);
  }

  if (decoded?.leagueStanding) {
    const ls = decoded.leagueStanding;
    if (ls.nextOpponentStanding) {
      const no = ls.nextOpponentStanding;
      clubLines.push(
        `Next Opp: ${no.clubName} #${no.position} (${no.points}pts,${no.played}GP,${no.goalDiff > 0 ? '+' : ''}${no.goalDiff}GD)`,
      );
    }
    const tablePreview =
      ls.rows && ls.rows.length > 0
        ? ls.rows
            .slice(0, 6)
            .map((r) => `#${r.position} ${r.clubName}(${r.points}pts)`)
            .join(' | ')
        : (ls.top5 || [])
            .slice(0, 5)
            .map((r) => `#${r.pos} ${r.club}(${r.pts}pts)`)
            .join(' | ');
    if (tablePreview) {
      clubLines.push(`Table (${ls.competitionName}): ${tablePreview}`);
    }
    const splitLine = formatLeagueHomeAwaySplit(ls.homeSplit, ls.awaySplit);
    if (splitLine) {
      clubLines.push(`League Split: ${splitLine}`);
    }
  }

  if (hydratedFmSave?.competitionRules) {
    const cr = hydratedFmSave.competitionRules;
    const ruleBits: string[] = [];
    if (cr.maxSquadSize) ruleBits.push(`Max Squad ${cr.maxSquadSize}`);
    if (cr.minHomegrownClub) ruleBits.push(`HGC>=${cr.minHomegrownClub}`);
    if (cr.minHomegrownNation) ruleBits.push(`HGN>=${cr.minHomegrownNation}`);
    if (cr.maxForeignPlayers) ruleBits.push(`MaxFor ${cr.maxForeignPlayers}`);
    if (cr.u21Exempt !== null) ruleBits.push(`U21Ex:${cr.u21Exempt ? 'Y' : 'N'}`);
    if (cr.matchdaySubsLimit) ruleBits.push(`Subs ${cr.matchdaySubsLimit}`);
    if (ruleBits.length > 0) {
      clubLines.push(
        `Competition Registration Rules (${cr.competitionName || 'League'}): ${ruleBits.join(' · ')}`,
      );
    }
  }

  if (hydratedFmSave?.divisionBenchmarks) {
    const db = hydratedFmSave.divisionBenchmarks;
    const grpBits = (['GK', 'DEF', 'MID', 'FWD'] as const)
      .map((g) => {
        const b = db.byPositionGroup?.[g];
        if (!b || !isFinitePos(b.sampleSize) || !isFinitePos(b.medianWeeklyWage)) {
          return null;
        }
        return `${g} ${formatExactWeeklyWage(b.medianWeeklyWage, currencySymbol)}`;
      })
      .filter(Boolean);
    if (grpBits.length > 0) {
      const clubCountLabel = isFinitePos(db.clubCount) ? ` (${db.clubCount} clubs)` : '';
      clubLines.push(`Division Benchmarks${clubCountLabel}: ${grpBits.join(' | ')}`);
    }
  }

  // 2. Competition-Aware Suspensions & Active Injuries
  if (activeSuspensions.length > 0) {
    const isSuspensionBlocking = (ban: (typeof activeSuspensions)[number]) =>
      deps.isSuspensionActiveForCompetition
        ? deps.isSuspensionActiveForCompetition(ban, nextCompetitionName)
        : true;
    const blockingBans = activeSuspensions.filter((b) => isSuspensionBlocking(b));
    const otherCompBans = activeSuspensions.filter((b) => !isSuspensionBlocking(b));

    if (blockingBans.length > 0) {
      clubLines.push(
        `ACTIVE SUSPENSIONS (${nextCompetitionName || 'Next Match'}) — DO NOT SELECT AS STARTER: ${blockingBans
          .slice(0, 8)
          .map(
            (b) =>
              `${b.playerName || `UID ${b.playerUid}`} (${b.matchesRemaining}m ${b.competitionName} [${b.scope}] · ${b.reason})`,
          )
          .join(' | ')}`,
      );
    }
    if (otherCompBans.length > 0) {
      clubLines.push(
        `OTHER-COMPETITION BANS ONLY (AVAILABLE FOR NEXT MATCH ${nextCompetitionName || ''}): ${otherCompBans
          .slice(0, 8)
          .map(
            (b) =>
              `${b.playerName || `UID ${b.playerUid}`} (${b.matchesRemaining}m in ${b.competitionName} [${b.scope}] ONLY — ELIGIBLE for ${nextCompetitionName})`,
          )
          .join(' | ')}`,
      );
    }
  }

  let cachedMedicalFitnessReport:
    ReturnType<typeof BuildSquadMedicalFitnessReportFn> | null | undefined;
  const getMedicalFitnessReport = () => {
    if (!deps.buildSquadMedicalFitnessReport) return null;
    if (cachedMedicalFitnessReport === undefined) {
      cachedMedicalFitnessReport = deps.buildSquadMedicalFitnessReport({
        players: [...activeSquad, ...loanedOut],
        activeInjuries: decoded?.activeInjuries ?? null,
        activeSuspensions: decoded?.activeSuspensions ?? null,
        upcomingFixtures: decoded?.upcomingFixtures ?? null,
        scope: 'full_pool',
      });
    }
    return cachedMedicalFitnessReport;
  };
  const hasActiveInjuries =
    (decoded?.activeInjuries?.length ?? 0) > 0 || activeSquad.some((p) => p.status === 'Injured');

  const p0MedicalReport = hasActiveInjuries ? getMedicalFitnessReport() : null;
  if (
    p0MedicalReport &&
    p0MedicalReport.activeInjuries.length > 0 &&
    deps.formatMedicalInjurySummary
  ) {
    const fmtInjury = deps.formatMedicalInjurySummary;
    clubLines.push(
      `Active Injuries (${p0MedicalReport.activeInjuries.length}): ${p0MedicalReport.activeInjuries
        .slice(0, 6)
        .map((item) => fmtInjury(item, false))
        .join(' | ')}`,
    );
  } else if (decoded?.activeInjuries && decoded.activeInjuries.length > 0) {
    clubLines.push(
      `Active Injuries (${decoded.activeInjuries.length}): ${decoded.activeInjuries
        .slice(0, 6)
        .map((i) => `${i.playerName || 'Player'} (${i.typeName})`)
        .join(' | ')}`,
    );
  } else {
    const injuredInSquad = activeSquad.filter((p) => p.status === 'Injured');
    clubLines.push(
      `Active Injuries: ${
        injuredInSquad.length > 0
          ? injuredInSquad
              .slice(0, 6)
              .map((p) => p.name)
              .join(', ')
          : '0'
      }`,
    );
  }

  // Keep a compact P0 variant that ALWAYS retains Club/Date/Standing/Next/Finances + Competition-Scoped Suspensions + Active Injuries
  const clubCompactLines = clubLines.filter(
    (line) =>
      !line.startsWith('Upcoming: ') &&
      !line.startsWith('Table (') &&
      !line.startsWith('Division Benchmarks ('),
  );
  blocks.push({
    id: 'club_snapshot',
    tier: 'P0',
    fullText: clubLines.join('\n'),
    compactText: clubCompactLines.join('\n'),
  });

  // 2b. Governance, Manager Contract, Board/Supporter Confidence, Objectives & Playing-Time Promises
  // Live-evaluate against the latest FM27 Binary Dictionary so newly calibrated offset rules appear immediately
  const liveDict = deps.loadFm27BinaryDictionary?.(state.storage);
  const gov =
    state.liveGovernance ??
    (hydratedFmSave?.decodedPayload && deps.buildClubGovernanceState && liveDict
      ? deps.buildClubGovernanceState(
          hydratedFmSave.decodedPayload,
          players,
          liveDict,
          state.storage,
        )
      : hydratedFmSave?.governance);
  if (gov) {
    const govLines: string[] = [
      '=== CLUB GOVERNANCE, MANAGER CONTRACT, BOARD TARGETS & PROMISES ===',
    ];
    const mc = gov.managerContract;
    govLines.push(
      mc.available
        ? `Manager Contract: ${mc.managerName} | Wage: ${formatWeeklyWage(mc.wagePw, currencySymbol)} | Expires: ${formatContractExpiry(mc.expires)}${mc.contractExpiryMonths != null ? ` (${mc.contractExpiryMonths}m left)` : ''}${mc.jobSecurity ? ` | Job Security: ${mc.jobSecurity}` : ''}`
        : `Manager Contract: ${mc.managerName} (contract details not exposed in this save)`,
    );
    govLines.push(
      `Board Rating: ${gov.boardConfidence.available ? `${gov.boardConfidence.grade || gov.boardConfidence.score || 'Available'}${gov.boardConfidence.summary ? ` (${gov.boardConfidence.summary})` : ''}` : 'Not exposed in this FM27 save'} | Supporter Rating: ${gov.supporterConfidence.available ? `${gov.supporterConfidence.grade || gov.supporterConfidence.score || 'Available'}${gov.supporterConfidence.summary ? ` (${gov.supporterConfidence.summary})` : ''}` : 'Not exposed in this FM27 save'}`,
    );
    if (gov.boardObjectives.length > 0) {
      govLines.push(
        `Board Objectives: ${gov.boardObjectives
          .slice(0, 6)
          .map(
            (o) =>
              `${o.title}${o.target ? `: ${o.target}` : ''}${o.importance ? ` [${o.importance}]` : ''}${o.status ? ` (${o.status})` : ''}`,
          )
          .join(' | ')}`,
      );
    }
    if (gov.clubPromises.length > 0) {
      govLines.push(
        `Active Club/Manager Promises: ${gov.clubPromises
          .slice(0, 6)
          .map((pr) => {
            const roleDetail =
              pr.role && pr.position
                ? ` (${pr.role} at ${pr.position})`
                : pr.role
                  ? ` (${pr.role})`
                  : pr.position
                    ? ` (${pr.position})`
                    : '';
            return `${pr.subject}${pr.targetName ? ` -> ${pr.targetName}` : ''}${roleDetail}${pr.dueDate ? ` by ${formatDisplayDate(pr.dueDate)}` : ''}${pr.status ? ` [${pr.status}]` : ''}`;
          })
          .join(' | ')}`,
      );
    }
    const boardRequestsLine = deps.formatBoardRequestsSummary?.(gov.boardRequests) ?? null;
    if (boardRequestsLine) {
      govLines.push(`Board Requests: ${boardRequestsLine}`);
    }
    const captaincyLine = deps.formatCaptaincySummary?.(gov.captaincy) ?? null;
    if (captaincyLine) {
      govLines.push(`Captaincy: ${captaincyLine}`);
    }
    if (players.length > 0 && deps.buildCaptaincyAudit && deps.formatCaptaincyAuditForAnalyst) {
      const captaincyAuditText = deps.formatCaptaincyAuditForAnalyst(
        deps.buildCaptaincyAudit(players, hydratedFmSave?.saveDateLabel || saveDate),
      );
      if (captaincyAuditText) {
        govLines.push(captaincyAuditText);
      }
    }
    const pendingRenewalsLine =
      deps.formatPendingContractRenewalsSummary?.(gov.pendingContractRenewals, currencySymbol) ??
      null;
    if (pendingRenewalsLine) {
      govLines.push(`Pending Contract Renewals: ${pendingRenewalsLine}`);
    }
    const agentDiscussionsLine =
      deps.formatAgentContractDiscussionsSummary?.(gov.agentContractDiscussions, currencySymbol) ??
      null;
    if (agentDiscussionsLine) {
      govLines.push(`Agent Contract Discussions: ${agentDiscussionsLine}`);
    }
    if (gov.seasonStatsAvailable === false) {
      govLines.push(
        `Squad Playing-Time Promise Audit: Season minutes were skipped by Fast Sync (${gov.playerPromiseAudits.length} tracked promises unverified — run Full Sync to evaluate playing-time compliance).`,
      );
    } else {
      const atRiskPromises = gov.playerPromiseAudits.filter(
        (a) => a.status === 'breached' || a.status === 'at_risk',
      );
      const onTrackPromises = gov.playerPromiseAudits.filter((a) => a.status === 'on_track');
      if (atRiskPromises.length > 0 || onTrackPromises.length > 0) {
        govLines.push(
          `Squad Playing-Time Promise Audit (${atRiskPromises.length} At Risk/Breached, ${onTrackPromises.length} On Track): ${[
            ...atRiskPromises.slice(0, 6),
            ...onTrackPromises.slice(0, 2),
          ]
            .map(
              (a) =>
                `${a.playerName}[${a.status}]: Promised "${a.promisedPlayingTime}" vs ${a.actualMinutesSharePct}% mins (${a.minutesPlayed}m)`,
            )
            .join(' | ')}`,
        );
      }
    }
    const govCompactLines = govLines.filter((line) => !line.startsWith('Board Rating: '));
    blocks.push({
      id: 'governance_promises',
      tier: 'P0',
      fullText: govLines.join('\n'),
      compactText: govCompactLines.join('\n'),
    });
  }

  // 2c. Last Match / Active FM27 Save Tactic Blueprint (Full IP/OOP Roles + Instructions + Engine Audit)
  const roleOverrides = deps.loadTacticRoleOverrides?.(state.storage) ?? {
    bySlot: {},
    byFingerprint: {},
  };
  const savedTactics = decoded?.tactics;
  const activeTacticIndex = deps.resolveActiveSavedTacticIndex
    ? deps.resolveActiveSavedTacticIndex(savedTactics, state.selectedSavedTacticIndex ?? 0)
    : 0;
  const isNonZeroMultiTacticSlot = (savedTactics?.length ?? 0) > 1 && activeTacticIndex > 0;
  const lastTactic =
    state.liveLastMatchTactic ??
    (hydratedFmSave?.decodedPayload && deps.buildLastMatchTacticBlueprint && liveDict
      ? (deps.buildLastMatchTacticBlueprint(
          hydratedFmSave.decodedPayload,
          players,
          activeTacticIndex,
          roleOverrides,
          liveDict,
          state.storage,
        ) ?? (isNonZeroMultiTacticSlot ? null : hydratedFmSave?.lastMatchTactic))
      : isNonZeroMultiTacticSlot
        ? null
        : hydratedFmSave?.lastMatchTactic);
  const activePatchLabel = deps.resolveFm27PatchLabel
    ? deps.resolveFm27PatchLabel(resolvedCompatibility?.build)
    : 'FM27';
  const activeFmsaveVersion = deps.resolveFmsaveVersion
    ? deps.resolveFmsaveVersion(
        resolvedCompatibility?.fmsaveVersion ?? decoded?.meta?.fmsaveVersion,
      )
    : null;
  const savedTacticCount = savedTactics?.length ?? 0;
  const slotIndicator =
    savedTacticCount > 0 ? ` [Slot ${activeTacticIndex + 1}/${savedTacticCount}]` : '';
  if (lastTactic) {
    const tacLines: string[] = [
      `=== LAST GAME / ACTIVE SAVE TACTIC BLUEPRINT (${lastTactic.tacticName})${slotIndicator} ===`,
      `Formations: IP ${lastTactic.inPossessionFormation} / OOP ${lastTactic.outOfPossessionFormation} | Mentality: ${lastTactic.mentality} | Style: ${lastTactic.styleName} | ${activePatchLabel} Effectiveness: ${lastTactic.tacticalEffectivenessScore}/100`,
    ];
    if (lastTactic.opponent) {
      tacLines.push(
        `Last Match: ${lastTactic.matchDate || ''} vs ${lastTactic.opponent}${lastTactic.score ? ` (${lastTactic.result || ''} ${lastTactic.score})` : ''}`.trim(),
      );
    }
    const ti = lastTactic.teamInstructions;
    const ipTiList = filterMeaningfulInstructions(ti.inPossession);
    const trTiList = filterMeaningfulInstructions(ti.inTransition);
    const oopTiList = filterMeaningfulInstructions(ti.outOfPossession);
    const appendIfMissing = (list: string[], val?: string | null) => {
      if (!val) return;
      const lower = val.toLowerCase();
      if (!list.some((item) => item.toLowerCase().includes(lower))) {
        list.push(val);
      }
    };
    appendIfMissing(ipTiList, ti.passingDirectness);
    appendIfMissing(ipTiList, ti.tempo);
    appendIfMissing(ipTiList, ti.width);
    appendIfMissing(oopTiList, ti.defensiveLine);
    appendIfMissing(oopTiList, ti.lineOfEngagement);
    appendIfMissing(oopTiList, ti.pressingIntensity);
    const ipTi = ipTiList.join(', ');
    const trTi = trTiList.join(', ');
    const oopTi = oopTiList.join(', ');
    if (ipTi || trTi || oopTi) {
      tacLines.push(
        `Team Instructions -> IP[${ipTi || 'Default'}] | Trans[${trTi || 'Default'}] | OOP[${oopTi || 'Default'}]`,
      );
    }
    if (lastTactic.starters.length > 0) {
      const tacKey = deps.buildTacticOverrideKey
        ? deps.buildTacticOverrideKey(
            lastTactic.tacticName || 'Club Tactic',
            savedTactics?.[activeTacticIndex]?.index ?? activeTacticIndex,
          )
        : '';
      const isResolvedSource = (src?: string | null): boolean =>
        src === 'confirmed' ||
        src === 'dictionary_decoded' ||
        src === 'save_decoded' ||
        src === 'fingerprint_matched';
      const starterBits = lastTactic.starters.slice(0, 11).map((s, idx) => {
        const slotIdx = s.slotIndex ?? idx;
        const slotOv = tacKey ? roleOverrides.bySlot?.[`${tacKey}::${slotIdx}`] : undefined;
        const ipBucket = deps.getSlotPositionBucket?.(s.position) ?? '';
        const oopBucket =
          deps.getSlotPositionBucket?.(s.outOfPossessionPosition || s.position) ?? '';
        const ipFp =
          s.ipBinaryFingerprint && roleOverrides.byFingerprint
            ? roleOverrides.byFingerprint[`${ipBucket}::ip::${s.ipBinaryFingerprint}`]
            : undefined;
        const oopFp =
          s.oopBinaryFingerprint && roleOverrides.byFingerprint
            ? roleOverrides.byFingerprint[`${oopBucket}::oop::${s.oopBinaryFingerprint}`]
            : undefined;
        const effIp = slotOv?.ipRole || s.inPossessionRole || ipFp || s.ipRole || 'Std';
        const effOop = slotOv?.oopRole || s.outOfPossessionRole || oopFp || s.oopRole || 'Std';
        const ipResolved = Boolean(slotOv?.ipRole || ipFp) || isResolvedSource(s.ipRoleSource);
        const oopResolved = Boolean(slotOv?.oopRole || oopFp) || isResolvedSource(s.oopRoleSource);
        const ipTag = ipResolved ? '' : '~';
        const oopTag = oopResolved ? '' : '~';

        const piList = [
          ...filterMeaningfulInstructions(s.inPossessionInstructions).slice(0, 3),
          ...filterMeaningfulInstructions(s.outOfPossessionInstructions).slice(0, 3),
        ];
        const piStr = piList.length > 0 ? ` PI[${piList.join(',')}]` : '';
        const shiftStr =
          s.outOfPossessionPosition && s.outOfPossessionPosition !== s.position
            ? `${s.position}->${s.outOfPossessionPosition}`
            : s.position;
        const rtStr = s.lastMatchRating != null ? ` ${s.lastMatchRating.toFixed(1)}rt` : '';
        return `${shiftStr}:${s.playerName || 'Vacant'}(IP:${ipTag}${effIp}/OOP:${oopTag}${effOop}${rtStr}${piStr})`;
      });
      tacLines.push(
        `Starters Used (auto-decoded from .fm save; ~ = inferred): ${starterBits.join(' | ')}`,
      );
    }
    if (lastTactic.substitutes.length > 0) {
      tacLines.push(
        `Matchday Subs: ${lastTactic.substitutes
          .slice(0, 7)
          .map(
            (sub) =>
              `${sub.playerName}(${sub.position || 'Sub'}${sub.lastMatchRating != null ? `,${sub.lastMatchRating.toFixed(1)}rt` : ''})`,
          )
          .join(' | ')}`,
      );
    }
    const auditPrefix = `${activePatchLabel} Audit: `;
    if (lastTactic.tacticalEffectivenessNotes.length > 0) {
      tacLines.push(
        `${auditPrefix}${lastTactic.tacticalEffectivenessNotes.slice(0, 3).join(' | ')}`,
      );
    }
    const tacCompactLines = tacLines.filter(
      (line) => !line.startsWith('Matchday Subs: ') && !line.startsWith(auditPrefix),
    );
    blocks.push({
      id: 'last_tactic',
      tier: 'P0',
      fullText: tacLines.join('\n'),
      compactText: tacCompactLines.join('\n'),
    });
  }

  // 3. Exact War Room Starting XI (Unified with InteractivePitchBuilder / TacticalWarRoom)
  const emptySolved = {
    shape: activeShape,
    startingXI: [],
    rotatedBTeam: [],
    bench: [],
    averageFitPct: 0,
    weakestSlot: null,
  } as unknown as BestXiResult;
  const { warRoomSolved, fullFitSolved } = deps.solveBestXiWarRoomAndFullFit
    ? deps.solveBestXiWarRoomAndFullFit(solverPool, {
        shape: activeShape,
        customSlots,
        activeSuspensions,
        nextCompetitionName,
      })
    : { warRoomSolved: emptySolved, fullFitSolved: emptySolved };

  // Apply manual Pitch Builder playerId swaps on top of warRoomSolved using the canonical override solver
  const effectiveWarRoomSolved = deps.applyCustomSlotOverrides
    ? deps.applyCustomSlotOverrides(warRoomSolved, activeSquad, {
        customSlots,
        excludeInjured: true,
        excludeSuspended: true,
        excludeTrialists: true,
        activeSuspensions,
        nextCompetitionName,
      })
    : warRoomSolved;
  const effectiveWarRoomXi = effectiveWarRoomSolved.startingXI;

  const activeCustomPreset =
    state.customTacticPresets && state.customTacticPresets.length > 0
      ? (state.customTacticPresets.find((preset) => preset.id === state.activeTacticPresetId) ??
        state.customTacticPresets[0])
      : null;
  const activePresetSummaryLine = (() => {
    if (!activeCustomPreset) return '';
    const presetMentality = activeCustomPreset.mentality || 'Balanced';
    const presetTi = activeCustomPreset.teamInstructions;
    const ipList = filterMeaningfulInstructions(presetTi?.inPossession);
    const trList = filterMeaningfulInstructions(presetTi?.inTransition);
    const oopList = filterMeaningfulInstructions(presetTi?.outOfPossession);
    const hasCustomInstructions =
      ipList.length > 0 ||
      trList.length > 0 ||
      oopList.length > 0 ||
      Boolean(activeCustomPreset.mentality);
    if (!hasCustomInstructions && !state.applyToAnalystOnly) return '';
    const sandboxSuffix = state.applyToAnalystOnly ? ' · Sandbox Draft' : '';
    return `Active Pitch XI Preset (${activeCustomPreset.name}${sandboxSuffix}): Mentality ${presetMentality} | IP[${ipList.join(', ') || 'Default'}] | Trans[${trList.join(', ') || 'Default'}] | OOP[${oopList.join(', ') || 'Default'}]`;
  })();

  if (state.activeLineupOverride && state.activeLineupOverride.slots.length > 0) {
    const ov = state.activeLineupOverride;
    const ovCompact = ov.slots
      .map(
        (s) =>
          `${s.slotId}:${s.playerName}(${s.ipRole}/${s.oopRole},${formatAnalystConditionToken(s.condition)})`,
      )
      .join(' | ');
    const ovLines = [
      `=== ACTIVE PITCH BUILDER LINEUP OVERRIDE (${ov.shape}${ov.applyToAnalystOnly ? ' · Analyst-Only' : ''}) ===`,
      ...(activePresetSummaryLine ? [activePresetSummaryLine] : []),
      ovCompact,
    ];
    blocks.push({
      id: 'war_room_xi',
      tier: 'P0',
      fullText: ovLines.join('\n'),
    });
  } else if (effectiveWarRoomXi.length > 0) {
    const cbNames = effectiveWarRoomXi
      .filter((s) => s.positionGroup === 'Centre-Back' && s.player)
      .map((s) => s.player!.name)
      .join(' + ');
    const xiCompact = effectiveWarRoomXi
      .filter((s) => s.player)
      .map(
        (s) =>
          `${s.label}:${s.player!.name}(${s.combinedFitPct}%,${formatAnalystConditionToken(s.player!.condition)})`,
      )
      .join(' | ');
    const header =
      activeShape === '4-3-3 DM Wide'
        ? '=== WAR ROOM COMPUTED DUAL-PHASE 4-3-3 STARTING XI ==='
        : `=== WAR ROOM COMPUTED ${activeShape} STARTING XI ===`;
    const xiLines = [
      header,
      `AvgFit:${effectiveWarRoomSolved.averageFitPct}% | CB Lock: ${cbNames || MISSING_VALUE}`,
      ...(activePresetSummaryLine ? [activePresetSummaryLine] : []),
      xiCompact,
    ];
    blocks.push({
      id: 'war_room_xi',
      tier: 'P0',
      fullText: xiLines.join('\n'),
    });
  }

  // 4. 100%-Fit Full-Strength Best XI & Rotated B-Team
  if (fullFitSolved.startingXI.some((s) => s.player)) {
    const fullXiLine = fullFitSolved.startingXI
      .filter((s) => s.player)
      .map(
        (s) =>
          `${s.label}:${s.player!.name}(${formatStarRating(s.player!.ability)},${s.combinedFitPct}%)`,
      )
      .join(' | ');
    const bTeamLine = fullFitSolved.rotatedBTeam
      .filter((s) => s.player)
      .map((s) => `${s.label}:${s.player!.name}(${s.combinedFitPct}%)`)
      .join(' | ');
    blocks.push({
      id: 'full_fit_xi',
      tier: 'P1',
      fullText: `=== 100%-FIT FULL-STRENGTH BEST XI (${activeShape}) ===\nXI: ${fullXiLine}${
        bTeamLine ? `\nB-Team: ${bTeamLine}` : ''
      }`,
      compactText: `=== 100%-FIT FULL-STRENGTH BEST XI (${activeShape}) ===\nXI: ${fullXiLine}`,
    });
  }

  // 5. Transfers, Loans & Squad Advice Positional Depth Chart (calibrated to exact Club & League Level)
  const transferAudit: SquadTransferAudit = deps.buildSquadTransferAudit
    ? deps.buildSquadTransferAudit(
        players,
        saveDate,
        {
          balanceNum: hydratedFmSave?.canonicalBalanceNum ?? decoded?.finances?.balance ?? null,
          wagePayrollWeekly: decoded?.finances?.wagePayrollWeekly ?? null,
          wageBudgetWeekly: decoded?.finances?.wageBudgetWeekly ?? null,
          transferBudgetRemaining: reconciledTransferBudgetRemaining,
          balanceLabel: hydratedFmSave?.balanceLabel || balance || undefined,
          wageSpendLabel: hydratedFmSave?.wageComplianceLabel || wageSpend || undefined,
          currencySymbol,
          monthlyBurnRate: hydratedFmSave?.financialRunway?.monthlyBurnRate ?? null,
        },
        hydratedFmSave?.divisionBenchmarks ?? null,
        deps.buildTransferAuditLeagueContext?.(hydratedFmSave),
      )
    : ({
        playerAdvice: [],
        positionalNeeds: [],
        countsByVerdict: {},
        expiringWithin12mCount: 0,
        tierBenchmarks: { firstTeamStarterFloor: 0, divisionDeficits: [] },
        leagueLevelCalibration: {
          clubTierLabel: 'Unknown',
          standingContextLabel: '',
          starterAttrBaseline: 0,
          standoutAttrBaseline: 0,
          divisionMedianWeeklyWage: null,
        },
        loanAdvice: {
          incomingLoanPriorities: [],
          developmentLoansOut: [],
          wageReliefLoanFallbacks: [],
          strategyNotes: [],
        },
      } as unknown as SquadTransferAudit);

  const cal = transferAudit.leagueLevelCalibration;
  const loanPlan = transferAudit.loanAdvice;
  const inLoanCodes =
    loanPlan.incomingLoanPriorities.map((i) => i.bucketCode).join(',') || 'Opportunistic(0% wage)';
  const outDevNames =
    loanPlan.developmentLoansOut
      .slice(0, 4)
      .map((d) => `${d.player.name}(${d.primaryBucketCode})`)
      .join(', ') || 'None';
  const reliefNames =
    loanPlan.wageReliefLoanFallbacks
      .slice(0, 3)
      .map(
        (w) =>
          `${w.player.name}(${w.player.position},${formatPlayerClubWeeklyWage(w.player, currencySymbol)})`,
      )
      .join(', ') || 'None';
  const hasDecodedCaptaincy = Boolean(
    hydratedFmSave?.governance?.captaincy &&
    (hydratedFmSave.governance.captaincy.captainUid != null ||
      hydratedFmSave.governance.captaincy.viceCaptainUid != null),
  );
  const hasDecodedAgreedDeals = Array.isArray(agreedDeals) && agreedDeals.length > 0;
  const scopeLine = hasDecodedAgreedDeals
    ? hasDecodedCaptaincy
      ? `Scope (fmsave ${activeFmsaveVersion}): ${agreedDeals.length} unconfirmed future contract record(s) decoded from contract.chain (FM27 saves can include unaccepted offers — verify against manager notes) and captaincy armbands decoded from save.`
      : `Scope (fmsave ${activeFmsaveVersion}): ${agreedDeals.length} unconfirmed future contract record(s) decoded from contract.chain (FM27 saves can include unaccepted offers — verify against manager notes); captaincy armbands not decoded — trust manager notes.`
    : hasDecodedCaptaincy
      ? `Scope (fmsave ${activeFmsaveVersion}): no future contract records found in contract.chain (unconfirmed records may omit or include unaccepted offers — trust manager notes); captaincy armbands decoded from save.`
      : `Scope (fmsave ${activeFmsaveVersion}): no future contract records found in contract.chain (unconfirmed records may omit or include unaccepted offers) & captaincy armbands are not decoded in this save — trust manager notes.`;
  const calibrationLines: string[] = [
    `=== CLUB & LEAGUE LEVEL CALIBRATION + LOAN STRATEGY ===`,
    `Level: ${cal.clubTierLabel} | ${cal.standingContextLabel} | Starter Floor: ${transferAudit.tierBenchmarks.firstTeamStarterFloor.toFixed(1)}★ (Attrs >=${cal.starterAttrBaseline}/20, Standout >=${cal.standoutAttrBaseline}/20${cal.divisionMedianWeeklyWage ? `, DivMed ${formatExactWeeklyWage(cal.divisionMedianWeeklyWage, currencySymbol)}` : ''})`,
    `Loans: In[${inLoanCodes}] · OutDev[${outDevNames} — Regular Starter + Recall] · WageRelief50-100%[${reliefNames}]`,
    scopeLine,
  ];
  const dealSummary = formatAgreedDealsSummary(agreedDeals, currencySymbol);
  if (dealSummary) {
    calibrationLines.push(
      `Future Incoming Contract Records (unconfirmed — contract.chain can include unaccepted offers): ${dealSummary}`,
    );
  }
  const rivalClubs = hydratedFmSave?.divisionBenchmarks?.clubSummaries ?? [];
  if (rivalClubs.length > 0) {
    const topRivals = [...rivalClubs]
      .sort((a, b) => (b.weeklyWageBill ?? 0) - (a.weeklyWageBill ?? 0))
      .slice(0, 4)
      .map((c) => {
        const repPart = c.reputation ? `Rep ${c.reputation}` : '';
        const wagePart =
          typeof c.weeklyWageBill === 'number' && c.weeklyWageBill > 0
            ? formatWeeklyWage(c.weeklyWageBill, currencySymbol)
            : '';
        const agePart = typeof c.avgAge === 'number' ? `Age ${c.avgAge.toFixed(1)}` : '';
        return `${c.clubName}(${[repPart, wagePart, agePart].filter(Boolean).join(', ')})`;
      })
      .join(' | ');
    if (topRivals) {
      calibrationLines.push(`Division Rival Financial Leaders: ${topRivals}`);
    }
  }
  if (transferAudit.tierBenchmarks.divisionDeficits.length > 0) {
    calibrationLines.push(
      `Div Gaps: ${transferAudit.tierBenchmarks.divisionDeficits.slice(0, 3).join(' | ')}`,
    );
  }
  if (deps.buildLoanWatchSummary && deps.formatLoanWatchForAnalyst) {
    const loanWatchSummary = deps.buildLoanWatchSummary({
      players,
      loansOut: resolveAnalystLoansOut(hydratedFmSave, decoded),
      saveDate,
      clubMatchesPlayed: summary.played || null,
      fastSync: Boolean(hydratedFmSave?.fastSync ?? decoded?.fastSync ?? decoded?.meta?.fastSync),
      currencySymbol,
    });
    calibrationLines.push(deps.formatLoanWatchForAnalyst(loanWatchSummary));
  }
  blocks.push({
    id: 'league_level_and_loans',
    tier: 'P0',
    fullText: calibrationLines.join('\n'),
    compactText: calibrationLines.slice(0, 3).join('\n'),
  });

  if (transferAudit.positionalNeeds.length > 0) {
    const depthLines = transferAudit.positionalNeeds
      .filter(
        (n) =>
          n.players.length > 0 || n.status === 'Need Signing' || n.status === 'Promote Internal',
      )
      .map((n) => {
        const ranked = n.seniorPrimaryPlayers
          .slice(0, 3)
          .map(
            (p, idx) =>
              `#${idx + 1} ${p.name}(${formatStarRating(p.ability)},${formatAge(p.age)}y)`,
          )
          .join(', ');
        const readyU21Note =
          n.firstTeamReadyYouthPlayers.length > 0
            ? `, +${n.firstTeamReadyYouthPlayers.length} ready U21 (${n.firstTeamReadyYouthPlayers
                .slice(0, 2)
                .map((p) => `${p.name} ${formatStarRating(p.ability)}/${formatAge(p.age)}y`)
                .join(', ')})`
            : '';
        const academyNote =
          n.academyProspectPlayers.length > 0
            ? `, +${n.academyProspectPlayers.length} academy`
            : '';
        const coverNote =
          n.secondaryCoverPlayers.length > 0 ? `, +${n.secondaryCoverPlayers.length} cover` : '';
        const statusLabel =
          n.status === 'Need Signing'
            ? 'Need Signing'
            : n.status === 'Promote Internal'
              ? 'Promote U21'
              : n.hasSuccessionGap
                ? 'Succession'
                : n.status === 'Overstocked'
                  ? 'Overstocked'
                  : 'OK';
        return `${n.code} (${statusLabel}: ${n.currentCount} senior, ${n.effectiveReadyCount} ready vs ${n.idealMin}–${n.idealMax}${coverNote}${readyU21Note}${academyNote}): ${ranked || 'None'}`;
      });
    const compactDepthLines = transferAudit.positionalNeeds
      .filter(
        (n) =>
          n.status === 'Need Signing' ||
          n.status === 'Promote Internal' ||
          n.hasSuccessionGap ||
          n.status === 'Overstocked',
      )
      .map(
        (n) => `${n.code} (${n.status}: ${n.currentCount} senior, ${n.effectiveReadyCount} ready)`,
      );
    const depthHeader = `=== TRANSFERS & SQUAD ADVICE POSITIONAL DEPTH CHART (First-Team Floor: ${transferAudit.tierBenchmarks.firstTeamRotationFloor.toFixed(1)}★ Ready / ${transferAudit.tierBenchmarks.firstTeamStarterFloor.toFixed(1)}★ Starter) ===`;
    blocks.push({
      id: 'transfers_depth',
      tier: 'P1',
      fullText: `${depthHeader}\n${depthLines.join(' | ')}`,
      compactText:
        compactDepthLines.length > 0
          ? `${depthHeader}\n${compactDepthLines.join(' | ')}`
          : undefined,
    });
  }

  // 5b. Authoritative Transfers & Squad Advice Action Plan (exact match with Transfers -> Squad Advice tab)
  const adviceById = new Map(transferAudit.playerAdvice.map((a) => [a.player.id, a]));

  const positionByName = new Map<string, string>(
    players.map((p) => [p.name.toLowerCase(), p.position]),
  );
  const formatYouthSuccessorPart = (tags: string[]): string => {
    const youthTag = tags.find((t) => t.startsWith('Youth Ready: '));
    if (!youthTag) return '';
    const succName = youthTag.replace('Youth Ready: ', '').trim();
    const succPos = positionByName.get(succName.toLowerCase());
    return succPos ? `, promote ${succName} [${succPos}]` : `, promote ${succName}`;
  };

  const actionPlanLines: string[] = [];
  const surplusPlayers = players.filter((p) => isSurplusPlayer(p));
  if (surplusPlayers.length > 0) {
    actionPlanLines.push(
      `IN-GAME SURPLUS TO REQUIREMENTS (Active Sale Targets — Listed in FM27, DO NOT PICK ON BENCH/XI IF COVER EXISTS): ${surplusPlayers
        .map(
          (p) =>
            `${p.name}(${p.position},${formatPlayerClubWeeklyWage(p, currencySymbol)},${fmtStat(p.minutes, 'm')},${fmtStat(p.goals, 'G')}/${fmtStat(p.xG, 'xG', 2)},${fmtStat(p.assists, 'A')})`,
        )
        .join(' | ')}`,
    );
  }

  const sellList = transferAudit.playerAdvice.filter((a) => a.verdict === 'Sell / Transfer List');
  const appRecommendedOnlySales = sellList.filter((a) => !isSurplusPlayer(a.player));
  if (appRecommendedOnlySales.length > 0) {
    actionPlanLines.push(
      `APP ADVICE — Recommended to Sell (NOT Listed In-Game Yet): ${appRecommendedOnlySales
        .map((a) => {
          const succPart = formatYouthSuccessorPart(a.tags);
          return `${a.player.name}(${a.player.position},${formatPlayerClubWeeklyWage(a.player, currencySymbol)},InGame:${a.player.status}${succPart})`;
        })
        .join(' | ')}`,
    );
  }
  const inGameListedWithYouth = sellList.filter((a) => isSurplusPlayer(a.player));
  if (inGameListedWithYouth.length > 0) {
    actionPlanLines.push(
      `Sell / Transfer List (Already Surplus In-Game): ${inGameListedWithYouth
        .map((a) => {
          const succPart = formatYouthSuccessorPart(a.tags);
          return `${a.player.name}(${a.player.position},${formatPlayerClubWeeklyWage(a.player, currencySymbol)},IN-GAME SURPLUS${succPart})`;
        })
        .join(' | ')}`,
    );
  }

  const replaceList = transferAudit.playerAdvice.filter(
    (a) => a.verdict === 'Replace Before Selling',
  );
  if (replaceList.length > 0) {
    actionPlanLines.push(
      `Replace Before Selling: ${replaceList
        .map(
          (a) =>
            `${a.player.name}(${a.player.position},${formatPlayerClubWeeklyWage(a.player, currencySymbol)})`,
        )
        .join(' | ')}`,
    );
  }

  const promoteYouthList = transferAudit.playerAdvice.filter((a) =>
    a.tags.some((t) => t.startsWith('Promote to Backup')),
  );
  if (promoteYouthList.length > 0) {
    actionPlanLines.push(
      `Promote to Backup (DO NOT LOAN OUT): ${promoteYouthList
        .map((a) => {
          const tag = a.tags.find((t) => t.startsWith('Promote to Backup'))!;
          return `${a.player.name}(${a.player.position},${formatStarRating(a.player.ability)}/${formatStarRating(a.player.potential)},${formatPlayerClubWeeklyWage(a.player, currencySymbol)},${tag})`;
        })
        .join(' | ')}`,
    );
  }

  const protectList = transferAudit.playerAdvice.filter((a) => a.verdict === 'Protect Youth Asset');
  if (protectList.length > 0) {
    actionPlanLines.push(
      `Protect Youth Asset: ${protectList
        .map(
          (a) =>
            `${a.player.name}(${a.player.position},exp ${formatContractExpiry(a.player.expires)})`,
        )
        .join(' | ')}`,
    );
  }

  const renewList = transferAudit.playerAdvice.filter((a) => a.verdict === 'Renew Now');
  if (renewList.length > 0) {
    actionPlanLines.push(
      `Renew Now: ${renewList
        .map(
          (a) =>
            `${a.player.name}(${a.player.position},${formatPlayerClubWeeklyWage(a.player, currencySymbol)},exp ${formatContractExpiry(a.player.expires)})`,
        )
        .join(' | ')}`,
    );
  }

  const letExpireList = transferAudit.playerAdvice.filter((a) => a.verdict === 'Let Expire');
  if (letExpireList.length > 0) {
    actionPlanLines.push(
      `Let Expire: ${letExpireList
        .map(
          (a) =>
            `${a.player.name}(${a.player.position},${formatPlayerClubWeeklyWage(a.player, currencySymbol)},exp ${formatContractExpiry(a.player.expires)})`,
        )
        .join(' | ')}`,
    );
  }

  const loanList = transferAudit.playerAdvice.filter((a) => a.verdict === 'Loan Out');
  if (loanList.length > 0) {
    actionPlanLines.push(
      `Loan Out (Dev Loans — Lock Regular Starter + Recall Clause): ${loanList
        .map(
          (a) =>
            `${a.player.name}(${formatAge(a.player.age)}y,${formatStarRating(a.player.ability)}/${formatStarRating(a.player.potential)},${a.primaryBucketCode})`,
        )
        .join(' | ')}`,
    );
  }

  if (actionPlanLines.length > 0) {
    const essentialActionLines = actionPlanLines.filter(
      (line) =>
        line.startsWith('IN-GAME SURPLUS') ||
        line.startsWith('Promote to Backup') ||
        line.startsWith('Sell / Transfer List') ||
        line.startsWith('APP ADVICE — Recommended to Sell') ||
        line.startsWith('Renew Now:') ||
        line.startsWith('Loan Out'),
    );
    const header = '=== TRANSFERS & SQUAD ADVICE ACTION PLAN (MUST MATCH TRANSFERS TAB) ===';
    blocks.push({
      id: 'transfers_action_plan',
      tier: 'P1',
      fullText: `${header}\n${actionPlanLines.join('\n')}`,
      compactText:
        essentialActionLines.length > 0
          ? `${header}\n${essentialActionLines.join('\n')}`
          : undefined,
    });
  }

  // 6. Corners & Set-Piece Specialist Rankings (exact match with Set Pieces tab)
  if (setPiecePlan.aerialThreats.length > 0) {
    const aerialStr = setPiecePlan.aerialThreats
      .slice(0, 2)
      .map((a) => `${a.name}(JR${a.jumpingReach ?? MISSING_VALUE})`)
      .join(', ');
    const ltStr = setPiecePlan.leftFootTakers
      .slice(0, 2)
      .map((t) => `${t.name}(Cor${t.corners ?? MISSING_VALUE})`)
      .join(', ');
    const rtStr = setPiecePlan.rightFootTakers
      .slice(0, 2)
      .map((t) => `${t.name}(Cor${t.corners ?? MISSING_VALUE})`)
      .join(', ');
    const decodedSetPiecesLine = deps.formatDecodedSetPiecesSummary
      ? deps.formatDecodedSetPiecesSummary(hydratedFmSave?.decodedPayload?.setPieces)
      : null;
    blocks.push({
      id: 'set_pieces',
      tier: 'P1',
      fullText: `=== CORNERS & SET-PIECE SPECIALIST RANKINGS ===\nAerial: ${aerialStr} | L-Foot: ${ltStr} | R-Foot: ${rtStr}${
        decodedSetPiecesLine ? `\nSaved In-Game Set Pieces: ${decodedSetPiecesLine}` : ''
      }`,
    });
  }

  // 6b. FM27 Squad Planner, Backroom Staff & Recruitment / Shortlist Targets
  const plannerSlots = hydratedFmSave?.squadPlanner || [];
  if (plannerSlots.length > 0) {
    const currentSeasonSlots = plannerSlots
      .filter((s) => (s.seasonOffset ?? 0) === 0 && s.playerNames.length > 0)
      .map((s) => ({ raw: s, meta: resolveSquadPlannerSlotMeta(s) }))
      .sort((a, b) => a.meta.sortOrder - b.meta.sortOrder);

    const displaySlots =
      currentSeasonSlots.length > 0
        ? currentSeasonSlots
        : plannerSlots
            .filter((s) => s.playerNames.length > 0)
            .map((s) => ({ raw: s, meta: resolveSquadPlannerSlotMeta(s) }))
            .sort((a, b) => a.meta.sortOrder - b.meta.sortOrder);

    const plannerStr = displaySlots
      .slice(0, 14)
      .map(({ raw, meta }) => `${meta.code}:${raw.playerNames.slice(0, 2).join('>')}`)
      .join(' | ');

    const nextSeasonSlots = plannerSlots.filter((s) => (s.seasonOffset ?? 0) === 1);
    const nextSeasonMap = new Map<number, number>(
      nextSeasonSlots.map((s) => [s.slot, s.playerNames.length]),
    );
    const thinNextYear =
      nextSeasonMap.size > 0
        ? currentSeasonSlots
            .filter(({ raw }) => {
              const nextCnt = nextSeasonMap.get(raw.slot) ?? 0;
              return nextCnt <= 1 && nextCnt < raw.playerNames.length;
            })
            .slice(0, 6)
            .map(({ raw, meta }) => `${meta.code}(${nextSeasonMap.get(raw.slot) ?? 0} left)`)
        : [];

    blocks.push({
      id: 'squad_planner',
      tier: 'P2',
      fullText: `=== FM27 SQUAD PLANNER DEPTH (CURRENT SEASON) ===\n${plannerStr}${
        thinNextYear.length > 0 ? `\nNext Season Thin Spots (+1yr): ${thinNextYear.join(', ')}` : ''
      }`,
      compactText:
        thinNextYear.length > 0
          ? `=== FM27 SQUAD PLANNER DEPTH (CURRENT SEASON) ===\nNext Season Thin Spots (+1yr): ${thinNextYear.join(', ')}`
          : undefined,
    });
  }

  const effectiveStaff =
    staff.length > 0
      ? staff
      : decoded?.staff?.length && deps.hydrateStaff
        ? deps.hydrateStaff(decoded)
        : [];
  if (
    effectiveStaff.length > 0 &&
    deps.isStaffContractExpiringSoon &&
    deps.formatStaffJobRatings &&
    deps.formatWeeklyStaffPayroll &&
    deps.computeWeeklyStaffPayroll &&
    deps.getStaffHeadlineDisplay &&
    deps.formatStars &&
    deps.classifyStaffDepartment &&
    deps.buildUnifiedStaffMatrix
  ) {
    const {
      isStaffContractExpiringSoon,
      formatStaffJobRatings,
      formatWeeklyStaffPayroll,
      computeWeeklyStaffPayroll,
      getStaffHeadlineDisplay,
      formatStars,
      classifyStaffDepartment,
      buildUnifiedStaffMatrix,
    } = deps;
    const expiringStaff = effectiveStaff
      .filter((st) => isStaffContractExpiringSoon(st.expires ?? undefined, saveDate))
      .slice(0, 5)
      .map((st) => `${st.name}(${st.role},exp ${formatContractExpiry(st.expires)})`);
    const secondaryJobs = effectiveStaff
      .filter((st) => Boolean(st.secondaryJob))
      .slice(0, 6)
      .map((st) => `${st.name}:${st.secondaryJob}`);
    const preferredJobs = effectiveStaff
      .filter((st) => Boolean(st.jobRatings))
      .slice(0, 6)
      .map((st) => `${st.name}(${formatStaffJobRatings(st.jobRatings)})`);
    const staffKnowledgeNotes = effectiveStaff
      .map((st) => {
        const knowledgeList = 'scoutingKnowledge' in st ? st.scoutingKnowledge : undefined;
        const summary = deps.formatStaffScoutingKnowledgeSummary?.(knowledgeList, 3) ?? null;
        return summary ? `${st.name} (${summary})` : null;
      })
      .filter((entry): entry is string => Boolean(entry))
      .slice(0, 4);
    const staffPayrollLabel = formatWeeklyStaffPayroll(
      computeWeeklyStaffPayroll(effectiveStaff),
      currencySymbol,
    );
    // Ratings come from the same staffRatings selectors the Staff tab renders, so the
    // Analyst cannot quote a different best coach/scout/physio than the UI.
    const ratedStaff = (effectiveStaff as StaffRecord[]).filter(
      (st) => st.attributes && typeof st.attributes.attacking === 'number',
    );
    const departmentRatings = ratedStaff.slice(0, 8).map((st) => {
      const headline = getStaffHeadlineDisplay(st);
      const rating =
        headline.stars === null
          ? headline.label
          : `${headline.label} ${formatStars(headline.stars)}`;
      return `${st.name}(${classifyStaffDepartment(st)} — ${rating})`;
    });
    const departmentLeads =
      ratedStaff.length > 0
        ? buildUnifiedStaffMatrix(ratedStaff).map((row) => {
            const overload =
              row.leadUnitCount >= 3 ? `, ${row.leadUnitCount} units overloaded` : '';
            return `${row.label}: ${row.leadStaffName} (${formatStars(row.stars)}${overload})`;
          })
        : [];
    // Staff payroll/ratings are UI-parity data, not an optional appendix: keep this P0 so
    // a dense squad cannot silently drop the Analyst's staff block. The compact form
    // retains payroll, unit leads, and the Preferred Job Affinity guardrail.
    const preferredJobAffinityCaption =
      deps.PREFERRED_JOB_AFFINITY_CAPTION ?? 'Preferred Job Affinity';
    const staffCompactText = `=== BACKROOM STAFF (${effectiveStaff.length}) ===\nWeekly Staff Payroll: ${staffPayrollLabel}${
      departmentLeads.length > 0 ? `\nDepartment Leads: ${departmentLeads.join(' | ')}` : ''
    }${
      preferredJobs.length > 0
        ? `\n${preferredJobAffinityCaption}: ${preferredJobs.slice(0, 4).join(' | ')}`
        : ''
    }${
      staffKnowledgeNotes.length > 0
        ? `\nScouting Knowledge: ${staffKnowledgeNotes.slice(0, 3).join(' | ')}`
        : ''
    }`;
    blocks.push({
      id: 'backroom_staff',
      tier: 'P0',
      fullText: `=== BACKROOM STAFF (${effectiveStaff.length}) ===\nRoles: ${effectiveStaff
        .slice(0, 8)
        .map((st) => `${st.role}:${st.name}`)
        .join(' | ')}\nWeekly Staff Payroll: ${staffPayrollLabel}${
        expiringStaff.length > 0 ? `\nExpiring Soon: ${expiringStaff.join(' | ')}` : ''
      }${secondaryJobs.length > 0 ? `\nSecondary Jobs: ${secondaryJobs.join(' | ')}` : ''}${
        departmentRatings.length > 0
          ? `\nDepartment Ratings (shared with Staff tab): ${departmentRatings.join(' | ')}`
          : ''
      }${departmentLeads.length > 0 ? `\nDepartment Leads: ${departmentLeads.join(' | ')}` : ''}${
        preferredJobs.length > 0
          ? `\n${preferredJobAffinityCaption}: ${preferredJobs.join(' | ')}`
          : ''
      }${
        staffKnowledgeNotes.length > 0
          ? `\nScouting Knowledge: ${staffKnowledgeNotes.join(' | ')}`
          : ''
      }`,
      compactText: staffCompactText,
    });
  }

  const blocksBeforeRecruitment = blocks.splice(0, blocks.length);

  const storedAgentQuotes: ShortlistAgentQuoteMap =
    deps.readShortlistAgentQuotes?.(state.storage) ?? {};
  const { effectiveShortlistTargets, allShortlistSourceTargets, resolvedAgentQuotes } =
    deps.resolveAnalystShortlistPool
      ? deps.resolveAnalystShortlistPool({
          inGameShortlist: resolveAnalystInGameShortlist(decoded, hydratedFmSave),
          trackedTargets,
          importedScoutingTargets: state.importedScoutingTargets || [],
          storedAgentQuotes,
        })
      : {
          effectiveShortlistTargets: [] as RecruitmentTarget[],
          allShortlistSourceTargets: [] as RecruitmentTarget[],
          resolvedAgentQuotes: {} as ShortlistAgentQuoteMap,
        };
  const activeOffersLine =
    deps.formatActiveTransferOffersSummary?.(decoded?.activeTransferOffers, currencySymbol) ?? null;

  // 6b. Match Prep: Next Opponent Scout & 8-Match Fixture Run-In (R491)
  const managedXiForMatchPrep = effectiveWarRoomXi
    .map((slot) => slot.player)
    .filter((p): p is PlayerRecord => Boolean(p));
  const matchPrepFormatted = deps.formatMatchPrepContextForAnalyst
    ? deps.formatMatchPrepContextForAnalyst({
        upcomingFixtures: decoded?.upcomingFixtures ?? null,
        leagueStanding: decoded?.leagueStanding ?? null,
        nextOpponentScout: decoded?.nextOpponentScout ?? null,
        managedXiPlayers:
          managedXiForMatchPrep.length > 0 ? managedXiForMatchPrep : players.slice(0, 11),
        matches,
        isFastSync: Boolean(
          hydratedFmSave?.fastSync ?? decoded?.fastSync ?? decoded?.meta?.fastSync,
        ),
      })
    : null;

  // 7. Match xG Momentum Analytics & Recent 5 Matches (placed before squad profiles so form is never trimmed)
  if (matches.length > 0) {
    const { seasons, currentSeason } = extractMatchSeasons(matches, saveDate);
    const activeSeasonScope =
      currentSeason !== 'ALL' ? currentSeason : deriveFootballSeasonLabel(saveDate);
    const scopeBreakdown = summarizeMatchesByScope(
      matches,
      activeSeasonScope !== 'Unknown Season' ? activeSeasonScope : undefined,
    );

    const scopeLines: string[] = [];
    if (scopeBreakdown.competitive.played > 0) {
      scopeLines.push(
        `Competitive (${activeSeasonScope} League+Cup): ${formatBucketCompactSummary(scopeBreakdown.competitive)}`,
      );
    }
    if (scopeBreakdown.league.played > 0) {
      scopeLines.push(
        `League Only (${activeSeasonScope}): ${formatBucketCompactSummary(scopeBreakdown.league)}`,
      );
    }
    if (scopeBreakdown.cup.played > 0) {
      scopeLines.push(
        `Cup Only (${activeSeasonScope}): ${formatBucketCompactSummary(scopeBreakdown.cup)}`,
      );
    }
    if (scopeBreakdown.friendly.played > 0) {
      scopeLines.push(
        `Friendlies Only (${activeSeasonScope} — DO NOT mix into competitive form): ${formatBucketCompactSummary(scopeBreakdown.friendly)}`,
      );
    }
    if (seasons.length > 1) {
      const priorSummaries = seasons
        .filter((s) => s !== activeSeasonScope)
        .slice(0, 2)
        .map((s) => {
          const b = summarizeMatchesByScope(matches, s);
          return `${s}: Comp ${b.competitive.won}W-${b.competitive.drawn}D-${b.competitive.lost}L (${b.league.played} LGE, ${b.cup.played} CUP, ${b.friendly.played} FRD)`;
        });
      if (priorSummaries.length > 0) {
        scopeLines.push(`Prior Seasons: ${priorSummaries.join(' | ')}`);
      }
    }

    const recentCompMatches = matches.filter(
      (m) => classifyMatchCompetitionBucket(m.competition) !== 'friendly',
    );
    const recentToList =
      recentCompMatches.length > 0 ? recentCompMatches.slice(0, 6) : matches.slice(0, 5);
    const matchRows = recentToList.map((m) => {
      const tag = formatCompetitionBucketTag(classifyMatchCompetitionBucket(m.competition));
      const seasonTag = deriveFootballSeasonLabel(m.date);
      const outcomeSuffix = formatAnalystMatchOutcomeSuffix(m, matches);
      const xgPart =
        typeof m.xGFor === 'number' &&
        Number.isFinite(m.xGFor) &&
        typeof m.xGAgainst === 'number' &&
        Number.isFinite(m.xGAgainst)
          ? ` xG ${m.xGFor.toFixed(2)}-${m.xGAgainst.toFixed(2)}`
          : '';
      const detailStats = formatCompactMatchStatsSummary(m);
      const detailPart = detailStats ? ` (${detailStats})` : '';
      const baseLine = `[${tag} ${seasonTag}] ${m.date} ${m.opponent}(${m.venue}) ${m.result} ${m.score}${outcomeSuffix}${xgPart}${detailPart}`;
      return {
        full: `${baseLine}${formatRecentMatchManagerNote(m.managerNote, RECENT_MATCH_NOTE_FULL_MAX_CHARS)}`,
        compact: `${baseLine}${formatRecentMatchManagerNote(m.managerNote, RECENT_MATCH_NOTE_COMPACT_MAX_CHARS)}`,
      };
    });
    const matchHeader = '=== RECENT MATCHES & XG ANALYTICS (BY SEASON & COMPETITION) ===';
    const scopeBody = scopeLines.join('\n') || `Season Record: ${summary.played}GP`;
    const rollingXgLine = formatRollingXgTrendSummary(matches);
    const rollingSuffix = rollingXgLine ? `\n${rollingXgLine}` : '';
    blocks.push({
      id: 'recent_matches',
      tier: 'P1',
      fullText: `${matchHeader}\n${scopeBody}${rollingSuffix}\nRecent Results: ${matchRows.map((r) => r.full).join(' | ')}`,
      compactText: `${matchHeader}\n${scopeBody}${rollingSuffix}\nRecent Results: ${matchRows
        .slice(0, 3)
        .map((r) => r.compact)
        .join(' | ')}`,
    });
  }

  // 7a. Decoded Club Training Schedule (when present in .fm save) — P2
  const trainingSummary = deps.buildDecodedTrainingSummary
    ? deps.buildDecodedTrainingSummary(
        decoded?.training as Record<string, unknown> | null | undefined,
      )
    : null;
  if (trainingSummary) {
    blocks.push({
      id: 'training_schedule',
      tier: 'P2',
      fullText: `=== DECODED TRAINING SCHEDULE ===\n${trainingSummary.analystLine}`,
      compactText: `Training: ${trainingSummary.activeScheduleName || trainingSummary.analystLine}`,
    });
  }

  // 7a-ii. Play vs Instructions tactical alignment, Pressing Leaders & 3-tier Squad Depth verdicts (R107, R113) — P3
  let cachedPlayVsInstr: ReturnType<typeof BuildPlayVsInstructionsReportFn> | null = null;
  const getPlayVsInstr = () => {
    if (!deps.buildPlayVsInstructionsReport) return null;
    return (cachedPlayVsInstr ??= deps.buildPlayVsInstructionsReport(
      matches,
      lastTactic ?? null,
      players,
    ));
  };
  blocks.push(
    memoizeLazyP3Block(
      'play_vs_instructions',
      () => {
        const playVsInstr = getPlayVsInstr();
        if (
          !playVsInstr ||
          !playVsInstr.hasEnoughData ||
          !deps.formatPlayVsInstructionsForAnalyst
        ) {
          return null;
        }
        return {
          fullText: `=== ${deps.formatPlayVsInstructionsForAnalyst(playVsInstr)}`,
          compactText: `Play vs Instructions: ${playVsInstr.headline}`,
        };
      },
      () => Boolean(deps.buildPlayVsInstructionsReport && deps.formatPlayVsInstructionsForAnalyst),
    ),
  );

  if (players.length > 0) {
    if (activeSquad.length > 0) {
      blocks.push(
        memoizeLazyP3Block(
          'pressing_leaders',
          () => {
            const pressingBoard = deps.buildSquadPressingLeaderboard!(activeSquad, 5);
            const pressingLine = deps.formatSquadPressingForAnalyst!(pressingBoard);
            if (!pressingLine) return null;
            return {
              fullText: `=== ${pressingLine}`,
              compactText: `Pressing: ${pressingBoard.headline}`,
            };
          },
          () => Boolean(deps.buildSquadPressingLeaderboard && deps.formatSquadPressingForAnalyst),
        ),
      );

      blocks.push(
        memoizeLazyP3Block(
          'three_tier_depth',
          () => {
            const threeTierDepth = deps.buildThreeTierSquadDepth!(activeSquad);
            return {
              fullText: `=== ${deps.formatThreeTierDepthForAnalyst!(threeTierDepth)}`,
              compactText: `3-Tier Depth: ${threeTierDepth.headline}`,
            };
          },
          () => Boolean(deps.buildThreeTierSquadDepth && deps.formatThreeTierDepthForAnalyst),
        ),
      );

      blocks.push(
        memoizeLazyP3Block(
          'mentoring_optimizer',
          () => {
            const mentoringPlan = deps.buildMentoringOptimizationPlan!(
              activeSquad,
              decoded?.mentoring || [],
            );
            if (
              mentoringPlan.badInfluences.length === 0 &&
              mentoringPlan.recommendedGroups.length === 0 &&
              mentoringPlan.worthPromoting.length === 0
            ) {
              return null;
            }
            return {
              fullText: `=== ${deps.formatMentoringPlanForAnalyst!(mentoringPlan)}`,
              compactText: `Mentoring: ${mentoringPlan.headline}`,
            };
          },
          () => Boolean(deps.buildMentoringOptimizationPlan && deps.formatMentoringPlanForAnalyst),
        ),
      );

      if (!gov) {
        blocks.push(
          memoizeLazyP3Block(
            'captaincy_audit',
            () => {
              const captaincyAudit = deps.buildCaptaincyAudit!(
                activeSquad,
                hydratedFmSave?.saveDateLabel || saveDate,
              );
              const captaincyAuditText = deps.formatCaptaincyAuditForAnalyst!(captaincyAudit);
              if (!captaincyAuditText) return null;
              return {
                fullText: `=== CAPTAINCY & SUCCESSION AUDIT ===\n${captaincyAuditText}`,
                compactText: `Captaincy: ${captaincyAudit.headline}`,
              };
            },
            () => Boolean(deps.buildCaptaincyAudit && deps.formatCaptaincyAuditForAnalyst),
          ),
        );
      }
    }

    blocks.push(
      memoizeLazyP3Block(
        'medical_fitness_readiness',
        () => {
          const report = getMedicalFitnessReport();
          return report && deps.formatMedicalReadinessForAnalyst
            ? deps.formatMedicalReadinessForAnalyst(report)
            : null;
        },
        () => Boolean(deps.buildSquadMedicalFitnessReport && deps.formatMedicalReadinessForAnalyst),
      ),
    );

    blocks.push(
      memoizeLazyP3Block(
        'season_recap_awards',
        () => {
          const seasonRecap = deps.buildSeasonRecapReport!({
            clubName: decoded?.meta?.clubName || clubName,
            saveDate: hydratedFmSave?.saveDateLabel || saveDate,
            players,
            matches,
            loansOut: resolveAnalystLoansOut(hydratedFmSave, decoded),
            leagueStanding: decoded?.leagueStanding ?? null,
            bankBalance: decoded?.finances?.balance ?? null,
            runwayLabel: hydratedFmSave?.financialRunway?.status
              ? `Runway: ${hydratedFmSave.financialRunway.status}`
              : null,
            tacticFormation: hydratedFmSave?.lastMatchTactic?.inPossessionFormation ?? null,
            currencySymbol,
            isFastSync: Boolean(
              hydratedFmSave?.fastSync ?? decoded?.fastSync ?? decoded?.meta?.fastSync,
            ),
          });
          if (!seasonRecap.hasData) return null;
          return {
            fullText: `=== ${deps.formatSeasonRecapForAnalyst!(seasonRecap)}`,
            compactText: `Season Recap: ${seasonRecap.headline}`,
          };
        },
        () => Boolean(deps.buildSeasonRecapReport && deps.formatSeasonRecapForAnalyst),
      ),
    );
  }

  // 7b. Save-to-Save Journey Trajectory (when 2+ snapshots cached) — P0 Protected
  if (latestJourneyReport) {
    const jr = latestJourneyReport;
    const imp = jr.improved
      .slice(0, 4)
      .map((i) => `${i.title}${i.deltaLabel ? ` (${i.deltaLabel})` : ''}`)
      .join(' | ');
    const wor = jr.worsened
      .slice(0, 4)
      .map((i) => `${i.title}${i.deltaLabel ? ` (${i.deltaLabel})` : ''}`)
      .join(' | ');
    const note = jr.thingsToNote
      .slice(0, 3)
      .map((i) => `${i.title}: ${i.detail}`)
      .join(' | ');
    const fmtSigned = (n: number) => `${n > 0 ? '+' : ''}${n}`;
    const topDeltas = jr.playerStatDeltas
      .slice(0, 4)
      .map(
        (p) =>
          `${p.name} (${fmtSigned(p.goalsDelta)}G/${fmtSigned(p.assistsDelta)}A/${fmtSigned(p.minutesDelta)}m${
            p.ratingTo != null ? `, ${p.ratingTo.toFixed(2)}rt` : ''
          })`,
      )
      .join(', ');
    const compTo = jr.competitionComparison?.to;
    const compLine = compTo
      ? `Competition Split (${jr.toSeason}): League ${formatBucketCompactSummary(compTo.league)} | Cup ${formatBucketCompactSummary(compTo.cup)} | Friendlies ${formatBucketCompactSummary(compTo.friendly)}`
      : null;
    const clubPayrollPart =
      typeof jr.baseDiff.kpiDeltas.toClubWagePayrollWeekly === 'number' &&
      jr.baseDiff.kpiDeltas.toClubWagePayrollWeekly > 0
        ? `, Player Wage Bill ${formatExactWeeklyWage(jr.baseDiff.kpiDeltas.toClubWagePayrollWeekly, currencySymbol)}`
        : '';
    const wageMissingPart =
      (jr.baseDiff.kpiDeltas.toWageMissingCount ?? 0) > 0
        ? `, ${jr.baseDiff.kpiDeltas.toWageMissingCount} players without decoded wage`
        : '';
    const kpiLine = `KPI Deltas: Squad ${jr.baseDiff.kpiDeltas.toSquadCount} (${jr.baseDiff.kpiDeltas.squadCountDelta > 0 ? '+' : ''}${jr.baseDiff.kpiDeltas.squadCountDelta}), Avg ★ ${formatStarRating(jr.baseDiff.kpiDeltas.toAvgAbility)} (${formatStarRating(jr.baseDiff.kpiDeltas.avgAbilityDelta, { signed: true })}), Player Basic Wages ${formatExactWeeklyWage(jr.baseDiff.kpiDeltas.toTotalWagePw, currencySymbol)} (${formatSignedWeeklyWageDelta(jr.baseDiff.kpiDeltas.totalWageDeltaPw, currencySymbol)})${wageMissingPart}${clubPayrollPart}, Balance ${jr.baseDiff.kpiDeltas.fromBalance || '--'} -> ${jr.baseDiff.kpiDeltas.toBalance || '--'}`;
    const journeyHeader = `=== SAVE-TO-SAVE JOURNEY REPORT (${formatDisplayDate(jr.fromDate)} [${jr.fromSeason}] -> ${formatDisplayDate(jr.toDate)} [${jr.toSeason}], ${jr.timeline.length} saves${jr.sameSeason ? '' : ' — CROSS-SEASON'}) ===`;
    blocks.push({
      id: 'journey_report',
      tier: 'P0',
      fullText: [
        journeyHeader,
        kpiLine,
        compLine,
        `Improved: ${imp || 'None'}`,
        `Worsened: ${wor || 'None'}`,
        topDeltas ? `Standout Player Deltas: ${topDeltas}` : null,
        note ? `Things to Note: ${note}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      compactText: [
        journeyHeader,
        kpiLine,
        `Improved: ${imp || 'None'} | Worsened: ${wor || 'None'}`,
        topDeltas ? `Standout Player Deltas: ${topDeltas}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
    });
  }

  const blocksBetweenMatchPrepAndSquad = blocks.splice(0, blocks.length);

  // 8. First-Team & Key Squad Profiles with FULL Season Stats, Wages, Standing, PosFam & Transfer Verdict (zero raw CA/PA)
  const sortedSquad = [...activeSquad].sort((a, b) => {
    const unitA = a.teamSlot === undefined || a.teamSlot === 0 ? 0 : 1;
    const unitB = b.teamSlot === undefined || b.teamSlot === 0 ? 0 : 1;
    const hasAction = (p: PlayerRecord) => {
      const adv = adviceById.get(p.id);
      return adv &&
        (adv.verdict !== 'Hold' || adv.tags.some((t) => t.startsWith('Promote to Backup')))
        ? 0
        : 1;
    };
    const rank = (s: PlayerRecord['status']) =>
      s === 'Starter' ? 0 : s === 'Rotation' ? 1 : s === 'Youth' ? 2 : s === 'Surplus' ? 3 : 4;
    return (
      unitA - unitB ||
      (unitA === 1 ? hasAction(a) - hasAction(b) : 0) ||
      (b.ability || 0) - (a.ability || 0) ||
      (b.minutes || 0) - (a.minutes || 0) ||
      rank(a.status) - rank(b.status)
    );
  });

  const indexedSortedSquad = [...sortedSquad, ...loanedOut, ...trialists].map((player) => {
    const foldedFull = foldLatinText(player.name);
    const parts = foldedFull.split(/\s+/).filter(Boolean);
    const foldedSurname = parts[parts.length - 1] || '';
    const surnameRegex =
      foldedSurname.length >= 4
        ? new RegExp(
            `(?:^|[^a-z0-9])${foldedSurname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`,
          )
        : null;
    return { player, foldedFull, surnameRegex };
  });

  const xiPlayerIds = new Set(
    effectiveWarRoomXi.map((s) => s.player?.id).filter((id): id is string => Boolean(id)),
  );
  const promiseRiskNames = new Set(
    (gov?.playerPromiseAudits ?? [])
      .filter((a) => a.status === 'breached' || a.status === 'at_risk')
      .map((a) => a.playerName.toLowerCase()),
  );
  const suspendedIds = new Set(
    players
      .filter((p) =>
        activeSuspensions.some(
          (b) =>
            (typeof p.uid === 'number' && b.playerUid === p.uid) ||
            (b.playerName && b.playerName.toLowerCase() === p.name.toLowerCase()),
        ),
      )
      .map((p) => p.id),
  );

  // Deterministic base squad priority ordering (queriedPlayers are prepended per turn):
  // 1) Active War Room XI starters -> 2) Promised/banned/injured/surplus/promoted -> 3) Remaining squad
  const seenBaseIds = new Set<string>();
  const baseOrderedSquad: PlayerRecord[] = [];
  const pushBaseUnique = (list: PlayerRecord[]) => {
    for (const p of list) {
      if (!seenBaseIds.has(p.id)) {
        seenBaseIds.add(p.id);
        baseOrderedSquad.push(p);
      }
    }
  };
  pushBaseUnique(sortedSquad.filter((p) => xiPlayerIds.has(p.id)));
  pushBaseUnique(
    sortedSquad.filter((p) => {
      const adv = adviceById.get(p.id);
      return (
        suspendedIds.has(p.id) ||
        p.status === 'Injured' ||
        isSurplusPlayer(p) ||
        promiseRiskNames.has(p.name.toLowerCase()) ||
        Boolean(adv?.tags.some((t) => t.startsWith('Promote to Backup')))
      );
    }),
  );
  pushBaseUnique(sortedSquad);

  const squadLineById = new Map<string, string>();
  const formatSquadPlayerLine = (p: PlayerRecord): string => {
    const cachedLine = squadLineById.get(p.id);
    if (cachedLine !== undefined) return cachedLine;

    const a = p.attributes;
    const pBans = activeSuspensions.filter(
      (b) =>
        (typeof p.uid === 'number' && b.playerUid === p.uid) ||
        (b.playerName && b.playerName.toLowerCase() === p.name.toLowerCase()),
    );
    const blocksNext = pBans.some((b) =>
      deps.isSuspensionActiveForCompetition
        ? deps.isSuspensionActiveForCompetition(b, nextCompetitionName)
        : true,
    );
    const banTag = blocksNext ? ' [BANNED]' : pBans.length > 0 ? ' [CUP-BAN]' : '';
    const injTag = p.status === 'Injured' ? ' [INJ]' : '';
    const loanTag = isVerifiedIncomingLoanPlayer(p) ? ' [LOAN]' : '';
    const loanedOutTag = formatLoanedOutStatusTag(p);
    const trialTag = p.onTrial ? ' [ON TRIAL]' : '';
    const unitTag =
      p.teamSlot && p.teamSlot > 0
        ? p.squadUnit === 'U18'
          ? '[U18]'
          : p.squadUnit === 'U21'
            ? '[U21]'
            : '[RES]'
        : '';
    const loanedOutStanding = resolveLoanedOutStandingLabel(p);
    const standing = p.onTrial
      ? 'TRIAL'
      : loanedOutStanding
        ? loanedOutStanding
        : isSurplusPlayer(p)
          ? 'SURPLUS'
          : p.status === 'Starter'
            ? 'Start'
            : p.status === 'Rotation'
              ? 'Rot'
              : p.status === 'Youth'
                ? 'Yth'
                : p.status;
    const posFamStr = formatCompactPositionRatings(p);
    const adv = adviceById.get(p.id);
    const isPromoted = adv?.tags.some((t) => t.startsWith('Promote to Backup'));
    const shortVerdict = isPromoted
      ? '|Promote'
      : adv && adv.verdict !== 'Hold'
        ? `|${adv.verdict
            .replace(
              'Sell / Transfer List',
              isSurplusPlayer(p) ? 'InGameSurplus:Sell' : 'AppAdvice:Sell',
            )
            .replace('Replace Before Selling', 'AppAdvice:Replace')
            .replace('Protect Youth Asset', 'ProtectYth')
            .replace('Let Expire', 'LetExp')
            .replace('Renew Now', 'Renew')
            .replace('Loan Out', 'Loan')}`
        : '';
    // Same predicate and same placeholder as the Squad table, so "has played" and "no rating"
    // read identically in the UI and in this block.
    const statsStr = hasPlayerMatchStats(p)
      ? `${p.apps ? String(p.apps) : MISSING_VALUE}/${fmtStat(p.minutes, 'm')} ${fmtStat(p.goals, 'G')}(${fmtStat(p.xG, 'xG', 2)}) ${fmtStat(p.assists, 'A')}(${fmtStat(p.xA, 'xA', 2)}) ${isFinitePos(p.rating) ? `${p.rating.toFixed(2)}rt` : `${MISSING_VALUE}rt`}`
      : `STATS ${MISSING_VALUE}`;
    // Best Fit % must be the number the UI shows on the player card, so it is read from the exact
    // lightweight IP role-fit helper matching PlayerDetailModal.tsx without full card analysis.
    const best = deps.getBestIpRoleFitForPlayer ? deps.getBestIpRoleFitForPlayer(p) : null;
    const bestFitStr = best ? `BF${best.fitPct}%` : `BF${MISSING_VALUE}`;
    // Badges, traits and Last-5 form live only here now that the import prompt no longer
    // repeats a second squad table.
    const badgeStr =
      p.scoutBadges && p.scoutBadges.length > 0 ? `|B[${p.scoutBadges.slice(0, 3).join('/')}]` : '';
    const traitStr = p.traits && p.traits.length > 0 ? `|T[${p.traits.slice(0, 3).join('/')}]` : '';
    const formStr = p.last5Form ? `|L5 ${p.last5Form.averageRating}(${p.last5Form.trend})` : '';
    const hgStr = p.homeGrownClub ? '|HGC' : p.homeGrownNation ? '|HGN' : '';
    const isGkOrHasSaves =
      p.position.toUpperCase().startsWith('GK') ||
      (typeof p.savesTotal === 'number' && p.savesTotal > 0);
    const gkXgpStr =
      isGkOrHasSaves && typeof p.xGPrevented === 'number' && Number.isFinite(p.xGPrevented)
        ? `|xGP${p.xGPrevented > 0 ? '+' : ''}${p.xGPrevented.toFixed(2)}`
        : '';
    const pressingSummary = deps.formatPlayerPressingSummary?.(p) ?? null;
    const pressingStr = pressingSummary ? `|Pr:${pressingSummary}` : '';
    const captainTag = p.isCaptain ? '|C' : p.isViceCaptain ? '|VC' : '';
    const trainingPlan = deps.formatPlayerTrainingPlanBadge?.(p) ?? null;
    const trainingStr = trainingPlan ? `|Tr:${trainingPlan}` : '';
    const fmtAttr = (raw: number | undefined): string => {
      const val = readValidAttribute(raw);
      return val !== null ? String(val) : MISSING_VALUE;
    };
    const line = `${p.name}${unitTag}|${p.position}|${formatAge(p.age)}y|${formatStarRating(p.ability)}/${formatStarRating(p.potential)}|${standing}|${formatPlayerClubWeeklyWage(p, currencySymbol)}|${formatPlayerSquadProfileExpiry(p)}|${formatAnalystConditionToken(p.condition)}|${bestFitStr}|${posFamStr ? `${posFamStr}|` : ''}${statsStr}${gkXgpStr}${pressingStr}${trainingStr}|P${fmtAttr(a.pace)}S${fmtAttr(a.stamina)}J${fmtAttr(a.jumpingReach)}Pa${fmtAttr(a.passing)}F${fmtAttr(a.finishing)}T${fmtAttr(a.tackling)}D${fmtAttr(a.decisions)}W${fmtAttr(a.workRate)}${badgeStr}${traitStr}${formStr}${hgStr}${shortVerdict}${captainTag}${loanTag}${loanedOutTag}${trialTag}${banTag}${injTag}`;
    squadLineById.set(p.id, line);
    return line;
  };

  const defaultSquadProfilesBlock = buildSquadProfilesBlockFromOrder(
    baseOrderedSquad.slice(0, SQUAD_PROFILE_LIMIT),
    squadPool,
    formatSquadPlayerLine,
  );

  // 9. Live FM27 Knowledge Hub Grounding signals (R123 / R224 / R283 / R825)
  const hasFixtureCongestion =
    deps.buildFixtureRunInSummary?.(decoded?.upcomingFixtures).hasCongestion ?? false;
  const resolveKnowledgeSignals = (): LiveKnowledgeSignals => {
    const playVsInstrForSignals = getPlayVsInstr();
    return {
      hasTacticalMismatch: Boolean(
        playVsInstrForSignals &&
        (playVsInstrForSignals.overallStatus === 'mismatch' ||
          playVsInstrForSignals.overallStatus === 'drifting'),
      ),
      hasPressingIssue: Boolean(
        playVsInstrForSignals &&
        playVsInstrForSignals.checks.some(
          (c) => c.id === 'pressing' && (c.status === 'mismatch' || c.status === 'drifting'),
        ),
      ),
      hasMentoringBadInfluences: deps.hasMentoringBadInfluences
        ? deps.hasMentoringBadInfluences(activeSquad)
        : false,
      hasContractOrWagePressure:
        (hydratedFmSave?.governance?.pendingContractRenewals?.length ?? 0) > 0 ||
        (hydratedFmSave?.governance?.agentContractDiscussions?.length ?? 0) > 0 ||
        transferAudit.expiringWithin12mCount >= 3,
      hasPromiseOrMoraleRisk: (gov?.promisesAtRiskCount ?? 0) > 0,
      hasSetPieceRoutines: Boolean(
        deps.formatDecodedSetPiecesSummary
          ? deps.formatDecodedSetPiecesSummary(hydratedFmSave?.decodedPayload?.setPieces)
          : false,
      ),
      hasFixtureCongestion,
    };
  };

  const blocksAfterKnowledge: PriorityContextBlock[] = [];
  if (hasFixtureCongestion && deps.guidanceRegistry) {
    const guidelineText = [
      '=== FM27 COACHING GUIDELINES (QUALITATIVE BEST PRACTICE) ===',
      `[Coaching Guideline · ${deps.guidanceRegistry.doubleGameweekRotation.title}] ${deps.guidanceRegistry.doubleGameweekRotation.shortDirective}`,
    ].join('\n');
    blocksAfterKnowledge.push({
      id: 'fm27_coaching_guidelines',
      tier: 'P2',
      fullText: guidelineText,
      compactText: `[Coaching Guideline] ${deps.guidanceRegistry.doubleGameweekRotation.shortDirective}`,
    });
  }

  // Active Manager Playbook (R140 / R286): promoted to P1 so the user's selected template
  // or custom tactical philosophy & club aims are never dropped under the 10k soft cap.
  if (
    deps.getActivePlaybook &&
    deps.readPersonalPlaybookStore &&
    deps.formatActivePlaybookForAnalyst
  ) {
    const activePlaybook = deps.getActivePlaybook(deps.readPersonalPlaybookStore(state.storage));
    blocksAfterKnowledge.push({
      id: 'personal_playbook',
      tier: 'P1',
      fullText: deps.formatActivePlaybookForAnalyst(activePlaybook, 700),
      compactText: deps.formatActivePlaybookForAnalyst(activePlaybook, 240),
    });
  }

  // Verified FM27 Agent Quotes (R142 / R286 / R491): 0 chars when empty; promoted to P1 so
  // manager-logged interest, deal type, and quoted wage/fee survive the 10k soft cap.
  const agentQuotesBlock = deps.formatAgentQuotesForAnalyst
    ? deps.formatAgentQuotesForAnalyst(
        effectiveShortlistTargets,
        storedAgentQuotes,
        650,
        currencySymbol,
        allShortlistSourceTargets,
      )
    : null;
  if (agentQuotesBlock && deps.formatAgentQuotesForAnalyst) {
    blocksAfterKnowledge.push({
      id: 'shortlist_agent_quotes',
      tier: 'P1',
      fullText: agentQuotesBlock,
      compactText:
        deps.formatAgentQuotesForAnalyst(
          effectiveShortlistTargets,
          storedAgentQuotes,
          260,
          currencySymbol,
          allShortlistSourceTargets,
        ) || undefined,
    });
  }

  // Meta scores are ranked across the FULL pool, not the 26 profiled players: otherwise the
  // squad's highest-meta player can be missing from the prompt's "top" list entirely.
  blocksAfterKnowledge.push(
    memoizeLazyP3Block('ai_research', () => {
      const researchBlock = buildAiResearchContextBlock({
        clubName: clubName || 'Club',
        players: activeSquad,
        includeMeta: true,
        includeDualPhase: true,
      });
      return {
        fullText: researchBlock,
        renderToFit: (avail) => (avail > 180 ? researchBlock.slice(0, avail).trimEnd() : ''),
      };
    }),
  );

  const activeBuild = resolvedCompatibility?.build ?? null;
  const compatibilityLevel = resolvedCompatibility?.level ?? null;

  const prepareRecruitmentStep = (
    queryState: LiveAnalystStateInput,
  ):
    | { kind: 'none' }
    | { kind: 'ready'; block: PriorityContextBlock }
    | {
        kind: 'eval';
        evalInput: EvaluateAndEnrichAnalystShortlistInput;
        buildBlock: (
          shortlistAudit: ReturnType<typeof EvaluateAndEnrichAnalystShortlistFn>,
        ) => PriorityContextBlock;
      } => {
    const recruitmentCases = queryState.recruitmentCases ?? [];
    if (
      effectiveShortlistTargets.length === 0 &&
      recruitmentCases.length === 0 &&
      !activeOffersLine
    ) {
      return { kind: 'none' };
    }
    if (!deps.detectShortlistQueryContext || !deps.buildShortlistAnalystBlock) {
      return { kind: 'none' };
    }
    const shortlistQueryCtx = deps.detectShortlistQueryContext(
      queryState.userQuery,
      queryState.recentHistory,
    );
    const managedClubCountry = hydratedFmSave?.clubCountry ?? decoded?.meta?.clubCountry ?? null;
    const gameDateIso = decoded?.meta?.gameDateIso ?? null;
    const transferBudgetRemaining = reconciledTransferBudgetRemaining;
    const clubDnaWeights =
      effectiveShortlistTargets.length > 0
        ? loadPersistedClubDnaWeights(queryState.storage)
        : undefined;
    const shouldCheckWarmCache =
      !shortlistQueryCtx.isShortlistFocused &&
      effectiveShortlistTargets.length > SHORTLIST_FAST_PATH_TARGET_LIMIT;
    const unquotedTargetsForWarmCheck = shouldCheckWarmCache
      ? effectiveShortlistTargets.filter((t) => !resolvedAgentQuotes[String(t.uid)])
      : effectiveShortlistTargets;
    const hasWarmCache =
      shouldCheckWarmCache &&
      unquotedTargetsForWarmCheck.length > 0 &&
      Boolean(
        deps.hasWarmShortlistEvaluationCache?.({
          shortlistTargets: unquotedTargetsForWarmCheck,
          squadPlayers: players,
          audit: transferAudit,
          divisionBenchmarks: hydratedFmSave?.divisionBenchmarks ?? null,
          lastMatchTactic: lastTactic ?? null,
          clubDnaWeights,
          transferBudgetRemaining,
          pendingBidsTransferBudgetRemaining,
          managedClubCountry,
          gameDateIso,
        }),
      );

    const offersSuffix = activeOffersLine ? `\nActive Transfer Bids: ${activeOffersLine}` : '';
    const wrapBlock = (shortlistBlock: ReturnType<typeof BuildCompactShortlistSummaryBlockFn>) => ({
      id: 'recruitment',
      tier: shortlistBlock.tier,
      fullText: `${shortlistBlock.fullText}${offersSuffix}`,
      compactText: appendOptionalCompactSuffix(shortlistBlock.compactText, offersSuffix),
    });

    if (shouldCheckWarmCache && !hasWarmCache && deps.buildCompactShortlistSummaryBlock) {
      return {
        kind: 'ready',
        block: wrapBlock(
          deps.buildCompactShortlistSummaryBlock({
            shortlistTargets: effectiveShortlistTargets,
            recruitmentCases,
            agentQuotes: resolvedAgentQuotes,
          }),
        ),
      };
    }

    const quotedShortlistTargets =
      effectiveShortlistTargets.length > 0 && deps.applyAgentQuotesToTargets
        ? deps.applyAgentQuotesToTargets(
            effectiveShortlistTargets,
            storedAgentQuotes,
            allShortlistSourceTargets,
          )
        : effectiveShortlistTargets;

    const buildShortlistBlock = deps.buildShortlistAnalystBlock;
    return {
      kind: 'eval',
      evalInput: {
        shortlistTargets: quotedShortlistTargets,
        squadPlayers: players,
        audit: transferAudit,
        divisionBenchmarks: hydratedFmSave?.divisionBenchmarks ?? null,
        lastMatchTactic: lastTactic ?? null,
        clubDnaWeights,
        transferBudgetRemaining,
        pendingBidsTransferBudgetRemaining,
        managedClubReputation: normalizedClubReputation,
        managedClubCountry,
        gameDateIso,
      },
      buildBlock: (shortlistAudit) => {
        const windowTransferPlan = deps.buildAnalystWindowTransferPlan
          ? deps.buildAnalystWindowTransferPlan({
              audit: transferAudit,
              shortlistAudit,
              postDealBudgetLedger,
              agentQuotes: resolvedAgentQuotes,
              currencySymbol,
            })
          : null;
        return wrapBlock(
          buildShortlistBlock({
            shortlistAudit,
            recruitmentCases,
            userQuery: queryState.userQuery,
            recentHistory: queryState.recentHistory,
            currencySymbol,
            agentQuotes: resolvedAgentQuotes,
            managedClubCountry,
            gameDateIso,
            windowTransferPlan,
          }),
        );
      },
    };
  };

  const finalizePerTurnBlocks = (
    queryState: LiveAnalystStateInput,
    recruitmentBlock: PriorityContextBlock | null,
  ): string => {
    const perTurnBlocks: PriorityContextBlock[] = [...blocksBeforeRecruitment];
    if (recruitmentBlock) perTurnBlocks.push(recruitmentBlock);

    if (matchPrepFormatted) {
      perTurnBlocks.push({
        id: 'match_prep_context',
        tier: deps.isMatchPrepQuery?.(queryState.userQuery) ? 'P0' : 'P1',
        fullText: matchPrepFormatted.fullText,
        compactText: matchPrepFormatted.compactText,
      });
    }

    const promoteSeasonRecap = isSeasonRecapQueryLocal(queryState.userQuery);
    for (const block of blocksBetweenMatchPrepAndSquad) {
      if (block.id === 'season_recap_awards' && promoteSeasonRecap && block.resolveLazy) {
        const resolved = block.resolveLazy();
        if (resolved && resolved.fullText.trim().length > 0) {
          perTurnBlocks.push({
            id: block.id,
            tier: 'P0',
            fullText: resolved.fullText,
          });
        }
        continue;
      }
      const p1Matcher = PROMOTABLE_P3_BLOCK_MATCHERS[block.id];
      if (p1Matcher && block.resolveLazy && p1Matcher(queryState.userQuery)) {
        const resolved = block.resolveLazy();
        if (resolved && resolved.fullText.trim().length > 0) {
          perTurnBlocks.push({
            id: block.id,
            tier: 'P1',
            fullText: resolved.fullText,
            compactText: resolved.compactText,
          });
        }
        continue;
      }
      perTurnBlocks.push(block);
    }

    const queryFolded = foldLatinText(queryState.userQuery || '');
    if (!queryFolded) {
      perTurnBlocks.push(defaultSquadProfilesBlock);
    } else {
      const queriedPlayers: PlayerRecord[] = [];
      for (const entry of indexedSortedSquad) {
        if (
          (entry.foldedFull.length >= 3 && queryFolded.includes(entry.foldedFull)) ||
          (entry.surnameRegex !== null && entry.surnameRegex.test(queryFolded))
        ) {
          queriedPlayers.push(entry.player);
        }
      }
      if (queriedPlayers.length === 0) {
        perTurnBlocks.push(defaultSquadProfilesBlock);
      } else {
        const seenIds = new Set<string>();
        const orderedSquadPool: PlayerRecord[] = [];
        const addUnique = (list: PlayerRecord[]) => {
          for (const p of list) {
            if (!seenIds.has(p.id)) {
              seenIds.add(p.id);
              orderedSquadPool.push(p);
              if (orderedSquadPool.length >= SQUAD_PROFILE_LIMIT) break;
            }
          }
        };
        addUnique(queriedPlayers);
        if (orderedSquadPool.length < SQUAD_PROFILE_LIMIT) addUnique(baseOrderedSquad);
        perTurnBlocks.push(
          buildSquadProfilesBlockFromOrder(orderedSquadPool, squadPool, formatSquadPlayerLine),
        );
      }
    }

    const knowledgeContextBlock = buildKnowledgeGroundingContextBlock(
      {
        userQuery: queryState.userQuery,
        signals: resolveKnowledgeSignals(),
        activeBuild,
        compatibilityLevel,
      },
      deps.buildLiveKnowledgeGroundingBlock,
    );
    if (knowledgeContextBlock) perTurnBlocks.push(knowledgeContextBlock);

    perTurnBlocks.push(...blocksAfterKnowledge);

    return assemblePriorityBudgetedContext(
      perTurnBlocks,
      MAX_LIVE_ANALYST_CONTEXT_CHARS,
      LIVE_ANALYST_SOFT_MAX_CHARS,
    );
  };

  const loadPerTurnAsyncDeps = async (
    queryState: LiveAnalystStateInput,
    recruitmentBlock: PriorityContextBlock | null,
    signal?: AbortSignal,
  ): Promise<boolean> => {
    const query = queryState.userQuery;
    const loaders: Array<Promise<void>> = [];

    // Estimate whether P0+P1+P2 blocks already saturate LIVE_ANALYST_SOFT_MAX_CHARS.
    // On real FM27 saves they always do, so unpromoted P3 chunks stay unloaded unless asked.
    // On tiny fixtures with leftover budget, dynamically load P3 modules for exact sync parity.
    let nonP3Chars = 0;
    for (const b of blocksBeforeRecruitment) if (b.tier !== 'P3') nonP3Chars += b.fullText.length;
    if (recruitmentBlock && recruitmentBlock.tier !== 'P3') {
      nonP3Chars += recruitmentBlock.fullText.length;
    }
    if (matchPrepFormatted) {
      nonP3Chars += matchPrepFormatted.fullText.length;
    }
    for (const b of blocksBetweenMatchPrepAndSquad) {
      if (b.tier !== 'P3') nonP3Chars += b.fullText.length;
    }
    nonP3Chars += defaultSquadProfilesBlock.fullText.length;
    for (const b of blocksAfterKnowledge) if (b.tier !== 'P3') nonP3Chars += b.fullText.length;
    const hasLeftoverP3Budget = players.length > 0 && nonP3Chars < LIVE_ANALYST_SOFT_MAX_CHARS;

    const wantSeasonRecap =
      players.length > 0 && (isSeasonRecapQueryLocal(query) || hasLeftoverP3Budget);
    const wantMentoring = players.length > 0;
    const wantPressing =
      players.length > 0 && (isPressingLeadersQuery(query) || hasLeftoverP3Budget);
    const hasTacticalMismatchSignalInputs = matches.length >= 3 && Boolean(lastTactic);
    const wantTacticalDepth =
      isThreeTierDepthQuery(query) ||
      isPlayVsInstructionsQuery(query) ||
      hasLeftoverP3Budget ||
      hasTacticalMismatchSignalInputs;
    const wantCaptaincy =
      !gov && players.length > 0 && (isCaptaincyQuery(query) || hasLeftoverP3Budget);
    const wantMedicalFitness =
      players.length > 0 &&
      (hasActiveInjuries || isMedicalFitnessQuery(query) || hasLeftoverP3Budget);
    const wantKnowledge =
      Boolean(query?.trim()) ||
      hasFixtureCongestion ||
      (gov?.promisesAtRiskCount ?? 0) > 0 ||
      (hydratedFmSave?.governance?.pendingContractRenewals?.length ?? 0) > 0 ||
      (hydratedFmSave?.governance?.agentContractDiscussions?.length ?? 0) > 0 ||
      transferAudit.expiringWithin12mCount >= 3 ||
      Boolean(hydratedFmSave?.decodedPayload?.setPieces) ||
      wantMentoring ||
      wantTacticalDepth;

    if (wantSeasonRecap && !deps.buildSeasonRecapReport) {
      loaders.push(
        import('./seasonRecapAwards').then((mod) => {
          deps.buildSeasonRecapReport = mod.buildSeasonRecapReport;
          deps.formatSeasonRecapForAnalyst = mod.formatSeasonRecapForAnalyst;
        }),
      );
    }
    if (wantMentoring && !deps.buildMentoringOptimizationPlan) {
      loaders.push(
        import('./mentoringAnalystLoader').then((mod) => {
          deps.buildMentoringOptimizationPlan = mod.buildMentoringOptimizationPlan;
          deps.formatMentoringPlanForAnalyst = mod.formatMentoringPlanForAnalyst;
          deps.hasMentoringBadInfluences = mod.hasMentoringBadInfluences;
        }),
      );
    }
    if (wantPressing && !deps.buildSquadPressingLeaderboard) {
      loaders.push(
        import('./pressingAndPositionInsights').then((mod) => {
          deps.buildSquadPressingLeaderboard = mod.buildSquadPressingLeaderboard;
          deps.formatSquadPressingForAnalyst = mod.formatSquadPressingForAnalyst;
        }),
      );
    }
    if (wantTacticalDepth && !deps.buildPlayVsInstructionsReport) {
      loaders.push(
        import('./tacticalPlayAndDepth').then((mod) => {
          deps.buildPlayVsInstructionsReport = mod.buildPlayVsInstructionsReport;
          deps.formatPlayVsInstructionsForAnalyst = mod.formatPlayVsInstructionsForAnalyst;
          deps.buildThreeTierSquadDepth = mod.buildThreeTierSquadDepth;
          deps.formatThreeTierDepthForAnalyst = mod.formatThreeTierDepthForAnalyst;
        }),
      );
    }
    if (wantCaptaincy && !deps.buildCaptaincyAudit) {
      loaders.push(
        import('./captaincyAudit').then((mod) => {
          deps.buildCaptaincyAudit = mod.buildCaptaincyAudit;
          deps.formatCaptaincyAuditForAnalyst = mod.formatCaptaincyAuditForAnalyst;
        }),
      );
    }
    if (wantMedicalFitness && !deps.buildSquadMedicalFitnessReport) {
      loaders.push(
        import('./squadMedicalFitness').then((mod) => {
          deps.buildSquadMedicalFitnessReport = mod.buildSquadMedicalFitnessReport;
          deps.formatMedicalInjurySummary = mod.formatMedicalInjurySummary;
          deps.formatMedicalReadinessForAnalyst = mod.formatMedicalReadinessForAnalyst;
          deps.normalizeFitnessPercent = mod.normalizeFitnessPercent;
        }),
      );
    }
    if (wantKnowledge && !deps.buildLiveKnowledgeGroundingBlock) {
      loaders.push(
        import('./knowledgeGrounding').then((mod) => {
          deps.buildLiveKnowledgeGroundingBlock = mod.buildLiveKnowledgeGroundingBlock;
        }),
      );
    }

    if (loaders.length > 0) {
      await Promise.all(loaders);
      if (signal?.aborted) return false;
    }
    return true;
  };

  return {
    deps,
    assemble(queryState: LiveAnalystStateInput): string {
      const step = prepareRecruitmentStep(queryState);
      const recruitmentBlock =
        step.kind === 'none'
          ? null
          : step.kind === 'ready'
            ? step.block
            : deps.evaluateAndEnrichAnalystShortlist
              ? step.buildBlock(deps.evaluateAndEnrichAnalystShortlist(step.evalInput))
              : null;
      return finalizePerTurnBlocks(queryState, recruitmentBlock);
    },
    async assembleAsync(
      queryState: LiveAnalystStateInput,
      asyncOptions: LiveAnalystContextAsyncOptions = {},
    ): Promise<string | null> {
      if (asyncOptions.signal?.aborted) return null;
      const needsRecruitmentTurnDeps =
        effectiveShortlistTargets.length > 0 ||
        (queryState.recruitmentCases?.length ?? 0) > 0 ||
        Boolean(activeOffersLine);
      if (needsRecruitmentTurnDeps) {
        const ml = asyncOptions.moduleLoaders;
        const turnRecruitmentLoaders: Array<Promise<void>> = [];
        if (!deps.detectShortlistQueryContext) {
          turnRecruitmentLoaders.push(
            (ml?.loadShortlistAnalystContext ?? (() => import('./shortlistAnalystContext')))().then(
              (mod) => {
                deps.detectShortlistQueryContext = mod.detectShortlistQueryContext;
                deps.buildCompactShortlistSummaryBlock = mod.buildCompactShortlistSummaryBlock;
                deps.buildShortlistAnalystBlock = mod.buildShortlistAnalystBlock;
              },
            ),
          );
        }
        if (!deps.hasWarmShortlistEvaluationCache) {
          turnRecruitmentLoaders.push(
            (ml?.loadShortlistAdviceEngine ?? (() => import('./shortlistAdviceEngine')))().then(
              (mod) => {
                deps.hasWarmShortlistEvaluationCache = mod.hasWarmShortlistEvaluationCache;
              },
            ),
          );
        }
        if (!deps.evaluateAndEnrichAnalystShortlistAsync) {
          turnRecruitmentLoaders.push(
            (
              ml?.loadAnalystRecruitmentHelpers ?? (() => import('./analystRecruitmentHelpers'))
            )().then((mod) => {
              deps.resolveAnalystBudgetLedger = mod.resolveAnalystBudgetLedger;
              deps.resolveAnalystShortlistPool = mod.resolveAnalystShortlistPool;
              deps.evaluateAndEnrichAnalystShortlist = mod.evaluateAndEnrichAnalystShortlist;
              deps.evaluateAndEnrichAnalystShortlistAsync =
                mod.evaluateAndEnrichAnalystShortlistAsync;
              deps.buildAnalystWindowTransferPlan = mod.buildAnalystWindowTransferPlan;
            }),
          );
        }
        if (effectiveShortlistTargets.length > 0 && !deps.applyAgentQuotesToTargets) {
          turnRecruitmentLoaders.push(
            (ml?.loadShortlistAgentQuotes ?? (() => import('./shortlistAgentQuotes')))().then(
              (mod) => {
                deps.applyAgentQuotesToTargets = mod.applyAgentQuotesToTargets;
                deps.formatAgentQuotesForAnalyst = mod.formatAgentQuotesForAnalyst;
                deps.readShortlistAgentQuotes = mod.readShortlistAgentQuotes;
              },
            ),
          );
        }
        if (turnRecruitmentLoaders.length > 0) {
          await Promise.all(turnRecruitmentLoaders);
          if (asyncOptions.signal?.aborted) return null;
        }
      }
      const step = prepareRecruitmentStep(queryState);
      let recruitmentBlock: PriorityContextBlock | null = null;
      if (step.kind === 'ready') {
        recruitmentBlock = step.block;
      } else if (step.kind === 'eval' && deps.evaluateAndEnrichAnalystShortlistAsync) {
        const shortlistAudit = await deps.evaluateAndEnrichAnalystShortlistAsync(
          step.evalInput,
          asyncOptions,
        );
        if (shortlistAudit === null || asyncOptions.signal?.aborted) return null;
        recruitmentBlock = step.buildBlock(shortlistAudit);
      }
      if (asyncOptions.signal?.aborted) return null;
      const loaded = await loadPerTurnAsyncDeps(queryState, recruitmentBlock, asyncOptions.signal);
      if (!loaded || asyncOptions.signal?.aborted) return null;
      return finalizePerTurnBlocks(queryState, recruitmentBlock);
    },
  };
}

function resolveLiveAnalystAssemblerOrEmpty(
  state: LiveAnalystStateInput,
  deps: LiveAnalystDomainDeps,
): { emptyContext: string } | { emptyContext: null; assembler: CachedAnalystAssembler } {
  const {
    players,
    matches,
    hydratedFmSave,
    staff,
    trackedTargets,
    importedScoutingTargets,
    activeShape = '4-3-3 DM Wide',
    customSlots = [],
  } = state;

  const currencySymbol =
    resolveCurrencySymbol(
      state.balance,
      state.wageSpend,
      hydratedFmSave?.balanceLabel,
      hydratedFmSave?.wageComplianceLabel,
      state.currencySymbol,
    ) ?? DEFAULT_CURRENCY_SYMBOL;
  const hasSaveOrSquad = players.length > 0 || Boolean(hydratedFmSave);
  const initialBlocks: PriorityContextBlock[] = [
    {
      id: 'core_rules',
      tier: 'P0',
      fullText: [
        '=== FM27 DUAL-PHASE STRUCTURAL & DATA-TRUTH CORE RULES ===',
        '- Dual-Phase IP/OOP ONLY: every outfield slot uses separate In-Possession (IP) and Out-of-Possession (OOP) roles from the 79-role FM27 catalog; NEVER cite retired FM24 roles or legacy Defend/Support/Attack duties.',
        '- Provenance: separate verified FM27 game mechanics (grounded per active save build below) from personal tactical heuristics in the dedicated PERSONAL PLAYBOOK section.',
        '- Truth: ZERO raw CA/PA; match War Room XI, 100%-Fit XI, Last-Match Tactic, Governance/Promises, Transfers Action Plan & PosFam; NEVER put SURPLUS/Sell players on bench when cover exists; NEVER loan Promote-to-Backup youth; cite full season stats (Apps, Mins, G/xG, A/xA, Rt).',
      ].join('\n'),
    },
  ];

  if (!hasSaveOrSquad) {
    const blocks = [
      ...initialBlocks,
      {
        id: 'awaiting_save',
        tier: 'P0' as const,
        fullText:
          '=== CURRENT APP STATE: AWAITING .FM SAVE OR EXPORT IMPORT ===\nNo .fm save or squad export loaded yet (0 players, 0 matches). Answer tactically using verified FM27 Dual-Phase IP/OOP mechanics without inventing fake players.',
      },
    ];
    if (
      deps.getActivePlaybook &&
      deps.readPersonalPlaybookStore &&
      deps.formatActivePlaybookForAnalyst
    ) {
      const activePlaybook = deps.getActivePlaybook(deps.readPersonalPlaybookStore(state.storage));
      blocks.push({
        id: 'personal_playbook',
        tier: 'P1',
        fullText: deps.formatActivePlaybookForAnalyst(activePlaybook, 700),
        compactText: deps.formatActivePlaybookForAnalyst(activePlaybook, 240),
      });
    }
    if (state.userQuery?.trim()) {
      const kb = buildKnowledgeGroundingContextBlock(
        {
          userQuery: state.userQuery,
          activeBuild: null,
          compatibilityLevel: null,
          maxEntries: 2,
          maxChars: 900,
        },
        deps.buildLiveKnowledgeGroundingBlock,
      );
      if (kb) blocks.push(kb);
    }
    return {
      emptyContext: assemblePriorityBudgetedContext(
        blocks,
        MAX_LIVE_ANALYST_CONTEXT_CHARS,
        LIVE_ANALYST_SOFT_MAX_CHARS,
      ),
    };
  }

  if (state.storage === null) {
    return {
      emptyContext: null,
      assembler: createCachedAnalystAssembler(state, currencySymbol, initialBlocks, deps),
    };
  }

  const effectiveStorage = state.storage ?? resolveBrowserStorage();
  const storageValues = ANALYST_STORAGE_KEYS.map((k) => readRawStorageKey(effectiveStorage, k));
  const cacheKey: AnalystSnapshotCacheKey = {
    scalars: [
      state.clubName,
      state.managerName,
      state.saveDate,
      state.nextFixture,
      state.leagueStandingSub,
      state.wageSpend,
      state.balance,
      currencySymbol,
      players,
      players.length,
      matches,
      matches.length,
      hydratedFmSave,
      hydratedFmSave?.decodedPayload,
      staff,
      staff?.length ?? 0,
      trackedTargets,
      trackedTargets?.length ?? 0,
      importedScoutingTargets,
      importedScoutingTargets?.length ?? 0,
      state.latestJourneyReport ?? null,
      activeShape,
      state.customTacticPresets,
      state.activeTacticPresetId,
      state.selectedSavedTacticIndex,
      state.applyToAnalystOnly,
      state.activeLineupOverride,
      state.liveGovernance,
      state.liveLastMatchTactic,
      state.priorSnapshots,
    ],
    customSlots,
    storageValues,
  };
  const existingEntry = effectiveStorage
    ? analystSnapshotCacheByStorage.get(effectiveStorage)
    : defaultNoStorageSnapshotCache;
  let assembler: CachedAnalystAssembler;
  if (existingEntry && isSameAnalystSnapshotKey(existingEntry.key, cacheKey)) {
    assembler = existingEntry.assemble;
    Object.assign(assembler.deps, deps);
  } else {
    const snapshotState = effectiveStorage
      ? { ...state, storage: createPrefetchedStorage(effectiveStorage, storageValues) }
      : state;
    assembler = createCachedAnalystAssembler(snapshotState, currencySymbol, initialBlocks, deps);
    const nextEntry: CachedAnalystSnapshotEntry = { key: cacheKey, assemble: assembler };
    if (effectiveStorage) analystSnapshotCacheByStorage.set(effectiveStorage, nextEntry);
    else defaultNoStorageSnapshotCache = nextEntry;
  }
  return { emptyContext: null, assembler };
}

export function buildLiveTacticalAnalystContextWithDeps(
  state: LiveAnalystStateInput,
  deps: LiveAnalystDomainDeps,
): string {
  const resolved = resolveLiveAnalystAssemblerOrEmpty(state, deps);
  if (resolved.emptyContext !== null) return resolved.emptyContext;
  return resolved.assembler.assemble(state);
}

async function loadSnapshotDomainDeps(
  state: LiveAnalystStateInput,
  asyncOptions: LiveAnalystContextAsyncOptions = {},
): Promise<LiveAnalystDomainDeps | null> {
  const signal = asyncOptions.signal;
  const ml = asyncOptions.moduleLoaders;
  const deps: LiveAnalystDomainDeps = {};
  const hydrated = state.hydratedFmSave ?? null;
  const decoded = hydrated?.decodedPayload ?? null;
  const players = state.players;
  const hasSaveOrSquad = players.length > 0 || Boolean(hydrated);
  const loaders: Array<Promise<void>> = [];

  loaders.push(
    (ml?.loadPersonalPlaybook ?? (() => import('./personalPlaybook')))().then((mod) => {
      deps.formatActivePlaybookForAnalyst = mod.formatActivePlaybookForAnalyst;
      deps.getActivePlaybook = mod.getActivePlaybook;
      deps.readPersonalPlaybookStore = mod.readPersonalPlaybookStore;
    }),
  );

  if (!hasSaveOrSquad) {
    if (state.userQuery?.trim()) {
      loaders.push(
        import('./knowledgeGrounding').then((mod) => {
          deps.buildLiveKnowledgeGroundingBlock = mod.buildLiveKnowledgeGroundingBlock;
        }),
      );
    }
  } else {
    if (players.length > 0) {
      loaders.push(
        import('./fmSyncEngine').then((mod) => {
          deps.buildDynamicSetPieceRoutines = mod.buildDynamicSetPieceRoutines;
        }),
        import('./playerCardAnalysis').then((mod) => {
          deps.getBestIpRoleFitForPlayer = mod.getBestIpRoleFitForPlayer;
        }),
      );
    }
    loaders.push(
      (ml?.loadBestXiSolver ?? (() => import('./bestXiSolver')))().then((mod) => {
        deps.applyCustomSlotOverrides = mod.applyCustomSlotOverrides;
        deps.isSuspensionActiveForCompetition = mod.isSuspensionActiveForCompetition;
        deps.solveBestXiWarRoomAndFullFit = mod.solveBestXiWarRoomAndFullFit;
      }),
    );
    if ((decoded?.tactics?.length ?? 0) > 0) {
      loaders.push(
        (ml?.loadPitchTacticHelpers ?? (() => import('./pitchTacticHelpers')))().then((mod) => {
          deps.resolveActiveSavedTacticIndex = mod.resolveActiveSavedTacticIndex;
        }),
      );
    }
    loaders.push(
      (ml?.loadTransferAudit ?? (() => import('./transferAudit')))().then((mod) => {
        deps.buildSquadTransferAudit = mod.buildSquadTransferAudit;
        deps.buildTransferAuditLeagueContext = mod.buildTransferAuditLeagueContext;
      }),
      (ml?.loadLoanWatch ?? (() => import('./loanWatch')))().then((mod) => {
        deps.buildLoanWatchSummary = mod.buildLoanWatchSummary;
        deps.formatLoanWatchForAnalyst = mod.formatLoanWatchForAnalyst;
      }),
    );
    const needsGovernanceAndTactics = Boolean(
      decoded ||
      state.liveGovernance ||
      hydrated?.governance ||
      state.liveLastMatchTactic ||
      hydrated?.lastMatchTactic ||
      players.length > 0 ||
      (state.staff?.length ?? 0) > 0,
    );
    if (needsGovernanceAndTactics) {
      loaders.push(
        (ml?.loadClubGovernanceAndTactics ?? (() => import('./clubGovernanceAndTactics')))().then(
          (mod) => {
            deps.buildClubGovernanceState = mod.buildClubGovernanceState;
            deps.buildLastMatchTacticBlueprint = mod.buildLastMatchTacticBlueprint;
            deps.formatActiveTransferOffersSummary = mod.formatActiveTransferOffersSummary;
            deps.formatAgentContractDiscussionsSummary = mod.formatAgentContractDiscussionsSummary;
            deps.formatBoardRequestsSummary = mod.formatBoardRequestsSummary;
            deps.formatCaptaincySummary = mod.formatCaptaincySummary;
            deps.formatPendingContractRenewalsSummary = mod.formatPendingContractRenewalsSummary;
            deps.formatPlayerPressingSummary = mod.formatPlayerPressingSummary;
            deps.formatPlayerTrainingPlanBadge = mod.formatPlayerTrainingPlanBadge;
            deps.formatStaffScoutingKnowledgeSummary = mod.formatStaffScoutingKnowledgeSummary;
          },
        ),
      );
    }
    if (decoded) {
      loaders.push(
        (ml?.loadBinaryDictionary ?? (() => import('./fm27BinaryDictionary')))().then((mod) => {
          deps.loadFm27BinaryDictionary = mod.loadFm27BinaryDictionary;
        }),
      );
    }
    if (decoded || state.liveLastMatchTactic || hydrated?.lastMatchTactic) {
      loaders.push(
        (ml?.loadTacticRoleInference ?? (() => import('./fm27TacticRoleInference')))().then(
          (mod) => {
            deps.buildTacticOverrideKey = mod.buildTacticOverrideKey;
            deps.getSlotPositionBucket = mod.getSlotPositionBucket;
            deps.loadTacticRoleOverrides = mod.loadTacticRoleOverrides;
          },
        ),
      );
    }
    if ((decoded?.upcomingFixtures?.length ?? 0) > 0 || Boolean(decoded?.nextOpponentScout)) {
      loaders.push(
        (ml?.loadFixtureRunIn ?? (() => import('./fixtureRunIn')))().then((mod) => {
          deps.buildFixtureRunInSummary = mod.buildFixtureRunInSummary;
          deps.formatMatchPrepContextForAnalyst = mod.formatMatchPrepContextForAnalyst;
          deps.isMatchPrepQuery = mod.isMatchPrepQuery;
        }),
      );
      if ((decoded?.upcomingFixtures?.length ?? 0) > 0) {
        loaders.push(
          (ml?.loadGuidanceRegistry ?? (() => import('../data/fm27GuidanceRegistry')))().then(
            (mod) => {
              deps.guidanceRegistry = mod.FM27_GUIDANCE_REGISTRY;
            },
          ),
        );
      }
    }
    const effectiveStorage =
      state.storage === null ? null : (state.storage ?? resolveBrowserStorage());
    const hasStoredAgentQuotes = Boolean(
      readRawStorageKey(effectiveStorage, SHORTLIST_AGENT_QUOTES_KEY),
    );
    const hasShortlistTargets =
      resolveAnalystInGameShortlist(decoded, hydrated).length > 0 ||
      (state.trackedTargets?.length ?? 0) > 0 ||
      (state.importedScoutingTargets?.length ?? 0) > 0;
    const hasBudgetLedgerInputs = Boolean(
      decoded?.agreedDeals?.length ||
      hydrated?.agreedDeals?.length ||
      decoded?.activeTransferOffers?.length ||
      state.priorSnapshots?.length ||
      decoded?.finances ||
      hydrated?.balanceLabel,
    );
    if (hasShortlistTargets || hasStoredAgentQuotes) {
      loaders.push(
        (ml?.loadShortlistAgentQuotes ?? (() => import('./shortlistAgentQuotes')))().then((mod) => {
          deps.applyAgentQuotesToTargets = mod.applyAgentQuotesToTargets;
          deps.formatAgentQuotesForAnalyst = mod.formatAgentQuotesForAnalyst;
          deps.readShortlistAgentQuotes = mod.readShortlistAgentQuotes;
        }),
      );
    }
    if (hasShortlistTargets || hasBudgetLedgerInputs) {
      loaders.push(
        (ml?.loadAnalystRecruitmentHelpers ?? (() => import('./analystRecruitmentHelpers')))().then(
          (mod) => {
            deps.resolveAnalystBudgetLedger = mod.resolveAnalystBudgetLedger;
            deps.resolveAnalystShortlistPool = mod.resolveAnalystShortlistPool;
            deps.evaluateAndEnrichAnalystShortlist = mod.evaluateAndEnrichAnalystShortlist;
            deps.evaluateAndEnrichAnalystShortlistAsync =
              mod.evaluateAndEnrichAnalystShortlistAsync;
            deps.buildAnalystWindowTransferPlan = mod.buildAnalystWindowTransferPlan;
          },
        ),
      );
    }
    // Always dynamically load save compatibility helpers so activeFmsaveVersion and
    // scope lines match the synchronous builder even when decoded.meta is omitted.
    loaders.push(
      import('./fm27SaveCompatibility').then((mod) => {
        deps.resolveSaveCompatibility = mod.resolveSaveCompatibility;
        deps.formatSaveCompatibilityForAnalyst = mod.formatSaveCompatibilityForAnalyst;
        deps.resolveFm27PatchLabel = mod.resolveFm27PatchLabel;
        deps.resolveFmsaveVersion = mod.resolveFmsaveVersion;
      }),
    );
    if ((decoded?.sponsorships?.length ?? 0) > 0 || (decoded?.monthlyFinances?.length ?? 0) > 0) {
      loaders.push(
        import('./clubFinances').then((mod) => {
          deps.buildCashflowLedgerSummary = mod.buildCashflowLedgerSummary;
          deps.buildSponsorshipPanelRows = mod.buildSponsorshipPanelRows;
          deps.filterUsableSponsorshipDeals = mod.filterUsableSponsorshipDeals;
        }),
      );
    }
    if (players.length > 0 || decoded?.finances) {
      loaders.push(
        import('./projectedWageRoom').then((mod) => {
          deps.buildProjectedWageRoomSummary = mod.buildProjectedWageRoomSummary;
          deps.formatProjectedWageRoomForAnalyst = mod.formatProjectedWageRoomForAnalyst;
        }),
      );
    }
    if ((state.staff?.length ?? 0) > 0 || (decoded?.staff?.length ?? 0) > 0) {
      loaders.push(
        import('./staffRatings').then((mod) => {
          deps.buildUnifiedStaffMatrix = mod.buildUnifiedStaffMatrix;
          deps.classifyStaffDepartment = mod.classifyStaffDepartment;
          deps.computeWeeklyStaffPayroll = mod.computeWeeklyStaffPayroll;
          deps.formatStaffJobRatings = mod.formatStaffJobRatings;
          deps.formatStars = mod.formatStars;
          deps.formatWeeklyStaffPayroll = mod.formatWeeklyStaffPayroll;
          deps.getStaffHeadlineDisplay = mod.getStaffHeadlineDisplay;
          deps.isStaffContractExpiringSoon = mod.isStaffContractExpiringSoon;
          deps.PREFERRED_JOB_AFFINITY_CAPTION = mod.PREFERRED_JOB_AFFINITY_CAPTION;
        }),
        import('./hydrateStaff').then((mod) => {
          deps.hydrateStaff = mod.hydrateStaff;
        }),
      );
    }
    if ((decoded?.jobVacancies?.length ?? 0) > 0) {
      loaders.push(
        import('./jobVacancies').then((mod) => {
          deps.normalizeJobVacancy = mod.normalizeJobVacancy;
          deps.normalizePositiveClubReputation = mod.normalizePositiveClubReputation;
        }),
      );
    }
    if (decoded?.training || decoded?.setPieces) {
      loaders.push(
        import('./trainingPlanner').then((mod) => {
          deps.buildDecodedTrainingSummary = mod.buildDecodedTrainingSummary;
          deps.formatDecodedSetPiecesSummary = mod.formatDecodedSetPiecesSummary;
        }),
      );
    }
    if (players.length > 0 && (state.liveGovernance || hydrated?.governance || decoded)) {
      loaders.push(
        import('./captaincyAudit').then((mod) => {
          deps.buildCaptaincyAudit = mod.buildCaptaincyAudit;
          deps.formatCaptaincyAuditForAnalyst = mod.formatCaptaincyAuditForAnalyst;
        }),
      );
    }
    const hasActiveInjuries =
      (decoded?.activeInjuries?.length ?? 0) > 0 ||
      players.some((p) => isMatchdayEligibleSquadPlayer(p) && p.status === 'Injured');
    if (hasActiveInjuries || (players.length > 0 && isMedicalFitnessQuery(state.userQuery))) {
      loaders.push(
        import('./squadMedicalFitness').then((mod) => {
          deps.buildSquadMedicalFitnessReport = mod.buildSquadMedicalFitnessReport;
          deps.formatMedicalInjurySummary = mod.formatMedicalInjurySummary;
          deps.formatMedicalReadinessForAnalyst = mod.formatMedicalReadinessForAnalyst;
          deps.normalizeFitnessPercent = mod.normalizeFitnessPercent;
        }),
      );
    }
  }

  if (loaders.length > 0) {
    await Promise.all(loaders);
    if (signal?.aborted) return null;
  }
  return deps;
}

/**
 * Time-sliced cancellable counterpart to `buildLiveTacticalAnalystContext` (R873).
 * Dynamically imports domain modules only when needed by save state or query intent,
 * shares the snapshot cache with the synchronous builder, and returns `null` if aborted.
 */
export async function buildLiveTacticalAnalystContextAsync(
  state: LiveAnalystStateInput,
  asyncOptions: LiveAnalystContextAsyncOptions = {},
): Promise<string | null> {
  if (asyncOptions.signal?.aborted) return null;
  const deps = await loadSnapshotDomainDeps(state, asyncOptions);
  if (deps === null || asyncOptions.signal?.aborted) return null;
  const resolved = resolveLiveAnalystAssemblerOrEmpty(state, deps);
  if (resolved.emptyContext !== null) return resolved.emptyContext;
  return resolved.assembler.assembleAsync(state, asyncOptions);
}

/**
 * Formats the multi-turn conversation history so the Tactical Analyst remembers
 * every question, tactical debate, player role change, screenshot audit, and
 * action plan from earlier turns in the session.
 */
export function buildConversationTranscript(
  turns: AnalystChatHistoryTurn[],
  maxTurns = 14,
): Array<{ role: 'user' | 'assistant'; text: string }> {
  const recent = turns.slice(-maxTurns);
  return recent.map((t) => {
    if (t.role === 'user') {
      const attachmentNote =
        t.imageNames && t.imageNames.length > 0
          ? `[Attached in this turn: ${t.imageNames.join(', ')}]\n`
          : '';
      const raw = `${attachmentNote}${t.userText || ''}`.trim();
      return {
        role: 'user',
        text: raw.length > 4500 ? `${raw.slice(0, 4500)}…` : raw,
      };
    }

    const header = t.screenDetected
      ? `[Detected Context: ${t.screenDetected} | In-Game Date: ${formatDisplayDate(t.inGameDate)}]`
      : '';
    const body = t.analysisMarkdown ? t.analysisMarkdown.trim() : '';
    const tailParts: string[] = [];
    if (t.sourceCitations && t.sourceCitations.length > 0) {
      tailParts.push(`Sources: ${t.sourceCitations.join('; ')}`);
    }
    if (t.immediateClicks && t.immediateClicks.length > 0) {
      tailParts.push(
        `3 Immediate Clicks Recommended:\n${t.immediateClicks
          .map((c, idx) => `${idx + 1}. ${c}`)
          .join('\n')}`,
      );
    }
    if (t.playerUpdatesApplied && t.playerUpdatesApplied.length > 0) {
      tailParts.push(`[Squad DB Updated: ${t.playerUpdatesApplied.slice(0, 10).join(', ')}]`);
    }

    const parts = [header, body, ...tailParts].filter((part) => part.length > 0);
    const combined = parts.join('\n\n').trim();
    const MAX_ASSISTANT_TURN_CHARS = 5500;
    if (combined.length <= MAX_ASSISTANT_TURN_CHARS) {
      return {
        role: 'assistant',
        text: combined,
      };
    }

    const tail = tailParts.join('\n\n');
    const prefixParts = header ? [header] : [];
    const suffixParts = tail ? [tail] : [];
    const fixedOverhead =
      [...prefixParts, ...suffixParts].join('\n\n').length +
      (prefixParts.length > 0 ? 2 : 0) +
      (suffixParts.length > 0 ? 2 : 0);
    const bodyBudget = MAX_ASSISTANT_TURN_CHARS - fixedOverhead;
    if (body && bodyBudget > 16) {
      const trimmedBody = `${body.slice(0, bodyBudget - 1).trimEnd()}…`;
      const assembled = [...prefixParts, trimmedBody, ...suffixParts].join('\n\n').trim();
      return {
        role: 'assistant',
        text:
          assembled.length <= MAX_ASSISTANT_TURN_CHARS
            ? assembled
            : `${assembled.slice(0, MAX_ASSISTANT_TURN_CHARS - 1)}…`,
      };
    }

    const fallbackWithoutBody = [...prefixParts, ...suffixParts].join('\n\n').trim();
    return {
      role: 'assistant',
      text:
        fallbackWithoutBody.length > 0 && fallbackWithoutBody.length <= MAX_ASSISTANT_TURN_CHARS
          ? fallbackWithoutBody
          : `${combined.slice(0, MAX_ASSISTANT_TURN_CHARS - 1)}…`,
    };
  });
}

/**
 * Applies structured player updates returned by the Tactical Analyst during chat
 * (including IP/OOP tactical role changes, squad status changes, condition, stats, and notes).
 */
/**
 * Increments a player's appearance count string cleanly:
 * - "12" -> "13"
 * - "12 (2)" -> "13 (2)"
 * - "12 (2) (+1)" -> "13 (2)"
 * - "--" / "" / non-numeric -> "1"
 */
export function incrementPlayerApps(apps: string | number | null | undefined): string {
  if (typeof apps === 'number' && Number.isFinite(apps)) {
    return String(Math.max(0, Math.trunc(apps)) + 1);
  }
  const raw = typeof apps === 'string' ? apps.trim() : '';
  const match = raw.match(/^(\d+)(\s*\(\d+\))?(?:\s*\(\+\d+\))*$/);
  if (!match) {
    return '1';
  }
  const starts = Number.parseInt(match[1], 10);
  const subsSuffix = match[2] ?? '';
  return `${starts + 1}${subsSuffix}`;
}

function tokenizeFoldedName(folded: string): string[] {
  return folded.split(/\s+/).filter(Boolean);
}

function hasWholeTokenContainment(aTokens: string[], bTokens: string[]): boolean {
  if (aTokens.length === 0 || bTokens.length === 0) return false;
  const [shorter, longer] =
    aTokens.length <= bTokens.length ? [aTokens, bTokens] : [bTokens, aTokens];
  const longerSet = new Set(longer);
  return shorter.every((token) => longerSet.has(token));
}

function isGivenNameCompatible(targetParts: string[], playerParts: string[]): boolean {
  if (targetParts.length === 1) return true;
  if (playerParts.length < 2) return false;
  const targetGiven = targetParts[0].replace(/\.+$/, '');
  const playerGiven = playerParts[0].replace(/\.+$/, '');
  if (!targetGiven || !playerGiven) return false;
  if (targetGiven === playerGiven) return true;
  if (targetGiven.length === 1 && playerGiven.startsWith(targetGiven)) return true;
  if (playerGiven.length === 1 && targetGiven.startsWith(playerGiven)) return true;
  return false;
}

function mergeAnalystPlayerUpdate(
  prev: AnalystPlayerUpdate,
  next: AnalystPlayerUpdate,
): AnalystPlayerUpdate {
  const prevNotes = prev.notes.trim();
  const nextNotes = next.notes.trim();
  const mergedNotes = nextNotes.length > 0 ? next.notes : prevNotes.length > 0 ? prev.notes : '';
  const sumOptional = (a?: number, b?: number): number | undefined =>
    a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
  const goalsAdded = sumOptional(prev.goalsAdded, next.goalsAdded);
  const assistsAdded = sumOptional(prev.assistsAdded, next.assistsAdded);
  const minutesAdded = sumOptional(prev.minutesAdded, next.minutesAdded);

  return {
    ...prev,
    name: next.name || prev.name,
    notes: mergedNotes,
    ...(next.ipRole !== undefined ? { ipRole: next.ipRole } : {}),
    ...(next.oopRole !== undefined ? { oopRole: next.oopRole } : {}),
    ...(next.status !== undefined ? { status: next.status } : {}),
    ...(next.condition !== undefined ? { condition: next.condition } : {}),
    ...(next.rating !== undefined && next.rating > 0 ? { rating: next.rating } : {}),
    ...(goalsAdded !== undefined ? { goalsAdded } : {}),
    ...(assistsAdded !== undefined ? { assistsAdded } : {}),
    ...(minutesAdded !== undefined ? { minutesAdded } : {}),
  };
}

export function applyAnalystPlayerUpdates(
  players: PlayerRecord[],
  updates: ExtendedPlayerAutoUpdate[],
): { updatedPlayers: PlayerRecord[]; matchedNames: string[] } {
  if (!updates || updates.length === 0 || players.length === 0) {
    return { updatedPlayers: players, matchedNames: [] };
  }

  const matchedNames: string[] = [];
  const indexedPlayers = players.map((player) => {
    const folded = foldLatinText(player.name);
    const parts = tokenizeFoldedName(folded);
    return { player, folded, parts, last: parts[parts.length - 1] || '' };
  });

  // Resolve each update to at most ONE best-matching squad player so shared surnames never collide
  const updateByPlayerId = new Map<string, AnalystPlayerUpdate>();
  for (const rawUpdate of updates) {
    const u = sanitizeAnalystPlayerUpdate(rawUpdate);
    if (!u) continue;
    const target = foldLatinText(u.name);
    if (!target) continue;
    const targetParts = tokenizeFoldedName(target);
    const targetLast = targetParts[targetParts.length - 1] || '';

    // 1. Exact full-name match
    let matched = indexedPlayers.find((p) => p.folded === target)?.player;

    // 2. Unique whole-token containment match (only when target is >= 4 chars)
    if (!matched && target.length >= 4) {
      const containMatches = indexedPlayers.filter((p) =>
        hasWholeTokenContainment(p.parts, targetParts),
      );
      if (containMatches.length === 1) {
        matched = containMatches[0].player;
      }
    }

    // 3. Unique exact surname match with given-name guard (surname >= 4 chars)
    if (!matched && targetLast.length >= 4) {
      const surnameMatches = indexedPlayers.filter(
        (p) => p.last === targetLast && isGivenNameCompatible(targetParts, p.parts),
      );
      if (surnameMatches.length === 1) {
        matched = surnameMatches[0].player;
      }
    }

    if (matched) {
      const existing = updateByPlayerId.get(matched.id);
      updateByPlayerId.set(matched.id, existing ? mergeAnalystPlayerUpdate(existing, u) : u);
    }
  }

  const finiteStat = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : 0;

  const updatedPlayers = players.map((player) => {
    const match = updateByPlayerId.get(player.id);
    if (!match) return player;

    const addGoals = match.goalsAdded ?? 0;
    const addAssists = match.assistsAdded ?? 0;
    const addMinutes = match.minutesAdded ?? 0;
    const trimmedNotes = match.notes.trim();

    const nextRating =
      typeof match.rating === 'number' && match.rating > 0 ? match.rating : player.rating;
    const nextGoals = addGoals > 0 ? finiteStat(player.goals) + addGoals : player.goals;
    const nextAssists = addAssists > 0 ? finiteStat(player.assists) + addAssists : player.assists;
    const nextMinutes = addMinutes > 0 ? finiteStat(player.minutes) + addMinutes : player.minutes;
    const nextApps = addMinutes > 0 ? incrementPlayerApps(player.apps) : player.apps;
    const nextIpRole = match.ipRole ?? player.ipRole;
    const nextOopRole = match.oopRole ?? player.oopRole;
    const nextStatus = match.status ?? player.status;
    const nextCondition = match.condition ?? player.condition;
    const nextNotes = trimmedNotes.length > 0 ? trimmedNotes : player.notes;

    const didChange =
      nextRating !== player.rating ||
      nextGoals !== player.goals ||
      nextAssists !== player.assists ||
      nextMinutes !== player.minutes ||
      nextApps !== player.apps ||
      nextIpRole !== player.ipRole ||
      nextOopRole !== player.oopRole ||
      nextStatus !== player.status ||
      nextCondition !== player.condition ||
      nextNotes !== player.notes;

    if (!didChange) return player;

    if (!matchedNames.includes(player.name)) {
      matchedNames.push(player.name);
    }

    return {
      ...player,
      rating: nextRating,
      goals: nextGoals,
      assists: nextAssists,
      minutes: nextMinutes,
      apps: nextApps,
      ipRole: nextIpRole,
      oopRole: nextOopRole,
      status: nextStatus,
      condition: nextCondition,
      notes: nextNotes,
    };
  });

  return { updatedPlayers, matchedNames };
}
