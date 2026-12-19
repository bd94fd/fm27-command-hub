import { MatchLogEntry, PlayerRecord, RecruitmentCase, StaffRecord } from '../types/fm27';
import type { CustomTacticPreset } from '../services/fmStorage';
import type {
  ClubGovernanceState,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
} from '../types/fmSave';
import {
  CustomSlotOverride,
  FormationPresetKey,
  isSuspensionActiveForCompetition,
  solveBestXi,
} from './bestXiSolver';
import { buildSquadTransferAudit, type PositionBucketCode } from './transferAudit';
import { buildDynamicSetPieceRoutines, computeCompetitiveSummary } from './fmSyncEngine';
import type { HydratedSaveState } from './fmSaveHydrator';
import {
  deriveFootballSeasonLabel,
  extractMatchSeasons,
  formatBucketCompactSummary,
  summarizeMatchesByScope,
} from './matchScopeHelpers';
import {
  buildClubGovernanceState,
  buildLastMatchTacticBlueprint,
  formatPlayerMoraleLabel,
} from './clubGovernanceAndTactics';
import {
  buildFixtureRunInSummary,
  computeManagedXiOutfieldProfile,
  type FixtureRunInSummary,
  type ManagedXiOutfieldAttributeGroups,
} from './fixtureRunIn';
import { type AnalystCitationSection, normalizeAnalystCitations } from './analystCitations';
import { loadTacticRoleOverrides } from './fm27TacticRoleInference';
import { loadFm27BinaryDictionary } from './fm27BinaryDictionary';
import type { StorageLike } from './browserStorage';
import { resolveActiveSavedTacticIndex } from './pitchTacticHelpers';
import {
  FM27_KNOWLEDGE_BASE,
  searchFm27KnowledgeBase,
  type Fm27KnowledgeEntry,
} from '../data/fm27KnowledgeBase';
import { FM27_GUIDANCE_REGISTRY } from '../data/fm27GuidanceRegistry';
import { checkFm27ResponseWarnings } from './fm27AccuracyCheck';
import {
  formatCompactWeeklyWage,
  formatStarRating,
  MISSING_VALUE,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from './formatting';
import { resolveSaveCompatibility } from './fm27SaveCompatibility';
import { filterKnowledgeEntriesForGrounding } from './knowledgeGrounding';
import { VERIFICATION_TIER_META } from './metricExplainers';
import { evaluateInGameShortlist } from './shortlistAdviceEngine';
import {
  detectShortlistQueryContext,
  formatShortlistTargetAttributes,
  readShortlistTargetAttribute,
} from './shortlistAnalystContext';
import { buildStaffActionPlan } from './staffActionPlan';
import { formatStars } from './staffRatings';
import type { ChatTurnPayload } from '../services/chatStorage';
import { getActivePlaybook, type PersonalPlaybook } from './personalPlaybook';
import {
  applyAgentQuotesToTargets,
  formatAgentQuoteBadge,
  getAgentQuoteForTarget,
  readShortlistAgentQuotes,
  type ShortlistAgentQuoteMap,
} from './shortlistAgentQuotes';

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
  | 'playbook_guide'
  | 'full_briefing';

export interface OfflineBriefingInput {
  clubName: string;
  saveDate: string;
  nextFixture: string;
  leagueStandingSub: string;
  wageSpend: string;
  balance: string;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  hydratedFmSave?: HydratedSaveState | null;
  staff?: StaffRecord[];
  recruitmentCases?: RecruitmentCase[];
  trackedTargets?: RecruitmentTarget[];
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

function finalizeOfflineBriefing(response: OfflineBriefingResponse): OfflineBriefingResponse {
  const check = checkFm27ResponseWarnings(response.analysisMarkdown);
  const citations = normalizeAnalystCitations(response.sourceCitations) as AnalystCitationSection[];
  return {
    ...response,
    sourceCitations: citations.length > 0 ? citations : ['Hub · Live Club Snapshot'],
    ...(check.warnings.length > 0 ? { accuracyWarnings: check.warnings } : {}),
  };
}

function sanitizeFallbackReason(reason?: string): string {
  const trimmed = (reason || '').trim().replace(/\.+$/, '');
  if (!trimmed) return '';
  if (
    /zero-api-key|api\s*key|gemini_api_key|static\s+(?:preview|host)|http\s+\d{3}|network\s+error/i.test(
      trimmed,
    )
  ) {
    return 'Live AI Analyst is unavailable right now';
  }
  return trimmed;
}

function extractSafePlaybookFacts(entry: Fm27KnowledgeEntry): string[] {
  const safeFacts = entry.keyFacts.filter((fact) => checkFm27ResponseWarnings(fact).passed);
  if (safeFacts.length > 0) return safeFacts.slice(0, 3);
  return checkFm27ResponseWarnings(entry.summary).passed ? [entry.summary] : [];
}

function resolveActiveSaveBuild(hydratedFmSave?: HydratedSaveState | null): string | null {
  const meta = hydratedFmSave?.decodedPayload?.meta;
  if (!meta) return null;
  return resolveSaveCompatibility(meta).build;
}

function searchGroundedKnowledgeEntries(
  query: string,
  limit: number,
  activeBuild: string | null = null,
): Fm27KnowledgeEntry[] {
  const raw = searchFm27KnowledgeBase(query, FM27_KNOWLEDGE_BASE.length);
  return filterKnowledgeEntriesForGrounding(raw, { activeBuild }).slice(0, Math.max(1, limit));
}

const PLAYER_SURNAME_STOPWORDS = new Set(
  'player keeper goalkeeper striker forward winger midfielder defender coach scout manager youth senior backup starter aerial banned free club team test match save left right best good high form rate play game goal pass wing back line plan list loan sell keep renew shortlist staff corner corners'.split(
    ' ',
  ),
);

const FOLLOW_UP_BEST_XI = 'Show my strongest IP/OOP lineup without injured or suspended players';
const FOLLOW_UP_CONTRACTS = 'Which expiring contracts should I renew vs. release?';
const FOLLOW_UP_FINANCES = 'How are our finances and wage spend looking?';

function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const SIMPLE_ALNUM_WORD_RE = /^[a-z0-9]+$/;

function hasBoundedMatch(haystack: string, needle: string): boolean {
  if (!needle) return false;
  const isAlnum = (c: number) => (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
  for (let idx = haystack.indexOf(needle); idx !== -1; idx = haystack.indexOf(needle, idx + 1)) {
    const end = idx + needle.length;
    if (
      (idx === 0 || !isAlnum(haystack.charCodeAt(idx - 1))) &&
      (end === haystack.length || !isAlnum(haystack.charCodeAt(end)))
    ) {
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
  if (!rawQuery || !players || players.length === 0) return [];
  const normQuery = normalizeSearchText(rawQuery);
  const queryWordSet = new Set(normQuery.match(/[a-z0-9]+/g) ?? []);

  const normalizedPlayers: Array<{ player: PlayerRecord; normName: string; surname: string }> = [];
  const surnameCounts = new Map<string, number>();
  for (const player of players) {
    const normName = normalizeSearchText(player.name).trim();
    if (!normName) continue;
    const tokens = normName.split(/\s+/);
    const lastToken = tokens[tokens.length - 1] ?? '';
    if (lastToken) {
      surnameCounts.set(lastToken, (surnameCounts.get(lastToken) ?? 0) + 1);
    }
    normalizedPlayers.push({
      player,
      normName,
      surname: tokens.length >= 2 ? lastToken : '',
    });
  }

  const matched: PlayerRecord[] = [];
  const seenIds = new Set<string>();

  for (const { player, normName, surname } of normalizedPlayers) {
    if (seenIds.has(player.id)) continue;
    const isHit =
      hasBoundedMatch(normQuery, normName) ||
      (surname.length >= 4 &&
        !PLAYER_SURNAME_STOPWORDS.has(surname) &&
        surnameCounts.get(surname) === 1 &&
        (SIMPLE_ALNUM_WORD_RE.test(surname)
          ? queryWordSet.has(surname)
          : hasBoundedMatch(normQuery, surname)));
    if (isHit) {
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
  [/\b(centre[- ]?backs?|center[- ]?backs?|cbs?|dc|central\s+defend(?:er|ers))\b/, 'CB'],
  [/\b(defensive\s+midfield(?:er|ers)?|dms?|dmcs?|holding\s+mids?)\b/, 'DM'],
  [/\b(central\s+midfield(?:er|ers)?|cms?|mcs?|box[- ]?to[- ]?box)\b/, 'CM'],
  [/\b(attacking\s+midfield(?:er|ers)?|amcs?|cams?|number\s*10s?)\b/, 'AM'],
  [/\b(wingers?|wide\s+forwards?|inside\s+forwards?|amls?|amrs?|lws?|rws?)\b/, 'W'],
  [/\b(strikers?|centre[- ]?forwards?|center[- ]?forwards?|sts?|stcs?|number\s*9s?)\b/, 'ST'],
];

function detectRequestedPositionBucket(userQuery?: string): PositionBucketCode | null {
  const q = (userQuery || '').toLowerCase();
  if (!q) return null;
  return POSITION_BUCKET_PATTERNS.find(([re]) => re.test(q))?.[1] ?? null;
}

function inferOfflineCurrencySymbol(input: OfflineBriefingInput): CurrencySymbol {
  return resolveCurrencySymbol(
    input.balance,
    input.wageSpend,
    input.hydratedFmSave?.balanceLabel,
    input.hydratedFmSave?.wageComplianceLabel,
  );
}

function formatPositionalFamiliarity(player: PlayerRecord): string {
  const ratings = player.positionRatings;
  if (ratings && Object.keys(ratings).length > 0) {
    const sorted = Object.entries(ratings)
      .filter(([, score]) => typeof score === 'number' && Number.isFinite(score) && score >= 10)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);
    if (sorted.length > 0) {
      return sorted.map(([pos, score]) => `${pos} (${Math.round(score)}/20)`).join(', ');
    }
  }
  const secondary =
    player.secondaryPositions && player.secondaryPositions.length > 0
      ? ` (secondary: ${player.secondaryPositions.join(', ')})`
      : '';
  return `${player.position}${secondary}`;
}

function tryRead<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function formatPlaybookSummaryLines(playbook: PersonalPlaybook | null): string[] {
  if (!playbook) return [];
  const lines: string[] = [
    `- **Active Playbook (${playbook.name}):** Preferred Shape ${playbook.preferredShape}`,
  ];
  if (playbook.nonNegotiables.length > 0) {
    lines.push(
      `- **Playbook Non-Negotiables:** ${playbook.nonNegotiables.slice(0, 3).join(' | ')}`,
    );
  }
  return lines;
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

function formatOfflineScreenshotWarningLine(attachedImageCount: number): string | null {
  if (attachedImageCount <= 0) return null;
  const label =
    attachedImageCount === 1 ? 'attached screenshot' : `${attachedImageCount} attached screenshots`;
  return `> **Offline Screenshot Notice:** Your ${label} cannot be inspected offline — this local briefing uses your saved club data only.`;
}

function buildScreenshotUnavailableOfflineBriefing(
  club: string,
  saveDate: string,
  attachedImageCount: number,
  fallbackReason: string | undefined,
  hasLoadedSave: boolean,
): OfflineBriefingResponse {
  const safeReason = sanitizeFallbackReason(fallbackReason);
  const imageLabel =
    attachedImageCount === 1 ? 'attached screenshot' : `${attachedImageCount} attached screenshots`;
  const reconnectClick = 'Reconnect and resend the screenshot when Live AI Analyst is back online';
  const lines = [
    `### ${club !== 'Your Club' ? `${club} — ` : ''}Screenshot Inspection Unavailable Offline`,
    ...(safeReason ? [`> *Local Tactical Briefing — ${safeReason}.*`] : []),
    '',
    `Your ${imageLabel} cannot be inspected while Live AI Analyst is offline. No screenshot details have been guessed or fabricated.`,
    '',
    `Reconnect to Live AI Analyst to analyse screenshots, or ${
      hasLoadedSave
        ? `ask a text question about ${club}'s squad, finances, expiring contracts, rotation, set pieces, or next fixture using your loaded save.`
        : 'import your `.fm` save and ask a text question for local club analysis.'
    }`,
  ];

  return {
    screenDetected: 'Offline Briefing — Screenshot Unavailable Offline',
    inGameDate: saveDate,
    analysisMarkdown: lines.join('\n'),
    immediateClicks: hasLoadedSave
      ? [
          'Ask a text question about your squad, contracts, finances, or Best XI while offline',
          reconnectClick,
        ]
      : [
          reconnectClick,
          'Drop your FM27 .fm save file into Auto-Sync to unlock local squad briefings',
        ],
    followUpQuestions: hasLoadedSave
      ? [
          'How do our finances look?',
          'Should we rotate for the next match?',
          'How do I handle expiring contracts?',
        ]
      : [
          'How does Tactical Effectiveness work in FM27?',
          'Explain how Dual-Phase IP/OOP tactics work in FM27',
        ],
    sourceCitations: hasLoadedSave ? ['Hub · Live Club Snapshot'] : ['Hub · Auto-Sync'],
    chronicleTitle: 'Local Briefing — Screenshot Unavailable Offline',
    chronicleOutcomeMetric: 'Screenshot Skipped Offline',
  };
}

const SIGNING_AFFORDABILITY_PATTERN =
  /\b(?:afford(?:able|ability)?|can\s+(?:i|we)\s+afford|do\s+(?:i|we)\s+have\s+(?:the\s+)?(?:money|funds|budget|wage\s+room|headroom)\s+(?:to\s+sign|for\s+(?:a\s+|any\s+|new\s+)?signings?)|signing\s+affordability|transfer\s+budget\s+for\s+(?:new\s+)?signings?)\b/i;

const STAFF_SCOUTING_ROLE_PATTERN =
  /\b(chief\s+scout|scouting\s+(?:team|staff|department|network|coverage)|(?:hire|hiring|add|replace|renew|fire|sack|review|audit|need\s+(?:more|a|new))\s+(?:a\s+|an\s+|our\s+|my\s+|more\s+|new\s+)?scouts?|(?:our|my|backroom)\s+scouts?|scouts?\s+(?:contracts?|wages?|ratings?|stars?|workload|staff)|recruitment\s+analyst|performance\s+analyst)\b/i;

const OPPONENT_SCOUTING_PATTERN =
  /\b(scout(?:ing)?\s+(?:our\s+|the\s+)?next\s+(?:opponent|match|fixture|game)|opponent\s+scout(?:ing|s|\s+report)?|next\s+(?:opponent|match|fixture|game)|who\s+(?:do\s+we|are\s+we)\s+play(?:ing)?(?:\s+next)?|upcoming\s+(?:fixtures?|matches?|schedule|run[- ]?in)|fixture\s+(?:run[- ]?in|schedule|congestion|difficulty|list)|run[- ]?in|schedule\s+congestion)\b/i;

const RECRUITMENT_SEARCH_PATTERN =
  /\b(?:scout(?:ing)?|find|recruit)\s+(?:a\s+|an\s+|new\s+|some\s+)?(?:[\w-]+\s+){0,3}(?:strikers?|forwards?|wingers?|midfielders?|defenders?|keepers?|goalkeepers?|right[- ]?backs?|left[- ]?backs?|centre[- ]?backs?|center[- ]?backs?|wing[- ]?backs?|full[- ]?backs?|targets?|players?)\b/i;

const POST_PLAYER_INTENT_RULES: ReadonlyArray<readonly [RegExp, OfflineBriefingIntent]> = [
  [
    /\b(best\s*xi|starting\s*xi|strongest\s+(?:ip\/oop\s+)?(?:xi|lineup|line-up)|who\s+should\s+start|lineup|line-up)\b/i,
    'tactics_and_xi',
  ],
  [
    /\b(injur(?:y|ies|ed)|suspend(?:ed|s)?|suspensions?|ban(?:s|ned)?|availab(?:le|ility)|fitness|medical|fatigue|concussion|recovery|double[- ]?gw|rotat(?:e|ing|ion))\b/i,
    'injuries_and_availability',
  ],
  [OPPONENT_SCOUTING_PATTERN, 'fixture_run_in_and_opponent'],
  [
    /\b(weekly\s+training|training\s+(?:focus|schedule|plan|calendar|sessions?|intensity|load|priorit(?:y|ies))|what\s+should\s+(?:we|i)\s+train|how\s+should\s+(?:we|i)\s+set\s+(?:up\s+)?training|training\s+this\s+week)\b/i,
    'training_focus',
  ],
  [
    /\b(morale|dressing\s+room|squad\s+(?:mood|happiness|atmosphere|harmony|unhappiness)|playing[- ]?time\s+promise(?:s)?|promise(?:s)?\s+(?:audit|risk|breach|status|at\s+risk)|unhappy\s+players?|player\s+promises?|keep(?:ing)?\s+promises?|\bpromises?\b)\b/i,
    'morale_and_promises',
  ],
  [
    /\b(contracts?|expir(?:ing|es|y)|renew(?:al|s)?|release|sell|surplus|transfer(?:s|\s+list)?|loan(?:s|\s+out)?|promote\s+youth)\b/i,
    'contracts_and_transfers',
  ],
  [
    /\b(financ(?:e|es|ial)|balance|wage(?:s|\s+spend|\s+budget)?|budget|runway|burn\s+rate|\bscr\b|form|results?|standing|league\s+table|points|\bxg\b|record|board)\b/i,
    'form_and_finances',
  ],
  [
    /\b(playbook|bobby\s+dean|62m|75m|sub(?:stitution)?\s*(?:script|window)|patch\s*27|tactical\s+effectiveness|mentoring|counter(?:ing)?\s+(?:a\s+)?\d-\d-\d|explain\s+how\b|fm27\s+(?:rule|guide|mechanic|meta|attribute))\b/i,
    'playbook_guide',
  ],
  [
    /\b(tactics?|tactical|\bxi\b|formation|4-3-3|4-2-3-1|3-5-2|4-4-2|ip\/oop|dual[- ]?phase|roles?|weak\s*spots?|pitch|flank|midfield|defence|defense|strikers?|goalkeepers?|wing(?:er|ers|back|backs))\b/i,
    'tactics_and_xi',
  ],
];

function classifyOfflineBriefingIntentWithMatches(
  userQuery?: string,
  activeBuild: string | null = null,
  players?: readonly PlayerRecord[],
): { intent: OfflineBriefingIntent; matchedPlayers?: PlayerRecord[] } {
  const q = (userQuery || '').trim().toLowerCase();
  if (!q || isExplicitFullBriefingQuery(q)) return { intent: 'full_briefing' };

  if (
    /\b(staff|backroom|coach(?:es|ing)?|physio(?:s|therapy)?|assistant\s+manager|head\s+of\s+youth|director\s+of\s+football|sports?\s+scien(?:tist|ce)|goalkeeping\s+coach|fitness\s+coach|set[- ]?piece\s+coach|loan\s+manager|staff\s+workload)\b/i.test(
      q,
    ) ||
    STAFF_SCOUTING_ROLE_PATTERN.test(q)
  ) {
    return { intent: 'staff_review' };
  }

  if (SIGNING_AFFORDABILITY_PATTERN.test(q)) return { intent: 'form_and_finances' };

  const matchedSquadPlayers = matchNamedSquadPlayers(userQuery, players);
  const isShortlist = detectShortlistQueryContext(q).isShortlistFocused;
  if (matchedSquadPlayers.length > 0 && !isShortlist) {
    return { intent: 'player_evaluation', matchedPlayers: matchedSquadPlayers };
  }

  if (isShortlist || (RECRUITMENT_SEARCH_PATTERN.test(q) && !OPPONENT_SCOUTING_PATTERN.test(q))) {
    return { intent: 'shortlist_and_recruitment' };
  }

  if (
    /\b(set[- ]?pieces?|corners?|free[- ]?kicks?|penalt(?:y|ies)|throw[- ]?ins?|aerial\s+threats?|near\s+post|inswing|takers?)\b/i.test(
      q,
    )
  ) {
    return { intent: 'set_pieces' };
  }

  if (matchedSquadPlayers.length > 0) {
    return { intent: 'player_evaluation', matchedPlayers: matchedSquadPlayers };
  }

  const ruleMatch = POST_PLAYER_INTENT_RULES.find(([re]) => re.test(q));
  if (ruleMatch) return { intent: ruleMatch[1] };

  if (
    !(players && players.length > 0) &&
    /\b(how\s+(?:does|do)\b|explain\b|what\s+(?:is|are)\b|guide\b|rule(?:s)?\b|mechanic(?:s)?\b|fm27\b)/i.test(
      q,
    ) &&
    searchGroundedKnowledgeEntries(q, 1, activeBuild).length > 0
  ) {
    return { intent: 'playbook_guide' };
  }

  return { intent: 'full_briefing' };
}

/**
 * Classifies a manager's question so offline replies lead with the exact topic
 * requested instead of always printing a fixed 5-section dump.
 */
export function classifyOfflineBriefingIntent(
  userQuery?: string,
  activeBuild: string | null = null,
  players?: readonly PlayerRecord[],
): OfflineBriefingIntent {
  return classifyOfflineBriefingIntentWithMatches(userQuery, activeBuild, players).intent;
}

const ASSISTANT_SCREEN_INTENTS: ReadonlyArray<readonly [OfflineBriefingIntent, readonly string[]]> =
  [
    ['contracts_and_transfers', ['contracts & transfers']],
    ['injuries_and_availability', ['injuries & availability']],
    ['fixture_run_in_and_opponent', ['fixture run-in', 'opponent scouting']],
    ['training_focus', ['training focus', 'weekly training']],
    ['morale_and_promises', ['morale', 'promises']],
    ['form_and_finances', ['form & finances']],
    ['shortlist_and_recruitment', ['shortlist & recruitment']],
    ['staff_review', ['backroom staff']],
    ['set_pieces', ['set pieces']],
    ['tactics_and_xi', ['tactics & xi']],
    ['player_evaluation', ['player evaluation']],
    ['playbook_guide', ['playbook', 'dual-phase', 'tactical effectiveness']],
  ];

function inferIntentFromAssistantScreen(screenDetected?: string): OfflineBriefingIntent | null {
  const s = (screenDetected || '').toLowerCase();
  if (!s) return null;
  return ASSISTANT_SCREEN_INTENTS.find(([, keys]) => keys.some((k) => s.includes(k)))?.[0] ?? null;
}

function resolveEffectiveOfflineIntent(
  userQuery: string | undefined,
  priorTurnsForHistory: readonly ChatTurnPayload[] | undefined,
  activeBuild: string | null,
  players: readonly PlayerRecord[] | undefined,
): { intent: OfflineBriefingIntent; effectiveQuery: string; matchedPlayers?: PlayerRecord[] } {
  const classify = (text: string) =>
    classifyOfflineBriefingIntentWithMatches(text, activeBuild, players);
  const raw = (userQuery || '').trim();
  const direct = classify(raw);
  if (
    direct.intent !== 'full_briefing' ||
    !raw ||
    isExplicitFullBriefingQuery(raw) ||
    isScreenshotFocusedQuery(raw) ||
    !priorTurnsForHistory?.length ||
    raw.length > 60 ||
    raw.split(/\s+/).filter(Boolean).length > 8
  ) {
    return { ...direct, effectiveQuery: raw };
  }

  for (let i = priorTurnsForHistory.length - 1; i >= 0; i -= 1) {
    const turn = priorTurnsForHistory[i];
    if (turn.role === 'user' && turn.userText?.trim()) {
      const prior = classify(turn.userText);
      if (prior.intent !== 'full_briefing') {
        return { ...prior, effectiveQuery: turn.userText.trim() };
      }
    }
  }

  for (let i = priorTurnsForHistory.length - 1; i >= 0; i -= 1) {
    const turn = priorTurnsForHistory[i];
    if (turn.role !== 'assistant') continue;
    const fromScreen = inferIntentFromAssistantScreen(turn.screenDetected);
    if (fromScreen) {
      const candidateText =
        fromScreen === 'player_evaluation'
          ? `${turn.screenDetected || ''} ${turn.chronicleTitle || ''}`.trim()
          : raw;
      return { intent: fromScreen, effectiveQuery: candidateText || raw };
    }
    const heading = (turn.analysisMarkdown || '').split('\n')[0] || turn.chronicleTitle || '';
    if (heading.trim()) {
      const fromHeading = classify(heading);
      if (fromHeading.intent !== 'full_briefing') {
        return { ...fromHeading, effectiveQuery: heading.trim() };
      }
    }
  }

  return { intent: direct.intent, effectiveQuery: raw };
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

function buildPlaybookOnlyBriefing(
  query: string,
  saveDate: string,
  fallbackReason?: string,
  activeBuild: string | null = null,
  activePlaybook: PersonalPlaybook | null = null,
): OfflineBriefingResponse | null {
  const trimmed = query.trim();
  if (!trimmed) return null;

  let entries = searchGroundedKnowledgeEntries(trimmed, 3, activeBuild);
  if (
    entries.length === 0 &&
    classifyOfflineBriefingIntent(trimmed, activeBuild) === 'playbook_guide'
  ) {
    entries = searchGroundedKnowledgeEntries('dual phase tactics', 2, activeBuild);
  }
  if (entries.length === 0) return null;

  const primary = entries[0];
  const safeReason = sanitizeFallbackReason(fallbackReason);
  const lines: string[] = [];
  lines.push(`### ${primary.title}`);
  if (safeReason) {
    lines.push(`> *Local Tactical Briefing — ${safeReason}.*`);
  }
  lines.push('');

  const playbookLines = formatPlaybookSummaryLines(activePlaybook);
  if (playbookLines.length > 0) {
    lines.push(...playbookLines, '');
  }

  appendPlaybookEntries(lines, entries, primary.id);

  lines.push(
    "Import your `.fm` save file anytime to apply this guidance to your club's real squad and numbers.",
  );

  return {
    screenDetected: `Local Briefing — Playbook (${primary.category})`,
    inGameDate: saveDate,
    analysisMarkdown: lines.join('\n').trim(),
    immediateClicks: [
      'Tactics -> In Possession / Out of Possession -> Review IP & OOP role pairings',
      'Training -> Calendar -> Check Tactical Effectiveness across both phases',
    ],
    followUpQuestions: [
      'How does Tactical Effectiveness work in FM27?',
      'Show corner routine roles',
    ],
    sourceCitations: ['Knowledge Base'],
    chronicleTitle: `Local Playbook — ${primary.category}`,
    chronicleOutcomeMetric: 'Local Playbook',
  };
}

/**
 * Deterministic, 100% local FM27 Director of Football & Tactical Briefing engine.
 * Works fully offline, never fabricates data, and never exposes raw CA/PA.
 */
export function buildOfflineTacticalBriefing(input: OfflineBriefingInput): OfflineBriefingResponse {
  const club = input.clubName && input.clubName !== '--' ? input.clubName : 'Your Club';
  const saveDate = input.saveDate && input.saveDate !== '--' ? input.saveDate : '--';
  const activeBuild = resolveActiveSaveBuild(input.hydratedFmSave);
  const activePlaybook = tryRead<PersonalPlaybook | null>(getActivePlaybook, null);
  const playbookSummaryLines = formatPlaybookSummaryLines(activePlaybook);
  const attachedImageCount =
    typeof input.attachedImageCount === 'number' && input.attachedImageCount > 0
      ? Math.floor(input.attachedImageCount)
      : 0;
  const rawQuery = (input.userQuery || '').trim();
  const hasLoadedSave = Boolean(input.players && input.players.length > 0);
  const {
    intent,
    effectiveQuery,
    matchedPlayers: resolvedMatchedPlayers,
  } = resolveEffectiveOfflineIntent(
    input.userQuery,
    input.priorTurnsForHistory,
    activeBuild,
    input.players,
  );
  const currencySymbol = inferOfflineCurrencySymbol(input);

  // Explicit offline screenshot limitation notice when images are attached without a save-domain question
  if (
    attachedImageCount > 0 &&
    (!hasLoadedSave ||
      isScreenshotFocusedQuery(rawQuery) ||
      (intent === 'full_briefing' && !isExplicitFullBriefingQuery(rawQuery)))
  ) {
    return finalizeOfflineBriefing(
      buildScreenshotUnavailableOfflineBriefing(
        club,
        saveDate,
        attachedImageCount,
        input.fallbackReason,
        hasLoadedSave,
      ),
    );
  }

  // Zero fake/mock data guarantee: answer Playbook questions only when intent === 'playbook_guide', else return awaiting-save notice.
  if (!hasLoadedSave) {
    const playbookQuery = effectiveQuery || rawQuery;
    const playbookReply =
      intent === 'playbook_guide' && playbookQuery
        ? buildPlaybookOnlyBriefing(
            playbookQuery,
            saveDate,
            input.fallbackReason,
            activeBuild,
            activePlaybook,
          )
        : null;
    if (playbookReply) {
      return finalizeOfflineBriefing(playbookReply);
    }

    return finalizeOfflineBriefing({
      screenDetected: 'Offline Briefing — Awaiting .fm Save',
      inGameDate: saveDate,
      analysisMarkdown: [
        '### Local Tactical Briefing',
        '',
        'No `.fm` save or squad export is loaded yet. Import your FM27 `.fm` save (or CSV/HTML export) above to unlock the full local Director of Football briefing, Dual-Phase IP/OOP Best XI solver, contract audit, and matchday prep.',
      ].join('\n'),
      immediateClicks: [
        'Drop your FM27 .fm save file into the Auto-Sync dropzone',
        'Or import a squad CSV/HTML view export for instant local analysis',
      ],
      followUpQuestions: [
        'Explain how Dual-Phase IP/OOP tactics work in FM27',
        'Run a local squad & contract audit after loading my save',
      ],
      sourceCitations: ['Hub · Auto-Sync'],
      chronicleTitle: 'Local Briefing — Awaiting .fm Save',
      chronicleOutcomeMetric: 'Offline',
    });
  }

  const hydrated = input.hydratedFmSave ?? null;
  const decoded = hydrated?.decodedPayload ?? null;
  const nextCompetitionName = decoded?.upcomingFixtures?.[0]?.competition ?? null;
  const nextOpponentStanding = decoded?.leagueStanding?.nextOpponentStanding ?? null;
  const nextOpponentScout = decoded?.nextOpponentScout ?? null;
  const shape: FormationPresetKey = input.activeShape ?? '4-3-3 DM Wide';

  const savedTactics = decoded?.tactics;
  const activeTacticIndex = resolveActiveSavedTacticIndex(
    savedTactics,
    input.selectedSavedTacticIndex ?? 0,
  );
  const isNonZeroMultiTacticSlot = (savedTactics?.length ?? 0) > 1 && activeTacticIndex > 0;
  const savedTacticCount = savedTactics?.length ?? 0;
  const activeTacticSlotSuffix =
    savedTacticCount > 0 ? ` · Slot ${activeTacticIndex + 1}/${savedTacticCount}` : '';

  const resolvedStaff =
    input.staff && input.staff.length > 0 ? input.staff : (hydrated?.updatedStaff ?? []);
  const resolvedShortlistTargets =
    input.trackedTargets && input.trackedTargets.length > 0
      ? input.trackedTargets
      : (hydrated?.recruitmentTargets ?? []);
  const resolvedRecruitmentCases = input.recruitmentCases ?? [];

  const safeFallbackReason = sanitizeFallbackReason(input.fallbackReason);
  const briefingSubtitle = safeFallbackReason
    ? `> *Local Tactical Briefing — ${safeFallbackReason}.*`
    : null;
  const screenshotWarningLine = formatOfflineScreenshotWarningLine(attachedImageCount);
  const startLines = (heading: string, ...rest: string[]): string[] => {
    const out = [heading];
    if (briefingSubtitle) out.push(briefingSubtitle);
    if (screenshotWarningLine) out.push(screenshotWarningLine);
    out.push('', ...rest);
    return out;
  };
  const respond = (
    lines: string[],
    payload: Omit<OfflineBriefingResponse, 'inGameDate' | 'analysisMarkdown'>,
    trim = false,
  ): OfflineBriefingResponse => {
    const md = lines.join('\n');
    return finalizeOfflineBriefing({
      ...payload,
      inGameDate: saveDate,
      analysisMarkdown: trim ? md.trim() : md,
    });
  };
  const nextFixtureLine = `- **Next Fixture:** ${input.nextFixture || '--'}${nextCompetitionName ? ` (${nextCompetitionName})` : ''}`;
  const formatWeakSlotClick = (slot: { label: string; ipRole: string; oopRole: string }) =>
    `Tactics -> In Possession / Out of Possession -> Inspect ${slot.label} (${slot.ipRole} IP / ${slot.oopRole} OOP)`;
  const formatExpiringClick = (list: readonly PlayerRecord[]) =>
    `Player Profile -> Contract -> Review ${list.length} expiring deal(s) (top priority: ${list[0].name})`;
  const formatSellClick = (count: number) =>
    `Player Profile -> Transfer -> Offer ${count} surplus/sell candidate(s) via TransferRoom`;

  const getFixtureRunIn = (): FixtureRunInSummary =>
    buildFixtureRunInSummary(decoded?.upcomingFixtures, decoded?.leagueStanding);

  const getActiveSuspensions = createLazy(() =>
    hydrated?.activeSuspensions && hydrated.activeSuspensions.length > 0
      ? hydrated.activeSuspensions
      : input.players.flatMap((p) => p.activeSuspensions || []),
  );

  const getXi = createLazy(() => {
    // Match War Room & live Analyst: First-Team pool with injured & next-match-banned excluded
    const firstTeamPool = input.players.filter((p) => p.teamSlot === undefined || p.teamSlot === 0);
    const solverPool = firstTeamPool.length >= 11 ? firstTeamPool : input.players;
    const bestXi = solveBestXi(solverPool, {
      shape,
      customSlots: input.customSlots,
      excludeInjured: true,
      excludeSuspended: true,
      activeSuspensions: getActiveSuspensions(),
      nextCompetitionName,
    });
    const effectiveStartingXi = bestXi.startingXI.map((slot) => {
      const override = input.customSlots?.find((c) => c.slotId === slot.slotId);
      if (!override?.playerId) return slot;
      const manualPlayer = input.players.find((p) => p.id === override.playerId);
      return manualPlayer
        ? {
            ...slot,
            player: manualPlayer,
            ipRole: override.ipRole || slot.ipRole,
            oopRole: override.oopRole || slot.oopRole,
          }
        : slot;
    });
    const weakSlots = effectiveStartingXi
      .filter((s) => !s.player || s.combinedFitPct < 60)
      .slice(0, 4);
    return [bestXi, effectiveStartingXi, weakSlots] as const;
  });

  const getEffectiveXiPlayers = (): PlayerRecord[] =>
    getXi()[1]
      .map((s) => s.player)
      .filter((p): p is PlayerRecord => Boolean(p));

  const getManagedXiProfile = (): ManagedXiOutfieldAttributeGroups | null =>
    computeManagedXiOutfieldProfile(getEffectiveXiPlayers());

  const getSetPiecePlan = createLazy(() => buildDynamicSetPieceRoutines(input.players));

  const getAuditBundle = createLazy(() => {
    const auditFinances =
      decoded?.finances ||
      hydrated?.canonicalBalanceNum !== undefined ||
      hydrated?.balanceLabel ||
      hydrated?.wageComplianceLabel ||
      input.balance ||
      input.wageSpend
        ? {
            balanceNum: hydrated?.canonicalBalanceNum ?? decoded?.finances?.balance ?? null,
            wagePayrollWeekly: decoded?.finances?.wagePayrollWeekly ?? null,
            wageBudgetWeekly: decoded?.finances?.wageBudgetWeekly ?? null,
            transferBudgetRemaining: decoded?.finances?.transferBudgetRemaining ?? null,
            balanceLabel: hydrated?.balanceLabel || input.balance || undefined,
            wageSpendLabel: hydrated?.wageComplianceLabel || input.wageSpend || undefined,
            currencySymbol,
            monthlyBurnRate: hydrated?.financialRunway?.monthlyBurnRate ?? null,
          }
        : undefined;

    const ls = decoded?.leagueStanding;
    const audit = buildSquadTransferAudit(
      input.players,
      saveDate,
      auditFinances,
      hydrated?.divisionBenchmarks ?? null,
      {
        competitionName:
          ls?.competitionName ??
          hydrated?.divisionBenchmarks?.competitionName ??
          hydrated?.competitionRules?.competitionName ??
          null,
        leaguePosition: ls?.position ?? null,
        totalClubs: ls?.totalTeams ?? hydrated?.divisionBenchmarks?.clubCount ?? null,
        points: ls?.points ?? null,
        played: ls?.played ?? null,
        competitionRules: hydrated?.competitionRules ?? null,
        transferWindowOpen:
          typeof decoded?.transferWindows?.isOpen === 'boolean'
            ? decoded.transferWindows.isOpen
            : null,
      },
    );
    const sellCandidates = audit.playerAdvice.filter(
      (a) => a.verdict === 'Sell / Transfer List' || a.verdict === 'Let Expire',
    );
    const promoteYouth = audit.playerAdvice.filter((a) =>
      a.tags.some((t) => t.startsWith('Promote to Backup')),
    );
    const keepCount =
      (audit.countsByVerdict['Hold'] ?? 0) +
      (audit.countsByVerdict['Renew Now'] ?? 0) +
      (audit.countsByVerdict['Protect Youth Asset'] ?? 0);
    return [audit, sellCandidates, promoteYouth, keepCount] as const;
  });

  const getMatchSummaries = () => {
    const allMatches = input.matches || [];
    const { currentSeason } = extractMatchSeasons(allMatches, saveDate);
    const activeSeasonScope =
      currentSeason !== 'ALL' ? currentSeason : deriveFootballSeasonLabel(saveDate);
    const scopeBreakdown = summarizeMatchesByScope(
      allMatches,
      activeSeasonScope !== 'Unknown Season' ? activeSeasonScope : undefined,
    );
    const compSummary = computeCompetitiveSummary(allMatches, saveDate);
    return [activeSeasonScope, scopeBreakdown, compSummary] as const;
  };

  const getLiveDict = createLazy(() => loadFm27BinaryDictionary(input.storage));

  const getLastTactic = () => {
    if (input.liveLastMatchTactic != null) return input.liveLastMatchTactic;
    if (!decoded) return hydrated?.lastMatchTactic ?? null;
    return (
      buildLastMatchTacticBlueprint(
        decoded,
        input.players,
        activeTacticIndex,
        loadTacticRoleOverrides(input.storage),
        getLiveDict(),
        input.storage,
      ) ?? (isNonZeroMultiTacticSlot ? null : (hydrated?.lastMatchTactic ?? null))
    );
  };

  const getGovernance = () => {
    if (input.liveGovernance != null) return input.liveGovernance;
    if (!decoded) return hydrated?.governance ?? null;
    return buildClubGovernanceState(decoded, input.players, getLiveDict(), input.storage);
  };

  const formatActiveTacticLine = (t: NonNullable<ReturnType<typeof getLastTactic>>) =>
    `- **Active Save Tactic (${t.tacticName}${activeTacticSlotSuffix}):** IP ${t.inPossessionFormation} / OOP ${t.outOfPossessionFormation} · ${t.mentality} (${t.styleName}) · Effectiveness ${t.tacticalEffectivenessScore}/100`;

  const getAvailability = createLazy(() => {
    const activeInjuries = decoded?.activeInjuries;
    const injuredPlayers = activeInjuries?.length
      ? null
      : input.players.filter((p) => p.status === 'Injured');
    const injuredLabels = activeInjuries?.length
      ? activeInjuries.slice(0, 5).map((i) => `${i.playerName || 'Player'} (${i.typeName})`)
      : injuredPlayers!.slice(0, 5).map((p) => `${p.name} (${p.position})`);
    const injuredCount = activeInjuries?.length ? activeInjuries.length : injuredPlayers!.length;

    const banState = new Map<string | number, boolean>();
    for (const ban of getActiveSuspensions()) {
      const isNext = isSuspensionActiveForCompetition(ban, nextCompetitionName);
      if (typeof ban.playerUid === 'number') {
        banState.set(ban.playerUid, isNext || Boolean(banState.get(ban.playerUid)));
      }
      if (ban.playerName) {
        const lower = ban.playerName.toLowerCase();
        banState.set(lower, isNext || Boolean(banState.get(lower)));
      }
    }

    const nextMatchBanned: PlayerRecord[] = [];
    const otherCompBanned: PlayerRecord[] = [];
    for (const p of input.players) {
      const u = typeof p.uid === 'number' ? banState.get(p.uid) : undefined;
      const n = banState.get(p.name.toLowerCase());
      if (u === true || n === true) nextMatchBanned.push(p);
      else if (u === false || n === false) otherCompBanned.push(p);
    }

    return [injuredLabels, injuredCount, nextMatchBanned, otherCompBanned] as const;
  });

  const getExpiringSoon = createLazy(() =>
    input.players
      .filter(
        (p) =>
          typeof p.contractExpiryMonths === 'number' &&
          p.contractExpiryMonths >= 0 &&
          p.contractExpiryMonths <= 6,
      )
      .sort((a, b) => (a.contractExpiryMonths ?? 99) - (b.contractExpiryMonths ?? 99)),
  );

  const getSnapshotLines = (): string[] => {
    const [activeSeasonScope, scopeBreakdown, compSummary] = getMatchSummaries();
    const lastTactic = getLastTactic();
    const governance = getGovernance();
    const snapshotLines: string[] = [
      `- **Save Date:** ${saveDate} | **Standing:** ${input.leagueStandingSub || '--'}`,
      `- **Finances:** Balance ${input.balance || '--'} | Wage Spend ${input.wageSpend || '--'}`,
    ];
    if (scopeBreakdown.competitive.played > 0) {
      const parts: string[] = [];
      if (scopeBreakdown.league.played > 0) {
        parts.push(`League: ${formatBucketCompactSummary(scopeBreakdown.league)}`);
      }
      if (scopeBreakdown.cup.played > 0) {
        parts.push(`Cup: ${formatBucketCompactSummary(scopeBreakdown.cup)}`);
      }
      if (scopeBreakdown.friendly.played > 0) {
        parts.push(`Friendlies (excluded): ${scopeBreakdown.friendly.played}GP`);
      }
      snapshotLines.push(
        `- **Competitive Record (${activeSeasonScope !== 'Unknown Season' ? activeSeasonScope : 'Current'}):** ${parts.join(' | ')}`,
      );
    } else if (compSummary.played > 0) {
      snapshotLines.push(
        `- **Competitive Record:** ${compSummary.wins}W-${compSummary.draws}D-${compSummary.losses}L (${compSummary.played} played, ${compSummary.points} pts, xG Diff ${compSummary.xgDiff >= 0 ? '+' : ''}${compSummary.xgDiff.toFixed(2)})`,
      );
    } else {
      snapshotLines.push('- **Competitive Record:** No competitive matches logged yet');
    }
    if (lastTactic) {
      snapshotLines.push(formatActiveTacticLine(lastTactic));
    }
    if (governance) {
      const atRisk = governance.playerPromiseAudits.filter(
        (a) => a.status === 'breached' || a.status === 'at_risk',
      );
      if (atRisk.length > 0) {
        snapshotLines.push(
          `- **Playing-Time Promise Risks (${atRisk.length}):** ${atRisk
            .slice(0, 4)
            .map(
              (a) => `${a.playerName} (${a.promisedPlayingTime}, ${a.actualMinutesSharePct}% mins)`,
            )
            .join(', ')}`,
        );
      }
    }
    return snapshotLines;
  };

  const getTacticsLines = (): string[] => {
    const [bestXi, effectiveStartingXi, weakSlots] = getXi();
    const tacticsLines: string[] = [
      ...playbookSummaryLines,
      `- **Projected XI Role Fit:** ${Math.round(bestXi.averageFitPct)}/100 across ${effectiveStartingXi.filter((s) => s.player).length}/11 filled slots (First-Team fit & available)`,
    ];
    const activeCustomPreset =
      input.customTacticPresets && input.customTacticPresets.length > 0
        ? (input.customTacticPresets.find((preset) => preset.id === input.activeTacticPresetId) ??
          input.customTacticPresets[0])
        : null;
    if (activeCustomPreset) {
      const presetTi = activeCustomPreset.teamInstructions;
      const phaseParts = (
        [
          ['IP', presetTi?.inPossession],
          ['Transition', presetTi?.inTransition],
          ['OOP', presetTi?.outOfPossession],
        ] as const
      )
        .map(([label, list]) => {
          const items = list?.filter(Boolean) ?? [];
          return items.length > 0 ? `${label}: ${items.join(', ')}` : '';
        })
        .filter(Boolean);
      if (phaseParts.length > 0 || activeCustomPreset.mentality || input.applyToAnalystOnly) {
        tacticsLines.push(
          `- **Active Pitch XI Preset (${activeCustomPreset.name}${input.applyToAnalystOnly ? ' · Sandbox Draft' : ''}):** Mentality ${activeCustomPreset.mentality || 'Balanced'} · Instructions: ${phaseParts.length > 0 ? phaseParts.join(' | ') : 'Default'}`,
        );
      }
    }
    const xiLine = effectiveStartingXi
      .filter((s) => s.player)
      .map((s) => `${s.label}: ${s.player!.name} (${s.ipRole} / ${s.oopRole})`)
      .join(' · ');
    if (xiLine) {
      tacticsLines.push(`- **Starting XI:** ${xiLine}`);
    }
    if (weakSlots.length > 0) {
      tacticsLines.push('- **Positional Weak Spots:**');
      for (const slot of weakSlots) {
        if (!slot.player) {
          tacticsLines.push(
            `  - **${slot.label}** (${slot.ipRole} IP / ${slot.oopRole} OOP): Unfilled — recruitment priority`,
          );
        } else {
          tacticsLines.push(
            `  - **${slot.label}** (${slot.player.name}, ${formatStarRating(slot.player.ability)}): Fit ${Math.round(slot.combinedFitPct)}/100 for ${slot.ipRole} IP / ${slot.oopRole} OOP`,
          );
        }
      }
    } else {
      tacticsLines.push('- **Positional Weak Spots:** None — all 11 slots meet ≥ 60/100 role fit.');
    }
    return tacticsLines;
  };

  const getContractLines = (): string[] => {
    const [audit, sellCandidates, promoteYouth, keepCount] = getAuditBundle();
    const expiringSoon = getExpiringSoon();
    const contractLines: string[] = [
      `- **Club & League Level Standard:** ${audit.leagueLevelCalibration.clubTierLabel} · Starter Floor ${audit.tierBenchmarks.firstTeamStarterFloor.toFixed(1)}★ (Key Attrs ≥ ${audit.leagueLevelCalibration.starterAttrBaseline}/20)`,
      `- **Squad Health:** ${keepCount} Core/Renew | ${sellCandidates.length} Sell/Release Candidates | ${audit.loanAdvice.developmentLoansOut.length} Dev Loans Out | ${expiringSoon.length} Expiring ≤ 6 Months`,
    ];
    for (const loanNote of audit.loanAdvice.strategyNotes.slice(0, 2)) {
      contractLines.push(`- **Loan Strategy:** ${loanNote}`);
    }
    if (expiringSoon.length > 0) {
      const topExpiring = expiringSoon
        .slice(0, 5)
        .map(
          (p) =>
            `${p.name} (${p.position}, ${formatStarRating(p.ability)}, ${p.contractExpiryMonths}m left)`,
        )
        .join(', ');
      contractLines.push(`- **Expiring Soon:** ${topExpiring}`);
    }
    if (sellCandidates.length > 0) {
      const topSell = sellCandidates
        .slice(0, 4)
        .map((c) => `${c.player.name} (${c.player.position}, ${c.headline})`)
        .join('; ');
      contractLines.push(`- **Wage / Surplus Review:** ${topSell}`);
    }
    if (promoteYouth.length > 0) {
      contractLines.push(
        `- **Promote to Backup (Do Not Loan Out):** ${promoteYouth
          .slice(0, 4)
          .map(
            (c) => `${c.player.name} (${c.player.position}, ${formatStarRating(c.player.ability)})`,
          )
          .join(', ')}`,
      );
    }
    return contractLines;
  };

  const getAvailabilityLines = (): string[] => {
    const [injuredLabels, injuredCount, nextMatchBanned, otherCompBanned] = getAvailability();
    return [
      nextFixtureLine,
      `- **Injuries (${injuredCount}):** ${
        injuredLabels.length > 0 ? injuredLabels.join(', ') : 'None reported'
      }`,
      `- **Suspended for Next Match (${nextMatchBanned.length}):** ${
        nextMatchBanned.length > 0
          ? nextMatchBanned
              .slice(0, 5)
              .map((p) => `${p.name} (${p.position})`)
              .join(', ')
          : 'None'
      }${
        otherCompBanned.length > 0
          ? ` | *Other-Comp Bans Only (Eligible Next Match): ${otherCompBanned
              .slice(0, 3)
              .map((p) => p.name)
              .join(', ')}*`
          : ''
      }`,
    ];
  };

  const getSetPieceLines = (): string[] => {
    const setPiecePlan = getSetPiecePlan();
    if (setPiecePlan.aerialThreats.length === 0) {
      return [
        '- **Set-Piece Specialists:** No detailed Jumping Reach or Corner attributes detected yet.',
      ];
    }
    const fmtTakers = (list: typeof setPiecePlan.leftFootTakers) =>
      list
        .slice(0, 3)
        .map((t) => `${t.name} (Cor ${t.corners})`)
        .join(', ') || '--';
    const aerialStr = setPiecePlan.aerialThreats
      .slice(0, 4)
      .map((a) => `${a.name} (JR ${a.jumpingReach})`)
      .join(', ');
    const recStr = setPiecePlan.recoveryDefenders
      .slice(0, 3)
      .map((d) => `${d.name} (Pac ${d.pace}, Acc ${d.acceleration}, Tck ${d.tackling})`)
      .join(', ');
    return [
      `- **Set-Piece Specialists:** Aerial: ${aerialStr} | L-Foot: ${fmtTakers(setPiecePlan.leftFootTakers)} | R-Foot: ${fmtTakers(setPiecePlan.rightFootTakers)}`,
      `- **Rest-Defence Recovery Defenders (Stay Back):** ${recStr || '--'}`,
    ];
  };

  const getTrainingLine = (): string =>
    getXi()[2].length > 0
      ? `- **Tactical Effectiveness Focus:** ${FM27_GUIDANCE_REGISTRY.tacticalEffectivenessFocus.shortDirective}`
      : `- **Recovery & Cohesion Focus:** ${FM27_GUIDANCE_REGISTRY.postMatchRecoveryBuffer.shortDirective}`;

  if (intent === 'player_evaluation') {
    const matchedPlayers =
      resolvedMatchedPlayers ?? matchNamedSquadPlayers(effectiveQuery, input.players);
    if (matchedPlayers.length > 0) {
      const [audit] = getAuditBundle();
      const primary = matchedPlayers[0];
      const lines = startLines(
        matchedPlayers.length === 1
          ? `### ${club} — Player Evaluation: ${primary.name} (${primary.position})`
          : `### ${club} — Squad Player Evaluation (${matchedPlayers.map((p) => p.name).join(' vs ')})`,
      );

      for (const player of matchedPlayers) {
        const advice = audit.playerAdvice.find((a) => a.player.id === player.id);
        const finishingDelta = player.goals - player.xG;
        const finishingDeltaStr = `${finishingDelta >= 0 ? '+' : ''}${finishingDelta.toFixed(2)}`;
        const avgRatingLabel =
          typeof player.rating === 'number' && Number.isFinite(player.rating)
            ? player.rating.toFixed(2)
            : '--';
        const wageLabel =
          player.wagePw > 0 ? formatCompactWeeklyWage(player.wagePw, currencySymbol) : 'Unlisted';
        const expiryLabel =
          typeof player.contractExpiryMonths === 'number'
            ? `${player.expires || '--'} (${player.contractExpiryMonths}m left)`
            : player.expires || '--';
        const armband = player.isCaptain
          ? ' · Club Captain'
          : player.isViceCaptain
            ? ' · Vice-Captain'
            : '';

        if (matchedPlayers.length > 1) {
          lines.push(`#### ${player.name} (${player.position}, Age ${player.age})`);
        }
        lines.push(
          `- **Star Ratings & Role Profile:** Current ${formatStarRating(player.ability)} / Potential ${formatStarRating(player.potential)} · Status: ${player.status}${armband} · Active Roles: ${player.ipRole} (IP) / ${player.oopRole} (OOP)`,
          `- **Positional Familiarity:** ${formatPositionalFamiliarity(player)}`,
          `- **Season Production:** Apps ${player.apps || '0'} (${player.minutes} mins) · Goals ${player.goals} vs ${player.xG.toFixed(2)} xG (${finishingDeltaStr}) · Assists ${player.assists} vs ${player.xA.toFixed(2)} xA · Avg Rating ${avgRatingLabel}`,
          `- **Contract Status:** Wage ${wageLabel} · Expires ${expiryLabel}`,
        );
        if (advice) {
          const tagText = advice.tags.length > 0 ? ` [${advice.tags.slice(0, 3).join(', ')}]` : '';
          lines.push(
            `- **Transfer Audit Verdict:** **${advice.verdict}** — ${advice.headline}${tagText}`,
          );
        }
        lines.push('');
      }

      const primaryAdvice = audit.playerAdvice.find((a) => a.player.id === primary.id);
      const immediateClicks: string[] = [
        `Player Profile -> Tactics -> Review ${primary.name}'s IP/OOP suitability (${primary.ipRole} / ${primary.oopRole})`,
      ];
      if (
        primaryAdvice?.verdict === 'Renew Now' ||
        (typeof primary.contractExpiryMonths === 'number' && primary.contractExpiryMonths <= 6)
      ) {
        immediateClicks.push(`Player Profile -> Contract -> Offer New Contract (${primary.name})`);
      } else if (
        primaryAdvice?.verdict === 'Sell / Transfer List' ||
        primaryAdvice?.verdict === 'Let Expire'
      ) {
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
        {
          screenDetected: `Local Briefing — Player Evaluation (${primary.name})`,
          immediateClicks,
          followUpQuestions: [FOLLOW_UP_BEST_XI, FOLLOW_UP_CONTRACTS],
          sourceCitations: ['Squad · Roster', 'Squad · Player Detail'],
          chronicleTitle: `${club} Player Evaluation — ${primary.name}`,
          chronicleOutcomeMetric: primaryAdvice
            ? primaryAdvice.verdict
            : formatStarRating(primary.ability),
        },
        true,
      );
    }
  }

  if (intent === 'shortlist_and_recruitment') {
    const queryCtx = detectShortlistQueryContext(effectiveQuery);
    const requestedBucket = detectRequestedPositionBucket(effectiveQuery);
    const primaryRequestedAttr = queryCtx.requestedAttributes[0] ?? null;
    const agentQuotes = tryRead<ShortlistAgentQuoteMap>(readShortlistAgentQuotes, {});
    const hydratedShortlistTargets = applyAgentQuotesToTargets(
      resolvedShortlistTargets,
      agentQuotes,
    );
    const shortlistAudit = evaluateInGameShortlist({
      shortlistTargets: hydratedShortlistTargets,
      squadPlayers: input.players,
      audit: getAuditBundle()[0],
      divisionBenchmarks: hydrated?.divisionBenchmarks ?? null,
      lastMatchTactic: getLastTactic(),
      transferBudgetRemaining: decoded?.finances?.transferBudgetRemaining ?? null,
    });

    const lines = startLines(`### ${club} — Shortlist & Recruitment Briefing`);

    if (shortlistAudit.items.length === 0) {
      lines.push(
        '- **In-Game Shortlist:** No shortlisted targets are loaded in this local save context yet.',
      );
      const [, , weakSlots] = getXi();
      if (weakSlots.length > 0) {
        lines.push(
          `- **Priority Tactical Gaps:** ${weakSlots
            .map((s) => `${s.label} (${s.ipRole} IP / ${s.oopRole} OOP)`)
            .join(', ')}`,
        );
      }
    } else {
      const bucketMatches = requestedBucket
        ? shortlistAudit.items.filter((item) => item.bucketCode === requestedBucket)
        : shortlistAudit.items;
      const pool = bucketMatches.length > 0 ? bucketMatches : shortlistAudit.items;
      const ranked = [...pool].sort((a, b) => {
        if (primaryRequestedAttr) {
          const valA = readShortlistTargetAttribute(a.target, primaryRequestedAttr.key) ?? -1;
          const valB = readShortlistTargetAttribute(b.target, primaryRequestedAttr.key) ?? -1;
          if (valB !== valA) return valB - valA;
        }
        return b.priorityScore - a.priorityScore;
      });

      lines.push(
        `- **Shortlist Overview:** ${shortlistAudit.items.length} tracked targets (${shortlistAudit.actionableCount} budget-ready, ${shortlistAudit.budgetBlocked.length} budget-blocked)${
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
        const agentQuote = getAgentQuoteForTarget(agentQuotes, item.target.uid);
        const clubLabel =
          item.target.currentClub || (item.target.isFreeAgent ? 'Free Agent' : 'Unknown Club');
        const hasQuotedWage = Boolean(
          agentQuote && agentQuote.quotedWagePw !== null && agentQuote.quotedWagePw > 0,
        );
        const wageLabel =
          item.budget.expectedWagePw > 0
            ? `${hasQuotedWage ? 'agent-quoted wage' : 'current club wage'} ${formatCompactWeeklyWage(item.budget.expectedWagePw, currencySymbol)}`
            : 'current club wage unlisted';
        const agentQuoteNote = agentQuote
          ? ` · **${formatAgentQuoteBadge(agentQuote, currencySymbol).label}**`
          : '';
        const attrSummary = formatShortlistTargetAttributes(
          item.target,
          queryCtx.requestedAttributes,
        );
        const requestedAttrVal = primaryRequestedAttr
          ? readShortlistTargetAttribute(item.target, primaryRequestedAttr.key)
          : null;
        const requestedAttrText =
          primaryRequestedAttr && requestedAttrVal !== null
            ? ` · **${primaryRequestedAttr.displayName}: ${requestedAttrVal}/20**`
            : '';
        const upgradeNote = item.targetIncumbent
          ? ` · Compares vs ${item.targetIncumbent.name}`
          : '';
        const budgetCaveat = !item.budget.passesBudgetGate
          ? ` · **Budget-Blocked Caveat:** ${item.budget.budgetSummary}`
          : '';
        lines.push(
          `- **${item.target.name}** (${item.target.primaryPosition}, ${clubLabel}) — ${item.tierLabel} · ${item.bestIpRole} / ${item.bestOopRole} (${item.ipRoleFitPct}% fit) · ${item.budget.feeLabel}, ${wageLabel}${agentQuoteNote}${requestedAttrText} · Attrs: \`${attrSummary}\`${upgradeNote}${budgetCaveat}`,
        );
      }

      lines.push(
        '- **FM27 Realism Note:** Listed wages are each player’s *current club wage* from the save unless overlaid by your logged Agent Quote. Always check the in-game Agent and Scout Report for transfer interest, actual wage demands, and sell-on clauses.',
      );
    }

    if (resolvedRecruitmentCases.length > 0) {
      lines.push(
        `- **Active Recruitment Cases (${resolvedRecruitmentCases.length}):** ${resolvedRecruitmentCases
          .slice(0, 4)
          .map(
            (c) =>
              `${c.playerName} (${c.position}, ${c.stage}, Interest: ${c.interest}, Target: ${c.targetIpRole} / ${c.targetOopRole}${c.estimatedFee ? `, Est. ${c.estimatedFee}` : ''})`,
          )
          .join('; ')}`,
      );
    }

    const immediateClicks: string[] = [
      'Scouting -> Shortlist -> Ask Agent About Availability',
      'Scouting -> Shortlist -> Check Scout Report (Interest & Sell-On Clauses)',
    ];
    if (shortlistAudit.items.some((i) => i.target.isFreeAgent)) {
      immediateClicks.push('Player Profile -> Trial -> Offer 2-Week Trial (Free Agents)');
    } else if (shortlistAudit.actionableCount === 0) {
      immediateClicks.push(
        'Recruitment -> Recruitment Focuses -> Search Within League Standard & Budget',
      );
    }

    return respond(lines, {
      screenDetected: 'Local Briefing — Shortlist & Recruitment',
      immediateClicks,
      followUpQuestions: [FOLLOW_UP_CONTRACTS, FOLLOW_UP_FINANCES],
      sourceCitations: ['Transfers · Shortlist', 'Transfers · Positional Depth'],
      chronicleTitle: `${club} Local Briefing — Shortlist`,
      chronicleOutcomeMetric: `${shortlistAudit.actionableCount}/${shortlistAudit.items.length} Budget-Ready`,
    });
  }

  if (intent === 'staff_review') {
    const lines = startLines(`### ${club} — Backroom Staff & Coaching Review`);

    if (resolvedStaff.length === 0) {
      lines.push(
        '- **Backroom Staff:** No backroom staff records are loaded in this local save context yet. Import a full `.fm` save to audit coaching stars, workload, and expiring staff contracts.',
      );
      return respond(lines, {
        screenDetected: 'Local Briefing — Backroom Staff Review',
        immediateClicks: [
          'Staff -> Overview -> Review Coaching, Scouting & Medical Coverage',
          'Staff -> Job Centre -> Place Advert for Missing Backroom Roles',
        ],
        followUpQuestions: [FOLLOW_UP_BEST_XI, FOLLOW_UP_FINANCES],
        sourceCitations: ['Staff · Directory'],
        chronicleTitle: `${club} Local Briefing — Staff Review`,
        chronicleOutcomeMetric: 'No Staff Loaded',
      });
    }

    const staffPlan = buildStaffActionPlan(resolvedStaff, saveDate, club, currencySymbol);
    lines.push(
      `- **Headline Verdict (${resolvedStaff.length} staff):** ${staffPlan.headlineVerdict}`,
    );
    if (staffPlan.missingRoles.length > 0) {
      lines.push(
        `- **Missing Backroom Roles (${staffPlan.missingRoles.length}):** ${staffPlan.missingRoles
          .slice(0, 6)
          .map((r) => `${r.role} (${r.department})`)
          .join(', ')}`,
      );
    }
    if (staffPlan.overloadedCoaches.length > 0) {
      lines.push(
        `- **Overloaded Pitch Coaches (${staffPlan.overloadedCoaches.length}):** ${staffPlan.overloadedCoaches
          .slice(0, 4)
          .map(
            (c) =>
              `${c.name} (${c.role}, ${c.units} units: ${c.unitLabels.slice(0, 3).join(', ')})`,
          )
          .join('; ')}`,
      );
    }
    if (staffPlan.weakestUnits.length > 0) {
      lines.push(
        `- **Weakest Training Units (< 2.5★):** ${staffPlan.weakestUnits
          .map((u) => `${u.label} (${formatStars(u.stars)}, Lead: ${u.leadStaffName})`)
          .join(', ')}`,
      );
    }
    if (staffPlan.priorityRenewals.length > 0) {
      lines.push(
        `- **Priority Staff Renewals:** ${staffPlan.priorityRenewals
          .slice(0, 4)
          .map(
            (c) =>
              `${c.member.name} (${c.member.role}, ${formatStars(c.stars ?? 0)}${c.daysRemaining !== null ? `, ${c.daysRemaining}d left` : ''})`,
          )
          .join(', ')}`,
      );
    }
    if (staffPlan.letExpireOrUpgrade.length > 0) {
      lines.push(
        `- **Let Expire / Upgrade Candidates:** ${staffPlan.letExpireOrUpgrade
          .slice(0, 4)
          .map((c) => `${c.member.name} (${c.member.role}, ${formatStars(c.stars ?? 0)})`)
          .join(', ')}`,
      );
    }
    if (staffPlan.payrollWatch.length > 0) {
      lines.push(
        `- **Staff Payroll Watch:** ${staffPlan.payrollWatch
          .map(
            (p) =>
              `${p.member.name} (${p.member.role}, ${formatStars(p.stars)}, ${formatCompactWeeklyWage(p.wagePw, currencySymbol)})`,
          )
          .join(', ')}`,
      );
    }

    const immediateClicks: string[] = [];
    if (staffPlan.overloadedCoaches.length > 0) {
      immediateClicks.push(
        `Staff -> Coaching -> Rebalance Pitch Training Assignments (${staffPlan.overloadedCoaches[0].name})`,
      );
    }
    if (staffPlan.missingRoles.length > 0) {
      immediateClicks.push(
        `Staff -> Job Centre -> Place Advert for ${staffPlan.missingRoles[0].role}`,
      );
    }
    if (staffPlan.priorityRenewals.length > 0) {
      immediateClicks.push(
        `Staff -> Overview -> Offer New Contract to ${staffPlan.priorityRenewals[0].member.name}`,
      );
    }
    if (immediateClicks.length === 0) {
      immediateClicks.push('Staff -> Coaching -> Check Training Star Ratings & Coach Workloads');
    }

    return respond(lines, {
      screenDetected: 'Local Briefing — Backroom Staff Review',
      immediateClicks,
      followUpQuestions: [FOLLOW_UP_FINANCES, FOLLOW_UP_CONTRACTS],
      sourceCitations: ['Staff · Directory', 'Staff · Staff Detail'],
      chronicleTitle: `${club} Local Briefing — Staff Review`,
      chronicleOutcomeMetric: `${staffPlan.totalActionCount} Staff Actions`,
    });
  }

  if (intent === 'tactics_and_xi') {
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
    return respond(lines, {
      screenDetected: `Local Briefing — Tactics & XI (${shape})`,
      immediateClicks: [
        weakSlots.length > 0
          ? formatWeakSlotClick(weakSlots[0])
          : 'Tactics -> In Possession / Out of Possession -> Confirm Starting XI Role Pairings',
        `Tactics -> Team Selection -> Verify Match Sharpness & Availability ahead of ${input.nextFixture || 'the next fixture'}`,
      ],
      followUpQuestions: [
        'Who is injured or suspended for the next match?',
        'Who should take our corners and set pieces?',
      ],
      sourceCitations: ['Squad · Best XI', 'Squad · Tactical War Room'],
      chronicleTitle: `${club} Local Briefing — Tactics & XI`,
      chronicleOutcomeMetric: `XI Fit ${Math.round(bestXi.averageFitPct)}/100`,
    });
  }

  if (intent === 'contracts_and_transfers') {
    const [audit, sellCandidates] = getAuditBundle();
    const expiringSoon = getExpiringSoon();
    const lines = startLines(
      `### ${club} — Contract, Loan & Transfer Audit (${audit.leagueLevelCalibration.standingContextLabel})`,
      ...getContractLines(),
    );
    const immediateClicks: string[] = [];
    if (expiringSoon.length > 0) {
      immediateClicks.push(formatExpiringClick(expiringSoon));
    }
    if (sellCandidates.length > 0) {
      immediateClicks.push(formatSellClick(sellCandidates.length));
    }
    if (immediateClicks.length === 0) {
      immediateClicks.push(
        'Recruitment -> TransferRoom -> Review Contract Horizons & Outgoing Loan Options',
      );
    }
    return respond(lines, {
      screenDetected: 'Local Briefing — Contracts & Transfers',
      immediateClicks,
      followUpQuestions: [FOLLOW_UP_FINANCES, FOLLOW_UP_BEST_XI],
      sourceCitations: ['Transfers · Positional Depth', 'Squad · Roster'],
      chronicleTitle: `${club} Local Briefing — Contracts & Transfers`,
      chronicleOutcomeMetric: `${expiringSoon.length} Expiring`,
    });
  }

  if (intent === 'injuries_and_availability') {
    const [bestXi] = getXi();
    const [, injuredCount, nextMatchBanned] = getAvailability();
    const lines = startLines(
      `### ${club} — Availability & Next Match Prep`,
      ...getAvailabilityLines(),
    );
    lines.push(
      `- **Available XI Fit (${shape}):** ${Math.round(bestXi.averageFitPct)}/100 excluding injured and next-match suspended players.`,
    );
    return respond(lines, {
      screenDetected: 'Local Briefing — Injuries & Availability',
      immediateClicks: [
        'Tactics -> Team Selection -> Rotate Injured & Next-Match Suspended Players',
        'Medical Centre -> Risk Assessment -> Review Match Load & Schedule Recovery Sessions',
      ],
      followUpQuestions: [
        FOLLOW_UP_BEST_XI,
        'How do I manage double-gameweek fatigue and substitutions?',
      ],
      sourceCitations: ['Squad · Roster', 'Hub · Live Club Snapshot'],
      chronicleTitle: `${club} Local Briefing — Availability`,
      chronicleOutcomeMetric: `${injuredCount} Injured · ${nextMatchBanned.length} Banned`,
    });
  }

  if (intent === 'fixture_run_in_and_opponent') {
    const fixtureRunIn = getFixtureRunIn();
    const oppName =
      nextOpponentScout?.clubName ||
      fixtureRunIn.items[0]?.opponent ||
      nextOpponentStanding?.clubName ||
      input.nextFixture ||
      'Next Opponent';
    const lines = startLines(`### ${club} — Fixture Run-In & Opponent Scouting`, nextFixtureLine);

    if (nextOpponentStanding) {
      const gdSign = nextOpponentStanding.goalDiff >= 0 ? '+' : '';
      lines.push(
        `- **Opponent Standing:** ${nextOpponentStanding.clubName} (#${nextOpponentStanding.position}, ${nextOpponentStanding.points} pts from ${nextOpponentStanding.played} GP, ${gdSign}${nextOpponentStanding.goalDiff} GD)`,
      );
    }

    let managedXiProfile: ManagedXiOutfieldAttributeGroups | null = null;
    if (nextOpponentScout) {
      if (nextOpponentScout.last5Results.length > 0) {
        const w = nextOpponentScout.last5Results.filter((r) => r.result === 'W').length;
        const d = nextOpponentScout.last5Results.filter((r) => r.result === 'D').length;
        const l = nextOpponentScout.last5Results.filter((r) => r.result === 'L').length;
        const seq = nextOpponentScout.last5Results
          .slice(0, 5)
          .map((r) => `${r.result} ${r.score} vs ${r.opponent} (${r.venue})`)
          .join(' · ');
        lines.push(
          `- **${nextOpponentScout.clubName} Last ${nextOpponentScout.last5Results.length} Form (${w}W-${d}D-${l}L):** ${seq}`,
        );
      } else {
        lines.push(
          `- **${nextOpponentScout.clubName} Recent Form:** No recent match results decoded for this opponent.`,
        );
      }

      if (nextOpponentScout.absences.length > 0) {
        const absText = nextOpponentScout.absences
          .slice(0, 6)
          .map(
            (a) =>
              `${a.playerName} (${a.position}, ${a.kind}${a.detail ? `: ${a.detail}` : ''}${a.expectedReturn ? `, return ${a.expectedReturn}` : ''})`,
          )
          .join('; ');
        lines.push(`- **Opponent Absences (${nextOpponentScout.absences.length}):** ${absText}`);
      } else {
        lines.push('- **Opponent Absences:** None reported in decoded scout report.');
      }

      if (nextOpponentScout.outfieldAttributes) {
        const oppAttr = nextOpponentScout.outfieldAttributes;
        managedXiProfile = getManagedXiProfile();
        const attrKeys: ReadonlyArray<readonly [string, keyof ManagedXiOutfieldAttributeGroups]> = [
          ['Pace', 'pace'],
          ['Passing', 'passing'],
          ['Defending', 'defending'],
          ['Aerial', 'aerial'],
          ['Physical', 'physical'],
          ['Mental', 'mental'],
        ];
        const compParts = attrKeys.map(([label, key]) => {
          const oppVal = oppAttr[key];
          const xiVal = managedXiProfile?.[key] ?? null;
          const validOpp =
            typeof oppVal === 'number' && Number.isFinite(oppVal) && oppVal > 0 ? oppVal : null;
          const validXi =
            typeof xiVal === 'number' && Number.isFinite(xiVal) && xiVal > 0 ? xiVal : null;
          if (validXi !== null && validOpp !== null) {
            const delta = Math.round((validXi - validOpp) * 10) / 10;
            return `${label}: ${validXi.toFixed(1)} vs ${validOpp.toFixed(1)} (${delta >= 0 ? '+' : ''}${delta.toFixed(1)})`;
          }
          if (validOpp !== null) return `${label}: ${validOpp.toFixed(1)}`;
          if (validXi !== null) return `${label}: ${validXi.toFixed(1)} vs ${MISSING_VALUE}`;
          return `${label}: ${MISSING_VALUE}`;
        });
        lines.push(
          `- **Outfield Attribute Comparison (${club} XI vs ${nextOpponentScout.clubName}, 1–20 visible avg):** ${compParts.join(' | ')}`,
        );
      }

      if (nextOpponentScout.truncated) {
        lines.push(
          '- **Scout Scope Note:** Opponent scouting report was partially truncated in the decoded payload.',
        );
      }
    } else {
      lines.push(
        '- **Fast Sync Note:** Full opponent scouting (last-5 form, absences, and outfield attribute comparison) is omitted in Fast Sync. Run a Full Sync decode of your `.fm` save to unlock complete opponent scout reports.',
      );
    }

    if (fixtureRunIn.items.length > 0) {
      const avgPpgText =
        fixtureRunIn.averageOpponentPpg !== null
          ? ` · Avg Opponent PPG ${fixtureRunIn.averageOpponentPpg.toFixed(2)}`
          : '';
      lines.push(
        `- **Fixture Run-In (${fixtureRunIn.items.length} upcoming):** ${fixtureRunIn.top4Count} Top-4 opponent(s) · ${fixtureRunIn.congestedCount} congested turnaround(s) (<= 4 days)${avgPpgText}`,
      );
      for (const item of fixtureRunIn.items) {
        const rankText = item.opponentRank !== null ? ` #${item.opponentRank}` : '';
        const congestionTag = item.isCongested
          ? ` · **Congested (${item.restDaysFromPrev}d rest)**`
          : item.restDaysFromPrev !== null
            ? ` · ${item.restDaysFromPrev}d rest`
            : '';
        lines.push(
          `  - ${item.dateLabel} — ${item.opponent} (${item.venue}, ${item.competitionShort}) · ${item.difficultyTier}${rankText}${congestionTag}`,
        );
      }
      if (fixtureRunIn.hasCongestion) {
        lines.push(
          `- **Congestion Guidance:** ${FM27_GUIDANCE_REGISTRY.congestionLoadAndConcussion.shortDirective}`,
        );
      }
    } else {
      lines.push(
        '- **Upcoming Fixture Run-In:** No upcoming fixture schedule is decoded in this local save context yet.',
      );
    }

    const citations: AnalystCitationSection[] = ['Hub · Live Club Snapshot', 'Matches · Match Log'];
    if (nextOpponentScout?.outfieldAttributes && managedXiProfile) {
      citations.push('Squad · Best XI');
    }

    return respond(lines, {
      screenDetected: 'Local Briefing — Fixture Run-In & Opponent Scouting',
      immediateClicks: [
        `Data Hub -> Next Opponent -> Review ${oppName}'s Recent Form & Tactical Threats`,
        fixtureRunIn.hasCongestion
          ? 'Tactics -> Team Selection -> Plan Rotation Across Congested <= 4-Day Turnarounds'
          : 'Tactics -> Team Selection -> Confirm Starting XI & Opposition Instructions',
      ],
      followUpQuestions: [
        'Should we rotate for the next match?',
        'What should our weekly training focus be?',
      ],
      sourceCitations: citations,
      chronicleTitle: `${club} Local Briefing — Opponent & Run-In`,
      chronicleOutcomeMetric:
        fixtureRunIn.items.length > 0
          ? `${fixtureRunIn.items.length} Fixtures · ${fixtureRunIn.congestedCount} Congested`
          : oppName,
    });
  }

  if (intent === 'training_focus') {
    const fixtureRunIn = getFixtureRunIn();
    const lastTactic = getLastTactic();
    const [, , weakSlots] = getXi();
    const [, injuredCount] = getAvailability();
    const lowSharpnessPlayers = getEffectiveXiPlayers()
      .filter((p) => typeof p.sharpness === 'number' && p.sharpness < 70)
      .slice(0, 4);
    const lines = startLines(`### ${club} — Weekly Training Focus`, ...playbookSummaryLines);
    lines.push(getTrainingLine());
    if (fixtureRunIn.hasCongestion) {
      lines.push(
        `- **Congested Schedule Priority (${fixtureRunIn.congestedCount} <= 4-day turnaround(s)):** ${FM27_GUIDANCE_REGISTRY.doubleGameweekRotation.shortDirective}`,
      );
    } else {
      lines.push(
        `- **Recovery Buffer:** ${FM27_GUIDANCE_REGISTRY.postMatchRecoveryBuffer.shortDirective}`,
      );
    }
    if (lastTactic) {
      lines.push(
        `- **Active Save Tactic (${lastTactic.tacticName}${activeTacticSlotSuffix}):** Effectiveness ${lastTactic.tacticalEffectivenessScore}/100 (IP ${lastTactic.inPossessionFormation} / OOP ${lastTactic.outOfPossessionFormation})`,
      );
    }
    if (weakSlots.length > 0) {
      lines.push(
        `- **Role Familiarity Targets:** ${weakSlots
          .map((s) => `${s.label} (${s.ipRole} IP / ${s.oopRole} OOP)`)
          .join(', ')}`,
      );
    }
    if (lowSharpnessPlayers.length > 0) {
      lines.push(
        `- **Match Sharpness Watch (< 70%):** ${lowSharpnessPlayers
          .map((p) => `${p.name} (${p.sharpness}%)`)
          .join(', ')}`,
      );
    }
    lines.push(
      `- **Medical & Load Context:** ${injuredCount} injured player(s) · Next Fixture: ${input.nextFixture || '--'}`,
    );

    return respond(lines, {
      screenDetected: 'Local Briefing — Weekly Training Focus',
      immediateClicks: [
        'Training -> Calendar -> Schedule Build Up, Chance Creation, and Pressing Intensity Sessions',
        fixtureRunIn.hasCongestion
          ? 'Training -> Calendar -> Add Post-Match Recovery + Rest After Congested Fixtures'
          : 'Training -> Rest -> Verify Intensity Caps for Fatigued Starters',
      ],
      followUpQuestions: [
        'How tough is our upcoming fixture run-in?',
        'Who is injured or suspended for the next match?',
      ],
      sourceCitations: ['Squad · Best XI', 'Hub · Live Club Snapshot', 'Knowledge Base'],
      chronicleTitle: `${club} Local Briefing — Weekly Training`,
      chronicleOutcomeMetric: fixtureRunIn.hasCongestion
        ? 'Recovery Priority'
        : 'Tactical Effectiveness',
    });
  }

  if (intent === 'morale_and_promises') {
    const lines = startLines(`### ${club} — Squad Morale & Playing-Time Promises`);

    const moraleEntries = input.players
      .map((p) => ({
        player: p,
        label: formatPlayerMoraleLabel(p.rawMorale, p.morale),
        raw: typeof p.rawMorale === 'number' && Number.isFinite(p.rawMorale) ? p.rawMorale : null,
      }))
      .filter((entry): entry is { player: PlayerRecord; label: string; raw: number | null } =>
        Boolean(entry.label),
      );

    if (moraleEntries.length > 0) {
      const lowMorale = moraleEntries
        .filter((e) => (e.raw !== null ? e.raw <= 9 : /poor|abysmal|fair\b/i.test(e.label)))
        .sort((a, b) => (a.raw ?? 99) - (b.raw ?? 99));
      const highMoraleCount = moraleEntries.filter((e) =>
        e.raw !== null
          ? e.raw >= 14
          : /superb|excellent|exceptional|perfect|very good|really good|extremely good/i.test(
              e.label,
            ),
      ).length;
      lines.push(
        `- **Decoded Squad Morale (${moraleEntries.length} players):** ${highMoraleCount} High/Superb · ${lowMorale.length} Low/Watchlist`,
      );
      if (lowMorale.length > 0) {
        lines.push(
          `- **Low Morale Watch:** ${lowMorale
            .slice(0, 6)
            .map((e) => `${e.player.name} (${e.player.position}, ${e.label})`)
            .join(', ')}`,
        );
      }
    } else {
      lines.push(
        '- **Decoded Squad Morale:** Morale values are not exposed in this local save context.',
      );
    }

    const promiseAudits = getGovernance()?.playerPromiseAudits ?? [];
    const atRiskPromises = promiseAudits.filter(
      (a) => a.status === 'breached' || a.status === 'at_risk',
    );
    const onTrackPromises = promiseAudits.filter((a) => a.status === 'on_track');

    if (promiseAudits.length > 0) {
      lines.push(
        `- **Playing-Time Promise Audit:** ${atRiskPromises.length} At Risk/Breached · ${onTrackPromises.length} On Track`,
      );
      if (atRiskPromises.length > 0) {
        lines.push(
          `- **Priority Promise Risks:** ${atRiskPromises
            .slice(0, 6)
            .map(
              (a) =>
                `${a.playerName} (${a.promisedPlayingTime}, ${a.actualMinutesSharePct}% mins across ${a.minutesPlayed}m — ${a.status.replace('_', ' ')})`,
            )
            .join('; ')}`,
        );
      }
    } else {
      lines.push(
        '- **Playing-Time Promises:** No active playing-time promise risks are decoded in this save context.',
      );
    }

    const captains = input.players.filter((p) => p.isCaptain || p.isViceCaptain);
    if (captains.length > 0) {
      lines.push(
        `- **Dressing-Room Leadership:** ${captains
          .map((p) => `${p.name} (${p.isCaptain ? 'Captain' : 'Vice-Captain'})`)
          .join(', ')}`,
      );
    }

    return respond(lines, {
      screenDetected: 'Local Briefing — Squad Morale & Promises',
      immediateClicks: [
        atRiskPromises.length > 0
          ? `Dynamics -> Promises -> Review Playing-Time Expectations (${atRiskPromises[0].playerName})`
          : 'Dynamics -> Team Cohesion -> Check Dressing Room Atmosphere & Support',
        'Squad -> Player Interaction -> Praise Training / Recent Form for Key Leaders',
      ],
      followUpQuestions: [FOLLOW_UP_CONTRACTS, 'Should we rotate for the next match?'],
      sourceCitations: ['Squad · Roster', 'Hub · Live Club Snapshot'],
      chronicleTitle: `${club} Local Briefing — Morale & Promises`,
      chronicleOutcomeMetric:
        atRiskPromises.length > 0 ? `${atRiskPromises.length} Promise Risks` : 'Morale Audited',
    });
  }

  if (intent === 'set_pieces') {
    const setPiecePlan = getSetPiecePlan();
    const kbSetPieces = searchGroundedKnowledgeEntries('set pieces corners', 1, activeBuild)[0];
    const lines = startLines(
      `### ${club} — Set-Piece Specialists & Routines`,
      ...getSetPieceLines(),
    );
    if (kbSetPieces) {
      const tierLabel = VERIFICATION_TIER_META[kbSetPieces.verificationTier].label;
      for (const fact of extractSafePlaybookFacts(kbSetPieces).slice(0, 2)) {
        lines.push(`- **${tierLabel} (v${kbSetPieces.lastVerifiedBuild}):** ${fact}`);
      }
    }
    return respond(lines, {
      screenDetected: 'Local Briefing — Set Pieces',
      immediateClicks: [
        'Set Pieces -> Corners -> Attacking -> Assign Left & Right Inswinging Takers',
        'Set Pieces -> Corners -> Attacking -> Place Top Jumping Reach Targets at Near Post & 6-Yard Box',
        'Set Pieces -> Corners -> Attacking -> Assign Recovery Defenders to Stay Back (Rest Defence)',
      ],
      followUpQuestions: [FOLLOW_UP_BEST_XI, 'Who is injured or suspended for the next match?'],
      sourceCitations: [
        'Tactics & Corners · Set Pieces',
        ...(kbSetPieces ? (['Knowledge Base'] as AnalystCitationSection[]) : []),
      ],
      chronicleTitle: `${club} Local Briefing — Set Pieces`,
      chronicleOutcomeMetric: `${setPiecePlan.aerialThreats.length} Aerial Threats`,
    });
  }

  if (intent === 'form_and_finances') {
    const lines = startLines(
      `### ${club} — Form, Standing & Finances Snapshot`,
      nextFixtureLine,
      ...getSnapshotLines(),
    );
    return respond(lines, {
      screenDetected: 'Local Briefing — Form & Finances',
      immediateClicks: [
        'Finances -> Summary -> Review Wage Budget, Balance & Monthly Cashflow',
        'Data Hub -> Team Performance -> Inspect Recent Competitive xG & Shot Quality',
      ],
      followUpQuestions: [FOLLOW_UP_CONTRACTS, FOLLOW_UP_BEST_XI],
      sourceCitations: ['Hub · Live Club Snapshot', 'Hub · Finances', 'Matches · Match Log'],
      chronicleTitle: `${club} Local Briefing — Form & Finances`,
      chronicleOutcomeMetric: input.leagueStandingSub || 'Updated',
    });
  }

  if (intent === 'playbook_guide') {
    const [bestXi, , weakSlots] = getXi();
    const lastTactic = getLastTactic();
    const entries = searchGroundedKnowledgeEntries(
      effectiveQuery || 'dual phase tactics',
      3,
      activeBuild,
    );
    const primary =
      entries[0] ?? searchGroundedKnowledgeEntries('dual phase tactics', 1, activeBuild)[0];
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
      {
        screenDetected: `Local Briefing — Playbook (${primary ? primary.category : 'FM27 Playbook'})`,
        immediateClicks: [
          `Tactics -> In Possession / Out of Possession -> Apply Role Pairings to ${club}'s ${shape}`,
          weakSlots.length > 0
            ? formatWeakSlotClick(weakSlots[0])
            : 'Training -> Calendar -> Focus Tactical Effectiveness Across Both Phases',
        ],
        followUpQuestions: [FOLLOW_UP_BEST_XI, FOLLOW_UP_CONTRACTS],
        sourceCitations: ['Knowledge Base', 'Squad · Best XI'],
        chronicleTitle: `${club} Local Playbook Briefing`,
        chronicleOutcomeMetric: 'Local Playbook',
      },
      true,
    );
  }

  // Full 5-section briefing (default when no specific intent is asked)
  const [audit, sellCandidates] = getAuditBundle();
  const [bestXi, , weakSlots] = getXi();
  const setPiecePlan = getSetPiecePlan();
  const expiringSoon = getExpiringSoon();
  const lines = startLines(`### ${club} — Local Director of Football & Tactical Briefing`);

  // 1. Club & Form Snapshot
  lines.push('#### 1. Club & Season Snapshot', ...getSnapshotLines(), '');

  // 2. FM27 Dual-Phase IP/OOP Best XI & Weak Spots
  lines.push(`#### 2. FM27 Dual-Phase IP/OOP Best XI (${shape})`, ...getTacticsLines(), '');

  // 3. Contract, Loan & League-Calibrated Transfer Audit
  lines.push(
    `#### 3. Contract, Loan & Transfer Audit (${audit.leagueLevelCalibration.standingContextLabel})`,
    ...getContractLines(),
    '',
  );

  // 4. Availability, Set Pieces & Next Match Prep
  lines.push(
    '#### 4. Availability & Next Match Prep',
    ...getAvailabilityLines(),
    ...(setPiecePlan.aerialThreats.length > 0 ? getSetPieceLines() : []),
    '',
  );

  // 5. FM27 Tactical Effectiveness Training Focus
  lines.push('#### 5. FM27 Tactical Effectiveness Weekly Focus', getTrainingLine());

  const immediateClicks: string[] = [];
  if (expiringSoon.length > 0) {
    immediateClicks.push(formatExpiringClick(expiringSoon));
  }
  if (weakSlots.length > 0) {
    immediateClicks.push(formatWeakSlotClick(weakSlots[0]));
  }
  if (sellCandidates.length > 0) {
    immediateClicks.push(formatSellClick(sellCandidates.length));
  }
  if (immediateClicks.length === 0) {
    immediateClicks.push(
      'Tactics -> Team Selection -> Verify Your IP/OOP Starting XI for the Next Match',
    );
  }

  return respond(lines, {
    screenDetected: 'Offline DoF & Tactical Briefing',
    immediateClicks,
    followUpQuestions: [FOLLOW_UP_CONTRACTS, FOLLOW_UP_BEST_XI],
    sourceCitations: [
      'Hub · Live Club Snapshot',
      'Squad · Roster',
      'Squad · Best XI',
      'Tactics & Corners · Set Pieces',
    ],
    chronicleTitle: `${club} Local Briefing`,
    chronicleOutcomeMetric: `XI Fit ${Math.round(bestXi.averageFitPct)}/100`,
  });
}
