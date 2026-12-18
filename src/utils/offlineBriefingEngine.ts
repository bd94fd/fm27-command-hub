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
} from './clubGovernanceAndTactics';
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
  sourceCitations: string[];
  chronicleTitle: string;
  chronicleOutcomeMetric: string;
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

function formatKnowledgeCitation(entry: Fm27KnowledgeEntry): string {
  const tierLabel = VERIFICATION_TIER_META[entry.verificationTier].label;
  return `${tierLabel} · ${entry.category} (verified ${entry.lastVerifiedBuild})`;
}

const PLAYER_SURNAME_STOPWORDS = new Set([
  'player',
  'keeper',
  'goalkeeper',
  'striker',
  'forward',
  'winger',
  'midfielder',
  'defender',
  'coach',
  'scout',
  'manager',
  'youth',
  'senior',
  'backup',
  'starter',
  'aerial',
  'banned',
  'free',
  'club',
  'team',
  'test',
  'match',
  'save',
  'left',
  'right',
  'best',
  'good',
  'high',
  'form',
  'rate',
  'play',
  'game',
  'goal',
  'pass',
  'wing',
  'back',
  'line',
  'plan',
  'list',
  'loan',
  'sell',
  'keep',
  'renew',
  'shortlist',
  'staff',
  'corner',
  'corners',
]);

function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchNamedSquadPlayers(
  userQuery: string | undefined,
  players: readonly PlayerRecord[] | undefined,
): PlayerRecord[] {
  const rawQuery = (userQuery || '').trim();
  if (!rawQuery || !players || players.length === 0) return [];
  const normQuery = normalizeSearchText(rawQuery);

  const surnameCounts = new Map<string, number>();
  for (const player of players) {
    const tokens = normalizeSearchText(player.name)
      .split(/\s+/)
      .filter((t) => t.length > 0);
    const surname = tokens[tokens.length - 1];
    if (surname) {
      surnameCounts.set(surname, (surnameCounts.get(surname) ?? 0) + 1);
    }
  }

  const matched: PlayerRecord[] = [];
  const seenIds = new Set<string>();

  for (const player of players) {
    const normName = normalizeSearchText(player.name).trim();
    if (!normName || seenIds.has(player.id)) continue;

    const fullNamePattern = new RegExp(`(?<![a-z0-9])${escapeRegExp(normName)}(?![a-z0-9])`, 'i');
    if (fullNamePattern.test(normQuery)) {
      seenIds.add(player.id);
      matched.push(player);
      continue;
    }

    const tokens = normName.split(/\s+/).filter((t) => t.length > 0);
    const surname = tokens.length >= 2 ? tokens[tokens.length - 1] : '';
    if (
      surname.length >= 4 &&
      !PLAYER_SURNAME_STOPWORDS.has(surname) &&
      surnameCounts.get(surname) === 1
    ) {
      const surnamePattern = new RegExp(`(?<![a-z0-9])${escapeRegExp(surname)}(?![a-z0-9])`, 'i');
      if (surnamePattern.test(normQuery)) {
        seenIds.add(player.id);
        matched.push(player);
      }
    }
  }

  return matched.slice(0, 3);
}

