import { MatchLogEntry, PlayerRecord, RecruitmentCase, StaffRecord } from '../types/fm27';
import type { CustomTacticPreset } from '../services/fmStorage';
import type { SaveHistoryPoint } from '../services/saveCache';
import type {
  ClubGovernanceState,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
} from '../types/fmSave';
import type {
  applyCustomSlotOverrides as ApplyCustomSlotOverridesFn,
  BestXiResult,
  CustomSlotOverride,
  FormationPresetKey,
  isSuspensionActiveForCompetition as IsSuspensionActiveForCompetitionFn,
  solveBestXi as SolveBestXiFn,
} from './bestXiSolver';
import type {
  buildSquadTransferAudit as BuildSquadTransferAuditFn,
  buildTransferAuditLeagueContext as BuildTransferAuditLeagueContextFn,
  PositionBucketCode,
  SquadTransferAuditSummary as SquadTransferAudit,
} from './transferAudit';
import { computeCompetitiveSummary } from './competitiveSummary';
import type { HydratedSaveState } from './fmSaveHydrator';
import {
  deriveFootballSeasonLabel,
  extractMatchSeasons,
  findRematchMemoryMatches,
  formatBucketCompactSummary,
  normalizeManagerNote,
  summarizeMatchesByScope,
} from './matchScopeHelpers';
import { foldLatinText } from './playerSurname';
import {
  formatActiveTransferOffersSummary,
  formatAgreedDealsSummary,
} from './activeTransferOffersSummary';
import type {
  buildClubGovernanceState as BuildClubGovernanceStateFn,
  buildLastMatchTacticBlueprint as BuildLastMatchTacticBlueprintFn,
  formatPlayerMoraleLabel as FormatPlayerMoraleLabelFn,
} from './clubGovernanceAndTactics';
import type {
  buildFixtureRunInSummary as BuildFixtureRunInSummaryFn,
  computeManagedXiOutfieldProfile as ComputeManagedXiOutfieldProfileFn,
  FixtureRunInSummary,
  ManagedXiOutfieldAttributeGroups,
} from './fixtureRunIn';
import { type AnalystCitationSection, normalizeAnalystCitations } from './analystCitations';
import type { loadTacticRoleOverrides as LoadTacticRoleOverridesFn } from './fm27TacticRoleInference';
import type { loadFm27BinaryDictionary as LoadFm27BinaryDictionaryFn } from './fm27BinaryDictionary';
import type { StorageLike } from './browserStorage';
import type { resolveActiveSavedTacticIndex as ResolveActiveSavedTacticIndexFn } from './pitchTacticHelpers';
import type { Fm27KnowledgeEntry } from '../data/fm27KnowledgeBase';
import type { FM27_GUIDANCE_REGISTRY as Fm27GuidanceRegistryType } from '../data/fm27GuidanceRegistry';
import { checkFm27ResponseWarnings } from './fm27AccuracyCheck';
import {
  formatCompactMoney,
  formatCompactWeeklyWage,
  formatCompactWeeklyWageOrZero,
  formatDisplayDate,
  formatMonthlyMoney,
  formatPlayedMinutes,
  formatSignedWeeklyWageDelta,
  formatStarRating,
  MISSING_VALUE,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from './formatting';
import { VERIFICATION_TIER_META } from './metricExplainers';
import type {
  hasWarmShortlistEvaluationCache as HasWarmShortlistEvaluationCacheFn,
  mapExactSlotToBucketCode as MapExactSlotToBucketCodeFn,
  ShortlistAuditSummary,
} from './shortlistAdviceEngine';
import { classifyExactPositionSlot } from './recruitmentHelpers';
import type {
  countRealisticLoanCandidates as CountRealisticLoanCandidatesFn,
  detectShortlistQueryContext as DetectShortlistQueryContextFn,
  formatShortlistRealismTokens as FormatShortlistRealismTokensFn,
  formatShortlistTargetAttributes as FormatShortlistTargetAttributesFn,
  formatWindowTransferPlanLines as FormatWindowTransferPlanLinesFn,
  isRawTargetExcludedByAgentQuote as IsRawTargetExcludedByAgentQuoteFn,
  readShortlistTargetAttribute as ReadShortlistTargetAttributeFn,
} from './shortlistAnalystContext';
import type {
  buildAnalystWindowTransferPlan as BuildAnalystWindowTransferPlanFn,
  evaluateAndEnrichAnalystShortlist as EvaluateAndEnrichAnalystShortlistFn,
  evaluateAndEnrichAnalystShortlistAsync as EvaluateAndEnrichAnalystShortlistAsyncFn,
  resolveAnalystBudgetLedger as ResolveAnalystBudgetLedgerFn,
  resolveAnalystShortlistPool as ResolveAnalystShortlistPoolFn,
} from './analystRecruitmentHelpers';
import type { ChatTurnPayload } from '../services/chatStorage';
import { getActivePlaybookMeta, readPersonalPlaybookStore } from './personalPlaybookMeta';
import type {
  applyAgentQuotesToTargets as ApplyAgentQuotesToTargetsFn,
  formatAgentQuoteBadge as FormatAgentQuoteBadgeFn,
  getAgentQuoteForTarget as GetAgentQuoteForTargetFn,
  readShortlistAgentQuotes as ReadShortlistAgentQuotesFn,
  ShortlistAgentQuoteMap,
} from './shortlistAgentQuotes';
import {
  formatFinancialRunwayMonthsLabel,
  isVerifiedIncomingLoanPlayer,
  partitionAnalystSquad,
  resolveAnalystInGameShortlist,
  resolveAnalystLoansOut,
  selectActiveFirstTeamSolverPool,
  SHORTLIST_INTENT_PATTERN,
} from './analystContextGuards';
import { scrubRawCaPaTokens } from './caPaPrivacy';
import { loadPersistedClubDnaWeights } from './clubDnaEngine';
import { resolvePlayerContractMonthsLeft } from './contractExpiryHelper';
import {
  canRenewPlayerContract,
  isLoanedOutSquadPlayer,
  resolveClubWeeklyWageShare,
} from './loanSemantics';
import type {
  buildLoanWatchSummary as BuildLoanWatchSummaryFn,
  formatLoanWatchForAnalyst as FormatLoanWatchForAnalystFn,
} from './loanWatch';

export type OfflineBriefingIntent =
  | 'player_evaluation'
  | 'shortlist_and_recruitment'
  | 'staff_review'
  | 'tactics_and_xi'
  | 'contracts_and_transfers'
  | 'injuries_and_availability'
  | 'fixture_run_in_and_opponent'
  | 'training_focus'
  | 'morale_and_promises'
  | 'set_pieces'
  | 'form_and_finances'
  | 'loan_watch'
  | 'season_recap'
  | 'playbook_guide'
  | 'full_briefing';

export interface PrecomputedSeasonRecapPayload {
  hasData: boolean;
  headline: string;
  formattedText: string;
  statsPending?: boolean;
}

export interface OfflineBriefingInput {
  clubName: string;
  saveDate: string;
  nextFixture: string;
  leagueStandingSub: string;
  wageSpend: string;
  balance: string;
  currencySymbol?: CurrencySymbol;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  hydratedFmSave?: HydratedSaveState | null;
  staff?: StaffRecord[];
  recruitmentCases?: RecruitmentCase[];
  trackedTargets?: RecruitmentTarget[];
  importedScoutingTargets?: RecruitmentTarget[];
  priorSnapshots?: readonly SaveHistoryPoint[] | null;
  liveGovernance?: ClubGovernanceState | null;
  liveLastMatchTactic?: LastMatchTacticBlueprint | null;
  userQuery?: string;
  activeShape?: FormationPresetKey;
  customSlots?: CustomSlotOverride[];
  customTacticPresets?: CustomTacticPreset[];
  activeTacticPresetId?: string;
  selectedSavedTacticIndex?: number;
  applyToAnalystOnly?: boolean;
  fallbackReason?: string;
  attachedImageCount?: number;
  priorTurnsForHistory?: readonly ChatTurnPayload[];
  /** Optional session-scoped storage adapter (e.g. Demo Mode memory storage). */
  storage?: StorageLike | null;
  /** When true, include KB verification tier labels and build numbers in set-piece tips. */
  developerDiagnosticsEnabled?: boolean;
  /** Optional precomputed Season Recap payload lazily loaded by useAnalystDispatch.ts. */
  precomputedSeasonRecap?: PrecomputedSeasonRecapPayload | null;
}

export interface OfflineBriefingResponse {
  screenDetected: string;
  inGameDate: string;
  analysisMarkdown: string;
  immediateClicks: string[];
  followUpQuestions: string[];
  sourceCitations: AnalystCitationSection[];
  chronicleTitle: string;
  chronicleOutcomeMetric: string;
  accuracyWarnings?: string[];
}

function extractSafePlaybookFacts(entry: Fm27KnowledgeEntry): string[] {
  const safeFacts = entry.keyFacts.filter((fact) => checkFm27ResponseWarnings(fact).passed);
  if (safeFacts.length > 0) return safeFacts.slice(0, 3);
  return checkFm27ResponseWarnings(entry.summary).passed ? [entry.summary] : [];
}

export interface OfflineBriefingDomainDeps {
  resolveSaveCompatibility?: typeof import('./fm27SaveCompatibility').resolveSaveCompatibility;
  buildDynamicSetPieceRoutines?: typeof import('./fmSyncEngine').buildDynamicSetPieceRoutines;
  buildStaffActionPlan?: typeof import('./staffActionPlan').buildStaffActionPlan;
  formatStars?: typeof import('./staffRatings').formatStars;
  buildOfflineMedicalSummary?: typeof import('./squadMedicalFitness').buildOfflineMedicalSummary;
  searchGroundedKnowledge?: (
    query: string,
    limit: number,
    activeBuild: string | null,
  ) => Fm27KnowledgeEntry[];
  // Recruitment engines
  hasWarmShortlistEvaluationCache?: typeof HasWarmShortlistEvaluationCacheFn;
  mapExactSlotToBucketCode?: typeof MapExactSlotToBucketCodeFn;
  countRealisticLoanCandidates?: typeof CountRealisticLoanCandidatesFn;
  detectShortlistQueryContext?: typeof DetectShortlistQueryContextFn;
  formatShortlistRealismTokens?: typeof FormatShortlistRealismTokensFn;
  formatShortlistTargetAttributes?: typeof FormatShortlistTargetAttributesFn;
  formatWindowTransferPlanLines?: typeof FormatWindowTransferPlanLinesFn;
  isRawTargetExcludedByAgentQuote?: typeof IsRawTargetExcludedByAgentQuoteFn;
  readShortlistTargetAttribute?: typeof ReadShortlistTargetAttributeFn;
  buildAnalystWindowTransferPlan?: typeof BuildAnalystWindowTransferPlanFn;
  evaluateAndEnrichAnalystShortlist?: typeof EvaluateAndEnrichAnalystShortlistFn;
  evaluateAndEnrichAnalystShortlistAsync?: typeof EvaluateAndEnrichAnalystShortlistAsyncFn;
  resolveAnalystBudgetLedger?: typeof ResolveAnalystBudgetLedgerFn;
  resolveAnalystShortlistPool?: typeof ResolveAnalystShortlistPoolFn;
  applyAgentQuotesToTargets?: typeof ApplyAgentQuotesToTargetsFn;
  formatAgentQuoteBadge?: typeof FormatAgentQuoteBadgeFn;
  getAgentQuoteForTarget?: typeof GetAgentQuoteForTargetFn;
  readShortlistAgentQuotes?: typeof ReadShortlistAgentQuotesFn;
  buildLoanWatchSummary?: typeof BuildLoanWatchSummaryFn;
  formatLoanWatchForAnalyst?: typeof FormatLoanWatchForAnalystFn;
  // Tactics binary & governance
  buildClubGovernanceState?: typeof BuildClubGovernanceStateFn;
  buildLastMatchTacticBlueprint?: typeof BuildLastMatchTacticBlueprintFn;
  formatPlayerMoraleLabel?: typeof FormatPlayerMoraleLabelFn;
  loadTacticRoleOverrides?: typeof LoadTacticRoleOverridesFn;
  loadFm27BinaryDictionary?: typeof LoadFm27BinaryDictionaryFn;
  // Transfer audit
  buildSquadTransferAudit?: typeof BuildSquadTransferAuditFn;
  buildTransferAuditLeagueContext?: typeof BuildTransferAuditLeagueContextFn;
  // Best XI solver & tactic slot helper
  applyCustomSlotOverrides?: typeof ApplyCustomSlotOverridesFn;
  isSuspensionActiveForCompetition?: typeof IsSuspensionActiveForCompetitionFn;
  solveBestXi?: typeof SolveBestXiFn;
  resolveActiveSavedTacticIndex?: typeof ResolveActiveSavedTacticIndexFn;
  // Guidance registry & fixture run-in
  guidanceRegistry?: typeof Fm27GuidanceRegistryType;
  buildFixtureRunInSummary?: typeof BuildFixtureRunInSummaryFn;
  computeManagedXiOutfieldProfile?: typeof ComputeManagedXiOutfieldProfileFn;
}

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const normalizePositiveClubReputation = (value: unknown): number | null =>
  isFiniteNum(value) && value > 0 ? value : null;

export function createSearchGroundedKnowledge(
  searchFm27KnowledgeBase: typeof import('../data/fm27KnowledgeBase').searchFm27KnowledgeBase,
  kbLength: number,
  filterEntries: typeof import('./knowledgeGrounding').filterKnowledgeEntriesForGrounding,
): NonNullable<OfflineBriefingDomainDeps['searchGroundedKnowledge']> {
  return (query, limit, activeBuild) => {
    const raw = searchFm27KnowledgeBase(query, kbLength);
    return filterEntries(raw, { activeBuild }).slice(0, Math.max(1, limit));
  };
}

const EMPTY_KNOWLEDGE_SEARCH: NonNullable<
  OfflineBriefingDomainDeps['searchGroundedKnowledge']
> = () => [];

const KB_MECHANICS_FALLBACK_PATTERN =
  /\b(how\s+(?:does|do)\b|explain\b|what\s+(?:is|are)\b|guide\b|rules?\b|mechanics?\b|fm27\b)/;

function mightNeedKnowledgeIntentFallback(text: string | undefined): boolean {
  const q = (text || '').trim().toLowerCase();
  return (
    Boolean(q) && !CLUB_SPECIFIC_SAVE_QUERY_PATTERN.test(q) && KB_MECHANICS_FALLBACK_PATTERN.test(q)
  );
}

const PLAYER_SURNAME_STOPWORDS = new Set(
  'player keeper goalkeeper striker forward winger midfielder defender coach scout manager youth senior backup starter aerial banned free club team test match save left right best good high form rate play game goal pass wing back line plan list loan sell keep renew shortlist staff corner corners'.split(
    ' ',
  ),
);

const BUILT_IN_PLAYBOOK_SHAPES: Readonly<Record<string, string>> = {
  'high-press-youth': '4-2-3-1 DM AM Wide',
  'pragmatic-counter': '4-4-2',
};

const FOLLOW_UP_BEST_XI = 'Show my strongest IP/OOP lineup without injured or suspended players';
const FOLLOW_UP_CONTRACTS = 'Which expiring contracts should I renew vs. release?';
const FOLLOW_UP_FINANCES = 'How are our finances and wage spend looking?';
const FOLLOW_UP_INJURIES = 'Who is injured or suspended for the next match?';
const FOLLOW_UP_ROTATE = 'Should we rotate for the next match?';

const CITE_SNAPSHOT: AnalystCitationSection = 'Hub · Live Club Snapshot';
const CITE_ROSTER: AnalystCitationSection = 'Squad · Roster';
const CITE_BEST_XI: AnalystCitationSection = 'Squad · Best XI';
const CITE_KB: AnalystCitationSection = 'Knowledge Base';

const joinTop = <T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => string,
  sep = ', ',
): string => items.slice(0, limit).map(fn).join(sep);

const formatSlotGap = (slot: { label: string; ipRole: string; oopRole: string }): string =>
  `${slot.label} (${slot.ipRole} IP / ${slot.oopRole} OOP)`;

function hasBoundedMatch(haystack: string, needle: string): boolean {
  if (!needle) return false;
  const isAlnum = (c: number) => (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + 1)) {
    if (!isAlnum(haystack.charCodeAt(i - 1)) && !isAlnum(haystack.charCodeAt(i + needle.length))) {
      return true;
    }
  }
  return false;
}

function matchNamedSquadPlayers(
  userQuery: string | undefined,
  players: readonly PlayerRecord[] | undefined,
): PlayerRecord[] {
  const rawQuery = (userQuery || '').trim();
  if (!rawQuery || !players?.length) return [];
  const normQuery = foldLatinText(rawQuery);
  const normalizedPlayers: Array<readonly [PlayerRecord, string, string]> = [];
  const surnameCounts = new Map<string, number>();
  for (const player of players) {
    if (typeof player?.name !== 'string') continue;
    const normName = foldLatinText(player.name);
    if (!normName) continue;
    const tokens = normName.split(/\s+/);
    const last = tokens[tokens.length - 1] ?? '';
    if (last) surnameCounts.set(last, (surnameCounts.get(last) ?? 0) + 1);
    normalizedPlayers.push([player, normName, tokens.length >= 2 ? last : '']);
  }

  const matched: PlayerRecord[] = [];
  const seenIds = new Set<string>();
  for (const [player, normName, surname] of normalizedPlayers) {
    if (seenIds.has(player.id)) continue;
    if (
      hasBoundedMatch(normQuery, normName) ||
      (surname.length >= 4 &&
        !PLAYER_SURNAME_STOPWORDS.has(surname) &&
        surnameCounts.get(surname) === 1 &&
        hasBoundedMatch(normQuery, surname))
    ) {
      seenIds.add(player.id);
      matched.push(player);
      if (matched.length === 3) break;
    }
  }
  return matched;
}