function detectRequestedPositionBucket(userQuery?: string): PositionBucketCode | null {
  const q = (userQuery || '').toLowerCase();
  if (!q) return null;
  if (/\b(goalkeeper|gk|keeper)\b/.test(q)) return 'GK';
  if (/\b(right[- ]?back|rb|dr|rwb|right\s+wing[- ]?back)\b/.test(q)) return 'RB';
  if (/\b(left[- ]?back|lb|dl|lwb|left\s+wing[- ]?back)\b/.test(q)) return 'LB';
  if (/\b(centre[- ]?back|center[- ]?back|cb|dc|central\s+defend(?:er|ers))\b/.test(q)) return 'CB';
  if (/\b(defensive\s+midfield(?:er|ers)?|\bdm\b|\bdmc\b|holding\s+mid)\b/.test(q)) return 'DM';
  if (/\b(central\s+midfield(?:er|ers)?|\bcm\b|\bmc\b|box[- ]?to[- ]?box)\b/.test(q)) return 'CM';
  if (/\b(attacking\s+midfield(?:er|ers)?|\bamc\b|\bcam\b|number\s*10)\b/.test(q)) return 'AM';
  if (
    /\b(winger|wingers|wide\s+forward|inside\s+forward|\baml\b|\bamr\b|\blw\b|\brw\b)\b/.test(q)
  ) {
    return 'W';
  }
  if (
    /\b(striker|strikers|centre[- ]?forward|center[- ]?forward|\bst\b|\bstc\b|number\s*9)\b/.test(q)
  ) {
    return 'ST';
  }
  return null;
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

function readActivePlaybookSafely(): PersonalPlaybook | null {
  try {
    return getActivePlaybook();
  } catch {
    return null;
  }
}

function readShortlistAgentQuotesSafely(): ShortlistAgentQuoteMap {
  try {
    return readShortlistAgentQuotes();
  } catch {
    return {};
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
  if (attachedImageCount === 1) {
    return '> **Offline Screenshot Notice:** Your attached screenshot cannot be inspected offline — this local briefing uses your saved club data only.';
  }
  return `> **Offline Screenshot Notice:** Your ${attachedImageCount} attached screenshots cannot be inspected offline — this local briefing uses your saved club data only.`;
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
  const heading =
    club !== 'Your Club'
      ? `### ${club} — Screenshot Inspection Unavailable Offline`
      : '### Screenshot Inspection Unavailable Offline';
  const lines: string[] = [heading];
  if (safeReason) {
    lines.push(`> *Local Tactical Briefing — ${safeReason}.*`);
  }
  lines.push('');
  lines.push(
    `Your ${imageLabel} cannot be inspected while Live AI Analyst is offline. No screenshot details have been guessed or fabricated.`,
  );
  lines.push('');
  if (hasLoadedSave) {
    lines.push(
      `Reconnect to Live AI Analyst to analyse screenshots, or ask a text question about ${club}'s squad, finances, expiring contracts, rotation, set pieces, or next fixture using your loaded save.`,
    );
  } else {
    lines.push(
      'Reconnect to Live AI Analyst to analyse screenshots, or import your `.fm` save and ask a text question for local club analysis.',
    );
  }

  return {
    screenDetected: 'Offline Briefing — Screenshot Unavailable Offline',
    inGameDate: saveDate,
    analysisMarkdown: lines.join('\n'),
    immediateClicks: hasLoadedSave
      ? [
          'Ask a text question about your squad, contracts, finances, or Best XI while offline',
          'Reconnect and resend the screenshot when Live AI Analyst is back online',
        ]
      : [
          'Reconnect and resend the screenshot when Live AI Analyst is back online',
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
    sourceCitations: ['Hub · Local Offline Analyst'],
    chronicleTitle: 'Local Briefing — Screenshot Unavailable Offline',
    chronicleOutcomeMetric: 'Screenshot Skipped Offline',
  };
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
  const q = (userQuery || '').trim().toLowerCase();
  if (!q) return 'full_briefing';
  if (isExplicitFullBriefingQuery(q)) {
    return 'full_briefing';
  }

  // Backroom staff review (must evaluate before set_pieces so "set-piece coach" routes here)
  if (
    /\b(staff|backroom|coach(?:es|ing)?|physio(?:s|therapy)?|scouts?|scouting\s+team|assistant\s+manager|head\s+of\s+youth|director\s+of\s+football|sports?\s+scien(?:tist|ce)|goalkeeping\s+coach|fitness\s+coach|set[- ]?piece\s+coach|loan\s+manager|staff\s+workload)\b/i.test(
      q,
    )
  ) {
    return 'staff_review';
  }

  // Set pieces
  if (
    /\b(set[- ]?pieces?|corners?|free[- ]?kicks?|penalt(?:y|ies)|throw[- ]?ins?|aerial\s+threat|near\s+post|inswing|takers?)\b/i.test(
      q,
    )
  ) {
    return 'set_pieces';
  }

  // Shortlist & recruitment (reuses live Analyst shortlist detector)
  if (detectShortlistQueryContext(q).isShortlistFocused) {
    return 'shortlist_and_recruitment';
  }

  // Named squad player evaluation
  if (matchNamedSquadPlayers(userQuery, players).length > 0) {
    return 'player_evaluation';
  }

  // Lineup / Best XI requests take priority even when mentioning "without injured or suspended players"
  if (
    /\b(best\s*xi|starting\s*xi|strongest\s+(?:ip\/oop\s+)?(?:xi|lineup|line-up)|who\s+should\s+start|lineup|line-up)\b/i.test(
      q,
    )
  ) {
    return 'tactics_and_xi';
  }

  // Injuries, availability & rotation (evaluates before next-fixture matching so rotation queries route here)
  if (
    /\b(injur(?:y|ies|ed)|suspend(?:ed|s)?|suspensions?|ban(?:s|ned)?|availab(?:le|ility)|fitness|medical|fatigue|concussion|recovery|double[- ]?gw|rotat(?:e|ing|ion))\b/i.test(
      q,
    )
  ) {
    return 'injuries_and_availability';
  }

  // Contracts & transfers
  if (
    /\b(contracts?|expir(?:ing|es|y)|renew(?:al|s)?|release|sell|surplus|transfer(?:s|\s+list)?|loan(?:s|\s+out)?|promote\s+youth)\b/i.test(
      q,
    )
  ) {
    return 'contracts_and_transfers';
  }

  // Form, next fixture & finances
  if (
    /\b(financ(?:e|es|ial)|balance|wage(?:s|\s+spend|\s+budget)?|budget|runway|burn\s+rate|\bscr\b|form|results?|standing|league\s+table|points|\bxg\b|record|promise(?:s)?|board|next\s+(?:match|fixture|opponent|game)|who\s+(?:do\s+we|are\s+we)\s+play(?:ing)?|upcoming\s+(?:fixtures?|matches?))\b/i.test(
      q,
    )
  ) {
    return 'form_and_finances';
  }

  // Explicit Playbook / FM27 rules / tactical guides (evaluated after specific save-domain intents)
  if (
    /\b(playbook|bobby\s+dean|62m|75m|sub(?:stitution)?\s*(?:script|window)|patch\s*27|tactical\s+effectiveness|mentoring|counter(?:ing)?\s+(?:a\s+)?\d-\d-\d|explain\s+how\b|fm27\s+(?:rule|guide|mechanic|meta|attribute))\b/i.test(
      q,
    )
  ) {
    return 'playbook_guide';
  }

  // Broader tactics & role questions
  if (
    /\b(tactics?|tactical|\bxi\b|formation|4-3-3|4-2-3-1|3-5-2|4-4-2|ip\/oop|dual[- ]?phase|roles?|weak\s*spots?|pitch|flank|midfield|defence|defense|striker|goalkeeper|wing(?:er|back))\b/i.test(
      q,
    )
  ) {
    return 'tactics_and_xi';
  }

  // Tightened KB fallback: only route to playbook_guide when no save is loaded and the query asks for FM27 guide/mechanics explanation
  const hasLoadedSave = Boolean(players && players.length > 0);
  if (
    !hasLoadedSave &&
    /\b(how\s+(?:does|do)\b|explain\b|what\s+(?:is|are)\b|guide\b|rule(?:s)?\b|mechanic(?:s)?\b|fm27\b)/i.test(
      q,
    ) &&
    searchGroundedKnowledgeEntries(q, 1, activeBuild).length > 0
  ) {
    return 'playbook_guide';
  }

  return 'full_briefing';
}

function inferIntentFromAssistantScreen(screenDetected?: string): OfflineBriefingIntent | null {
  const s = (screenDetected || '').toLowerCase();
  if (!s) return null;
  if (s.includes('contracts & transfers')) return 'contracts_and_transfers';
  if (s.includes('injuries & availability')) return 'injuries_and_availability';
  if (s.includes('form & finances')) return 'form_and_finances';
  if (s.includes('shortlist & recruitment')) return 'shortlist_and_recruitment';
  if (s.includes('backroom staff')) return 'staff_review';
  if (s.includes('set pieces')) return 'set_pieces';
  if (s.includes('tactics & xi')) return 'tactics_and_xi';
  if (s.includes('player evaluation')) return 'player_evaluation';
  return null;
}

function resolveEffectiveOfflineIntent(
  userQuery: string | undefined,
  priorTurnsForHistory: readonly ChatTurnPayload[] | undefined,
  activeBuild: string | null,
  players: readonly PlayerRecord[] | undefined,
): { intent: OfflineBriefingIntent; effectiveQuery: string } {
  const raw = (userQuery || '').trim();
  const directIntent = classifyOfflineBriefingIntent(raw, activeBuild, players);
  if (
    directIntent !== 'full_briefing' ||
    !raw ||
    isExplicitFullBriefingQuery(raw) ||
    isScreenshotFocusedQuery(raw) ||
    !priorTurnsForHistory ||
    priorTurnsForHistory.length === 0
  ) {
    return { intent: directIntent, effectiveQuery: raw };
  }

  const wordCount = raw.split(/\s+/).filter(Boolean).length;
  const isShortFollowUp = raw.length <= 60 && wordCount <= 8;
  if (!isShortFollowUp) {
    return { intent: directIntent, effectiveQuery: raw };
  }

  for (let i = priorTurnsForHistory.length - 1; i >= 0; i -= 1) {
    const turn = priorTurnsForHistory[i];
    if (turn.role === 'user' && turn.userText?.trim()) {
      const priorIntent = classifyOfflineBriefingIntent(turn.userText, activeBuild, players);
      if (priorIntent !== 'full_briefing') {
        return { intent: priorIntent, effectiveQuery: turn.userText.trim() };
      }
      continue;
    }
    if (turn.role === 'assistant') {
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
        const fromHeading = classifyOfflineBriefingIntent(heading, activeBuild, players);
        if (fromHeading !== 'full_briefing') {
          return { intent: fromHeading, effectiveQuery: heading.trim() };
        }
      }
    }
  }

  return { intent: directIntent, effectiveQuery: raw };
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

  for (const entry of entries) {
    const facts = extractSafePlaybookFacts(entry);
    if (entries.length > 1 && entry.id !== primary.id) {
      lines.push(`#### ${entry.title}`);
    }
    for (const fact of facts) {
      lines.push(`- ${fact}`);
    }
    lines.push('');
  }

  lines.push(
    "Import your `.fm` save file anytime to apply this guidance to your club's real squad and numbers.",
  );

  const citations = Array.from(new Set(entries.map(formatKnowledgeCitation)));

  return {
    screenDetected: `Local Briefing — ${primary.category}`,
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
    sourceCitations: citations,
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
  const activePlaybook = readActivePlaybookSafely();
  const playbookSummaryLines = formatPlaybookSummaryLines(activePlaybook);
  const attachedImageCount =
    typeof input.attachedImageCount === 'number' && input.attachedImageCount > 0
      ? Math.floor(input.attachedImageCount)
      : 0;
  const rawQuery = (input.userQuery || '').trim();
  const hasLoadedSave = Boolean(input.players && input.players.length > 0);
  const { intent, effectiveQuery } = resolveEffectiveOfflineIntent(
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
    return buildScreenshotUnavailableOfflineBriefing(
      club,
      saveDate,
      attachedImageCount,
      input.fallbackReason,
      hasLoadedSave,
    );
  }

  // Zero fake/mock data guarantee: answer Playbook questions when asked, or return clean awaiting-save response.
  if (!hasLoadedSave) {
    const playbookReply = input.userQuery
      ? buildPlaybookOnlyBriefing(
          input.userQuery,
          saveDate,
          input.fallbackReason,
          activeBuild,
          activePlaybook,
        )
      : null;
    if (playbookReply) {
      return playbookReply;
    }

    return {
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
    };
  }

  const hydrated = input.hydratedFmSave ?? null;
  const decoded = hydrated?.decodedPayload ?? null;
  const nextCompetitionName = decoded?.upcomingFixtures?.[0]?.competition ?? null;
  const activeSuspensions =
    hydrated?.activeSuspensions && hydrated.activeSuspensions.length > 0
      ? hydrated.activeSuspensions
      : input.players.flatMap((p) => p.activeSuspensions || []);

  // Match War Room & live Analyst: First-Team pool with injured & next-match-banned excluded
  const firstTeamPool = input.players.filter((p) => p.teamSlot === undefined || p.teamSlot === 0);
  const solverPool = firstTeamPool.length >= 11 ? firstTeamPool : input.players;

  const shape: FormationPresetKey = input.activeShape ?? '4-3-3 DM Wide';
  const bestXi = solveBestXi(solverPool, {
    shape,
    customSlots: input.customSlots,
    excludeInjured: true,
    excludeSuspended: true,
    activeSuspensions,
    nextCompetitionName,
  });

  // Match War Room & live Analyst: apply manual Pitch Builder playerId swaps on top of solved XI
  const effectiveStartingXi = bestXi.startingXI.map((slot) => {
    const override = input.customSlots?.find((c) => c.slotId === slot.slotId);
    if (!override?.playerId) return slot;
    const manualPlayer = input.players.find((p) => p.id === override.playerId);
    if (!manualPlayer) return slot;
    return {
      ...slot,
      player: manualPlayer,
      ipRole: override.ipRole || slot.ipRole,
      oopRole: override.oopRole || slot.oopRole,
    };
  });
  const setPiecePlan = buildDynamicSetPieceRoutines(input.players);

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

  const allMatches = input.matches || [];
  const { currentSeason } = extractMatchSeasons(allMatches, saveDate);
  const activeSeasonScope =
    currentSeason !== 'ALL' ? currentSeason : deriveFootballSeasonLabel(saveDate);
  const scopeBreakdown = summarizeMatchesByScope(
    allMatches,
    activeSeasonScope !== 'Unknown Season' ? activeSeasonScope : undefined,
  );
  const compSummary = computeCompetitiveSummary(allMatches, saveDate);

  const liveDict = loadFm27BinaryDictionary(input.storage);
  const roleOverrides = loadTacticRoleOverrides(input.storage);
  const savedTactics = decoded?.tactics;
  const activeTacticIndex = resolveActiveSavedTacticIndex(
    savedTactics,
    input.selectedSavedTacticIndex ?? 0,
  );
  const isNonZeroMultiTacticSlot = (savedTactics?.length ?? 0) > 1 && activeTacticIndex > 0;
  const lastTactic =
    input.liveLastMatchTactic ??
    (decoded
      ? (buildLastMatchTacticBlueprint(
          decoded,
          input.players,
          activeTacticIndex,
          roleOverrides,
          liveDict,
          input.storage,
        ) ?? (isNonZeroMultiTacticSlot ? null : (hydrated?.lastMatchTactic ?? null)))
      : (hydrated?.lastMatchTactic ?? null));
  const savedTacticCount = savedTactics?.length ?? 0;
  const activeTacticSlotSuffix =
    savedTacticCount > 0 ? ` · Slot ${activeTacticIndex + 1}/${savedTacticCount}` : '';
  const governance =
    input.liveGovernance ??
    (decoded
      ? buildClubGovernanceState(decoded, input.players, liveDict, input.storage)
      : (hydrated?.governance ?? null));
  const resolvedStaff =
    input.staff && input.staff.length > 0 ? input.staff : (hydrated?.updatedStaff ?? []);
  const resolvedShortlistTargets =
    input.trackedTargets && input.trackedTargets.length > 0
      ? input.trackedTargets
      : (hydrated?.recruitmentTargets ?? []);
  const resolvedRecruitmentCases = input.recruitmentCases ?? [];

  const injuredLabels: string[] =
    decoded?.activeInjuries && decoded.activeInjuries.length > 0
      ? decoded.activeInjuries.slice(0, 5).map((i) => `${i.playerName || 'Player'} (${i.typeName})`)
      : input.players
          .filter((p) => p.status === 'Injured')
          .slice(0, 5)
          .map((p) => `${p.name} (${p.position})`);
  const injuredCount =
    decoded?.activeInjuries && decoded.activeInjuries.length > 0
      ? decoded.activeInjuries.length
      : input.players.filter((p) => p.status === 'Injured').length;
  const nextMatchBanned = input.players.filter((p) => {
    const pBans = activeSuspensions.filter(
      (b) =>
        (typeof p.uid === 'number' && b.playerUid === p.uid) ||
        (b.playerName && b.playerName.toLowerCase() === p.name.toLowerCase()),
    );
    return pBans.some((b) => isSuspensionActiveForCompetition(b, nextCompetitionName));
  });
  const otherCompBanned = input.players.filter((p) => {
    const pBans = activeSuspensions.filter(
      (b) =>
        (typeof p.uid === 'number' && b.playerUid === p.uid) ||
        (b.playerName && b.playerName.toLowerCase() === p.name.toLowerCase()),
    );
    return (
      pBans.length > 0 &&
      !pBans.some((b) => isSuspensionActiveForCompetition(b, nextCompetitionName))
    );
  });
  const expiringSoon = input.players
    .filter(
      (p) =>
        typeof p.contractExpiryMonths === 'number' &&
        p.contractExpiryMonths >= 0 &&
        p.contractExpiryMonths <= 6,
    )
    .sort((a, b) => (a.contractExpiryMonths ?? 99) - (b.contractExpiryMonths ?? 99));

  const weakSlots = effectiveStartingXi
    .filter((s) => !s.player || s.combinedFitPct < 60)
    .slice(0, 4);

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

  const safeFallbackReason = sanitizeFallbackReason(input.fallbackReason);
  const briefingSubtitle = safeFallbackReason
    ? `> *Local Tactical Briefing — ${safeFallbackReason}.*`
    : null;
  const screenshotWarningLine = formatOfflineScreenshotWarningLine(attachedImageCount);
  const pushBriefingMetaLines = (targetLines: string[]) => {
    if (briefingSubtitle) targetLines.push(briefingSubtitle);
    if (screenshotWarningLine) targetLines.push(screenshotWarningLine);
  };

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
    snapshotLines.push(
      `- **Active Save Tactic (${lastTactic.tacticName}${activeTacticSlotSuffix}):** IP ${lastTactic.inPossessionFormation} / OOP ${lastTactic.outOfPossessionFormation} · ${lastTactic.mentality} (${lastTactic.styleName}) · Effectiveness ${lastTactic.tacticalEffectivenessScore}/100`,
    );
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
    const presetMentality = activeCustomPreset.mentality || 'Balanced';
    const presetTi = activeCustomPreset.teamInstructions;
    const ipTi = presetTi?.inPossession?.filter(Boolean) ?? [];
    const trTi = presetTi?.inTransition?.filter(Boolean) ?? [];
    const oopTi = presetTi?.outOfPossession?.filter(Boolean) ?? [];
    const hasCustomInstructions =
      ipTi.length > 0 ||
      trTi.length > 0 ||
      oopTi.length > 0 ||
      Boolean(activeCustomPreset.mentality);
    if (hasCustomInstructions || input.applyToAnalystOnly) {
      const sandboxTag = input.applyToAnalystOnly ? ' · Sandbox Draft' : '';
      const phaseParts: string[] = [];
      if (ipTi.length > 0) phaseParts.push(`IP: ${ipTi.join(', ')}`);
      if (trTi.length > 0) phaseParts.push(`Transition: ${trTi.join(', ')}`);
      if (oopTi.length > 0) phaseParts.push(`OOP: ${oopTi.join(', ')}`);
      const instructionsText = phaseParts.length > 0 ? phaseParts.join(' | ') : 'Default';
      tacticsLines.push(
        `- **Active Pitch XI Preset (${activeCustomPreset.name}${sandboxTag}):** Mentality ${presetMentality} · Instructions: ${instructionsText}`,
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

  const availabilityLines: string[] = [
    `- **Next Fixture:** ${input.nextFixture || '--'}${nextCompetitionName ? ` (${nextCompetitionName})` : ''}`,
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

  const setPieceLines: string[] = [];
  if (setPiecePlan.aerialThreats.length > 0) {
    const aerialStr = setPiecePlan.aerialThreats
      .slice(0, 4)
      .map((a) => `${a.name} (JR ${a.jumpingReach})`)
      .join(', ');
    const ltStr = setPiecePlan.leftFootTakers
      .slice(0, 3)
      .map((t) => `${t.name} (Cor ${t.corners})`)
      .join(', ');
    const rtStr = setPiecePlan.rightFootTakers
      .slice(0, 3)
      .map((t) => `${t.name} (Cor ${t.corners})`)
      .join(', ');
    const recStr = setPiecePlan.recoveryDefenders
      .slice(0, 3)
      .map((d) => `${d.name} (Pac ${d.pace}, Acc ${d.acceleration}, Tck ${d.tackling})`)
      .join(', ');
    setPieceLines.push(
      `- **Set-Piece Specialists:** Aerial: ${aerialStr} | L-Foot: ${ltStr || '--'} | R-Foot: ${rtStr || '--'}`,
      `- **Rest-Defence Recovery Defenders (Stay Back):** ${recStr || '--'}`,
    );
  } else {
    setPieceLines.push(
      '- **Set-Piece Specialists:** No detailed Jumping Reach or Corner attributes detected yet.',
    );
  }

  const trainingLine =
    weakSlots.length > 0
      ? `- **Tactical Effectiveness Focus:** ${FM27_GUIDANCE_REGISTRY.tacticalEffectivenessFocus.shortDirective}`
      : `- **Recovery & Cohesion Focus:** ${FM27_GUIDANCE_REGISTRY.postMatchRecoveryBuffer.shortDirective}`;

  if (intent === 'player_evaluation') {
    const matchedPlayers = matchNamedSquadPlayers(effectiveQuery, input.players);
    if (matchedPlayers.length > 0) {
      const primary = matchedPlayers[0];
      const lines = [
        matchedPlayers.length === 1
          ? `### ${club} — Player Evaluation: ${primary.name} (${primary.position})`
          : `### ${club} — Squad Player Evaluation (${matchedPlayers.map((p) => p.name).join(' vs ')})`,
      ];
      pushBriefingMetaLines(lines);
      lines.push('');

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

      return {
        screenDetected: `Local Briefing — Player Evaluation (${primary.name})`,
        inGameDate: saveDate,
        analysisMarkdown: lines.join('\n').trim(),
        immediateClicks,
        followUpQuestions: [
          'Show my strongest IP/OOP lineup without injured or suspended players',
          'Which expiring contracts should I renew vs. release?',
        ],
        sourceCitations: ['Squad · Roster', 'Transfers · Decisions'],
        chronicleTitle: `${club} Player Evaluation — ${primary.name}`,
        chronicleOutcomeMetric: primaryAdvice
          ? primaryAdvice.verdict
          : formatStarRating(primary.ability),
      };
    }
  }

  if (intent === 'shortlist_and_recruitment') {
    const queryCtx = detectShortlistQueryContext(effectiveQuery);
    const requestedBucket = detectRequestedPositionBucket(effectiveQuery);
    const primaryRequestedAttr = queryCtx.requestedAttributes[0] ?? null;
    const agentQuotes = readShortlistAgentQuotesSafely();
    const hydratedShortlistTargets = applyAgentQuotesToTargets(
      resolvedShortlistTargets,
      agentQuotes,
    );
    const shortlistAudit = evaluateInGameShortlist({
      shortlistTargets: hydratedShortlistTargets,
      squadPlayers: input.players,
      audit,
      divisionBenchmarks: hydrated?.divisionBenchmarks ?? null,
      lastMatchTactic: lastTactic,
      transferBudgetRemaining: decoded?.finances?.transferBudgetRemaining ?? null,
    });

    const lines = [`### ${club} — Shortlist & Recruitment Briefing`];
    pushBriefingMetaLines(lines);
    lines.push('');

    if (shortlistAudit.items.length === 0) {
      lines.push(
        '- **In-Game Shortlist:** No shortlisted targets are loaded in this local save context yet.',
      );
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

    return {
      screenDetected: 'Local Briefing — Shortlist & Recruitment',
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n'),
      immediateClicks,
      followUpQuestions: [
        'Which expiring contracts should I renew vs. release?',
        'How are our finances and wage spend looking?',
      ],
      sourceCitations: ['Transfers · Shortlist', 'Transfers · Decisions'],
      chronicleTitle: `${club} Local Briefing — Shortlist`,
      chronicleOutcomeMetric: `${shortlistAudit.actionableCount}/${shortlistAudit.items.length} Budget-Ready`,
    };
  }

  if (intent === 'staff_review') {
    const lines = [`### ${club} — Backroom Staff & Coaching Review`];
    pushBriefingMetaLines(lines);
    lines.push('');

    if (resolvedStaff.length === 0) {
      lines.push(
        '- **Backroom Staff:** No backroom staff records are loaded in this local save context yet. Import a full `.fm` save to audit coaching stars, workload, and expiring staff contracts.',
      );
      return {
        screenDetected: 'Local Briefing — Backroom Staff Review',
        inGameDate: saveDate,
        analysisMarkdown: lines.join('\n'),
        immediateClicks: [
          'Staff -> Overview -> Review Coaching, Scouting & Medical Coverage',
          'Staff -> Job Centre -> Place Advert for Missing Backroom Roles',
        ],
        followUpQuestions: [
          'Show my strongest IP/OOP lineup without injured or suspended players',
          'How are our finances and wage spend looking?',
        ],
        sourceCitations: ['Staff · Directory'],
        chronicleTitle: `${club} Local Briefing — Staff Review`,
        chronicleOutcomeMetric: 'No Staff Loaded',
      };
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

    return {
      screenDetected: 'Local Briefing — Backroom Staff Review',
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n'),
      immediateClicks,
      followUpQuestions: [
        'How are our finances and wage spend looking?',
        'Which expiring contracts should I renew vs. release?',
      ],
      sourceCitations: ['Staff · Directory', 'Staff · Action Plan'],
      chronicleTitle: `${club} Local Briefing — Staff Review`,
      chronicleOutcomeMetric: `${staffPlan.totalActionCount} Staff Actions`,
    };
  }

  if (intent === 'tactics_and_xi') {
    const lines = [`### ${club} — Dual-Phase IP/OOP Best XI (${shape})`];
    pushBriefingMetaLines(lines);
    lines.push('', ...tacticsLines);
    if (lastTactic) {
      lines.push(
        `- **Active Save Tactic (${lastTactic.tacticName}${activeTacticSlotSuffix}):** IP ${lastTactic.inPossessionFormation} / OOP ${lastTactic.outOfPossessionFormation} · ${lastTactic.mentality} (${lastTactic.styleName}) · Effectiveness ${lastTactic.tacticalEffectivenessScore}/100`,
      );
    }
    lines.push(trainingLine);
    return {
      screenDetected: `Local Briefing — Tactics & XI (${shape})`,
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n'),
      immediateClicks: [
        weakSlots.length > 0
          ? `Tactics -> In Possession / Out of Possession -> Inspect ${weakSlots[0].label} (${weakSlots[0].ipRole} IP / ${weakSlots[0].oopRole} OOP)`
          : 'Tactics -> In Possession / Out of Possession -> Confirm Starting XI Role Pairings',
        `Tactics -> Team Selection -> Verify Match Sharpness & Availability ahead of ${input.nextFixture || 'the next fixture'}`,
      ],
      followUpQuestions: [
        'Who is injured or suspended for the next match?',
        'Who should take our corners and set pieces?',
      ],
      sourceCitations: ['Squad · Best XI', 'Tactics & Corners · Pitch XI'],
      chronicleTitle: `${club} Local Briefing — Tactics & XI`,
      chronicleOutcomeMetric: `XI Fit ${Math.round(bestXi.averageFitPct)}/100`,
    };
  }

  if (intent === 'contracts_and_transfers') {
    const lines = [
      `### ${club} — Contract, Loan & Transfer Audit (${audit.leagueLevelCalibration.standingContextLabel})`,
    ];
    pushBriefingMetaLines(lines);
    lines.push('', ...contractLines);
    const immediateClicks: string[] = [];
    if (expiringSoon.length > 0) {
      immediateClicks.push(
        `Player Profile -> Contract -> Review ${expiringSoon.length} expiring deal(s) (top priority: ${expiringSoon[0].name})`,
      );
    }
    if (sellCandidates.length > 0) {
      immediateClicks.push(
        `Player Profile -> Transfer -> Offer ${sellCandidates.length} surplus/sell candidate(s) via TransferRoom`,
      );
    }
    if (immediateClicks.length === 0) {
      immediateClicks.push(
        'Recruitment -> TransferRoom -> Review Contract Horizons & Outgoing Loan Options',
      );
    }
    return {
      screenDetected: 'Local Briefing — Contracts & Transfers',
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n'),
      immediateClicks,
      followUpQuestions: [
        'How are our finances and wage spend looking?',
        'Show my strongest IP/OOP lineup without injured or suspended players',
      ],
      sourceCitations: ['Transfers · Decisions', 'Squad · Roster'],
      chronicleTitle: `${club} Local Briefing — Contracts & Transfers`,
      chronicleOutcomeMetric: `${expiringSoon.length} Expiring`,
    };
  }

  if (intent === 'injuries_and_availability') {
    const lines = [`### ${club} — Availability & Next Match Prep`];
    pushBriefingMetaLines(lines);
    lines.push('', ...availabilityLines);
    lines.push(
      `- **Available XI Fit (${shape}):** ${Math.round(bestXi.averageFitPct)}/100 excluding injured and next-match suspended players.`,
    );
    return {
      screenDetected: 'Local Briefing — Injuries & Availability',
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n'),
      immediateClicks: [
        'Tactics -> Team Selection -> Rotate Injured & Next-Match Suspended Players',
        'Medical Centre -> Risk Assessment -> Review Match Load & Schedule Recovery Sessions',
      ],
      followUpQuestions: [
        'Show my strongest IP/OOP lineup without injured or suspended players',
        'How do I manage double-gameweek fatigue and substitutions?',
      ],
      sourceCitations: ['Squad · Roster', 'Hub · Live Club Snapshot'],
      chronicleTitle: `${club} Local Briefing — Availability`,
      chronicleOutcomeMetric: `${injuredCount} Injured · ${nextMatchBanned.length} Banned`,
    };
  }

  if (intent === 'set_pieces') {
    const kbSetPieces = searchGroundedKnowledgeEntries('set pieces corners', 1, activeBuild)[0];
    const lines = [`### ${club} — Set-Piece Specialists & Routines`];
    pushBriefingMetaLines(lines);
    lines.push('', ...setPieceLines);
    if (kbSetPieces) {
      const tierLabel = VERIFICATION_TIER_META[kbSetPieces.verificationTier].label;
      for (const fact of extractSafePlaybookFacts(kbSetPieces).slice(0, 2)) {
        lines.push(`- **${tierLabel} (v${kbSetPieces.lastVerifiedBuild}):** ${fact}`);
      }
    }
    return {
      screenDetected: 'Local Briefing — Set Pieces',
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n'),
      immediateClicks: [
        'Set Pieces -> Corners -> Attacking -> Assign Left & Right Inswinging Takers',
        'Set Pieces -> Corners -> Attacking -> Place Top Jumping Reach Targets at Near Post & 6-Yard Box',
        'Set Pieces -> Corners -> Attacking -> Assign Recovery Defenders to Stay Back (Rest Defence)',
      ],
      followUpQuestions: [
        'Show my strongest IP/OOP lineup without injured or suspended players',
        'Who is injured or suspended for the next match?',
      ],
      sourceCitations: [
        'Tactics & Corners · Set Pieces',
        ...(kbSetPieces ? [formatKnowledgeCitation(kbSetPieces)] : []),
      ],
      chronicleTitle: `${club} Local Briefing — Set Pieces`,
      chronicleOutcomeMetric: `${setPiecePlan.aerialThreats.length} Aerial Threats`,
    };
  }

  if (intent === 'form_and_finances') {
    const lines = [`### ${club} — Form, Standing & Finances Snapshot`];
    pushBriefingMetaLines(lines);
    lines.push(
      '',
      `- **Next Fixture:** ${input.nextFixture || '--'}${nextCompetitionName ? ` (${nextCompetitionName})` : ''}`,
      ...snapshotLines,
    );
    return {
      screenDetected: 'Local Briefing — Form & Finances',
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n'),
      immediateClicks: [
        'Finances -> Summary -> Review Wage Budget, Balance & Monthly Cashflow',
        'Data Hub -> Team Performance -> Inspect Recent Competitive xG & Shot Quality',
      ],
      followUpQuestions: [
        'Which expiring contracts should I renew vs. release?',
        'Show my strongest IP/OOP lineup without injured or suspended players',
      ],
      sourceCitations: ['Hub · Live Club Snapshot', 'Hub · Finances', 'Matches · Log'],
      chronicleTitle: `${club} Local Briefing — Form & Finances`,
      chronicleOutcomeMetric: input.leagueStandingSub || 'Updated',
    };
  }

  if (intent === 'playbook_guide') {
    const entries = searchGroundedKnowledgeEntries(
      effectiveQuery || 'dual phase tactics',
      3,
      activeBuild,
    );
    const primary =
      entries[0] ?? searchGroundedKnowledgeEntries('dual phase tactics', 1, activeBuild)[0];
    const lines = [`### ${primary ? primary.title : 'FM27 Playbook Guidance'}`];
    pushBriefingMetaLines(lines);
    lines.push('');
    if (playbookSummaryLines.length > 0) {
      lines.push(...playbookSummaryLines, '');
    }
    for (const entry of entries.slice(0, 2)) {
      if (entries.length > 1 && primary && entry.id !== primary.id) {
        lines.push(`#### ${entry.title}`);
      }
      for (const fact of extractSafePlaybookFacts(entry)) {
        lines.push(`- ${fact}`);
      }
      lines.push('');
    }
    lines.push(
      `**Applied to ${club}:** Current ${shape} projected XI fit is ${Math.round(bestXi.averageFitPct)}/100${lastTactic ? ` (active save tactic: ${lastTactic.tacticName}${activeTacticSlotSuffix}, effectiveness ${lastTactic.tacticalEffectivenessScore}/100)` : ''}.`,
    );
    const citations = Array.from(
      new Set([...entries.map(formatKnowledgeCitation), 'Squad · Best XI']),
    );
    return {
      screenDetected: `Local Briefing — ${primary ? primary.category : 'FM27 Playbook'}`,
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n').trim(),
      immediateClicks: [
        `Tactics -> In Possession / Out of Possession -> Apply Role Pairings to ${club}'s ${shape}`,
        weakSlots.length > 0
          ? `Tactics -> In Possession / Out of Possession -> Inspect ${weakSlots[0].label} (${weakSlots[0].ipRole} IP / ${weakSlots[0].oopRole} OOP)`
          : 'Training -> Calendar -> Focus Tactical Effectiveness Across Both Phases',
      ],
      followUpQuestions: [
        'Show my strongest IP/OOP lineup without injured or suspended players',
        'Which expiring contracts should I renew vs. release?',
      ],
      sourceCitations: citations,
      chronicleTitle: `${club} Local Playbook Briefing`,
      chronicleOutcomeMetric: 'Local Playbook',
    };
  }

  // Full 5-section briefing (default when no specific intent is asked)
  const lines: string[] = [];
  lines.push(`### ${club} — Local Director of Football & Tactical Briefing`);
  pushBriefingMetaLines(lines);
  lines.push('');

  // 1. Club & Form Snapshot
  lines.push('#### 1. Club & Season Snapshot', ...snapshotLines, '');

  // 2. FM27 Dual-Phase IP/OOP Best XI & Weak Spots
  lines.push(`#### 2. FM27 Dual-Phase IP/OOP Best XI (${shape})`, ...tacticsLines, '');

  // 3. Contract, Loan & League-Calibrated Transfer Audit
  lines.push(
    `#### 3. Contract, Loan & Transfer Audit (${audit.leagueLevelCalibration.standingContextLabel})`,
    ...contractLines,
    '',
  );

  // 4. Availability, Set Pieces & Next Match Prep
  lines.push(
    '#### 4. Availability & Next Match Prep',
    ...availabilityLines,
    ...(setPiecePlan.aerialThreats.length > 0 ? setPieceLines : []),
    '',
  );

  // 5. FM27 Tactical Effectiveness Training Focus
  lines.push('#### 5. FM27 Tactical Effectiveness Weekly Focus', trainingLine);

  const immediateClicks: string[] = [];
  if (expiringSoon.length > 0) {
    immediateClicks.push(
      `Player Profile -> Contract -> Review ${expiringSoon.length} expiring deal(s) (top priority: ${expiringSoon[0].name})`,
    );
  }
  if (weakSlots.length > 0) {
    immediateClicks.push(
      `Tactics -> In Possession / Out of Possession -> Inspect ${weakSlots[0].label} (${weakSlots[0].ipRole} IP / ${weakSlots[0].oopRole} OOP)`,
    );
  }
  if (sellCandidates.length > 0) {
    immediateClicks.push(
      `Player Profile -> Transfer -> Offer ${sellCandidates.length} surplus/sell candidate(s) via TransferRoom`,
    );
  }
  if (immediateClicks.length === 0) {
    immediateClicks.push(
      'Tactics -> Team Selection -> Verify Your IP/OOP Starting XI for the Next Match',
    );
  }

  return {
    screenDetected: 'Offline DoF & Tactical Briefing',
    inGameDate: saveDate,
    analysisMarkdown: lines.join('\n'),
    immediateClicks,
    followUpQuestions: [
      'Which expiring contracts should I renew vs. release?',
      'Show my strongest IP/OOP lineup without injured or suspended players',
    ],
    sourceCitations: [
      'Hub · Live Club Snapshot',
      'Squad · Roster',
      'Squad · Best XI',
      'Tactics & Corners · Set Pieces',
    ],
    chronicleTitle: `${club} Local Briefing`,
    chronicleOutcomeMetric: `XI Fit ${Math.round(bestXi.averageFitPct)}/100`,
  };
}