const POSITION_BUCKET_PATTERNS: ReadonlyArray<readonly [RegExp, PositionBucketCode]> = [
  [/\b(goalkeepers?|gks?|keepers?)\b/, 'GK'],
  [/\b(right[- ]?backs?|rbs?|dr|rwbs?|right\s+wing[- ]?backs?)\b/, 'RB'],
  [/\b(left[- ]?backs?|lbs?|dl|lwbs?|left\s+wing[- ]?backs?)\b/, 'LB'],
  [/\b(cent(?:re|er)[- ]?backs?|cbs?|dc|central\s+defenders?)\b/, 'CB'],
  [/\b(defensive\s+midfield(?:ers?)?|dms?|dmcs?|holding\s+mids?)\b/, 'DM'],
  [/\b(central\s+midfield(?:ers?)?|cms?|mcs?|box[- ]?to[- ]?box)\b/, 'CM'],
  [/\b(attacking\s+midfield(?:ers?)?|amcs?|cams?|number\s*10s?)\b/, 'AM'],
  [/\b(wingers?|wide\s+forwards?|inside\s+forwards?|amls?|amrs?|lws?|rws?)\b/, 'W'],
  [/\b(strikers?|cent(?:re|er)[- ]?forwards?|sts?|stcs?|number\s*9s?)\b/, 'ST'],
];

function tryRead<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function isExplicitFullBriefingQuery(q: string): boolean {
  return (
    /^imported\s+.+analyse my squad/i.test(q) ||
    /\b(full\s+briefing|full\s+overview|overall\s+summary|audit\s+everything)\b/i.test(q)
  );
}

function isScreenshotFocusedQuery(q: string): boolean {
  return /\b(screenshots?|screen\s*shots?|images?|pictures?|photos?|attached\s+(?:image|pic|file))\b/i.test(
    q,
  );
}

const OPPONENT_ABSENCE_PATTERN =
  /\b(?:(?:opponents?|opposition)(?:'s)?\s+(?:[\w-]+\s+){0,3}(?:injur(?:y|ies|ed)|suspend(?:ed|s)?|suspensions?|ban(?:s|ned)?|absen(?:ce|ces|t)|unavailab(?:le|ility))|(?:injur(?:y|ies|ed)|suspend(?:ed|s)?|suspensions?|ban(?:s|ned)?|absen(?:ce|ces|t)|unavailab(?:le|ility))\s+(?:[\w-]+\s+){0,4}(?:opponents?|opposition))\b/;

const OPPONENT_SCOUTING_PATTERN =
  /\b((?:opponent|opposition)\s+(?:scout(?:ing|s|\s+report)?|absen(?:ce|ces)|injur(?:y|ies)|suspensions?|bans?)|next\s+(?:opponent|match|fixture|game)|who\s+(?:do|are)\s+we\s+play(?:ing)?|upcoming\s+(?:fixtures?|matches?|schedule)|fixture\s+(?:schedule|congestion|difficulty|list)|run[- ]?in|schedule\s+congestion)\b/;

const CLUB_SPECIFIC_SAVE_QUERY_PATTERN =
  /\b(my|our|we|us|me|do\s+i\s+have|can\s+i\s+afford|should\s+i\s+(?:start|play|sell|renew|sign|buy|drop|bench|rotate|train|release|loan)|right\s+now|this\s+week|current\s+(?:squad|team|club|balance|wages?|form|injur(?:y|ies))|next\s+(?:match|fixture|opponent|game)|\.fm\s+save|loaded\s+save|who\s+is\s+(?:injured|suspended|banned)|who\s+should\s+(?:start|play|take)|audit\s+(?:my|our|the)?\s*(?:squad|contracts?|staff|club))\b/i;

const EMPTY_SAVE_PLAYBOOK_MECHANICS_PATTERN =
  /\b(?:how\s+(?:does|do)|explain|what\s+(?:is|are)|guide|rules?|mechanics?|fm27|show\s+corner\s+routine\s+roles|routine\s+roles?|playbook|mentoring|scr|squad\s+cost\s+ratio|tactical\s+effectiveness|dual[- ]?phase|ip\/oop)\b/i;

const EXPLICIT_SHORTLIST_AFFORDABILITY_PATTERN =
  /\b(shortlist(?:ed|s)?|transfer\s*targets?|recruitment|scouted|free\s*agents?|loan\s*(?:targets?|realism|strategy|options?)|realistic\s*loans?|window\s*(?:transfer\s*)?plan|transfer\s*plan|bid\s*realism|opening\s*bid|walk-?away(?:\s*cap)?|willingness|who\s+(?:should|can|could)\s+(?:i|we)\s+(?:sign|loan)|bring\s+in|targets?\s+(?:on|in|for))\b/i;

const EXPLICIT_WINDOW_PLAN_PATTERN =
  /\b(?:(?:window|transfer)\s*(?:(?:transfer|window)\s*)?|(?:multi[- ]?position|full)\s*(?:window|shortlist)?\s*)plan\b/i;

const SEASON_RECAP_OFFLINE_PATTERN =
  /\b(?:season\s*(?:recap|review|summary|awards?|grades?|report\s*card)|end[- ]of[- ]season|(?:young\s+)?player\s+of\s+the\s+(?:season|year)|golden\s+boot|club\s+awards?|awards?\s+(?:summary|review|list|winners?)|manager\s+report\s+card)\b/;

const LOAN_WATCH_OFFLINE_PATTERN =
  /\b(?:loan\s*watch|loaned[- ]?out|loanees?|players?\s+(?:out\s+)?on\s+loan|recall(?:ing)?\s+(?:(?:a|our|any)\s+)?(?:loan(?:ee|ed)?|players?)|(?:check|review|how\s+are)\s+(?:(?:our|my)\s+)?(?:loans?|loanees?)|active\s+loans?|loans?\s+(?:out|in)\s+(?:report|summary|verdicts?|performance|minutes))\b/;

const PRE_PLAYER_INTENT_RULES: ReadonlyArray<readonly [RegExp, OfflineBriefingIntent]> = [
  [OPPONENT_ABSENCE_PATTERN, 'fixture_run_in_and_opponent'],
  [
    /\b(playbook|bobby\s+dean|62m|75m|sub(?:stitution)?s?\s*(?:script|window)|double[- ]?gameweek[\s\S]*\bsub(?:stitution)?s?|patch\s*27|tactical\s+effectiveness|mentoring|counter(?:ing)?\s+(?:a\s+)?\d-\d-\d|explain\s+how\b|fm27\s+(?:rule|guide|mechanic|meta|attribute))\b/,
    'playbook_guide',
  ],
  [
    /\b(injur(?:y|ies|ed)|suspend(?:ed|s)?|suspensions?|ban(?:s|ned)?|availab(?:le|ility)|fitness|medical|fatigue|concussion|recovery|double[- ]?gw|rotat(?:e|ing|ion))\b/,
    'injuries_and_availability',
  ],
];

const POST_PLAYER_INTENT_RULES: ReadonlyArray<readonly [RegExp, OfflineBriefingIntent]> = [
  [OPPONENT_SCOUTING_PATTERN, 'fixture_run_in_and_opponent'],
  [SEASON_RECAP_OFFLINE_PATTERN, 'season_recap'],
  [LOAN_WATCH_OFFLINE_PATTERN, 'loan_watch'],
  [
    /\b(weekly\s+training|training\s+(?:focus|schedule|plan|calendar|sessions?|intensity|load|priorit(?:y|ies))|what\s+should\s+(?:we|i)\s+train|how\s+should\s+(?:we|i)\s+set\s+(?:up\s+)?training|training\s+this\s+week)\b/,
    'training_focus',
  ],
  [
    /\b(morale|dressing\s+room|squad\s+(?:mood|happiness|atmosphere|harmony|unhappiness)|unhappy\s+players?|promises?)\b/,
    'morale_and_promises',
  ],
  [
    /\b(contracts?|expir(?:ing|es|y)|renew(?:al|s)?|release|sell|surplus|transfers?|loans?|promote\s+youth|(?:agreed|incoming|future)\s+deals?|(?:pending|active)\s+(?:bids?|offers?))\b/,
    'contracts_and_transfers',
  ],
  [
    /\b(financ(?:e|es|ial)|balance|wages?|budget|runway|burn\s+rate|scr|form|results?|standing|league\s+table|points|xg|record|board)\b/,
    'form_and_finances',
  ],
  [
    /\b(tactics?|tactical|xi|formation|4-3-3|4-2-3-1|3-5-2|4-4-2|ip\/oop|dual[- ]?phase|roles?|weak\s*spots?|pitch|flank|midfield|defen[cs]e|strikers?|goalkeepers?|wing(?:ers?|backs?))\b/,
    'tactics_and_xi',
  ],
];

function classifyOfflineBriefingIntentWithMatches(
  userQuery?: string,
  activeBuild: string | null = null,
  players?: readonly PlayerRecord[],
  searchKb: NonNullable<
    OfflineBriefingDomainDeps['searchGroundedKnowledge']
  > = EMPTY_KNOWLEDGE_SEARCH,
): readonly [OfflineBriefingIntent, PlayerRecord[]?] {
  const q = (userQuery || '').trim().toLowerCase();
  if (!q || isExplicitFullBriefingQuery(q)) return ['full_briefing'];

  if (
    /\b(staff|backroom|coach(?:es|ing)?|physio(?:s|therapy)?|assistant\s+manager|head\s+of\s+youth|director\s+of\s+football|sports?\s+scien(?:tist|ce)|loan\s+manager|chief\s+scout|scouting\s+(?:team|department|network|coverage)|(?:hire|hiring|add|replace|renew|fire|sack|review|audit|need\s+(?:more|a|new))\s+(?:(?:an?|our|my|more|new)\s+)?scouts?|(?:our|my)\s+scouts?|scouts?\s+(?:contracts?|wages?|ratings?|stars?|workload)|(?:recruitment|performance)\s+analyst)\b/.test(
      q,
    )
  ) {
    return ['staff_review'];
  }

  const isShortlist = SHORTLIST_INTENT_PATTERN.test(q);
  if (isShortlist && EXPLICIT_SHORTLIST_AFFORDABILITY_PATTERN.test(q)) {
    return ['shortlist_and_recruitment'];
  }

  if (
    /\b(?:afford(?:able|ability)?|do\s+(?:i|we)\s+have\s+(?:the\s+)?(?:money|funds|budget|wage\s+room|headroom)\s+(?:to\s+sign|for\s+(?:(?:a|any|new)\s+)?signings?)|transfer\s+budget\s+for\s+(?:new\s+)?signings?)\b/.test(
      q,
    )
  ) {
    return ['form_and_finances'];
  }

  if (
    isShortlist ||
    (/\b(?:scout(?:ing)?|find|recruit)\s+(?:(?:an?|new|some)\s+)?(?:[\w-]+\s+){0,3}(?:strikers?|forwards?|wingers?|midfielders?|defenders?|keepers?|goalkeepers?|(?:right|left|cent(?:re|er)|wing|full)[- ]?backs?|targets?|players?)\b/.test(
      q,
    ) &&
      !OPPONENT_SCOUTING_PATTERN.test(q) &&
      !OPPONENT_ABSENCE_PATTERN.test(q))
  ) {
    return ['shortlist_and_recruitment'];
  }

  if (
    /\b(set[- ]?pieces?|corners?|free[- ]?kicks?|penalt(?:y|ies)|throw[- ]?ins?|aerial\s+threats?|near\s+post|inswing|takers?)\b/.test(
      q,
    )
  ) {
    return ['set_pieces'];
  }

  const matchedSquadPlayers = matchNamedSquadPlayers(userQuery, players);
  if (
    matchedSquadPlayers.length === 0 &&
    /\b(best\s*xi|starting\s*xi|strongest\s+(?:ip\/oop\s+)?xi|who\s+should\s+start|line-?up)\b/.test(
      q,
    )
  ) {
    return ['tactics_and_xi'];
  }

  const prePlayerMatch = PRE_PLAYER_INTENT_RULES.find(([re]) => re.test(q));
  if (prePlayerMatch) return [prePlayerMatch[1]];

  if (matchedSquadPlayers.length > 0) {
    return ['player_evaluation', matchedSquadPlayers];
  }

  const ruleMatch = POST_PLAYER_INTENT_RULES.find(([re]) => re.test(q));
  if (ruleMatch) return [ruleMatch[1]];

  if (mightNeedKnowledgeIntentFallback(q) && searchKb(q, 1, activeBuild).length > 0) {
    return ['playbook_guide'];
  }

  return ['full_briefing'];
}

export function classifyOfflineBriefingIntentWithDeps(
  userQuery?: string,
  activeBuild: string | null = null,
  players?: readonly PlayerRecord[],
  searchKb: NonNullable<
    OfflineBriefingDomainDeps['searchGroundedKnowledge']
  > = EMPTY_KNOWLEDGE_SEARCH,
): OfflineBriefingIntent {
  return classifyOfflineBriefingIntentWithMatches(userQuery, activeBuild, players, searchKb)[0];
}

const ASSISTANT_SCREEN_INTENTS: ReadonlyArray<readonly [RegExp, OfflineBriefingIntent]> = [
  [/contracts & transfers/, 'contracts_and_transfers'],
  [/injuries & availability/, 'injuries_and_availability'],
  [/fixture run-in|opponent scouting/, 'fixture_run_in_and_opponent'],
  [/training focus|weekly training/, 'training_focus'],
  [/morale|promises/, 'morale_and_promises'],
  [/form & finances/, 'form_and_finances'],
  [/shortlist & recruitment/, 'shortlist_and_recruitment'],
  [/backroom staff/, 'staff_review'],
  [/set pieces/, 'set_pieces'],
  [/tactics & xi/, 'tactics_and_xi'],
  [/player evaluation/, 'player_evaluation'],
  [/loan watch|loaned-out/, 'loan_watch'],
  [/season recap|season awards/, 'season_recap'],
  [/playbook|dual-phase|tactical effectiveness/, 'playbook_guide'],
];

export function resolveOfflineBriefingIntentWithDeps(
  userQuery?: string,
  priorTurnsForHistory?: readonly ChatTurnPayload[],
  activeBuild: string | null = null,
  players?: readonly PlayerRecord[],
  searchKb: NonNullable<
    OfflineBriefingDomainDeps['searchGroundedKnowledge']
  > = EMPTY_KNOWLEDGE_SEARCH,
): OfflineBriefingIntent {
  return resolveEffectiveOfflineIntent(
    userQuery,
    priorTurnsForHistory,
    activeBuild,
    players,
    searchKb,
  )[0];
}

/**
 * Lightweight intent resolver for lazy dispatchers (`useAnalystDispatch.ts`) that
 * avoids statically pulling the FM27 knowledge base chunk.
 */
export function resolveOfflineBriefingIntentFast(
  userQuery?: string,
  priorTurnsForHistory?: readonly ChatTurnPayload[],
  activeBuild: string | null = null,
  players?: readonly PlayerRecord[],
): OfflineBriefingIntent {
  return resolveOfflineBriefingIntentWithDeps(
    userQuery,
    priorTurnsForHistory,
    activeBuild,
    players,
  );
}

const EXPLICIT_TACTICS_FOLLOWUP_PATTERN =
  /\b(tactics?|tactical|xi|formation|4-3-3|4-2-3-1|3-5-2|4-4-2|ip\/oop|dual[- ]?phase|roles?|weak\s*spots?|pitch|line-?up|start(?:er|ing)?)\b/i;

function resolveEffectiveOfflineIntent(
  userQuery: string | undefined,
  priorTurnsForHistory: readonly ChatTurnPayload[] | undefined,
  activeBuild: string | null,
  players: readonly PlayerRecord[] | undefined,
  searchKb: NonNullable<
    OfflineBriefingDomainDeps['searchGroundedKnowledge']
  > = EMPTY_KNOWLEDGE_SEARCH,
): readonly [OfflineBriefingIntent, string, PlayerRecord[]?, string?] {
  const classify = (text: string) =>
    classifyOfflineBriefingIntentWithMatches(text, activeBuild, players, searchKb);
  const raw = (userQuery || '').trim();
  const [directIntent, directPlayers] = classify(raw);
  const isShortFollowUp =
    Boolean(raw) &&
    !isExplicitFullBriefingQuery(raw) &&
    !isScreenshotFocusedQuery(raw) &&
    Boolean(priorTurnsForHistory?.length) &&
    raw.length <= 60 &&
    raw.split(/\s+/).filter(Boolean).length <= 8;
  const isShortPositionFollowUp =
    directIntent === 'tactics_and_xi' &&
    isShortFollowUp &&
    POSITION_BUCKET_PATTERNS.some(([re]) => re.test(raw.toLowerCase())) &&
    !EXPLICIT_TACTICS_FOLLOWUP_PATTERN.test(raw);
  if ((directIntent !== 'full_briefing' && !isShortPositionFollowUp) || !isShortFollowUp) {
    return [directIntent, raw, directPlayers];
  }

  const matchPrior = (
    priorIntent: OfflineBriefingIntent,
    priorPlayers: PlayerRecord[] | undefined,
    inherited: string | undefined,
  ): readonly [OfflineBriefingIntent, string, PlayerRecord[]?, string?] | null =>
    isShortPositionFollowUp
      ? priorIntent === 'shortlist_and_recruitment'
        ? ['shortlist_and_recruitment', raw, undefined, inherited]
        : null
      : priorIntent !== 'full_briefing'
        ? [priorIntent, raw, priorPlayers, inherited]
        : null;

  let lastUserIdx = -1;
  let lastUserText = '';
  for (let i = priorTurnsForHistory!.length - 1; i >= 0; i -= 1) {
    const turn = priorTurnsForHistory![i];
    if (turn.role === 'user' && turn.userText?.trim()) {
      lastUserIdx = i;
      lastUserText = turn.userText.trim();
      const [priorIntent, priorPlayers] = classify(turn.userText);
      const matched = matchPrior(priorIntent, priorPlayers, lastUserText);
      if (matched) return matched;
      break;
    }
  }

  for (let i = priorTurnsForHistory!.length - 1; i > lastUserIdx; i -= 1) {
    const turn = priorTurnsForHistory![i];
    if (turn.role !== 'assistant') continue;
    const screenLower = (turn.screenDetected || '').toLowerCase();
    const fromScreen = screenLower
      ? (ASSISTANT_SCREEN_INTENTS.find(([re]) => re.test(screenLower))?.[1] ?? null)
      : null;
    if (fromScreen) {
      const candidateText =
        fromScreen === 'player_evaluation'
          ? `${turn.screenDetected || ''} ${turn.chronicleTitle || ''}`.trim()
          : lastUserText;
      const matched = matchPrior(
        fromScreen,
        undefined,
        (isShortPositionFollowUp ? lastUserText : candidateText) || undefined,
      );
      if (matched) return matched;
      break;
    }
    const heading = (turn.analysisMarkdown || '').split('\n')[0] || turn.chronicleTitle || '';
    if (heading.trim()) {
      const [headingIntent, headingPlayers] = classify(heading);
      const matched = matchPrior(headingIntent, headingPlayers, lastUserText || heading.trim());
      if (matched) return matched;
    }
    break;
  }

  return [directIntent, raw, directPlayers];
}

function createLazy<T>(factory: () => T): () => T {
  let done = false;
  let value!: T;
  return () => (done ? value : ((done = true), (value = factory())));
}

function appendPlaybookEntries(
  lines: string[],
  entries: readonly Fm27KnowledgeEntry[],
  primaryId: string | undefined,
): void {
  for (const entry of entries) {
    if (entries.length > 1 && primaryId && entry.id !== primaryId) {
      lines.push(`#### ${entry.title}`);
    }
    for (const fact of extractSafePlaybookFacts(entry)) {
      lines.push(`- ${fact}`);
    }
    lines.push('');
  }
}

export interface OfflineBriefingModuleLoaders {
  loadSaveCompatibility?: () => Promise<typeof import('./fm27SaveCompatibility')>;
  loadKnowledgeBase?: () => Promise<typeof import('../data/fm27KnowledgeBase')>;
  loadKnowledgeGrounding?: () => Promise<typeof import('./knowledgeGrounding')>;
  loadSyncEngine?: () => Promise<typeof import('./fmSyncEngine')>;
  loadStaffActionPlan?: () => Promise<typeof import('./staffActionPlan')>;
  loadStaffRatings?: () => Promise<typeof import('./staffRatings')>;
  loadSquadMedicalFitness?: () => Promise<typeof import('./squadMedicalFitness')>;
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
}

export interface OfflineBriefingAsyncOptions {
  signal?: AbortSignal;
  sliceBudgetMs?: number;
  /** Optional dependency loader overrides for offline failure regression tests. */
  moduleLoaders?: OfflineBriefingModuleLoaders;
}

/**
 * Co-located lazy loaders for dynamic briefing sub-chunks not statically
 * covered by other warmed workspace routes (R924). Kept lazy so importing
 * `offlineBriefingAsync` never pulls knowledge-base or set-piece code eagerly.
 */
export function getOfflineBriefingDependencyLoaders(): readonly (() => Promise<unknown>)[] {
  return [
    () => import('../data/fm27KnowledgeBase'),
    () => import('./knowledgeGrounding'),
    () => import('./fmSyncEngine'),
    () => import('./squadMedicalFitness'),
    () => import('./shortlistAnalystContext'),
  ];
}

function findOfflinePositionBucket(query: string): PositionBucketCode | null {
  const lower = query.toLowerCase();
  return lower ? (POSITION_BUCKET_PATTERNS.find(([re]) => re.test(lower))?.[1] ?? null) : null;
}

function resolveOfflineAuditFinances(
  input: OfflineBriefingInput,
  transferBudgetRemaining: number | null,
  currencySymbol: ReturnType<typeof resolveCurrencySymbol>,
) {
  const hydrated = input.hydratedFmSave ?? null;
  const f = hydrated?.decodedPayload?.finances;
  const balanceLabel = hydrated?.balanceLabel || input.balance || undefined;
  const wageSpendLabel = hydrated?.wageComplianceLabel || input.wageSpend || undefined;
  if (!f && hydrated?.canonicalBalanceNum === undefined && !balanceLabel && !wageSpendLabel) {
    return undefined;
  }
  return {
    balanceNum: hydrated?.canonicalBalanceNum ?? f?.balance ?? null,
    wagePayrollWeekly: f?.wagePayrollWeekly ?? null,
    wageBudgetWeekly: f?.wageBudgetWeekly ?? null,
    transferBudgetRemaining,
    balanceLabel,
    wageSpendLabel,
    currencySymbol,
    monthlyBurnRate: hydrated?.financialRunway?.monthlyBurnRate ?? null,
  };
}

function prepareOfflineShortlistEvaluation(
  input: OfflineBriefingInput,
  effectiveQuery: string,
  inheritedQuery: string,
  deps: OfflineBriefingDomainDeps,
) {
  const hydrated = input.hydratedFmSave ?? null;
  const decoded = hydrated?.decodedPayload ?? null;
  const club = input.clubName && input.clubName !== '--' ? input.clubName : 'Your Club';
  const saveDate = input.saveDate && input.saveDate !== '--' ? input.saveDate : '--';
  const currencySymbol = resolveCurrencySymbol(
    input.balance,
    input.wageSpend,
    hydrated?.balanceLabel,
    hydrated?.wageComplianceLabel,
    input.currencySymbol,
  );
  const budgetLedger = deps.resolveAnalystBudgetLedger
    ? deps.resolveAnalystBudgetLedger({
        decoded,
        hydratedFmSave: hydrated,
        players: input.players,
        priorSnapshots: input.priorSnapshots ?? null,
        clubName: club,
        saveDate,
        currencySymbol,
      })
    : {
        postDealBudgetLedger: null,
        postDealLedgerLine: null,
        reconciledTransferBudgetRemaining: null,
        pendingBidsTransferBudgetRemaining: null,
      };
  const liveDict = deps.loadFm27BinaryDictionary?.(input.storage);
  const lastMatchTactic = resolveOfflineLastTactic(input, liveDict, deps);
  const audit = deps.buildSquadTransferAudit
    ? deps.buildSquadTransferAudit(
        input.players,
        saveDate,
        resolveOfflineAuditFinances(
          input,
          budgetLedger.reconciledTransferBudgetRemaining,
          currencySymbol,
        ),
        hydrated?.divisionBenchmarks ?? null,
        deps.buildTransferAuditLeagueContext?.(hydrated),
      )
    : null;
  const currentRequestedBucket = findOfflinePositionBucket(effectiveQuery);
  const requestedBucket =
    currentRequestedBucket ?? (inheritedQuery ? findOfflinePositionBucket(inheritedQuery) : null);
  const storedAgentQuotes = tryRead<ShortlistAgentQuoteMap>(
    () => deps.readShortlistAgentQuotes?.(input.storage) ?? {},
    {},
  );
  const {
    effectiveShortlistTargets: resolvedShortlistTargets,
    allShortlistSourceTargets,
    resolvedAgentQuotes: agentQuotes,
  } = deps.resolveAnalystShortlistPool
    ? deps.resolveAnalystShortlistPool({
        inGameShortlist: resolveAnalystInGameShortlist(decoded, hydrated),
        trackedTargets: input.trackedTargets ?? [],
        importedScoutingTargets: input.importedScoutingTargets ?? [],
        storedAgentQuotes,
      })
    : {
        effectiveShortlistTargets: [] as RecruitmentTarget[],
        allShortlistSourceTargets: [] as RecruitmentTarget[],
        resolvedAgentQuotes: {} as ShortlistAgentQuoteMap,
      };
  const clubDnaWeights =
    resolvedShortlistTargets.length > 0
      ? tryRead(() => loadPersistedClubDnaWeights(input.storage), undefined)
      : undefined;
  const divisionBenchmarks = hydrated?.divisionBenchmarks ?? null;
  const transferBudgetRemaining = budgetLedger.reconciledTransferBudgetRemaining;
  const pendingBidsTransferBudgetRemaining = budgetLedger.pendingBidsTransferBudgetRemaining;
  const managedClubReputation = normalizePositiveClubReputation(
    decoded?.meta?.clubReputation ?? hydrated?.clubReputation,
  );
  const managedClubCountry = hydrated?.clubCountry ?? decoded?.meta?.clubCountry ?? null;
  const gameDateIso = decoded?.meta?.gameDateIso ?? null;

  const wantsFullWindowPlan =
    EXPLICIT_WINDOW_PLAN_PATTERN.test(effectiveQuery) ||
    (!currentRequestedBucket &&
      Boolean(inheritedQuery) &&
      EXPLICIT_WINDOW_PLAN_PATTERN.test(inheritedQuery));
  const baseEvalInput = audit
    ? {
        squadPlayers: input.players,
        audit,
        divisionBenchmarks,
        lastMatchTactic,
        clubDnaWeights,
        transferBudgetRemaining,
        pendingBidsTransferBudgetRemaining,
        managedClubReputation,
        managedClubCountry,
        gameDateIso,
      }
    : null;
  let targetsToEvaluate = resolvedShortlistTargets;
  let usedBucketPreFilter = false;
  if (
    baseEvalInput &&
    requestedBucket &&
    resolvedShortlistTargets.length > 0 &&
    !wantsFullWindowPlan
  ) {
    if (
      !deps.hasWarmShortlistEvaluationCache?.({
        ...baseEvalInput,
        shortlistTargets: resolvedShortlistTargets,
      })
    ) {
      const bucketCandidates = resolvedShortlistTargets.filter(
        (target) =>
          deps.mapExactSlotToBucketCode?.(classifyExactPositionSlot(target.primaryPosition)) ===
          requestedBucket,
      );
      if (
        bucketCandidates.some(
          (target) => !deps.isRawTargetExcludedByAgentQuote?.(target, agentQuotes),
        )
      ) {
        targetsToEvaluate = bucketCandidates;
        usedBucketPreFilter = true;
      }
    }
  }

  return [
    requestedBucket,
    resolvedShortlistTargets,
    agentQuotes,
    usedBucketPreFilter,
    wantsFullWindowPlan,
    budgetLedger,
    baseEvalInput
      ? {
          ...baseEvalInput,
          shortlistTargets: deps.applyAgentQuotesToTargets
            ? deps.applyAgentQuotesToTargets(
                targetsToEvaluate,
                storedAgentQuotes,
                allShortlistSourceTargets,
              )
            : targetsToEvaluate,
        }
      : null,
  ] as const;
}

function resolveMatchedPlayers(
  resolved: PlayerRecord[] | undefined,
  effectiveQuery: string,
  inheritedQuery: string,
  players: readonly PlayerRecord[],
): PlayerRecord[] {
  if (resolved?.length) return resolved;
  const fromCurrent = matchNamedSquadPlayers(effectiveQuery, players);
  return fromCurrent.length > 0 || !inheritedQuery
    ? fromCurrent
    : matchNamedSquadPlayers(inheritedQuery, players);
}

function resolveOfflineLastTactic(
  input: OfflineBriefingInput,
  liveDict: ReturnType<typeof LoadFm27BinaryDictionaryFn> | undefined,
  deps: OfflineBriefingDomainDeps,
  activeTacticIndex?: number,
  savedTacticCount?: number,
) {
  if (input.liveLastMatchTactic != null) return input.liveLastMatchTactic;
  const hydrated = input.hydratedFmSave ?? null;
  const decoded = hydrated?.decodedPayload ?? null;
  if (!decoded) return hydrated?.lastMatchTactic ?? null;
  const savedTactics = decoded.tactics;
  const count = savedTacticCount ?? savedTactics?.length ?? 0;
  const idx =
    activeTacticIndex ??
    (deps.resolveActiveSavedTacticIndex
      ? deps.resolveActiveSavedTacticIndex(savedTactics, input.selectedSavedTacticIndex ?? 0)
      : 0);
  if (!deps.buildLastMatchTacticBlueprint || !deps.loadTacticRoleOverrides || !liveDict) {
    return count > 1 && idx > 0 ? null : (hydrated?.lastMatchTactic ?? null);
  }
  return (
    deps.buildLastMatchTacticBlueprint(
      decoded,
      input.players,
      idx,
      deps.loadTacticRoleOverrides(input.storage),
      liveDict,
      input.storage,
    ) ?? (count > 1 && idx > 0 ? null : (hydrated?.lastMatchTactic ?? null))
  );
}

/**
 * Time-sliced cancellable counterpart to `buildOfflineTacticalBriefing` (R873).
 * Resolves intent before dynamically importing domain modules (`fm27SaveCompatibility`,
 * `fmSyncEngine`, `staffActionPlan`, `staffRatings`, `fm27KnowledgeBase`), awaits
 * `evaluateAndEnrichAnalystShortlistAsync` on the `shortlist_and_recruitment` branch,
 * and returns `null` if `signal` is aborted.
 */
export async function buildOfflineTacticalBriefingAsync(
  input: OfflineBriefingInput,
  asyncOptions: OfflineBriefingAsyncOptions = {},
): Promise<OfflineBriefingResponse | null> {
  if (asyncOptions.signal?.aborted) return null;
  const hydrated = input.hydratedFmSave ?? null;
  const decoded = hydrated?.decodedPayload ?? null;
  const deps: OfflineBriefingDomainDeps = {};

  const moduleLoaders = asyncOptions.moduleLoaders;
  const safe = <T>(p: Promise<T>) => p.catch(() => undefined);

  if (decoded?.meta) {
    const compatMod = await safe(
      (moduleLoaders?.loadSaveCompatibility ?? (() => import('./fm27SaveCompatibility')))(),
    );
    if (asyncOptions.signal?.aborted) return null;
    if (compatMod) {
      deps.resolveSaveCompatibility = compatMod.resolveSaveCompatibility;
    }
  }

  const activeBuild =
    decoded?.meta && deps.resolveSaveCompatibility
      ? deps.resolveSaveCompatibility(decoded.meta).build
      : null;
  const hasLoadedSave = Boolean(input.players && input.players.length > 0);

  let [intent, effectiveQuery, resolvedMatchedPlayers, inheritedQuery = ''] =
    resolveEffectiveOfflineIntent(
      input.userQuery,
      input.priorTurnsForHistory,
      activeBuild,
      input.players,
      EMPTY_KNOWLEDGE_SEARCH,
    );

  const needsKbForClassification =
    intent === 'full_briefing' &&
    (mightNeedKnowledgeIntentFallback(input.userQuery) ||
      Boolean(
        input.priorTurnsForHistory?.some((t) =>
          mightNeedKnowledgeIntentFallback(
            t.role === 'user'
              ? t.userText
              : t.role === 'assistant'
                ? (t.analysisMarkdown || '').split('\n')[0] || t.chronicleTitle
                : '',
          ),
        ),
      ));

  const depLoaders = getOfflineBriefingDependencyLoaders();
  const loadKnowledgeBase = async () => {
    if (deps.searchGroundedKnowledge) return;
    const [kbMod, groundingMod] = await Promise.all([
      safe(
        (
          moduleLoaders?.loadKnowledgeBase ??
          (depLoaders[0] as () => Promise<typeof import('../data/fm27KnowledgeBase')>)
        )(),
      ),
      safe(
        (
          moduleLoaders?.loadKnowledgeGrounding ??
          (depLoaders[1] as () => Promise<typeof import('./knowledgeGrounding')>)
        )(),
      ),
    ]);
    if (kbMod && groundingMod) {
      deps.searchGroundedKnowledge = createSearchGroundedKnowledge(
        kbMod.searchFm27KnowledgeBase,
        kbMod.FM27_KNOWLEDGE_BASE.length,
        groundingMod.filterKnowledgeEntriesForGrounding,
      );
    }
  };

  if (needsKbForClassification) {
    await loadKnowledgeBase();
    if (asyncOptions.signal?.aborted) return null;
    [intent, effectiveQuery, resolvedMatchedPlayers, inheritedQuery = ''] =
      resolveEffectiveOfflineIntent(
        input.userQuery,
        input.priorTurnsForHistory,
        activeBuild,
        input.players,
        deps.searchGroundedKnowledge,
      );
  }

  const playerEvaluationFallsThrough =
    hasLoadedSave &&
    intent === 'player_evaluation' &&
    !resolveMatchedPlayers(resolvedMatchedPlayers, effectiveQuery, inheritedQuery, input.players)
      .length;

  const loaders: Array<Promise<void>> = [];
  const tryLoad = <T>(load: () => Promise<T>, onOk: (m: T) => void) => {
    loaders.push(safe(load().then(onOk)));
  };
  if (
    (!hasLoadedSave || intent === 'playbook_guide' || intent === 'set_pieces') &&
    !deps.searchGroundedKnowledge
  ) {
    loaders.push(loadKnowledgeBase());
  }
  if (hasLoadedSave) {
    if (intent === 'set_pieces' || intent === 'full_briefing' || playerEvaluationFallsThrough) {
      tryLoad(
        moduleLoaders?.loadSyncEngine ??
          (depLoaders[2] as () => Promise<typeof import('./fmSyncEngine')>),
        (m) => {
          deps.buildDynamicSetPieceRoutines = m.buildDynamicSetPieceRoutines;
        },
      );
    }
    if (intent === 'staff_review') {
      tryLoad(moduleLoaders?.loadStaffActionPlan ?? (() => import('./staffActionPlan')), (m) => {
        deps.buildStaffActionPlan = m.buildStaffActionPlan;
      });
      tryLoad(moduleLoaders?.loadStaffRatings ?? (() => import('./staffRatings')), (m) => {
        deps.formatStars = m.formatStars;
      });
    }
    if (
      intent === 'injuries_and_availability' ||
      intent === 'training_focus' ||
      intent === 'full_briefing' ||
      playerEvaluationFallsThrough
    ) {
      tryLoad(
        moduleLoaders?.loadSquadMedicalFitness ??
          (depLoaders[3] as () => Promise<typeof import('./squadMedicalFitness')>),
        (m) => {
          deps.buildOfflineMedicalSummary = m.buildOfflineMedicalSummary;
        },
      );
    }

    const isFullOrFallthrough = intent === 'full_briefing' || playerEvaluationFallsThrough;
    const isMatchedPlayerEval = intent === 'player_evaluation' && !playerEvaluationFallsThrough;

    const needsBestXiSolver =
      intent === 'shortlist_and_recruitment' ||
      intent === 'tactics_and_xi' ||
      intent === 'injuries_and_availability' ||
      (intent === 'fixture_run_in_and_opponent' && Boolean(decoded?.nextOpponentScout)) ||
      intent === 'training_focus' ||
      intent === 'playbook_guide' ||
      isFullOrFallthrough;
    const needsPitchTacticHelpers =
      needsBestXiSolver ||
      (Boolean(decoded?.tactics?.length) &&
        (intent === 'form_and_finances' || isFullOrFallthrough));
    if (needsBestXiSolver) {
      tryLoad(moduleLoaders?.loadBestXiSolver ?? (() => import('./bestXiSolver')), (m) => {
        deps.solveBestXi = m.solveBestXi;
        deps.applyCustomSlotOverrides = m.applyCustomSlotOverrides;
        deps.isSuspensionActiveForCompetition = m.isSuspensionActiveForCompetition;
      });
    }
    if (needsPitchTacticHelpers) {
      tryLoad(
        moduleLoaders?.loadPitchTacticHelpers ?? (() => import('./pitchTacticHelpers')),
        (m) => {
          deps.resolveActiveSavedTacticIndex = m.resolveActiveSavedTacticIndex;
        },
      );
    }

    const needsTacticBlueprint =
      Boolean(decoded) &&
      input.liveLastMatchTactic == null &&
      (intent === 'shortlist_and_recruitment' ||
        intent === 'tactics_and_xi' ||
        intent === 'training_focus' ||
        intent === 'form_and_finances' ||
        intent === 'playbook_guide' ||
        isFullOrFallthrough);
    const needsGovernanceBuild =
      Boolean(decoded) &&
      input.liveGovernance == null &&
      (intent === 'morale_and_promises' || intent === 'form_and_finances' || isFullOrFallthrough);
    if (intent === 'morale_and_promises' || needsTacticBlueprint || needsGovernanceBuild) {
      tryLoad(
        moduleLoaders?.loadClubGovernanceAndTactics ?? (() => import('./clubGovernanceAndTactics')),
        (m) => {
          deps.buildClubGovernanceState = m.buildClubGovernanceState;
          deps.buildLastMatchTacticBlueprint = m.buildLastMatchTacticBlueprint;
          deps.formatPlayerMoraleLabel = m.formatPlayerMoraleLabel;
        },
      );
      if (needsTacticBlueprint || needsGovernanceBuild) {
        tryLoad(
          moduleLoaders?.loadBinaryDictionary ?? (() => import('./fm27BinaryDictionary')),
          (m) => {
            deps.loadFm27BinaryDictionary = m.loadFm27BinaryDictionary;
          },
        );
      }
      if (needsTacticBlueprint) {
        tryLoad(
          moduleLoaders?.loadTacticRoleInference ?? (() => import('./fm27TacticRoleInference')),
          (m) => {
            deps.loadTacticRoleOverrides = m.loadTacticRoleOverrides;
          },
        );
      }
    }

    const needsTransferAudit =
      isMatchedPlayerEval ||
      intent === 'shortlist_and_recruitment' ||
      intent === 'contracts_and_transfers' ||
      isFullOrFallthrough;
    if (needsTransferAudit) {
      tryLoad(moduleLoaders?.loadTransferAudit ?? (() => import('./transferAudit')), (m) => {
        deps.buildSquadTransferAudit = m.buildSquadTransferAudit;
        deps.buildTransferAuditLeagueContext = m.buildTransferAuditLeagueContext;
      });
    }

    const needsBudgetLedger =
      needsTransferAudit ||
      intent === 'form_and_finances' ||
      intent === 'shortlist_and_recruitment';
    if (needsBudgetLedger) {
      tryLoad(
        moduleLoaders?.loadAnalystRecruitmentHelpers ??
          (() => import('./analystRecruitmentHelpers')),
        (m) => {
          deps.resolveAnalystBudgetLedger = m.resolveAnalystBudgetLedger;
          deps.resolveAnalystShortlistPool = m.resolveAnalystShortlistPool;
          deps.evaluateAndEnrichAnalystShortlist = m.evaluateAndEnrichAnalystShortlist;
          deps.evaluateAndEnrichAnalystShortlistAsync = m.evaluateAndEnrichAnalystShortlistAsync;
          deps.buildAnalystWindowTransferPlan = m.buildAnalystWindowTransferPlan;
        },
      );
    }

    if (intent === 'shortlist_and_recruitment') {
      tryLoad(
        moduleLoaders?.loadShortlistAdviceEngine ?? (() => import('./shortlistAdviceEngine')),
        (m) => {
          deps.hasWarmShortlistEvaluationCache = m.hasWarmShortlistEvaluationCache;
          deps.mapExactSlotToBucketCode = m.mapExactSlotToBucketCode;
        },
      );
      tryLoad(
        moduleLoaders?.loadShortlistAnalystContext ?? (() => import('./shortlistAnalystContext')),
        (m) => {
          deps.countRealisticLoanCandidates = m.countRealisticLoanCandidates;
          deps.detectShortlistQueryContext = m.detectShortlistQueryContext;
          deps.formatShortlistRealismTokens = m.formatShortlistRealismTokens;
          deps.formatShortlistTargetAttributes = m.formatShortlistTargetAttributes;
          deps.formatWindowTransferPlanLines = m.formatWindowTransferPlanLines;
          deps.isRawTargetExcludedByAgentQuote = m.isRawTargetExcludedByAgentQuote;
          deps.readShortlistTargetAttribute = m.readShortlistTargetAttribute;
        },
      );
      tryLoad(
        moduleLoaders?.loadShortlistAgentQuotes ?? (() => import('./shortlistAgentQuotes')),
        (m) => {
          deps.applyAgentQuotesToTargets = m.applyAgentQuotesToTargets;
          deps.formatAgentQuoteBadge = m.formatAgentQuoteBadge;
          deps.getAgentQuoteForTarget = m.getAgentQuoteForTarget;
          deps.readShortlistAgentQuotes = m.readShortlistAgentQuotes;
        },
      );
    }

    if (intent === 'loan_watch' || intent === 'contracts_and_transfers' || isFullOrFallthrough) {
      tryLoad(moduleLoaders?.loadLoanWatch ?? (() => import('./loanWatch')), (m) => {
        deps.buildLoanWatchSummary = m.buildLoanWatchSummary;
        deps.formatLoanWatchForAnalyst = m.formatLoanWatchForAnalyst;
      });
    }

    if (
      intent === 'tactics_and_xi' ||
      intent === 'fixture_run_in_and_opponent' ||
      intent === 'training_focus' ||
      isFullOrFallthrough
    ) {
      tryLoad(
        moduleLoaders?.loadGuidanceRegistry ?? (() => import('../data/fm27GuidanceRegistry')),
        (m) => {
          deps.guidanceRegistry = m.FM27_GUIDANCE_REGISTRY;
        },
      );
      if (intent === 'fixture_run_in_and_opponent' || intent === 'training_focus') {
        tryLoad(moduleLoaders?.loadFixtureRunIn ?? (() => import('./fixtureRunIn')), (m) => {
          deps.buildFixtureRunInSummary = m.buildFixtureRunInSummary;
          deps.computeManagedXiOutfieldProfile = m.computeManagedXiOutfieldProfile;
        });
      }
    }
  }
  if (loaders.length > 0) {
    await Promise.all(loaders);
    if (asyncOptions.signal?.aborted) return null;
  }

  if (!hasLoadedSave || intent !== 'shortlist_and_recruitment') {
    return buildOfflineTacticalBriefingCore(input, undefined, deps);
  }

  const prep = prepareOfflineShortlistEvaluation(input, effectiveQuery, inheritedQuery, deps);
  const evalInput = prep[6];
  if (!evalInput || !deps.evaluateAndEnrichAnalystShortlistAsync) {
    return buildOfflineTacticalBriefingCore(input, undefined, deps);
  }
  const shortlistAudit = await deps.evaluateAndEnrichAnalystShortlistAsync(evalInput, asyncOptions);
  if (shortlistAudit === null || asyncOptions.signal?.aborted) return null;

  return buildOfflineTacticalBriefingCore(input, [prep, shortlistAudit], deps);
}

export function buildOfflineTacticalBriefingCore(
  input: OfflineBriefingInput,
  precomputed?: readonly [
    ReturnType<typeof prepareOfflineShortlistEvaluation>,
    ShortlistAuditSummary,
  ],
  deps: OfflineBriefingDomainDeps = {},
): OfflineBriefingResponse {
  const searchGroundedKnowledgeEntries = deps.searchGroundedKnowledge ?? EMPTY_KNOWLEDGE_SEARCH;
  const club = input.clubName && input.clubName !== '--' ? input.clubName : 'Your Club';
  const saveDate = input.saveDate && input.saveDate !== '--' ? input.saveDate : '--';
  const hydrated = input.hydratedFmSave ?? null;
  const decoded = hydrated?.decodedPayload ?? null;
  const activeBuild =
    decoded?.meta && deps.resolveSaveCompatibility
      ? deps.resolveSaveCompatibility(decoded.meta).build
      : null;
  const searchKb = (q: string, limit = 3) => searchGroundedKnowledgeEntries(q, limit, activeBuild);
  const playbookSummaryLines: string[] = tryRead(() => {
    const store = readPersonalPlaybookStore(input.storage);
    const custom = store.customPlaybooks.find((p) => p.id === store.activePlaybookId);
    const meta = custom ?? getActivePlaybookMeta(store);
    const preferredShape = custom
      ? custom.preferredShape
      : (BUILT_IN_PLAYBOOK_SHAPES[meta.id] ?? '4-3-3 DM Wide');
    return [
      `- **Active Playbook (${meta.name}):** Preferred Shape ${preferredShape}`,
      ...(custom?.nonNegotiables.length
        ? [`- **Playbook Non-Negotiables:** ${custom.nonNegotiables.slice(0, 3).join(' | ')}`]
        : []),
    ];
  }, []);
  const attachedImageCount =
    typeof input.attachedImageCount === 'number' && input.attachedImageCount > 0
      ? Math.floor(input.attachedImageCount)
      : 0;
  const imageLabel =
    attachedImageCount === 1 ? 'attached screenshot' : `${attachedImageCount} attached screenshots`;
  const rawQuery = (input.userQuery || '').trim();
  const hasLoadedSave = Boolean(input.players && input.players.length > 0);
  const [intent, effectiveQuery, resolvedMatchedPlayers, inheritedQuery = ''] =
    resolveEffectiveOfflineIntent(
      input.userQuery,
      input.priorTurnsForHistory,
      activeBuild,
      input.players,
      searchGroundedKnowledgeEntries,
    );
  const currencySymbol = resolveCurrencySymbol(
    input.balance,
    input.wageSpend,
    hydrated?.balanceLabel,
    hydrated?.wageComplianceLabel,
    input.currencySymbol,
  );

  const rawFallback = (input.fallbackReason || '').trim().replace(/\.+$/, '');
  const safeFallback =
    rawFallback &&
    /zero-api-key|api\s*key|gemini_api_key|static\s+(?:preview|host)|http\s+\d{3}|network\s+error/i.test(
      rawFallback,
    )
      ? 'Live AI Analyst is unavailable right now'
      : rawFallback;
  const briefingSubtitle = safeFallback ? `> *Local Tactical Briefing — ${safeFallback}.*` : null;
  const localScreen = (suffix: string) => `Local Briefing — ${suffix}`;
  const localTitle = (suffix: string) => `${club} Local Briefing — ${suffix}`;
  const respond = (
    lines: string[],
    screenDetected: string,
    immediateClicks: string[],
    followUpQuestions: string[],
    sourceCitations: AnalystCitationSection[],
    chronicleTitle: string,
    chronicleOutcomeMetric: string,
    trim = false,
  ): OfflineBriefingResponse => {
    const md = lines.join('\n');
    const scrub = scrubRawCaPaTokens;
    const analysisMarkdown = scrub(trim ? md.trim() : md);
    const check = checkFm27ResponseWarnings(
      analysisMarkdown,
      hasLoadedSave ? { expectedCurrencySymbol: currencySymbol } : undefined,
    );
    const citations = normalizeAnalystCitations(sourceCitations) as AnalystCitationSection[];
    return {
      screenDetected: scrub(screenDetected),
      inGameDate: saveDate,
      analysisMarkdown,
      immediateClicks: immediateClicks.map(scrub),
      followUpQuestions: followUpQuestions.map(scrub),
      sourceCitations: citations.length > 0 ? citations : [CITE_SNAPSHOT],
      chronicleTitle: scrub(chronicleTitle),
      chronicleOutcomeMetric: scrub(chronicleOutcomeMetric),
      ...(check.warnings.length > 0 ? { accuracyWarnings: check.warnings } : {}),
    };
  };

  // Explicit offline screenshot limitation notice when images are attached without a save-domain question
  if (
    attachedImageCount > 0 &&
    (!hasLoadedSave ||
      isScreenshotFocusedQuery(rawQuery) ||
      (intent === 'full_briefing' && !isExplicitFullBriefingQuery(rawQuery)))
  ) {
    const reconnectClick =
      'Reconnect and resend the screenshot when Live AI Analyst is back online';
    return respond(
      [
        `### ${club !== 'Your Club' ? `${club} — ` : ''}Screenshot Inspection Unavailable Offline`,
        ...(briefingSubtitle ? [briefingSubtitle] : []),
        '',
        `Your ${imageLabel} cannot be inspected while Live AI Analyst is offline. No screenshot details have been guessed or fabricated.`,
        '',
        `Reconnect to Live AI Analyst to analyse screenshots, or ${
          hasLoadedSave
            ? `ask a text question about ${club}'s squad, finances, expiring contracts, rotation, set pieces, or next fixture using your loaded save.`
            : 'import your `.fm` save and ask a text question for local club analysis.'
        }`,
      ],
      'Offline Briefing — Screenshot Unavailable Offline',
      hasLoadedSave
        ? [
            'Ask a text question about your squad, contracts, finances, or Best XI while offline',
            reconnectClick,
          ]
        : [
            reconnectClick,
            'Drop your FM27 .fm save file into Auto-Sync to unlock local squad briefings',
          ],
      hasLoadedSave
        ? ['How do our finances look?', FOLLOW_UP_ROTATE, 'How do I handle expiring contracts?']
        : [
            'How does Tactical Effectiveness work in FM27?',
            'Explain how Dual-Phase IP/OOP tactics work in FM27',
          ],
      [hasLoadedSave ? CITE_SNAPSHOT : 'Hub · Auto-Sync'],
      'Local Briefing — Screenshot Unavailable Offline',
      'Screenshot Skipped Offline',
    );
  }

  // Zero fake/mock data guarantee: answer non-club-specific Playbook & FM27 mechanics questions, else return awaiting-save notice.
  if (!hasLoadedSave) {
    const currentPlaybookQuery = (effectiveQuery || rawQuery).trim();
    const fallbackPlaybookQuery = inheritedQuery.trim();
    const playbookQuery = currentPlaybookQuery || fallbackPlaybookQuery;
    const canAnswerFromPlaybook =
      Boolean(playbookQuery) &&
      (intent === 'playbook_guide' ||
        (EMPTY_SAVE_PLAYBOOK_MECHANICS_PATTERN.test(playbookQuery) &&
          !CLUB_SPECIFIC_SAVE_QUERY_PATTERN.test(playbookQuery)));
    if (canAnswerFromPlaybook) {
      const toSearchTerm = (query: string) =>
        intent === 'set_pieces' ? `${query} set pieces corners` : query;
      let entries = currentPlaybookQuery ? searchKb(toSearchTerm(currentPlaybookQuery)) : [];
      if (entries.length === 0 && fallbackPlaybookQuery) {
        entries = searchKb(toSearchTerm(fallbackPlaybookQuery));
      }
      if (
        entries.length === 0 &&
        (intent === 'playbook_guide' ||
          classifyOfflineBriefingIntentWithDeps(
            playbookQuery,
            activeBuild,
            undefined,
            searchGroundedKnowledgeEntries,
          ) === 'playbook_guide')
      ) {
        entries = searchKb('dual phase tactics', 2);
      }
      if (entries.length > 0) {
        const primary = entries[0];
        const lines: string[] = [
          `### ${primary.title}`,
          ...(briefingSubtitle ? [briefingSubtitle] : []),
          '',
        ];
        if (playbookSummaryLines.length > 0) lines.push(...playbookSummaryLines, '');
        appendPlaybookEntries(lines, entries, primary.id);
        lines.push(
          "Import your `.fm` save file anytime to apply this guidance to your club's real squad and numbers.",
        );
        return respond(
          lines,
          localScreen(`Playbook (${primary.category})`),
          [
            'Tactics -> In Possession / Out of Possession -> Review IP & OOP role pairings',
            'Training -> Calendar -> Check Tactical Effectiveness across both phases',
          ],
          ['How does Tactical Effectiveness work in FM27?', 'Show corner routine roles'],
          [CITE_KB],
          `Local Playbook — ${primary.category}`,
          'Local Playbook',
          true,
        );
      }
    }

    return respond(
      [
        '### Local Tactical Briefing\n\nNo `.fm` save or squad export is loaded yet. Import your FM27 `.fm` save (or CSV/HTML export) above to unlock the full local Director of Football briefing, Dual-Phase IP/OOP Best XI solver, contract audit, and matchday prep.',
      ],
      'Offline Briefing — Awaiting .fm Save',
      [
        'Drop your FM27 .fm save file into the Auto-Sync dropzone',
        'Or import a squad CSV/HTML view export for instant local analysis',
      ],
      [
        'Explain how Dual-Phase IP/OOP tactics work in FM27',
        'Run a local squad & contract audit after loading my save',
      ],
      ['Hub · Auto-Sync'],
      'Local Briefing — Awaiting .fm Save',
      'Offline',
    );
  }

  const nextCompetitionName = decoded?.upcomingFixtures?.[0]?.competition ?? null;
  const nextOpponentStanding = decoded?.leagueStanding?.nextOpponentStanding ?? null;
  const nextOpponentScout = decoded?.nextOpponentScout ?? null;
  const shape: FormationPresetKey = input.activeShape ?? '4-3-3 DM Wide';

  const savedTactics = decoded?.tactics;
  const savedTacticCount = savedTactics?.length ?? 0;
  const activeTacticIndex = deps.resolveActiveSavedTacticIndex
    ? deps.resolveActiveSavedTacticIndex(savedTactics, input.selectedSavedTacticIndex ?? 0)
    : 0;
  const activeTacticSlotSuffix =
    savedTacticCount > 0 ? ` · Slot ${activeTacticIndex + 1}/${savedTacticCount}` : '';

  const resolvedStaff =
    input.staff && input.staff.length > 0 ? input.staff : (hydrated?.updatedStaff ?? []);
  const resolvedRecruitmentCases = input.recruitmentCases ?? [];
  const getBudgetLedger = () =>
    deps.resolveAnalystBudgetLedger
      ? deps.resolveAnalystBudgetLedger({
          decoded,
          hydratedFmSave: hydrated,
          players: input.players,
          priorSnapshots: input.priorSnapshots ?? null,
          clubName: club,
          saveDate,
          currencySymbol,
        })
      : {
          postDealBudgetLedger: null,
          postDealLedgerLine: null,
          reconciledTransferBudgetRemaining: null,
          pendingBidsTransferBudgetRemaining: null,
        };

  const screenshotWarningLine =
    attachedImageCount > 0
      ? `> **Offline Screenshot Notice:** Your ${imageLabel} cannot be inspected offline — this local briefing uses your saved club data only.`
      : null;
  const startLines = (heading: string, ...rest: string[]): string[] => [
    heading,
    ...(briefingSubtitle ? [briefingSubtitle] : []),
    ...(screenshotWarningLine ? [screenshotWarningLine] : []),
    '',
    ...rest,
  ];
  const nextFixtureLine = `- **Next Fixture:** ${input.nextFixture || '--'}${nextCompetitionName ? ` (${nextCompetitionName})` : ''}`;
  const formatWeakSlotClick = (slot: { label: string; ipRole: string; oopRole: string }) =>
    `Tactics -> In Possession / Out of Possession -> Inspect ${formatSlotGap(slot)}`;
  const formatExpiringClick = (list: ReadonlyArray<readonly [PlayerRecord, number]>) =>
    `Player Profile -> Contract -> Review ${list.length} expiring deal(s) (top priority: ${list[0][0].name})`;
  const formatSellClick = (count: number) =>
    `Player Profile -> Transfer -> Offer ${count} surplus/sell candidate(s) via TransferRoom`;

  const getFixtureRunIn = (): FixtureRunInSummary =>
    deps.buildFixtureRunInSummary
      ? deps.buildFixtureRunInSummary(decoded?.upcomingFixtures, decoded?.leagueStanding)
      : {
          items: [],
          congestedCount: 0,
          hasCongestion: false,
          averageOpponentPpg: null,
          top4Count: 0,
          cupOrNonLeagueCount: 0,
        };

  const { activeSquad, loanedOut } = partitionAnalystSquad(input.players);

  const getActiveSuspensions = createLazy(() =>
    hydrated?.activeSuspensions && hydrated.activeSuspensions.length > 0
      ? hydrated.activeSuspensions
      : activeSquad.flatMap((p) => p.activeSuspensions || []),
  );

  const getXi = createLazy(() => {
    // Match War Room & live Analyst: active First-Team pool with trialists and loaned-out
    // players excluded before checking the 11-player threshold, and injured & next-match-banned excluded by solver.
    if (!deps.solveBestXi || !deps.applyCustomSlotOverrides) {
      const emptyBestXi = {
        shape,
        startingXI: [],
        rotatedBTeam: [],
        bench: [],
        averageFitPct: 0,
        weakestSlot: null,
      } as unknown as BestXiResult;
      return [emptyBestXi, emptyBestXi.startingXI, []] as const;
    }
    const solverPool = selectActiveFirstTeamSolverPool(activeSquad);
    const activeSuspensions = getActiveSuspensions();
    const xiOpts = {
      customSlots: input.customSlots,
      excludeInjured: true,
      excludeSuspended: true,
      activeSuspensions,
      nextCompetitionName,
    };
    const solvedXi = deps.solveBestXi(solverPool, { shape, ...xiOpts });
    const bestXi = deps.applyCustomSlotOverrides(solvedXi, activeSquad, {
      ...xiOpts,
      excludeTrialists: true,
    });
    const effectiveStartingXi = bestXi.startingXI;
    const weakSlots = effectiveStartingXi
      .filter((s) => !s.player || s.combinedFitPct < 60)
      .slice(0, 4);
    return [bestXi, effectiveStartingXi, weakSlots] as const;
  });

  const getEffectiveXiPlayers = (): PlayerRecord[] =>
    getXi()[1]
      .map((s) => s.player)
      .filter((p): p is PlayerRecord => Boolean(p));

  const getSetPiecePlan = createLazy(
    () => deps.buildDynamicSetPieceRoutines?.(activeSquad) ?? null,
  );

  const getAuditBundle = createLazy(() => {
    if (!deps.buildSquadTransferAudit) {
      return [null as SquadTransferAudit | null, [], [], 0] as const;
    }
    const { reconciledTransferBudgetRemaining } = getBudgetLedger();
    const audit = deps.buildSquadTransferAudit(
      input.players,
      saveDate,
      resolveOfflineAuditFinances(input, reconciledTransferBudgetRemaining, currencySymbol),
      hydrated?.divisionBenchmarks ?? null,
      deps.buildTransferAuditLeagueContext?.(hydrated),
    );
    const sellCandidates = audit.playerAdvice.filter(
      (a) => a.verdict === 'Sell / Transfer List' || a.verdict === 'Let Expire',
    );
    const promoteYouth = audit.playerAdvice.filter((a) =>
      a.tags.some((t) => t.startsWith('Promote to Backup')),
    );
    const cv = audit.countsByVerdict;
    const keepCount = (cv['Hold'] ?? 0) + (cv['Renew Now'] ?? 0) + (cv['Protect Youth Asset'] ?? 0);
    return [audit, sellCandidates, promoteYouth, keepCount] as const;
  });

  const getLiveDict = createLazy(() => deps.loadFm27BinaryDictionary?.(input.storage));

  const getLastTactic = () =>
    resolveOfflineLastTactic(input, getLiveDict(), deps, activeTacticIndex, savedTacticCount);

  const getGovernance = () => {
    if (input.liveGovernance != null) return input.liveGovernance;
    if (!decoded) return hydrated?.governance ?? null;
    const liveDict = getLiveDict();
    if (!deps.buildClubGovernanceState || !liveDict) return hydrated?.governance ?? null;
    return deps.buildClubGovernanceState(decoded, input.players, liveDict, input.storage);
  };

  const formatActiveTacticLine = (t: NonNullable<ReturnType<typeof getLastTactic>>) =>
    `- **Active Save Tactic (${t.tacticName}${activeTacticSlotSuffix}):** IP ${t.inPossessionFormation} / OOP ${t.outOfPossessionFormation} · ${t.mentality} (${t.styleName}) · Effectiveness ${t.tacticalEffectivenessScore}/100`;

  const getMedicalSummary = createLazy(() =>
    deps.buildOfflineMedicalSummary?.({
      players: [...activeSquad, ...loanedOut],
      activeInjuries: decoded?.activeInjuries,
      activeSuspensions: getActiveSuspensions(),
      upcomingFixtures: decoded?.upcomingFixtures,
    }),
  );

  const getAvailability = createLazy(() => {
    const medical = getMedicalSummary();
    const activeInjuries = decoded?.activeInjuries;
    let injuredLabels: string[];
    let injuredCount: number;
    if (medical != null) {
      injuredLabels = medical.injuries;
      injuredCount = medical.injuredCount;
    } else if (activeInjuries?.length) {
      injuredLabels = activeInjuries
        .slice(0, 5)
        .map((i) => `${i.playerName || 'Player'} (${i.typeName})`);
      injuredCount = activeInjuries.length;
    } else {
      const injured = activeSquad.filter((p) => p.status === 'Injured');
      injuredLabels = injured.slice(0, 5).map((p) => `${p.name} (${p.position})`);
      injuredCount = injured.length;
    }

    const banState = new Map<string | number, boolean>();
    for (const ban of getActiveSuspensions()) {
      const isNext = deps.isSuspensionActiveForCompetition
        ? deps.isSuspensionActiveForCompetition(ban, nextCompetitionName)
        : true;
      const mark = (k: string | number) => banState.set(k, isNext || Boolean(banState.get(k)));
      if (typeof ban.playerUid === 'number') mark(ban.playerUid);
      if (ban.playerName) mark(ban.playerName.toLowerCase());
    }

    const nextMatchBanned: PlayerRecord[] = [];
    const otherCompBanned: PlayerRecord[] = [];
    for (const p of activeSquad) {
      const u = typeof p.uid === 'number' ? banState.get(p.uid) : undefined;
      const n =
        typeof p.name === 'string' && p.name ? banState.get(p.name.toLowerCase()) : undefined;
      if (u === true || n === true) nextMatchBanned.push(p);
      else if (u === false || n === false) otherCompBanned.push(p);
    }

    return [injuredLabels, injuredCount, nextMatchBanned, otherCompBanned] as const;
  });

  const getExpiringSoon = createLazy(() =>
    input.players
      .flatMap((player): Array<readonly [PlayerRecord, number]> => {
        if (!canRenewPlayerContract(player)) return [];
        const monthsLeft = resolvePlayerContractMonthsLeft(player, saveDate);
        return monthsLeft !== null && monthsLeft >= 0 && monthsLeft <= 6
          ? [[player, monthsLeft]]
          : [];
      })
      .sort((a, b) => a[1] - b[1]),
  );

  const getComp = createLazy(() => computeCompetitiveSummary(input.matches || [], saveDate));

  const getSnapshotLines = (): string[] => {
    const allMatches = input.matches || [];
    const { currentSeason } = extractMatchSeasons(allMatches, saveDate);
    const activeSeasonScope =
      currentSeason !== 'ALL' ? currentSeason : deriveFootballSeasonLabel(saveDate);
    const knownSeason = activeSeasonScope !== 'Unknown Season' ? activeSeasonScope : undefined;
    const scopeBreakdown = summarizeMatchesByScope(allMatches, knownSeason);
    const compSummary = getComp();
    const lastTactic = getLastTactic();
    const atRisk = getGovernance()?.playerPromiseAudits.filter(
      (a) => a.status === 'breached' || a.status === 'at_risk',
    );
    const snapshotLines: string[] = [
      `- **Save Date:** ${formatDisplayDate(saveDate)} | **Standing:** ${input.leagueStandingSub || '--'}`,
      `- **Finances:** Balance ${input.balance || '--'} | Wage Spend ${input.wageSpend || '--'}`,
    ];
    if (scopeBreakdown.competitive.played > 0) {
      snapshotLines.push(
        `- **Competitive Record (${knownSeason ?? 'Current'}):** ${[
          scopeBreakdown.league.played > 0 &&
            `League: ${formatBucketCompactSummary(scopeBreakdown.league)}`,
          scopeBreakdown.cup.played > 0 && `Cup: ${formatBucketCompactSummary(scopeBreakdown.cup)}`,
          scopeBreakdown.friendly.played > 0 &&
            `Friendlies (excluded): ${scopeBreakdown.friendly.played}GP`,
        ]
          .filter(Boolean)
          .join(' | ')}`,
      );
    } else if (compSummary.played > 0) {
      snapshotLines.push(
        `- **Competitive Record:** ${compSummary.wins}W-${compSummary.draws}D-${compSummary.losses}L (${compSummary.played} played, ${compSummary.points} pts, xG Diff ${compSummary.xgDiff > 0 ? '+' : ''}${compSummary.xgDiff.toFixed(2)})`,
      );
    } else {
      snapshotLines.push('- **Competitive Record:** No competitive matches logged yet');
    }
    if (lastTactic) snapshotLines.push(formatActiveTacticLine(lastTactic));
    if (atRisk?.length) {
      snapshotLines.push(
        `- **Playing-Time Promise Risks (${atRisk.length}):** ${joinTop(
          atRisk,
          4,
          (a) => `${a.playerName} (${a.promisedPlayingTime}, ${a.actualMinutesSharePct}% mins)`,
        )}`,
      );
    }
    return snapshotLines;
  };

  const getTacticsLines = (): string[] => {
    const [bestXi, effectiveStartingXi, weakSlots] = getXi();
    const filledSlots = effectiveStartingXi.filter((s) => s.player);
    const tacticsLines: string[] = [
      ...playbookSummaryLines,
      `- **Projected XI Role Fit:** ${Math.round(bestXi.averageFitPct)}/100 across ${filledSlots.length}/11 filled slots (First-Team fit & available)`,
    ];
    const activeCustomPreset =
      input.customTacticPresets?.find((preset) => preset.id === input.activeTacticPresetId) ??
      input.customTacticPresets?.[0];
    if (activeCustomPreset) {
      const presetTi = activeCustomPreset.teamInstructions;
      const phaseParts = (
        [
          ['IP', presetTi?.inPossession],
          ['Transition', presetTi?.inTransition],
          ['OOP', presetTi?.outOfPossession],
        ] as const
      ).flatMap(([label, list]) => {
        const items = list?.filter(Boolean);
        return items?.length ? [`${label}: ${items.join(', ')}`] : [];
      });
      if (phaseParts.length > 0 || activeCustomPreset.mentality || input.applyToAnalystOnly) {
        tacticsLines.push(
          `- **Active Pitch XI Preset (${activeCustomPreset.name}${input.applyToAnalystOnly ? ' · Sandbox Draft' : ''}):** Mentality ${activeCustomPreset.mentality || 'Balanced'} · Instructions: ${phaseParts.length > 0 ? phaseParts.join(' | ') : 'Default'}`,
        );
      }
    }
    const xiLine = filledSlots
      .map((s) => `${s.label}: ${s.player!.name} (${s.ipRole} / ${s.oopRole})`)
      .join(' · ');
    if (xiLine) {
      tacticsLines.push(`- **Starting XI:** ${xiLine}`);
    }
    if (weakSlots.length > 0) {
      tacticsLines.push(
        '- **Positional Weak Spots:**',
        ...weakSlots.map((slot) =>
          slot.player
            ? `  - **${slot.label}** (${slot.player.name}, ${formatStarRating(slot.player.ability)}): Fit ${Math.round(slot.combinedFitPct)}/100 for ${slot.ipRole} IP / ${slot.oopRole} OOP`
            : `  - **${slot.label}** (${slot.ipRole} IP / ${slot.oopRole} OOP): Unfilled — recruitment priority`,
        ),
      );
    } else {
      tacticsLines.push('- **Positional Weak Spots:** None — all 11 slots meet ≥ 60/100 role fit.');
    }
    return tacticsLines;
  };

  const isFastSync = Boolean(hydrated?.fastSync ?? decoded?.fastSync ?? decoded?.meta?.fastSync);
  const agreedDeals = decoded?.agreedDeals ?? hydrated?.agreedDeals ?? null;
  const activeOffersSummary = formatActiveTransferOffersSummary(
    decoded?.activeTransferOffers,
    currencySymbol,
  );
  const appendDealsAndOffers = (target: string[], showEmpty: boolean): void => {
    const deals = formatAgreedDealsSummary(agreedDeals, currencySymbol);
    if (deals || showEmpty) {
      target.push(
        `- **Agreed / Future Incoming Deals${deals ? ` (${agreedDeals!.length}, unconfirmed contract.chain)` : ''}:** ${deals || 'None recorded.'}`,
      );
    }
    if (activeOffersSummary || showEmpty) {
      target.push(`- **Active Transfer Offers:** ${activeOffersSummary || 'None pending.'}`);
    }
  };
  const pushFormattedRows = (target: string[], text: string): void => {
    for (const row of text.split('\n')) {
      if (row.trim()) target.push(row.startsWith('- ') ? row : `- **${row}**`);
    }
  };
  const getLoanWatch = () =>
    deps.buildLoanWatchSummary
      ? deps.buildLoanWatchSummary({
          players: input.players,
          loansOut: resolveAnalystLoansOut(hydrated, decoded),
          saveDate: hydrated?.saveDateLabel || saveDate,
          clubMatchesPlayed: getComp().played || null,
          fastSync: isFastSync,
          currencySymbol,
        })
      : {
          totalActive: 0,
          urgentCount: 0,
          headline: 'No Active Loans',
          loanedOut: [],
          loanedIn: [],
        };

  const getContractLines = (): string[] => {
    const [audit, sellCandidates, promoteYouth, keepCount] = getAuditBundle();
    const expiringSoon = getExpiringSoon();
    const loanWatch = getLoanWatch();
    const contractLines: string[] = [
      ...(audit
        ? [
            `- **Club & League Level Standard:** ${audit.leagueLevelCalibration.clubTierLabel} · Starter Floor ${audit.tierBenchmarks.firstTeamStarterFloor.toFixed(1)}★ (Key Attrs ≥ ${audit.leagueLevelCalibration.starterAttrBaseline}/20)`,
            `- **Squad Health:** ${keepCount} Core/Renew | ${sellCandidates.length} Sell/Release Candidates | ${audit.loanAdvice.developmentLoansOut.length} Dev Loans Out | ${expiringSoon.length} Expiring ≤ 6 Months`,
            ...audit.loanAdvice.strategyNotes.slice(0, 2).map((n) => `- **Loan Strategy:** ${n}`),
          ]
        : [`- **Squad Health:** ${expiringSoon.length} Expiring ≤ 6 Months`]),
      loanWatch.totalActive > 0
        ? `- **Loan Watch:** ${loanWatch.headline}${isFastSync ? ' (Fast Sync — stats pending)' : ''}`
        : '- **Loan Watch:** No active loans recorded.',
    ];
    appendDealsAndOffers(contractLines, intent === 'contracts_and_transfers');
    if (expiringSoon.length > 0) {
      contractLines.push(
        `- **Expiring Soon:** ${joinTop(expiringSoon, 5, ([player, monthsLeft]) => `${player.name} (${player.position}, ${formatStarRating(player.ability)}, ${monthsLeft}m left)`)}`,
      );
    }
    if (sellCandidates.length > 0) {
      contractLines.push(
        `- **Wage / Surplus Review:** ${joinTop(sellCandidates, 4, (c) => `${c.player.name} (${c.player.position}, ${c.headline})`, '; ')}`,
      );
    }
    if (promoteYouth.length > 0) {
      contractLines.push(
        `- **Promote to Backup (Do Not Loan Out):** ${joinTop(promoteYouth, 4, (c) => `${c.player.name} (${c.player.position}, ${formatStarRating(c.player.ability)})`)}`,
      );
    }
    return contractLines;
  };

  const getAvailabilityLines = (): string[] => {
    const [injuredLabels, injuredCount, nextMatchBanned, otherCompBanned] = getAvailability();
    const medical = getMedicalSummary();
    const lines: string[] = [
      nextFixtureLine,
      `- **Injuries (${injuredCount}):** ${injuredLabels.join(', ') || 'None reported'}`,
      `- **Suspended for Next Match (${nextMatchBanned.length}):** ${
        joinTop(nextMatchBanned, 5, (p) => `${p.name} (${p.position})`) || 'None'
      }${
        otherCompBanned.length > 0
          ? ` | *Other-Comp Bans Only (Eligible Next Match): ${joinTop(otherCompBanned, 3, (p) => p.name)}*`
          : ''
      }`,
    ];
    if (medical) lines.push(...medical.availability);
    return lines;
  };

  const getSetPieceLines = (): string[] => {
    const setPiecePlan = getSetPiecePlan();
    if (!setPiecePlan?.aerialThreats.length) {
      return [
        '- **Set-Piece Specialists:** No detailed Jumping Reach or Corner attributes detected yet.',
      ];
    }
    const mv = (v: number | null) => v ?? MISSING_VALUE;
    const fmtTakers = (list: typeof setPiecePlan.leftFootTakers) =>
      joinTop(list, 3, (t) => `${t.name} (Cor ${mv(t.corners)})`) || MISSING_VALUE;
    return [
      `- **Set-Piece Specialists:** Aerial: ${joinTop(setPiecePlan.aerialThreats, 4, (a) => `${a.name} (JR ${mv(a.jumpingReach)})`)} | L-Foot: ${fmtTakers(setPiecePlan.leftFootTakers)} | R-Foot: ${fmtTakers(setPiecePlan.rightFootTakers)}`,
      `- **Rest-Defence Recovery Defenders (Stay Back):** ${joinTop(setPiecePlan.recoveryDefenders, 3, (d) => `${d.name} (Pac ${mv(d.pace)}, Acc ${mv(d.acceleration)}, Tck ${mv(d.tackling)})`) || MISSING_VALUE}`,
    ];
  };

  const getExpandedSetPieceLines = (): string[] => {
    const sp = getSetPiecePlan();
    if (!sp) return [];
    const mv = (v: number | null | undefined) => (isFiniteNum(v) ? String(v) : MISSING_VALUE);
    const fmt = <T extends { name: string }>(
      label: string,
      list: readonly T[],
      stats: (t: T) => string,
    ) =>
      list.length > 0
        ? [`- **${label}:** ${joinTop(list, 3, (t) => `${t.name} (${stats(t)})`)}`]
        : [];
    return [
      ...fmt(
        'Penalty Takers',
        sp.penaltyTakers,
        (t) => `Pen ${mv(t.penalties)}, Cmp ${mv(t.composure)}`,
      ),
      ...fmt(
        'Direct Free-Kick Takers',
        sp.directFreeKickTakers,
        (t) => `FK ${mv(t.freeKicks)}, Tec ${mv(t.technique)}`,
      ),
      ...fmt(
        'Wide Free-Kick Takers',
        sp.wideFreeKickTakers,
        (t) => `FK ${mv(t.freeKicks)}, Cro ${mv(t.crossing)}`,
      ),
      ...fmt(
        'Long-Throw Takers',
        sp.longThrowTakers,
        (t) => `LTh ${mv(t.longThrows)}, Str ${mv(t.strength)}`,
      ),
    ];
  };

  const getExpandedFinanceLines = (): string[] => {
    const lines: string[] = [];
    const finances = decoded?.finances;
    const {
      reconciledTransferBudgetRemaining,
      pendingBidsTransferBudgetRemaining,
      postDealLedgerLine,
    } = getBudgetLedger();
    if (finances || isFiniteNum(reconciledTransferBudgetRemaining)) {
      const budgetParts: string[] = [];
      if (isFiniteNum(reconciledTransferBudgetRemaining)) {
        budgetParts.push(
          `Transfer Budget Remaining ${formatCompactMoney(reconciledTransferBudgetRemaining, currencySymbol)}`,
        );
      }
      if (isFiniteNum(pendingBidsTransferBudgetRemaining)) {
        budgetParts.push(
          `After Pending Bids ${formatCompactMoney(pendingBidsTransferBudgetRemaining, currencySymbol)}`,
        );
      }
      const wb = finances?.wageBudgetWeekly;
      if (isFiniteNum(wb) && wb >= 0) {
        budgetParts.push(`Weekly Wage Budget ${formatCompactWeeklyWageOrZero(wb, currencySymbol)}`);
        const wp = finances?.wagePayrollWeekly;
        if (isFiniteNum(wp) && wp >= 0) {
          budgetParts.push(
            `Weekly Wage Headroom ${formatSignedWeeklyWageDelta(wb - wp, currencySymbol, 'compact')}`,
          );
        }
      }
      if (budgetParts.length > 0) {
        lines.push(`- **Budgets & Wage Headroom:** ${budgetParts.join(' | ')}`);
      }
    }
    if (postDealLedgerLine) {
      lines.push(`- **Post-Deal Budget Reconciliation:** ${postDealLedgerLine}`);
    }

    const runway = hydrated?.financialRunway;
    if (runway) {
      const runwayParts: string[] = [];
      if (typeof runway.status === 'string' && runway.status.trim().length > 0) {
        runwayParts.push(`Status ${runway.status.trim()}`);
      }
      if (isFiniteNum(runway.monthlyBurnRate)) {
        runwayParts.push(
          `Monthly Burn ${formatMonthlyMoney(runway.monthlyBurnRate, currencySymbol)}`,
        );
      }
      if (isFiniteNum(runway.runwayMonths)) {
        runwayParts.push(`Runway ${formatFinancialRunwayMonthsLabel(runway.runwayMonths, 'long')}`);
      }
      if (runwayParts.length > 0) {
        lines.push(`- **Cash Runway:** ${runwayParts.join(' | ')}`);
      }
    }

    return lines;
  };

  const getTrainingLine = (): string => {
    const reg = deps.guidanceRegistry;
    if (!reg) {
      return getXi()[2].length > 0
        ? '- **Tactical Effectiveness Focus:** Focus training on dual-phase tactical familiarity and role cohesion.'
        : '- **Recovery & Cohesion Focus:** Balance tactical sharpness with recovery and rest.';
    }
    return getXi()[2].length > 0
      ? `- **Tactical Effectiveness Focus:** ${reg.tacticalEffectivenessFocus.shortDirective}`
      : `- **Recovery & Cohesion Focus:** ${reg.postMatchRecoveryBuffer.shortDirective}`;
  };

  switch (intent) {
    case 'player_evaluation': {
      const matchedPlayers = resolveMatchedPlayers(
        resolvedMatchedPlayers,
        effectiveQuery,
        inheritedQuery,
        input.players,
      );
      if (matchedPlayers.length > 0) {
        const [audit] = getAuditBundle();
        const primary = matchedPlayers[0];
        const lines = startLines(
          matchedPlayers.length === 1
            ? `### ${club} — Player Evaluation: ${primary.name} (${primary.position})`
            : `### ${club} — Squad Player Evaluation (${matchedPlayers.map((p) => p.name).join(' vs ')})`,
        );

        const fmtN = (v: unknown, d?: number, pos?: boolean) =>
          isFiniteNum(v) && (!pos || v > 0)
            ? d !== undefined
              ? v.toFixed(d)
              : String(v)
            : MISSING_VALUE;
        let primaryAdvice: SquadTransferAudit['playerAdvice'][number] | undefined;
        for (const player of matchedPlayers) {
          const advice = audit?.playerAdvice.find((a) => a.player.id === player.id);
          if (player === primary) primaryAdvice = advice;
          const finishingDelta =
            isFiniteNum(player.goals) && isFiniteNum(player.xG) ? player.goals - player.xG : null;
          const finishingDeltaLabel =
            finishingDelta !== null
              ? `${finishingDelta > 0 ? '+' : ''}${finishingDelta.toFixed(2)}`
              : MISSING_VALUE;
          const resolvedMonthsLeft = resolvePlayerContractMonthsLeft(player, saveDate);
          const sortedRatings = player.positionRatings
            ? Object.entries(player.positionRatings)
                .filter(([, score]) => isFiniteNum(score) && score >= 10)
                .sort((a, b) => b[1] - a[1])
                .slice(0, 4)
            : [];
          if (matchedPlayers.length > 1) {
            lines.push(
              `#### ${player.name} (${player.position}, Age ${fmtN(player.age, undefined, true)})`,
            );
          }
          const clubWageShare = resolveClubWeeklyWageShare(player);
          const isLoanedOut = isLoanedOutSquadPlayer(player);
          const expiryLabel = (date: string) =>
            resolvedMonthsLeft !== null ? `${date} (${resolvedMonthsLeft}m left)` : date;
          const contractStatusLine =
            player.onTrial === true
              ? '- **Contract Status:** On Trial (no permanent club contract or wage)'
              : isLoanedOut
                ? `- **Contract Status:** Loaned Out · Retained Club Wage ${
                    clubWageShare !== null
                      ? formatCompactWeeklyWageOrZero(clubWageShare, currencySymbol)
                      : 'Unlisted'
                  } · Club Contract Expires ${expiryLabel(formatDisplayDate(player.expires || MISSING_VALUE))}`
                : isVerifiedIncomingLoanPlayer(player)
                  ? `- **Contract Status:** Incoming Loan · Club Wage Share ${
                      clubWageShare !== null
                        ? formatCompactWeeklyWageOrZero(clubWageShare, currencySymbol)
                        : 'Unlisted'
                    } · Loan Ends ${expiryLabel(formatDisplayDate(player.loanDetails?.loanEnd?.trim()) !== MISSING_VALUE ? formatDisplayDate(player.loanDetails?.loanEnd?.trim()) : formatDisplayDate(player.expires || MISSING_VALUE))}`
                  : `- **Contract Status:** Wage ${clubWageShare !== null && clubWageShare > 0 ? formatCompactWeeklyWage(clubWageShare, currencySymbol) : 'Unlisted'} · Expires ${expiryLabel(formatDisplayDate(player.expires || MISSING_VALUE))}`;
          lines.push(
            `- **Star Ratings & Role Profile:** Current ${formatStarRating(player.ability)} / Potential ${formatStarRating(player.potential)} · Status: ${isLoanedOut ? 'Loaned Out' : player.status}${player.isCaptain ? ' · Club Captain' : player.isViceCaptain ? ' · Vice-Captain' : ''} · Active Roles: ${player.ipRole} (IP) / ${player.oopRole} (OOP)`,
            `- **Positional Familiarity:** ${
              sortedRatings.length > 0
                ? sortedRatings.map(([pos, score]) => `${pos} (${Math.round(score)}/20)`).join(', ')
                : `${player.position}${player.secondaryPositions?.length ? ` (secondary: ${player.secondaryPositions.join(', ')})` : ''}`
            }`,
            `- **Season Production:** Apps ${player.apps || '0'} (${formatPlayedMinutes(player.minutes)}) · Goals ${fmtN(player.goals)} vs ${fmtN(player.xG, 2)} xG (${finishingDeltaLabel}) · Assists ${fmtN(player.assists)} vs ${fmtN(player.xA, 2)} xA · Avg Rating ${fmtN(player.rating, 2, true)}`,
            contractStatusLine,
          );
          if (advice) {
            lines.push(
              `- **Transfer Audit Verdict:** **${advice.verdict}** — ${advice.headline}${advice.tags.length > 0 ? ` [${advice.tags.slice(0, 3).join(', ')}]` : ''}`,
            );
          }
          lines.push('');
        }

        const primaryIsLoanedOut = isLoanedOutSquadPlayer(primary);
        const immediateClicks: string[] = primaryIsLoanedOut
          ? [
              `Development Centre -> Loans -> Monitor ${primary.name}'s loan minutes, match ratings, and recall/reintegration timing`,
            ]
          : [
              `Player Profile -> Tactics -> Review ${primary.name}'s IP/OOP suitability (${primary.ipRole} / ${primary.oopRole})`,
            ];
        const verdict = primaryAdvice?.verdict;
        const primaryMonthsLeft = resolvePlayerContractMonthsLeft(primary, saveDate);
        if (
          canRenewPlayerContract(primary) &&
          (verdict === 'Renew Now' ||
            (primaryMonthsLeft !== null && primaryMonthsLeft >= 0 && primaryMonthsLeft <= 6))
        ) {
          immediateClicks.push(
            `Player Profile -> Contract -> Offer New Contract (${primary.name})`,
          );
        } else if (primaryIsLoanedOut) {
          immediateClicks.push(
            `Player Profile -> Reports -> Review Loan Report & Parent-Club Reintegration Plan (${primary.name})`,
          );
        } else if (verdict === 'Sell / Transfer List' || verdict === 'Let Expire') {
          immediateClicks.push(
            `Player Profile -> Transfer -> Offer via TransferRoom / Set Transfer Status (${primary.name})`,
          );
        } else {
          immediateClicks.push(
            `Player Profile -> Development -> Review Individual Training Focus (${primary.name})`,
          );
        }

        return respond(
          lines,
          localScreen(`Player Evaluation (${primary.name})`),
          immediateClicks,
          [FOLLOW_UP_BEST_XI, FOLLOW_UP_CONTRACTS],
          [CITE_ROSTER, 'Squad · Player Detail'],
          `${club} Player Evaluation — ${primary.name}`,
          primaryAdvice ? primaryAdvice.verdict : formatStarRating(primary.ability),
          true,
        );
      }
      break;
    }

    case 'shortlist_and_recruitment': {
      const currentQueryCtx = deps.detectShortlistQueryContext
        ? deps.detectShortlistQueryContext(effectiveQuery)
        : { isShortlistFocused: true, requestedAttributes: [] };
      const priorQueryCtx =
        inheritedQuery && deps.detectShortlistQueryContext
          ? deps.detectShortlistQueryContext(inheritedQuery)
          : null;
      const requestedAttributes =
        currentQueryCtx.requestedAttributes.length > 0
          ? currentQueryCtx.requestedAttributes
          : (priorQueryCtx?.requestedAttributes ?? []);
      const primaryRequestedAttr = requestedAttributes[0] ?? null;
      const [
        requestedBucket,
        resolvedShortlistTargets,
        agentQuotes,
        usedBucketPreFilter,
        wantsFullWindowPlan,
        budgetLedger,
        evalInput,
      ] =
        precomputed?.[0] ??
        prepareOfflineShortlistEvaluation(input, effectiveQuery, inheritedQuery, deps);
      const notExcluded = (target: RecruitmentTarget): boolean =>
        !(deps.isRawTargetExcludedByAgentQuote?.(target, agentQuotes) ?? false);
      const audit = evalInput?.audit ?? null;

      const shortlistAudit =
        precomputed?.[1] ??
        (evalInput && deps.evaluateAndEnrichAnalystShortlist
          ? deps.evaluateAndEnrichAnalystShortlist(evalInput)
          : {
              items: [],
              budgetBlocked: [],
              actionableCount: 0,
              budgetBlockedCount: 0,
            });
      const { items, budgetBlocked } = shortlistAudit;
      const activeItems = items.filter((item) => notExcluded(item.target));
      const activeActionableCount = activeItems.filter((item) => item.isActionable).length;
      const activeBudgetBlocked = budgetBlocked.filter((item) => notExcluded(item.target));
      const totalActiveCount = usedBucketPreFilter
        ? resolvedShortlistTargets.filter(notExcluded).length
        : activeItems.length;
      const { loanCandidateCount, realisticLoanCount } = deps.countRealisticLoanCandidates
        ? deps.countRealisticLoanCandidates(activeItems)
        : { loanCandidateCount: 0, realisticLoanCount: 0 };
      const realisticLoanOverviewSuffix =
        loanCandidateCount > 0
          ? `, ${realisticLoanCount} realistic loan${realisticLoanCount === 1 ? '' : 's'}`
          : '';

      const lines = startLines(`### ${club} — Shortlist & Recruitment Briefing`);

      if (items.length === 0) {
        lines.push(
          '- **In-Game Shortlist:** No shortlisted targets are loaded in this local save context yet.',
        );
        const weakSlots = getXi()[2];
        if (weakSlots.length > 0) {
          lines.push(`- **Priority Tactical Gaps:** ${weakSlots.map(formatSlotGap).join(', ')}`);
        }
      } else if (activeItems.length === 0) {
        lines.push(
          '- **In-Game Shortlist:** All shortlisted targets are currently marked Not Interested, Not For Sale, or Dismissed.',
        );
      } else {
        const bucketMatches = requestedBucket
          ? activeItems.filter((item) => item.bucketCode === requestedBucket)
          : activeItems;
        const pool = bucketMatches.length > 0 ? bucketMatches : activeItems;
        const ranked = [...pool].sort((a, b) => {
          if (primaryRequestedAttr && deps.readShortlistTargetAttribute) {
            const valA =
              deps.readShortlistTargetAttribute(a.target, primaryRequestedAttr.key) ?? -1;
            const valB =
              deps.readShortlistTargetAttribute(b.target, primaryRequestedAttr.key) ?? -1;
            if (valB !== valA) return valB - valA;
          }
          return b.priorityScore - a.priorityScore;
        });

        const countsText = `${activeActionableCount} budget-ready, ${activeBudgetBlocked.length} budget-blocked${realisticLoanOverviewSuffix}`;
        lines.push(
          usedBucketPreFilter && requestedBucket
            ? `- **Shortlist Overview:** ${totalActiveCount} tracked targets · Filtered for **${requestedBucket}** (${bucketMatches.length} matches: ${countsText})`
            : `- **Shortlist Overview:** ${activeItems.length} tracked targets (${countsText})${
                requestedBucket
                  ? bucketMatches.length > 0
                    ? ` · Filtered for **${requestedBucket}** (${bucketMatches.length} matches)`
                    : ` · No exact **${requestedBucket}** matches on shortlist (showing top overall targets)`
                  : ''
              }`,
        );
        if (primaryRequestedAttr) {
          lines.push(
            `- **Sorted by Requested Attribute:** ${primaryRequestedAttr.displayName} (highest decoded values first)`,
          );
        }

        for (const item of ranked.slice(0, 6)) {
          const { target, budget } = item;
          const agentQuote = deps.getAgentQuoteForTarget?.(agentQuotes, target.uid) ?? null;
          const requestedAttrVal =
            primaryRequestedAttr && deps.readShortlistTargetAttribute
              ? deps.readShortlistTargetAttribute(target, primaryRequestedAttr.key)
              : null;
          const realismSuffix = deps.formatShortlistRealismTokens
            ? deps.formatShortlistRealismTokens(item, '|', true)
            : '';
          const quoteBadge =
            agentQuote && deps.formatAgentQuoteBadge
              ? ` · **${deps.formatAgentQuoteBadge(agentQuote, currencySymbol).label}**`
              : '';
          const attrSummary = deps.formatShortlistTargetAttributes
            ? deps.formatShortlistTargetAttributes(target, requestedAttributes)
            : '';
          lines.push(
            `- **${target.name}** (${target.primaryPosition}, ${target.currentClub || (target.isFreeAgent ? 'Free Agent' : 'Unknown Club')}) — ${item.tierLabel} · ${item.bestIpRole} / ${item.bestOopRole} (${item.ipRoleFitPct}% fit) · ${budget.feeLabel}, ${
              budget.expectedWagePw > 0
                ? `${(agentQuote?.quotedWagePw ?? 0) > 0 ? 'agent-quoted wage' : 'current club wage'} ${formatCompactWeeklyWage(budget.expectedWagePw, currencySymbol)}`
                : 'current club wage unlisted'
            }${quoteBadge}${realismSuffix}${
              primaryRequestedAttr && requestedAttrVal !== null
                ? ` · **${primaryRequestedAttr.displayName}: ${requestedAttrVal}/20**`
                : ''
            } · Attrs: \`${attrSummary}\`${
              item.targetIncumbent ? ` · Compares vs ${item.targetIncumbent.name}` : ''
            }${!budget.passesBudgetGate ? ` · **Budget-Blocked Caveat:** ${budget.budgetSummary}` : ''}`,
          );
        }

        if (usedBucketPreFilter && !wantsFullWindowPlan) {
          lines.push(
            `- **Window Transfer Plan:** Skipped for single-position **${requestedBucket}** shortlist — ask for an unfiltered shortlist or **window transfer plan** for a full plan.`,
          );
        } else if (
          audit &&
          deps.buildAnalystWindowTransferPlan &&
          deps.formatWindowTransferPlanLines
        ) {
          const windowTransferPlan = deps.buildAnalystWindowTransferPlan({
            audit,
            shortlistAudit: shortlistAudit as ShortlistAuditSummary,
            postDealBudgetLedger: budgetLedger.postDealBudgetLedger,
            agentQuotes,
            currencySymbol,
          });
          if (windowTransferPlan) {
            lines.push(...deps.formatWindowTransferPlanLines(windowTransferPlan, true, true));
          }
        }

        lines.push(
          '- **FM27 Realism Note:** Listed wages are each player’s *current club wage* from the save unless overlaid by your logged Agent Quote. Always check the in-game Agent and Scout Report for transfer interest, actual wage demands, and sell-on clauses.',
        );
      }

      appendDealsAndOffers(lines, false);

      if (resolvedRecruitmentCases.length > 0) {
        lines.push(
          `- **Active Recruitment Cases (${resolvedRecruitmentCases.length}):** ${joinTop(
            resolvedRecruitmentCases,
            4,
            (c) => {
              const tr = (v?: string) => v?.trim() || MISSING_VALUE;
              const est = c.estimatedFee?.trim();
              return `${c.playerName} (${tr(c.position)}, ${tr(c.stage)}, Interest: ${tr(c.interest)}, Target: ${tr(c.targetIpRole)} / ${tr(c.targetOopRole)}${est ? `, Est. ${est}` : ''})`;
            },
            '; ',
          )}`,
        );
      }

      const immediateClicks: string[] = [
        'Scouting -> Shortlist -> Ask Agent About Availability',
        'Scouting -> Shortlist -> Check Scout Report (Interest & Sell-On Clauses)',
      ];
      if (activeItems.some((i) => i.target.isFreeAgent)) {
        immediateClicks.push('Player Profile -> Trial -> Offer 2-Week Trial (Free Agents)');
      } else if (activeActionableCount === 0) {
        immediateClicks.push(
          'Recruitment -> Recruitment Focuses -> Search Within League Standard & Budget',
        );
      }

      return respond(
        lines,
        localScreen('Shortlist & Recruitment'),
        immediateClicks,
        [FOLLOW_UP_CONTRACTS, FOLLOW_UP_FINANCES],
        ['Transfers · Shortlist', 'Transfers · Positional Depth'],
        localTitle('Shortlist'),
        `${activeActionableCount}/${activeItems.length} Budget-Ready`,
      );
    }

    case 'staff_review': {
      const lines = startLines(`### ${club} — Backroom Staff & Coaching Review`);

      if (resolvedStaff.length === 0) {
        lines.push(
          '- **Backroom Staff:** No backroom staff records are loaded in this local save context yet. Import a full `.fm` save to audit coaching stars, workload, and expiring staff contracts.',
        );
        return respond(
          lines,
          localScreen('Backroom Staff Review'),
          [
            'Staff -> Overview -> Review Coaching, Scouting & Medical Coverage',
            'Staff -> Job Centre -> Place Advert for Missing Backroom Roles',
          ],
          [FOLLOW_UP_BEST_XI, FOLLOW_UP_FINANCES],
          ['Staff · Directory'],
          localTitle('Staff Review'),
          'No Staff Loaded',
        );
      }

      if (!deps.buildStaffActionPlan) {
        lines.push(
          `- **Backroom Staff (${resolvedStaff.length} staff loaded):** Detailed staff action scoring is unavailable offline until the staff analysis module is cached. Reconnect briefly to refresh offline staff analysis, or inspect your staff directly in the Staff tab.`,
        );
        return respond(
          lines,
          localScreen('Backroom Staff Review'),
          [
            'Staff -> Directory -> Review Coaching, Scouting & Medical Coverage',
            'Staff -> Coaching -> Check Training Star Ratings & Coach Workloads',
          ],
          [FOLLOW_UP_FINANCES, FOLLOW_UP_CONTRACTS],
          ['Staff · Directory'],
          localTitle('Staff Review'),
          `${resolvedStaff.length} Staff Loaded`,
        );
      }

      const formatStaffStars = deps.formatStars ?? ((n: number) => `${n.toFixed(1)}★`);
      const {
        headlineVerdict,
        missingRoles,
        overloadedCoaches,
        weakestUnits,
        priorityRenewals,
        letExpireOrUpgrade,
        payrollWatch,
        totalActionCount,
      } = deps.buildStaffActionPlan(resolvedStaff, saveDate, club, currencySymbol);
      lines.push(`- **Headline Verdict (${resolvedStaff.length} staff):** ${headlineVerdict}`);
      if (missingRoles.length > 0) {
        lines.push(
          `- **Missing Backroom Roles (${missingRoles.length}):** ${joinTop(missingRoles, 6, (r) => `${r.role} (${r.department})`)}`,
        );
      }
      if (overloadedCoaches.length > 0) {
        lines.push(
          `- **Overloaded Pitch Coaches (${overloadedCoaches.length}):** ${joinTop(
            overloadedCoaches,
            4,
            (c) =>
              `${c.name} (${c.role}, ${c.units} units: ${c.unitLabels.slice(0, 3).join(', ')})`,
            '; ',
          )}`,
        );
      }
      if (weakestUnits.length > 0) {
        lines.push(
          `- **Weakest Training Units (< 2.5★):** ${weakestUnits.map((u) => `${u.label} (${formatStaffStars(u.stars)}, Lead: ${u.leadStaffName})`).join(', ')}`,
        );
      }
      const fmtStaff = (m: StaffRecord, stars: number, extra = '') =>
        `${m.name} (${m.role}, ${formatStaffStars(stars)}${extra})`;
      if (priorityRenewals.length > 0) {
        lines.push(
          `- **Priority Staff Renewals:** ${joinTop(priorityRenewals, 4, (c) =>
            fmtStaff(
              c.member,
              c.stars ?? 0,
              c.daysRemaining !== null ? `, ${c.daysRemaining}d left` : '',
            ),
          )}`,
        );
      }
      if (letExpireOrUpgrade.length > 0) {
        lines.push(
          `- **Let Expire / Upgrade Candidates:** ${joinTop(letExpireOrUpgrade, 4, (c) =>
            fmtStaff(c.member, c.stars ?? 0),
          )}`,
        );
      }
      if (payrollWatch.length > 0) {
        lines.push(
          `- **Staff Payroll Watch:** ${payrollWatch
            .map((p) =>
              fmtStaff(p.member, p.stars, `, ${formatCompactWeeklyWage(p.wagePw, currencySymbol)}`),
            )
            .join(', ')}`,
        );
      }

      const immediateClicks: string[] = [];
      if (overloadedCoaches.length > 0) {
        immediateClicks.push(
          `Staff -> Coaching -> Rebalance Pitch Training Assignments (${overloadedCoaches[0].name})`,
        );
      }
      if (missingRoles.length > 0) {
        immediateClicks.push(`Staff -> Job Centre -> Place Advert for ${missingRoles[0].role}`);
      }
      if (priorityRenewals.length > 0) {
        immediateClicks.push(
          `Staff -> Overview -> Offer New Contract to ${priorityRenewals[0].member.name}`,
        );
      }
      if (immediateClicks.length === 0) {
        immediateClicks.push('Staff -> Coaching -> Check Training Star Ratings & Coach Workloads');
      }

      return respond(
        lines,
        localScreen('Backroom Staff Review'),
        immediateClicks,
        [FOLLOW_UP_FINANCES, FOLLOW_UP_CONTRACTS],
        ['Staff · Directory', 'Staff · Staff Detail'],
        localTitle('Staff Review'),
        `${totalActionCount} Staff Actions`,
      );
    }

    case 'tactics_and_xi': {
      const [bestXi, , weakSlots] = getXi();
      const lastTactic = getLastTactic();
      const lines = startLines(
        `### ${club} — Dual-Phase IP/OOP Best XI (${shape})`,
        ...getTacticsLines(),
      );
      if (lastTactic) {
        lines.push(formatActiveTacticLine(lastTactic));
      }
      lines.push(getTrainingLine());
      return respond(
        lines,
        localScreen(`Tactics & XI (${shape})`),
        [
          weakSlots.length > 0
            ? formatWeakSlotClick(weakSlots[0])
            : 'Tactics -> In Possession / Out of Possession -> Confirm Starting XI Role Pairings',
          `Tactics -> Team Selection -> Verify Match Sharpness & Availability ahead of ${input.nextFixture || 'the next fixture'}`,
        ],
        [FOLLOW_UP_INJURIES, 'Who should take our corners and set pieces?'],
        [CITE_BEST_XI, 'Squad · Tactical War Room'],
        localTitle('Tactics & XI'),
        `XI Fit ${Math.round(bestXi.averageFitPct)}/100`,
      );
    }

    case 'contracts_and_transfers': {
      const [audit, sellCandidates] = getAuditBundle();
      const expiringSoon = getExpiringSoon();
      const lines = startLines(
        `### ${club} — Contract, Loan & Transfer Audit (${audit?.leagueLevelCalibration.standingContextLabel ?? 'Squad Audit'})`,
        ...getContractLines(),
      );
      const immediateClicks: string[] = [];
      if (expiringSoon.length > 0) immediateClicks.push(formatExpiringClick(expiringSoon));
      if (sellCandidates.length > 0) immediateClicks.push(formatSellClick(sellCandidates.length));
      if (immediateClicks.length === 0) {
        immediateClicks.push(
          'Recruitment -> TransferRoom -> Review Contract Horizons & Outgoing Loan Options',
        );
      }
      return respond(
        lines,
        localScreen('Contracts & Transfers'),
        immediateClicks,
        [FOLLOW_UP_FINANCES, FOLLOW_UP_BEST_XI],
        ['Transfers · Positional Depth', CITE_ROSTER],
        localTitle('Contracts & Transfers'),
        `${expiringSoon.length} Expiring`,
      );
    }

    case 'injuries_and_availability': {
      const [bestXi] = getXi();
      const [, injuredCount, nextMatchBanned] = getAvailability();
      const lines = startLines(
        `### ${club} — Availability & Next Match Prep`,
        ...getAvailabilityLines(),
      );
      lines.push(
        `- **Available XI Fit (${shape}):** ${Math.round(bestXi.averageFitPct)}/100 excluding injured and next-match suspended players.`,
      );
      return respond(
        lines,
        localScreen('Injuries & Availability'),
        [
          'Tactics -> Team Selection -> Rotate Injured & Next-Match Suspended Players',
          'Medical Centre -> Risk Assessment -> Review Match Load & Schedule Recovery Sessions',
        ],
        [FOLLOW_UP_BEST_XI, 'How do I manage double-gameweek fatigue and substitutions?'],
        [CITE_ROSTER, CITE_SNAPSHOT],
        localTitle('Availability'),
        `${injuredCount} Injured · ${nextMatchBanned.length} Banned`,
      );
    }

    case 'fixture_run_in_and_opponent': {
      const { items, hasCongestion, congestedCount, top4Count, averageOpponentPpg } =
        getFixtureRunIn();
      const oppName =
        nextOpponentScout?.clubName ||
        items[0]?.opponent ||
        nextOpponentStanding?.clubName ||
        input.nextFixture ||
        'Next Opponent';
      const lines = startLines(`### ${club} — Fixture Run-In & Opponent Scouting`, nextFixtureLine);

      if (nextOpponentStanding) {
        lines.push(
          `- **Opponent Standing:** ${nextOpponentStanding.clubName} (#${nextOpponentStanding.position}, ${nextOpponentStanding.points} pts from ${nextOpponentStanding.played} GP, ${nextOpponentStanding.goalDiff > 0 ? '+' : ''}${nextOpponentStanding.goalDiff} GD)`,
        );
      }

      let managedXiProfile: ManagedXiOutfieldAttributeGroups | null = null;
      if (nextOpponentScout) {
        const {
          clubName: scoutClub,
          last5Results: rawLast5Results,
          absences: rawAbsences,
          outfieldAttributes,
        } = nextOpponentScout;
        const last5Results = Array.isArray(rawLast5Results) ? rawLast5Results : [];
        const absences = Array.isArray(rawAbsences) ? rawAbsences : [];
        if (last5Results.length > 0) {
          const countRes = (res: 'W' | 'D' | 'L') =>
            last5Results.filter((r) => r.result === res).length;
          lines.push(
            `- **${scoutClub} Last ${last5Results.length} Form (${countRes('W')}W-${countRes('D')}D-${countRes('L')}L):** ${joinTop(
              last5Results,
              5,
              (r) => `${r.result} ${r.score} vs ${r.opponent} (${r.venue})`,
              ' · ',
            )}`,
          );
        } else {
          lines.push(
            `- **${scoutClub} Recent Form:** No recent match results decoded for this opponent.`,
          );
        }

        if (absences.length > 0) {
          lines.push(
            `- **Opponent Absences (${absences.length}):** ${joinTop(
              absences,
              6,
              (a) =>
                `${a.playerName} (${a.position}, ${a.kind}${a.detail ? `: ${a.detail}` : ''}${a.expectedReturn ? `, return ${formatDisplayDate(a.expectedReturn)}` : ''})`,
              '; ',
            )}`,
          );
        } else {
          lines.push('- **Opponent Absences:** None reported in decoded scout report.');
        }

        if (outfieldAttributes) {
          const groupLabels = [
            'Pace',
            'Passing',
            'Defending',
            'Aerial',
            'Physical',
            'Mental',
          ] as const;
          const oppVals = groupLabels.map((label) =>
            normalizePositiveClubReputation(
              outfieldAttributes[label.toLowerCase() as keyof ManagedXiOutfieldAttributeGroups],
            ),
          );
          if (oppVals.some((v) => v !== null)) {
            managedXiProfile = deps.computeManagedXiOutfieldProfile
              ? deps.computeManagedXiOutfieldProfile(getEffectiveXiPlayers())
              : null;
            const compParts = groupLabels.map((label, idx) => {
              const validOpp = oppVals[idx];
              const validXi = normalizePositiveClubReputation(
                managedXiProfile?.[label.toLowerCase() as keyof ManagedXiOutfieldAttributeGroups],
              );
              let val = MISSING_VALUE;
              if (validXi !== null && validOpp !== null) {
                const delta = Math.round((validXi - validOpp) * 10) / 10;
                val = `${validXi.toFixed(1)} vs ${validOpp.toFixed(1)} (${delta > 0 ? '+' : ''}${delta.toFixed(1)})`;
              } else if (validOpp !== null) {
                val = validOpp.toFixed(1);
              } else if (validXi !== null) {
                val = `${validXi.toFixed(1)} vs ${MISSING_VALUE}`;
              }
              return `${label}: ${val}`;
            });
            lines.push(
              `- **Outfield Attribute Comparison (${club} XI vs ${scoutClub}, 1–20 visible avg):** ${compParts.join(' | ')}`,
            );
          } else {
            lines.push(
              `- **Outfield Attribute Comparison:** Visible outfield attribute averages for ${scoutClub} are unavailable in this scout payload.`,
            );
          }
        }

        if (nextOpponentScout.truncated) {
          lines.push(
            '- **Scout Scope Note:** Opponent scouting report was partially truncated in the decoded payload.',
          );
        }
      } else if (hydrated?.fastSync) {
        lines.push(
          '- **Fast Sync Note:** Full opponent scouting (last-5 form, absences, and outfield attribute comparison) is omitted in Fast Sync. Run a Full Sync decode of your `.fm` save to unlock complete opponent scout reports.',
        );
      } else {
        lines.push(
          `- **Opponent Scout Note:** Detailed opponent scouting (last-5 form, absences, and outfield attribute comparison) for ${oppName} is not decoded in this save payload.`,
        );
      }

      if (oppName !== 'Next Opponent' && input.matches && input.matches.length > 0) {
        const rematchMatches = findRematchMemoryMatches(
          input.matches,
          oppName,
          items[0]?.dateIso || items[0]?.dateDmy || null,
        );
        const rematchBullets: string[] = [];
        for (const match of rematchMatches) {
          const normalized = normalizeManagerNote(match.managerNote);
          if (!normalized) continue;
          const scrubbed = scrubRawCaPaTokens(normalized)
            .replace(/\|/g, '/')
            .replace(/\s+/g, ' ')
            .trim();
          if (!scrubbed) continue;
          const bounded = scrubbed.length > 100 ? `${scrubbed.slice(0, 99).trimEnd()}…` : scrubbed;
          rematchBullets.push(`  - ${match.date} (${match.venue}, ${match.score}): ${bounded}`);
          if (rematchBullets.length >= 3) break;
        }
        if (rematchBullets.length > 0) {
          lines.push(
            `- **Rematch Memory (${rematchBullets.length} prior note${rematchBullets.length === 1 ? '' : 's'} vs ${oppName}):**`,
            ...rematchBullets,
          );
        }
      }

      if (items.length > 0) {
        lines.push(
          `- **Fixture Run-In (${items.length} upcoming):** ${top4Count} Top-4 opponent(s) · ${congestedCount} congested turnaround(s) (<= 4 days)${averageOpponentPpg !== null ? ` · Avg Opponent PPG ${averageOpponentPpg.toFixed(2)}` : ''}`,
        );
        for (const item of items) {
          lines.push(
            `  - ${item.dateLabel} — ${item.opponent} (${item.venue}, ${item.competitionShort}) · ${item.difficultyTier}${item.opponentRank !== null ? ` #${item.opponentRank}` : ''}${
              item.isCongested
                ? ` · **Congested (${item.restDaysFromPrev}d rest)**`
                : item.restDaysFromPrev !== null
                  ? ` · ${item.restDaysFromPrev}d rest`
                  : ''
            }`,
          );
        }
        if (hasCongestion && deps.guidanceRegistry) {
          lines.push(
            `- **Congestion Guidance:** ${deps.guidanceRegistry.congestionLoadAndConcussion.shortDirective}`,
          );
        }
      } else {
        lines.push(
          '- **Upcoming Fixture Run-In:** No upcoming fixture schedule is decoded in this local save context yet.',
        );
      }

      const citations: AnalystCitationSection[] = [CITE_SNAPSHOT, 'Matches · Match Log'];
      if (nextOpponentScout?.outfieldAttributes && managedXiProfile) {
        citations.push(CITE_BEST_XI);
      }

      return respond(
        lines,
        localScreen('Fixture Run-In & Opponent Scouting'),
        [
          `Data Hub -> Next Opponent -> Review ${oppName}'s Recent Form & Tactical Threats`,
          hasCongestion
            ? 'Tactics -> Team Selection -> Plan Rotation Across Congested <= 4-Day Turnarounds'
            : 'Tactics -> Team Selection -> Confirm Starting XI & Opposition Instructions',
        ],
        [FOLLOW_UP_ROTATE, 'What should our weekly training focus be?'],
        citations,
        localTitle('Opponent & Run-In'),
        items.length > 0 ? `${items.length} Fixtures · ${congestedCount} Congested` : oppName,
      );
    }

    case 'training_focus': {
      const { hasCongestion, congestedCount } = getFixtureRunIn();
      const lastTactic = getLastTactic();
      const [, , weakSlots] = getXi();
      const [, injuredCount] = getAvailability();
      const medical = getMedicalSummary();
      const lowSharpnessText =
        medical?.trainingSharpness ??
        joinTop(
          getEffectiveXiPlayers().filter(
            (p) => typeof p.sharpness === 'number' && p.sharpness >= 1 && p.sharpness < 70,
          ),
          4,
          (p) => `${p.name} (${Math.round(p.sharpness as number)}%)`,
        );
      const lines = startLines(`### ${club} — Weekly Training Focus`, ...playbookSummaryLines);
      lines.push(
        getTrainingLine(),
        ...(deps.guidanceRegistry
          ? [
              hasCongestion
                ? `- **Congested Schedule Priority (${congestedCount} <= 4-day turnaround(s)):** ${deps.guidanceRegistry.doubleGameweekRotation.shortDirective}`
                : `- **Recovery Buffer:** ${deps.guidanceRegistry.postMatchRecoveryBuffer.shortDirective}`,
            ]
          : []),
      );
      if (lastTactic) {
        lines.push(
          `- **Active Save Tactic (${lastTactic.tacticName}${activeTacticSlotSuffix}):** Effectiveness ${lastTactic.tacticalEffectivenessScore}/100 (IP ${lastTactic.inPossessionFormation} / OOP ${lastTactic.outOfPossessionFormation})`,
        );
      }
      if (weakSlots.length > 0) {
        lines.push(`- **Role Familiarity Targets:** ${weakSlots.map(formatSlotGap).join(', ')}`);
      }
      if (lowSharpnessText) {
        lines.push(`- **Match Sharpness Watch (< 70%):** ${lowSharpnessText}`);
      }
      if (medical?.recovery) lines.push(medical.recovery);
      lines.push(
        `- **Medical & Load Context:** ${injuredCount} injured player(s) · Next Fixture: ${input.nextFixture || '--'}`,
      );

      return respond(
        lines,
        localScreen('Weekly Training Focus'),
        [
          'Training -> Calendar -> Schedule Build Up, Chance Creation, and Pressing Intensity Sessions',
          hasCongestion
            ? 'Training -> Calendar -> Add Post-Match Recovery + Rest After Congested Fixtures'
            : 'Training -> Rest -> Verify Intensity Caps for Fatigued Starters',
        ],
        ['How tough is our upcoming fixture run-in?', FOLLOW_UP_INJURIES],
        [CITE_BEST_XI, CITE_SNAPSHOT, CITE_KB],
        localTitle('Weekly Training'),
        hasCongestion ? 'Recovery Priority' : 'Tactical Effectiveness',
      );
    }

    case 'morale_and_promises': {
      const lines = startLines(`### ${club} — Squad Morale & Playing-Time Promises`);

      let moraleCount = 0;
      let highMoraleCount = 0;
      const lowMorale: Array<readonly [number, string]> = [];
      for (const player of activeSquad) {
        const label = deps.formatPlayerMoraleLabel
          ? deps.formatPlayerMoraleLabel(player.rawMorale, player.morale)
          : player.morale || null;
        if (!label) continue;
        moraleCount += 1;
        const raw = isFiniteNum(player.rawMorale) ? player.rawMorale : null;
        if (raw !== null ? raw <= 9 : /poor|abysmal|fair\b/i.test(label)) {
          lowMorale.push([raw ?? 99, `${player.name} (${player.position}, ${label})`]);
        }
        if (
          raw !== null
            ? raw >= 14
            : /superb|excellent|exceptional|perfect|(?:very|really|extremely) good/i.test(label)
        ) {
          highMoraleCount += 1;
        }
      }

      if (moraleCount > 0) {
        lowMorale.sort((a, b) => a[0] - b[0]);
        lines.push(
          `- **Decoded Squad Morale (${moraleCount} players):** ${highMoraleCount} High/Superb · ${lowMorale.length} Low/Watchlist`,
        );
        if (lowMorale.length > 0) {
          lines.push(`- **Low Morale Watch:** ${joinTop(lowMorale, 6, (e) => e[1])}`);
        }
      } else {
        lines.push(
          '- **Decoded Squad Morale:** Morale values are not exposed in this local save context.',
        );
      }

      const governance = getGovernance();
      const promiseAudits = governance?.playerPromiseAudits ?? [];
      const atRiskPromises = promiseAudits.filter(
        (a) => a.status === 'breached' || a.status === 'at_risk',
      );

      if (governance?.seasonStatsAvailable === false) {
        lines.push(
          `- **Playing-Time Promise Audit:** Season minutes were skipped by Fast Sync (${promiseAudits.length} tracked promises unverified — run Full Sync to evaluate playing-time compliance).`,
        );
      } else if (promiseAudits.length > 0) {
        const onTrackCount = promiseAudits.filter((a) => a.status === 'on_track').length;
        lines.push(
          `- **Playing-Time Promise Audit:** ${atRiskPromises.length} At Risk/Breached · ${onTrackCount} On Track`,
        );
        if (atRiskPromises.length > 0) {
          lines.push(
            `- **Priority Promise Risks:** ${joinTop(
              atRiskPromises,
              6,
              (a) =>
                `${a.playerName} (${a.promisedPlayingTime}, ${a.actualMinutesSharePct}% mins across ${a.minutesPlayed}m — ${a.status.replace('_', ' ')})`,
              '; ',
            )}`,
          );
        }
      } else {
        lines.push(
          '- **Playing-Time Promises:** No active playing-time promise risks are decoded in this save context.',
        );
      }

      const captains = activeSquad.filter((p) => p.isCaptain || p.isViceCaptain);
      if (captains.length > 0) {
        lines.push(
          `- **Dressing-Room Leadership:** ${captains
            .map((p) => `${p.name} (${p.isCaptain ? 'Captain' : 'Vice-Captain'})`)
            .join(', ')}`,
        );
      }

      return respond(
        lines,
        localScreen('Squad Morale & Promises'),
        [
          atRiskPromises.length > 0
            ? `Dynamics -> Promises -> Review Playing-Time Expectations (${atRiskPromises[0].playerName})`
            : 'Dynamics -> Team Cohesion -> Check Dressing Room Atmosphere & Support',
          'Squad -> Player Interaction -> Praise Training / Recent Form for Key Leaders',
        ],
        [FOLLOW_UP_CONTRACTS, FOLLOW_UP_ROTATE],
        [CITE_ROSTER, CITE_SNAPSHOT],
        localTitle('Morale & Promises'),
        atRiskPromises.length > 0 ? `${atRiskPromises.length} Promise Risks` : 'Morale Audited',
      );
    }

    case 'set_pieces': {
      const setPiecePlan = getSetPiecePlan();
      const kbSetPieces = searchKb('set pieces corners', 1)[0];
      const lines = startLines(
        `### ${club} — Set-Piece Specialists & Routines`,
        ...getSetPieceLines(),
        ...getExpandedSetPieceLines(),
      );
      if (kbSetPieces) {
        for (const fact of extractSafePlaybookFacts(kbSetPieces).slice(0, 2)) {
          lines.push(
            input.developerDiagnosticsEnabled
              ? `- **${VERIFICATION_TIER_META[kbSetPieces.verificationTier].label} (v${kbSetPieces.lastVerifiedBuild}):** ${fact}`
              : `- ${fact}`,
          );
        }
      }
      return respond(
        lines,
        localScreen('Set Pieces'),
        [
          'Set Pieces -> Corners -> Attacking -> Assign Left & Right Inswinging Takers',
          'Set Pieces -> Corners -> Attacking -> Place Top Jumping Reach Targets at Near Post & 6-Yard Box',
          'Set Pieces -> Corners -> Attacking -> Assign Recovery Defenders to Stay Back (Rest Defence)',
        ],
        [FOLLOW_UP_BEST_XI, FOLLOW_UP_INJURIES],
        ['Tactics & Corners · Set Pieces', ...(kbSetPieces ? [CITE_KB] : [])],
        localTitle('Set Pieces'),
        `${setPiecePlan?.aerialThreats.length ?? 0} Aerial Threats`,
      );
    }

    case 'form_and_finances': {
      const lines = startLines(
        `### ${club} — Form, Standing & Finances Snapshot`,
        nextFixtureLine,
        ...getSnapshotLines(),
        ...getExpandedFinanceLines(),
      );
      return respond(
        lines,
        localScreen('Form & Finances'),
        [
          'Finances -> Summary -> Review Wage Budget, Balance & Monthly Cashflow',
          'Data Hub -> Team Performance -> Inspect Recent Competitive xG & Shot Quality',
        ],
        [FOLLOW_UP_CONTRACTS, FOLLOW_UP_BEST_XI],
        [CITE_SNAPSHOT, 'Hub · Finances', 'Matches · Match Log'],
        localTitle('Form & Finances'),
        input.leagueStandingSub || 'Updated',
      );
    }

    case 'loan_watch': {
      const lw = getLoanWatch();
      const lines = startLines(`### ${club} — Loan Watch`);
      if (lw.totalActive === 0) {
        lines.push('- **Loan Watch:** No active loaned-out or loaned-in players.');
      } else {
        if (isFastSync) lines.push('- **Fast Sync:** Loanee stats await a Full Sync.');
        if (deps.formatLoanWatchForAnalyst) {
          pushFormattedRows(
            lines,
            deps.formatLoanWatchForAnalyst(lw as Parameters<typeof FormatLoanWatchForAnalystFn>[0]),
          );
        }
      }
      return respond(
        lines,
        localScreen('Loan Watch'),
        [
          `Transfers -> Decisions -> Loans -> ${lw.urgentCount > 0 ? 'Review Recalls' : 'Monitor Loanees'}`,
        ],
        [FOLLOW_UP_CONTRACTS, FOLLOW_UP_FINANCES],
        ['Transfers · Positional Depth', CITE_ROSTER],
        localTitle('Loan Watch'),
        lw.totalActive > 0 ? lw.headline : 'No Active Loans',
      );
    }

    case 'season_recap': {
      const recap = input.precomputedSeasonRecap ?? null;
      const lines = startLines(`### ${club} — Season Recap & Awards`);
      if (recap?.hasData) {
        pushFormattedRows(lines, recap.formattedText);
      } else {
        if (isFastSync || recap?.statsPending) {
          lines.push('- **Fast Sync:** Match stats & awards await a Full Sync.');
        }
        const c = getComp();
        lines.push(
          c.played > 0
            ? `- **Season Record:** ${c.played} GP (${c.wins}W-${c.draws}D-${c.losses}L, ${c.points} pts).`
            : '- **Season Recap & Awards:** No competitive matches logged yet.',
        );
      }
      return respond(
        lines,
        localScreen('Season Recap & Awards'),
        ['Matches -> Season Recap -> Inspect Awards'],
        [FOLLOW_UP_BEST_XI, FOLLOW_UP_CONTRACTS],
        ['Matches · Match Log', CITE_SNAPSHOT, CITE_ROSTER],
        localTitle('Season Recap'),
        recap?.hasData ? recap.headline : isFastSync ? 'Stats Pending' : 'Season Recap',
      );
    }

    case 'playbook_guide': {
      const [bestXi, , weakSlots] = getXi();
      const lastTactic = getLastTactic();
      let entries = effectiveQuery ? searchKb(effectiveQuery) : [];
      if (entries.length === 0 && inheritedQuery) {
        entries = searchKb(inheritedQuery);
      }
      if (entries.length === 0) {
        entries = searchKb('dual phase tactics');
      }
      const primary = entries[0];
      const lines = startLines(`### ${primary ? primary.title : 'FM27 Playbook Guidance'}`);
      if (playbookSummaryLines.length > 0) {
        lines.push(...playbookSummaryLines, '');
      }
      appendPlaybookEntries(lines, entries.slice(0, 2), primary?.id);
      lines.push(
        `**Applied to ${club}:** Current ${shape} projected XI fit is ${Math.round(bestXi.averageFitPct)}/100${lastTactic ? ` (active save tactic: ${lastTactic.tacticName}${activeTacticSlotSuffix}, effectiveness ${lastTactic.tacticalEffectivenessScore}/100)` : ''}.`,
      );
      return respond(
        lines,
        localScreen(`Playbook (${primary ? primary.category : 'FM27 Playbook'})`),
        [
          `Tactics -> In Possession / Out of Possession -> Apply Role Pairings to ${club}'s ${shape}`,
          weakSlots.length > 0
            ? formatWeakSlotClick(weakSlots[0])
            : 'Training -> Calendar -> Focus Tactical Effectiveness Across Both Phases',
        ],
        [FOLLOW_UP_BEST_XI, FOLLOW_UP_CONTRACTS],
        [CITE_KB, CITE_BEST_XI],
        `${club} Local Playbook Briefing`,
        'Local Playbook',
        true,
      );
    }
  }

  // Full 5-section briefing (default when no specific intent is asked)
  const [audit, sellCandidates] = getAuditBundle();
  const [bestXi, , weakSlots] = getXi();
  const setPiecePlan = getSetPiecePlan();
  const expiringSoon = getExpiringSoon();
  const lines = startLines(
    `### ${club} — Local Director of Football & Tactical Briefing`,
    '#### 1. Club & Season Snapshot',
    ...getSnapshotLines(),
    '',
    `#### 2. FM27 Dual-Phase IP/OOP Best XI (${shape})`,
    ...getTacticsLines(),
    '',
    `#### 3. Contract, Loan & Transfer Audit (${audit?.leagueLevelCalibration.standingContextLabel ?? 'Squad Audit'})`,
    ...getContractLines(),
    '',
    '#### 4. Availability & Next Match Prep',
    ...getAvailabilityLines(),
    ...(setPiecePlan?.aerialThreats.length ? getSetPieceLines() : []),
    '',
    '#### 5. FM27 Tactical Effectiveness Weekly Focus',
    getTrainingLine(),
  );

  const immediateClicks: string[] = [];
  if (expiringSoon.length > 0) immediateClicks.push(formatExpiringClick(expiringSoon));
  if (weakSlots.length > 0) immediateClicks.push(formatWeakSlotClick(weakSlots[0]));
  if (sellCandidates.length > 0) immediateClicks.push(formatSellClick(sellCandidates.length));
  if (immediateClicks.length === 0) {
    immediateClicks.push(
      'Tactics -> Team Selection -> Verify Your IP/OOP Starting XI for the Next Match',
    );
  }

  return respond(
    lines,
    'Offline DoF & Tactical Briefing',
    immediateClicks,
    [FOLLOW_UP_CONTRACTS, FOLLOW_UP_BEST_XI],
    [CITE_SNAPSHOT, CITE_ROSTER, CITE_BEST_XI, 'Tactics & Corners · Set Pieces'],
    `${club} Local Briefing`,
    `XI Fit ${Math.round(bestXi.averageFitPct)}/100`,
  );
}
