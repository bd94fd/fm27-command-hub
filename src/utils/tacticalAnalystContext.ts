import {
  MatchLogEntry,
  PlayerRecord,
  RecruitmentCase,
  StaffRecord,
} from '../types/fm27';
import {
  buildDynamicSetPieceRoutines,
  computeCompetitiveSummary,
} from './fmSyncEngine';
import {
  ClubGovernanceState,
  LastMatchTacticBlueprint,
  Pass0ExtractionPayload,
  RecruitmentTarget,
} from '../types/fmSave';
import {
  calculateFinancialRunway,
  HydratedSaveState,
} from './fmSaveHydrator';
import { buildSquadTransferAudit } from './transferAudit';
import { evaluateInGameShortlist } from './shortlistAdviceEngine';
import { buildShortlistAnalystBlock } from './shortlistAnalystContext';
import { formatContractClauseSummary } from './recruitmentHelpers';
import {
  buildPlayVsInstructionsReport,
  buildThreeTierSquadDepth,
  formatPlayVsInstructionsForAnalyst,
  formatThreeTierDepthForAnalyst,
} from './tacticalPlayAndDepth';
import {
  buildSquadPressingLeaderboard,
  formatSquadPressingForAnalyst,
} from './pressingAndPositionInsights';
import { formatRollingXgTrendSummary } from './rollingXgTrend';
import {
  buildMentoringOptimizationPlan,
  formatMentoringPlanForAnalyst,
} from './mentoringOptimizer';
import {
  buildSeasonRecapReport,
  formatSeasonRecapForAnalyst,
} from './seasonRecapAwards';
import {
  buildProjectedWageRoomSummary,
  formatProjectedWageRoomForAnalyst,
} from './projectedWageRoom';
import {
  CustomSlotOverride,
  FormationPresetKey,
  isSuspensionActiveForCompetition,
  solveBestXi,
} from './bestXiSolver';
import { buildAiResearchContextBlock } from './fmfShortlistExporter';
import type { DeepJourneyReport } from '../services/saveCache';
import {
  filterMeaningfulInstructions,
  resolveSquadPlannerSlotMeta,
} from './squadPlannerHelper';
import {
  buildTacticOverrideKey,
  getSlotPositionBucket,
  loadTacticRoleOverrides,
} from './fm27TacticRoleInference';
import {
  buildClubGovernanceState,
  buildLastMatchTacticBlueprint,
  formatActiveTransferOffersSummary,
  formatAgentContractDiscussionsSummary,
  formatBoardRequestsSummary,
  formatCaptaincySummary,
  formatClubFacilitiesSummary,
  formatPendingContractRenewalsSummary,
  formatPlayerPressingSummary,
  formatPlayerTrainingPlanBadge,
  formatStaffScoutingKnowledgeSummary,
} from './clubGovernanceAndTactics';
import { loadFm27BinaryDictionary } from './fm27BinaryDictionary';
import { normalizeJobVacancy } from './jobVacancies';
import {
  formatSaveCompatibilityForAnalyst,
  resolveSaveCompatibility,
} from './fm27SaveCompatibility';
import {
  formatActivePlaybookForAnalyst,
  getActivePlaybook,
} from './personalPlaybook';
import {
  formatAgentQuotesForAnalyst,
  readShortlistAgentQuotes,
} from './shortlistAgentQuotes';
import {
  buildCashflowLedgerSummary,
  buildSponsorshipPanelRows,
  filterUsableSponsorshipDeals,
} from './clubFinances';
import {
  buildUnifiedStaffMatrix,
  classifyStaffDepartment,
  computeWeeklyStaffPayroll,
  formatStaffJobRatings,
  formatStars,
  formatWeeklyStaffPayroll,
  getStaffHeadlineDisplay,
  isStaffContractExpiringSoon,
  PREFERRED_JOB_AFFINITY_CAPTION,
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
  formatSignedCurrency,
  summarizeMatchesByScope,
} from './matchScopeHelpers';
import {
  buildDecodedTrainingSummary,
  formatDecodedSetPiecesSummary,
} from './trainingPlanner';
import { buildLiveKnowledgeGroundingBlock } from './knowledgeGrounding';
import {
  countSquadPool,
  describeSquadPool,
  formatAge,
  formatContractExpiry,
  formatShortContractExpiry,
  formatWeeklyWage,
  hasPlayerMatchStats,
  MISSING_VALUE,
} from './squadViewHelpers';
import { analyzePlayerCard } from './playerCardAnalysis';

export function formatCompactPositionRatings(player: PlayerRecord): string {
  const ratings = player.positionRatings;
  if (!ratings) return '';
  const entries = Object.entries(ratings)
    .filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .map(([k, v]) => [k.toUpperCase(), Math.round(v as number)] as [string, number]);
  if (entries.length === 0) return '';

  const upperMap = new Map<string, number>(entries);
  const notable = entries
    .filter(([, v]) => v >= 12)
    .sort((a, b) => b[1] - a[1]);

  // Explicitly expose low MC familiarity when an AMC/Winger has AMC >= 15 so
  // the analyst never mistakes an AMC-only creator (e.g. AMC:20, MC:2) for a CM.
  const amcVal = upperMap.get('AMC') ?? 0;
  const mcVal = upperMap.get('MC');
  if (amcVal >= 15 && typeof mcVal === 'number' && mcVal < 12) {
    notable.push(['MC', mcVal]);
  }
  const stVal = upperMap.get('ST') ?? upperMap.get('STC');
  if (amcVal >= 15 && typeof stVal === 'number' && stVal >= 12 && !notable.some(([k]) => k === 'ST' || k === 'STC')) {
    notable.push(['ST', stVal]);
  }

  if (notable.length === 0) {
    const topTwo = [...entries].sort((a, b) => b[1] - a[1]).slice(0, 2);
    return `PosFam[${topTwo.map(([k, v]) => `${k}:${v}`).join(',')}]`;
  }
  return `PosFam[${notable.slice(0, 6).map(([k, v]) => `${k}:${v}`).join(',')}]`;
}

export function buildTacticalAnalystContext(data: Pass0ExtractionPayload): string {
  const runway = calculateFinancialRunway(data.monthlyFinances);

  const vacanciesList =
    (data.jobVacancies || [])
      .map((v, index) => normalizeJobVacancy(v, index))
      .map((v) => `${v.role || 'Staff'} at ${v.club || 'Unknown'}`)
      .join(', ') || 'None';

  const sponsorshipRows = buildSponsorshipPanelRows(
    filterUsableSponsorshipDeals(data.sponsorships) ?? []
  );
  const sponsorshipLine =
    sponsorshipRows.length > 0
      ? `\nSponsorship Deals: ${sponsorshipRows
          .map(
            (row) =>
              `${row.name} (${row.type}) ${
                row.annualValueLabel === '--' ? 'amount --' : `${row.annualValueLabel}/yr`
              }${row.datesReordered ? ' [dates reordered]' : ''}`
          )
          .join(' | ')}`
      : '';

  const suspensionBlock =
    data.activeSuspensions && data.activeSuspensions.length > 0
      ? `\nACTIVE SUSPENSIONS (CHECK COMPETITION SCOPE BEFORE EXCLUDING):\n${data.activeSuspensions
          .map(
            (b) =>
              `- ${b.playerName}: BANNED (${b.matchesRemaining}m · ${b.competitionName} [${b.scope}] · ${b.reason})`
          )
          .join('\n')}`
      : '';

  const squadOverview = data.squad
    .map((p) => {
      const extStr =
        p.contractDetails?.optionalExtensionYears && p.contractDetails.optionalExtensionYears > 0
          ? `, ClubOpt=+${p.contractDetails.optionalExtensionYears}y`
          : '';
      const otherClauses = p.contractDetails?.otherClauses || [];
      const clauseStr =
        otherClauses.length > 0
          ? `, Clauses=[${otherClauses.slice(0, 3).map(formatContractClauseSummary).join('; ')}]`
          : '';
      const banStr =
        p.activeSuspensions && p.activeSuspensions.length > 0
          ? `, BANNED(${p.activeSuspensions[0].matchesRemaining}m ${p.activeSuspensions[0].scope})`
          : '';
      return `- ${p.name} (${p.primaryPosition}, ${formatAge(p.age)}y${extStr}${clauseStr}${banStr}): Badges=[${p.scoutBadges.join(', ')}], Traits=[${p.traits.join(', ')}]`;
    })
    .join('\n');

  return `
=== TACTICAL ANALYST SYSTEM CONTEXT ===
Club UID: ${data.clubUid}
Financial Runway Status: ${runway.status} (${runway.runwayMonths} months remaining, Burn Rate: £${Math.round(runway.monthlyBurnRate).toLocaleString()}/mo)
Facilities: ${formatClubFacilitiesSummary(data.facilities)}
Job Centre Vacancies (feed may include filled roles): ${vacanciesList}${sponsorshipLine}${suspensionBlock}

SQUAD LIST & QUALITATIVE PROFILES:
${squadOverview}
=======================================
`.trim();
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
  notes: string;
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
  latestJourneyReport?: DeepJourneyReport | null;
  userQuery?: string;
  recentHistory?: Array<{ role: 'user' | 'assistant'; text: string }>;
  activeShape?: FormationPresetKey;
  customSlots?: CustomSlotOverride[];
  applyToAnalystOnly?: boolean;
  activeLineupOverride?: ActiveLineupOverride | null;
  // Live recomputed governance / last-match tactic (Calibration Lab overrides) take
  // precedence over values re-derived from the decoded payload.
  liveGovernance?: ClubGovernanceState | null;
  liveLastMatchTactic?: LastMatchTacticBlueprint | null;
}

export const FM27_ENGINE_KNOWLEDGE_BASE = `=== FOOTBALL MANAGER 27 (PATCH 27.1.0) MATCH ENGINE & BOBBY DEAN PLAYBOOK v2.0 MASTER CODEX ===
1. DUAL-PHASE IN-POSSESSION (IP) / OUT-OF-POSSESSION (OOP) ENGINE ARCHITECTURE:
   - FM27 replaces legacy Duty (Defend/Support/Attack) sliders with two separate formations and role assignments: In-Possession (IP) and Out-of-Possession (OOP).
   - Every player executes an IP role when your team has the ball and transitions immediately into their OOP role when possession is lost.
   - CRITICAL FLANK OVERLOAD FIX (Patch 27.1.0): Using "Wide Outlet Winger (WOW)" OOP on AML/AMR leaves your full-backs isolated in 2v1 wide overloads against overlapping opposition full-backs/wing-backs. Both AML and AMR MUST be locked to "Tracking Winger (TW)" OOP (or "Wide Midfielder" OOP in a 4-1-4-1 OOP block) to track opposition full-backs all the way into the defensive third.
   - PRIMARY DUAL-PHASE 4-3-3 BLUEPRINT:
     * GK: No-Nonsense GK (NGK) IP / Goalkeeper (GK) OOP (Short/Mixed Distribution to CBs).
     * RB & LB: Full-Back (FB) IP / Full-Back (FB) OOP (or Inverted Full-Back if holding a 3-2 rest-defence base).
     * RCB: Ball-Playing CB (BCB) IP / Centre-Back (CB) OOP.
     * LCB: Centre-Back (CB) IP / Centre-Back (CB) OOP.
     * DM (Zone 5 Anchor): Defensive Midfielder (DM) or Half-Back (HB) IP / Defensive Midfielder (DM) OOP.
     * LCM (Runner / Box-to-Box): Central Midfielder (CM) IP / Central Midfielder (CM) OOP.
     * RCM (Half-Space Creator): Attacking Midfielder (AM) or Channel Midfielder IP / Wide Central Midfielder (WCM) OOP.
     * RW (AMR): Winger (W) or Inside Forward (IF) IP / Tracking Winger (TW) OOP.
     * LW (AML): Inside Forward (IF) IP / Tracking Winger (TW) OOP.
     * ST: Poacher (P) or Channel Forward (CF) IP / Outlet Centre Forward (OCF) or Splitting Outlet Forward OOP.
   - CORE TEAM INSTRUCTIONS:
     * Build-Up: Balanced Ground Build-Up (never force High Crosses unless ST has Jumping Reach >= 15 and Heading >= 14).
     * Passing Directness: Standard (prevents cheap turnover cascades in Patch 27.1.0).
     * Tempo: Slightly Higher (Positive Mentality) or Standard (Balanced Mentality away at top-4 opponents).
     * Defensive Line & Press: Higher Defensive Line + Mid Block / High Press with Trigger Press "More Often", Step Up More OFF when facing Pace 15+ strikers.

2. PATCH 27.1.0 PHYSICAL MATCH ENGINE WEIGHTS & FORMULAS:
   - Top Sprint Speed: \`8.05 + 0.11 * Pace\` (m/s). Pace + Acceleration remain the highest-weighted match engine attributes for transition separation and recovery tackles.
   - Aerial Reach Above Standing Height: \`(Jumping Reach + 5) / 30\` (m). Jumping Reach dictates whether a player contests the header at apex; Heading + Strength + Bravery govern directional accuracy and duel win %.
   - Sprint Stamina Drain Rate: \`2.5 - 0.075 * Stamina\`. Players with Stamina <= 11 suffer a sharp drop in acceleration, tackling accuracy, and concentration once in-match Condition falls below 72%.
   - 8 Tactical Effectiveness Familiarity Areas: Build Up, Chance Creation, Pressing Intensity, Defensive Shape, Transition Speed, Set Pieces, Width Balance, and Rest-Defence. Build Up, Chance Creation, and Pressing Intensity carry the heaviest match engine weight (target >= 51 threshold).

3. THE 5 NON-NEGOTIABLE TOUCHLINE & SQUAD MANAGEMENT LAWS (PLAYBOOK v2.0):
   - LAW 1 (The Golden Rule): Make ONE structural tactical change at a time and observe 20–25 in-game minutes so you isolate cause and effect.
   - LAW 2 (Dual-CB 90-Minute Continuity Lock): NEVER substitute both starting Centre-Backs simultaneously when protecting a lead or parity. Newly introduced CB pairs suffer a temporary positioning/marking synchronization penalty in FM27.
   - LAW 3 (2-Window Substitution Script): Never burn all 3 second-half substitution stoppages before the 75th minute. Batch all 5 substitutions into at most 2 second-half stoppages (plus optional Half-Time 45' free stoppage):
     * Window 1 (60'–63'): Sub off your 2–3 lowest-Stamina non-CB starters (typically Tracking Wingers / Full-Backs / DM).
     * Window 2 (75'+): Sub on 1–2 fresh closers (Striker / Central Midfielder).
   - LAW 4 (Keep 3-Man Midfield Intact Late — Never Pull DM for 4-2-4): Removing your holding DM after 75' to chase a goal in a 4-2-4 surrenders Zone 5 and kills ball progression. Keep your 3-man midfield triangle intact and activate Touchline Tweaks ("Play With More Urgency" + "Swap Wings") + Shout "Up Your Game" (or "Encourage" at parity / "Calm Down" when leading by 1 goal after 80').
   - LAW 5 (180-Minute Double-Gameweek Stamina Cap & Post-Match Rest Law): Across Wednesday/Saturday double gameweeks, cap standard outfielders at <= 125 combined minutes (<= 150m for Stamina >= 13 anchors) so no starter kicks off below 85% Condition. Schedule a full Post-Match Rest + Recovery day immediately after every match to reduce the training injury roll from 13.8% to 4.0%.`;

/**
 * Compiles the live, deterministic ground-truth snapshot of the entire FM27 Command Hub
 * so the Tactical Analyst uses the EXACT same Best XI solver, competition-aware suspension
 * logic, Transfers positional depth chart, and Set-Piece rankings as every other tab.
 */
export type ContextPriorityTier = 'P0' | 'P1' | 'P2' | 'P3';

export interface PriorityContextBlock {
  id: string;
  tier: ContextPriorityTier;
  fullText: string;
  compactText?: string;
  renderToFit?: (availableChars: number) => string;
}

/**
 * Defensive final safety scrubber ensuring zero raw numeric CA/PA tokens ever
 * leak into the AI prompt payload (even from user notes or decoded strings).
 */
export function scrubRawCaPaTokens(text: string): string {
  return text
    .replace(/\b(?:Current\s+Ability|Potential\s+Ability)\s*[:=]\s*\d{1,3}\b/gi, '[redacted]')
    .replace(/\b(?:CA|PA)\s*[:=]\s*\d{1,3}\b/gi, '[redacted]')
    .replace(/\b(?:CA|PA)\s+\d{2,3}\b/g, '[redacted]');
}

/**
 * Deterministically assembles priority-tiered context sections strictly within `maxChars`
 * without brute-force tail slicing that would chop critical P0 blocks (PosFam, IP/OOP
 * blueprint, competition-scoped bans, playing-time promises, season G/xG/A/xA, Journey).
 */
export function assemblePriorityBudgetedContext(
  blocks: PriorityContextBlock[],
  maxChars: number = MAX_LIVE_ANALYST_CONTEXT_CHARS,
  softMaxChars?: number
): string {
  const nonEmpty = blocks.filter((b) => b.fullText.trim().length > 0);
  if (nonEmpty.length === 0) return '';

  const activeText = new Map<string, string | null>(
    nonEmpty.map((b) => [b.id, b.fullText])
  );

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

  // P3 appendices (FM-Arena meta research) are optional. When the soft mobile envelope is set and the
  // payload exceeds it, drop them before anything that carries UI-parity squad data.
  const finalize = (): string => {
    const assembled = scrubRawCaPaTokens(joinCurrent());
    if (softMaxChars && assembled.length > softMaxChars) {
      const p3Blocks = nonEmpty.filter((b) => b.tier === 'P3');
      if (p3Blocks.length > 0) {
        for (const b of p3Blocks) activeText.set(b.id, null);
        return scrubRawCaPaTokens(joinCurrent());
      }
    }
    return assembled;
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
    if (b.renderToFit && avail > 180) {
      const fitted = b.renderToFit(avail);
      activeText.set(b.id, fitted.length > 0 ? fitted : null);
    } else if (b.compactText && withoutThis + 2 + b.compactText.length <= maxChars) {
      activeText.set(b.id, b.compactText);
    } else {
      activeText.set(b.id, null);
    }
  }

  // Step 2: Compact, then drop P2 supplementary blocks (recruitment, staff, squad planner)
  for (let i = nonEmpty.length - 1; i >= 0 && measureCurrent() > maxChars; i--) {
    const b = nonEmpty[i];
    if (b.tier !== 'P2' || !b.compactText) continue;
    activeText.set(b.id, b.compactText);
  }
  for (let i = nonEmpty.length - 1; i >= 0 && measureCurrent() > maxChars; i--) {
    const b = nonEmpty[i];
    if (b.tier !== 'P2') continue;
    activeText.set(b.id, null);
  }

  // Step 3: Compact P1 high-priority blocks (preserving core signals)
  for (let i = nonEmpty.length - 1; i >= 0 && measureCurrent() > maxChars; i--) {
    const b = nonEmpty[i];
    if (b.tier !== 'P1' || !b.compactText) continue;
    activeText.set(b.id, b.compactText);
  }

  // Step 4: Dynamically size any P0 renderToFit block (e.g. Squad Profiles) so complete lines fit cleanly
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

  // Step 5: If still over budget under extreme saves, compact P0 optional sub-details
  // (never drops PosFam, IP/OOP blueprint, competition-scoped bans, promises, G/xG/A/xA, or Journey deltas)
  for (let i = nonEmpty.length - 1; i >= 0 && measureCurrent() > maxChars; i--) {
    const b = nonEmpty[i];
    if (b.tier !== 'P0' || !b.compactText) continue;
    activeText.set(b.id, b.compactText);
  }
  refitDynamicP0();

  // Step 6: Last-resort drop of lowest-priority P1 blocks if an ultra-dense P0 payload still exceeds budget
  for (let i = nonEmpty.length - 1; i >= 0 && measureCurrent() > maxChars; i--) {
    const b = nonEmpty[i];
    if (b.tier !== 'P1') continue;
    activeText.set(b.id, null);
  }
  refitDynamicP0();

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

export function buildLiveTacticalAnalystContext(
  state: LiveAnalystStateInput
): string {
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
    recruitmentCases = [],
    trackedTargets = [],
    latestJourneyReport = null,
    activeShape = '4-3-3 DM Wide',
    customSlots = [],
  } = state;

  const hasSaveOrSquad = players.length > 0 || Boolean(hydratedFmSave);
  const blocks: PriorityContextBlock[] = [
    {
      id: 'core_rules',
      tier: 'P0',
      fullText: [
        '=== FM27 PATCH 27.1.0 & PLAYBOOK v2.0 CORE RULES ===',
        '- Dual-Phase IP/OOP ONLY (no Defend/Support/Attack duties): Tracking Winger (TW) OOP both flanks; Balanced Ground Build-Up + Short/Mixed GK Dist + Standard Passing; Patch 27.1.0 Holding Full-Back presses more aggressively and counter-attack transitions + wide OOP pressing are re-tuned.',
        '- Laws: 1 tweak/20-25m; never sub both CBs protecting lead; <=2 2H sub windows (60-63m, 75m+); keep 3 midfielders late (never 4-2-4); <=125m double-GW cap + Post-Match Rest.',
        '- Truth: ZERO raw CA/PA; match War Room XI, 100%-Fit XI, Last-Match Tactic, Governance/Promises, Transfers Action Plan & PosFam; NEVER put SURPLUS/Sell players on bench when cover exists; NEVER loan Promote-to-Backup youth; cite full season stats (Apps, Mins, G/xG, A/xA, Rt).',
      ].join('\n'),
    },
  ];

  if (!hasSaveOrSquad) {
    blocks.push({
      id: 'awaiting_save',
      tier: 'P0',
      fullText:
        '=== CURRENT APP STATE: AWAITING .FM SAVE OR EXPORT IMPORT ===\nNo .fm save or squad export loaded yet (0 players, 0 matches). Answer tactically using FM27 Patch 27.1.0 & Playbook v2.0 principles without inventing fake players.',
    });
    return assemblePriorityBudgetedContext(
      blocks,
      MAX_LIVE_ANALYST_CONTEXT_CHARS,
      LIVE_ANALYST_SOFT_MAX_CHARS
    );
  }

  const decoded = hydratedFmSave?.decodedPayload;
  const summary = computeCompetitiveSummary(matches, saveDate);
  const setPiecePlan = buildDynamicSetPieceRoutines(players);
  const sponsorshipRows = buildSponsorshipPanelRows(
    filterUsableSponsorshipDeals(decoded?.sponsorships) ?? []
  );
  const sponsorshipSummary =
    sponsorshipRows.length > 0
      ? ` | Sponsors: ${sponsorshipRows
          .slice(0, 4)
          .map(
            (row) =>
              row.annualValueLabel === '--'
                ? '--'
                : `${row.annualValueLabel}/yr${
                    row.expires !== '--' ? ` (to ${row.expires})` : ''
                  }${row.datesReordered ? ' (dates reordered)' : ''}`
          )
          .join(', ')}`
      : '';
  const jobCentreRoles = (decoded?.jobVacancies ?? [])
    .slice(0, 2)
    .map((vacancy, index) => normalizeJobVacancy(vacancy, index))
    .map((vacancy) => `${vacancy.role} @ ${vacancy.club}`)
    .join(', ');
  const jobCentreSummary =
    decoded?.jobVacancies && decoded.jobVacancies.length > 0
      ? ` | Job Centre: ${decoded.jobVacancies.length} roles${
          jobCentreRoles ? ` (${jobCentreRoles}; may include filled)` : ''
        }`
      : '';

  const nextFixtureObj = decoded?.upcomingFixtures?.[0] || null;
  const nextCompetitionName = nextFixtureObj?.competition || null;

  // Use the exact same First-Team pool as InteractivePitchBuilder / TacticalWarRoom
  const firstTeamPool = players.filter(
    (p) => p.teamSlot === undefined || p.teamSlot === 0
  );
  const solverPool = firstTeamPool.length >= 11 ? firstTeamPool : players;

  const activeSuspensions =
    hydratedFmSave?.activeSuspensions && hydratedFmSave.activeSuspensions.length > 0
      ? hydratedFmSave.activeSuspensions
      : players.flatMap((p) => p.activeSuspensions || []);

  const squadPool = countSquadPool(players);
  if (decoded?.meta) {
    const compatibility = resolveSaveCompatibility(decoded.meta);
    blocks.push({
      id: 'save_compatibility',
      tier: 'P1',
      fullText: `=== SAVE COMPATIBILITY ===\n${formatSaveCompatibilityForAnalyst(
        compatibility
      )}`,
    });
  }
  const payrollIsCanonical = Boolean(hydratedFmSave?.wageComplianceLabel);
  const runway = hydratedFmSave?.financialRunway;
  const runwayLabel = runway
    ? ` | Runway: ${runway.status} (${runway.runwayMonths < 999 ? `${runway.runwayMonths}m` : 'Pos'}, net £${Math.round(runway.monthlyBurnRate).toLocaleString()}/mo)`
    : '';
  const cashflowLedger = buildCashflowLedgerSummary(decoded?.monthlyFinances ?? null);
  const projectedWageRoomLine = formatProjectedWageRoomForAnalyst(
    buildProjectedWageRoomSummary({
      players,
      saveDate,
      wagePayrollWeekly: decoded?.finances?.wagePayrollWeekly ?? null,
      wageBudgetWeekly: decoded?.finances?.wageBudgetWeekly ?? null,
      balance: decoded?.finances?.balance ?? null,
      monthlyNet: cashflowLedger.latest?.netCashflow ?? null,
      monthlyBurnRate: runway?.monthlyBurnRate ?? null,
    })
  );
  const clubLines: string[] = [
    '=== LIVE CLUB SNAPSHOT ===',
    `Club: ${clubName !== '--' ? clubName : decoded?.meta.clubName || 'Managed Club'} | Mgr: ${managerName !== '--' ? managerName : decoded?.meta.managerName || 'Human Manager'} | Date: ${saveDate}`,
    `Squad Pool: ${describeSquadPool(squadPool)}`,
    `Standing: ${hydratedFmSave?.leagueRecordLabel || `${summary.played}GP (${summary.wins}W-${summary.draws}D-${summary.losses}L, ${summary.points}Pts)`} · ${leagueStandingSub}`,
    `Next: ${nextFixture}${nextCompetitionName ? ` [${nextCompetitionName}]` : ''}`,
    `Finances: Bal ${balance} | Player Wage Bill ${wageSpend}${runwayLabel}${sponsorshipSummary}${jobCentreSummary}`,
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
          `${f.dateDmy || f.dateIso} [${f.competition}] vs ${f.opponent}(${f.venue})`
      )
      .join(' | ');
    clubLines.push(`Upcoming: ${upPreview}`);
  }

  if (decoded?.leagueStanding) {
    const ls = decoded.leagueStanding;
    if (ls.nextOpponentStanding) {
      const no = ls.nextOpponentStanding;
      clubLines.push(
        `Next Opp: ${no.clubName} #${no.position} (${no.points}pts,${no.played}GP,${no.goalDiff >= 0 ? '+' : ''}${no.goalDiff}GD)`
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
        `Competition Registration Rules (${cr.competitionName || 'League'}): ${ruleBits.join(' · ')}`
      );
    }
  }

  if (hydratedFmSave?.divisionBenchmarks) {
    const db = hydratedFmSave.divisionBenchmarks;
    const grpBits = (['GK', 'DEF', 'MID', 'FWD'] as const)
      .map((g) => {
        const b = db.byPositionGroup?.[g];
        if (!b || !b.sampleSize) return null;
        return `${g} £${Math.round(b.medianWeeklyWage)}/wk`;
      })
      .filter(Boolean);
    if (grpBits.length > 0) {
      clubLines.push(
        `Division Benchmarks (${db.clubCount} clubs): ${grpBits.join(' | ')}`
      );
    }
  }

  // 2. Competition-Aware Suspensions & Active Injuries
  if (activeSuspensions.length > 0) {
    const blockingBans = activeSuspensions.filter((b) =>
      isSuspensionActiveForCompetition(b, nextCompetitionName)
    );
    const otherCompBans = activeSuspensions.filter(
      (b) => !isSuspensionActiveForCompetition(b, nextCompetitionName)
    );

    if (blockingBans.length > 0) {
      clubLines.push(
        `ACTIVE SUSPENSIONS (${nextCompetitionName || 'Next Match'}) — DO NOT SELECT AS STARTER: ${blockingBans
          .slice(0, 8)
          .map(
            (b) =>
              `${b.playerName || `UID ${b.playerUid}`} (${b.matchesRemaining}m ${b.competitionName} [${b.scope}] · ${b.reason})`
          )
          .join(' | ')}`
      );
    }
    if (otherCompBans.length > 0) {
      clubLines.push(
        `OTHER-COMPETITION BANS ONLY (AVAILABLE FOR NEXT MATCH ${nextCompetitionName || ''}): ${otherCompBans
          .slice(0, 8)
          .map(
            (b) =>
              `${b.playerName || `UID ${b.playerUid}`} (${b.matchesRemaining}m in ${b.competitionName} [${b.scope}] ONLY — ELIGIBLE for ${nextCompetitionName})`
          )
          .join(' | ')}`
      );
    }
  }

  if (decoded?.activeInjuries && decoded.activeInjuries.length > 0) {
    clubLines.push(
      `Active Injuries (${decoded.activeInjuries.length}): ${decoded.activeInjuries
        .slice(0, 6)
        .map((i) => `${i.playerName || 'Player'} (${i.typeName})`)
        .join(' | ')}`
    );
  } else {
    const injuredInSquad = players.filter((p) => p.status === 'Injured');
    clubLines.push(
      `Active Injuries: ${
        injuredInSquad.length > 0
          ? injuredInSquad.slice(0, 6).map((p) => p.name).join(', ')
          : '0'
      }`
    );
  }

  // Keep a compact P0 variant that ALWAYS retains Club/Date/Standing/Next/Finances + Competition-Scoped Suspensions + Active Injuries
  const clubCompactLines = clubLines.filter(
    (line) =>
      !line.startsWith('Upcoming: ') &&
      !line.startsWith('Table (') &&
      !line.startsWith('Division Benchmarks (')
  );
  blocks.push({
    id: 'club_snapshot',
    tier: 'P0',
    fullText: clubLines.join('\n'),
    compactText: clubCompactLines.join('\n'),
  });

  // 2b. Governance, Manager Contract, Board/Supporter Confidence, Objectives & Playing-Time Promises
  // Live-evaluate against the latest FM27 Binary Dictionary so newly calibrated offset rules appear immediately
  const liveDict = loadFm27BinaryDictionary();
  const gov =
    state.liveGovernance ??
    (hydratedFmSave?.decodedPayload
      ? buildClubGovernanceState(hydratedFmSave.decodedPayload, players, liveDict)
      : hydratedFmSave?.governance);
  if (gov) {
    const govLines: string[] = ['=== CLUB GOVERNANCE, MANAGER CONTRACT, BOARD TARGETS & PROMISES ==='];
    const mc = gov.managerContract;
    govLines.push(
      mc.available
        ? `Manager Contract: ${mc.managerName} | Wage: ${formatWeeklyWage(mc.wagePw)} | Expires: ${formatContractExpiry(mc.expires)}${mc.contractExpiryMonths != null ? ` (${mc.contractExpiryMonths}m left)` : ''}${mc.jobSecurity ? ` | Job Security: ${mc.jobSecurity}` : ''}`
        : `Manager Contract: ${mc.managerName} (contract details not exposed in this save)`
    );
    govLines.push(
      `Board Rating: ${gov.boardConfidence.available ? `${gov.boardConfidence.grade || gov.boardConfidence.score || 'Available'}${gov.boardConfidence.summary ? ` (${gov.boardConfidence.summary})` : ''}` : 'Not exposed in this FM27 save'} | Supporter Rating: ${gov.supporterConfidence.available ? `${gov.supporterConfidence.grade || gov.supporterConfidence.score || 'Available'}${gov.supporterConfidence.summary ? ` (${gov.supporterConfidence.summary})` : ''}` : 'Not exposed in this FM27 save'}`
    );
    if (gov.boardObjectives.length > 0) {
      govLines.push(
        `Board Objectives: ${gov.boardObjectives
          .slice(0, 6)
          .map(
            (o) =>
              `${o.title}${o.target ? `: ${o.target}` : ''}${o.importance ? ` [${o.importance}]` : ''}${o.status ? ` (${o.status})` : ''}`
          )
          .join(' | ')}`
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
            return `${pr.subject}${pr.targetName ? ` -> ${pr.targetName}` : ''}${roleDetail}${pr.dueDate ? ` by ${pr.dueDate}` : ''}${pr.status ? ` [${pr.status}]` : ''}`;
          })
          .join(' | ')}`
      );
    }
    const boardRequestsLine = formatBoardRequestsSummary(gov.boardRequests);
    if (boardRequestsLine) {
      govLines.push(`Board Requests: ${boardRequestsLine}`);
    }
    const captaincyLine = formatCaptaincySummary(gov.captaincy);
    if (captaincyLine) {
      govLines.push(`Captaincy: ${captaincyLine}`);
    }
    const pendingRenewalsLine = formatPendingContractRenewalsSummary(gov.pendingContractRenewals);
    if (pendingRenewalsLine) {
      govLines.push(`Pending Contract Renewals: ${pendingRenewalsLine}`);
    }
    const agentDiscussionsLine = formatAgentContractDiscussionsSummary(gov.agentContractDiscussions);
    if (agentDiscussionsLine) {
      govLines.push(`Agent Contract Discussions: ${agentDiscussionsLine}`);
    }
    const atRiskPromises = gov.playerPromiseAudits.filter(
      (a) => a.status === 'breached' || a.status === 'at_risk'
    );
    const onTrackPromises = gov.playerPromiseAudits.filter(
      (a) => a.status === 'on_track'
    );
    if (atRiskPromises.length > 0 || onTrackPromises.length > 0) {
      govLines.push(
        `Squad Playing-Time Promise Audit (${atRiskPromises.length} At Risk/Breached, ${onTrackPromises.length} On Track): ${[
          ...atRiskPromises.slice(0, 6),
          ...onTrackPromises.slice(0, 2),
        ]
          .map(
            (a) =>
              `${a.playerName}[${a.status}]: Promised "${a.promisedPlayingTime}" vs ${a.actualMinutesSharePct}% mins (${a.minutesPlayed}m)`
          )
          .join(' | ')}`
      );
    }
    const govCompactLines = govLines.filter(
      (line) => !line.startsWith('Board Rating: ')
    );
    blocks.push({
      id: 'governance_promises',
      tier: 'P0',
      fullText: govLines.join('\n'),
      compactText: govCompactLines.join('\n'),
    });
  }

  // 2c. Last Match / Active FM27 Save Tactic Blueprint (Full IP/OOP Roles + Instructions + Patch 27.1.0 Audit)
  const roleOverrides = loadTacticRoleOverrides();
  const lastTactic =
    state.liveLastMatchTactic ??
    (hydratedFmSave?.decodedPayload
      ? buildLastMatchTacticBlueprint(
          hydratedFmSave.decodedPayload,
          players,
          0,
          roleOverrides,
          liveDict
        ) ?? hydratedFmSave?.lastMatchTactic
      : hydratedFmSave?.lastMatchTactic);
  if (lastTactic) {
    const tacLines: string[] = [
      `=== LAST GAME / ACTIVE SAVE TACTIC BLUEPRINT (${lastTactic.tacticName}) ===`,
      `Formations: IP ${lastTactic.inPossessionFormation} / OOP ${lastTactic.outOfPossessionFormation} | Mentality: ${lastTactic.mentality} | Style: ${lastTactic.styleName} | Patch 27.1.0 Effectiveness: ${lastTactic.tacticalEffectivenessScore}/100`,
    ];
    if (lastTactic.opponent) {
      tacLines.push(
        `Last Match: ${lastTactic.matchDate || ''} vs ${lastTactic.opponent}${lastTactic.score ? ` (${lastTactic.result || ''} ${lastTactic.score})` : ''}`.trim()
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
        `Team Instructions -> IP[${ipTi || 'Default'}] | Trans[${trTi || 'Default'}] | OOP[${oopTi || 'Default'}]`
      );
    }
    if (lastTactic.starters.length > 0) {
      const tacKey = buildTacticOverrideKey(lastTactic.tacticName || 'Club Tactic', 0);
      const isResolvedSource = (src?: string | null): boolean =>
        src === 'confirmed' ||
        src === 'dictionary_decoded' ||
        src === 'save_decoded' ||
        src === 'fingerprint_matched';
      const starterBits = lastTactic.starters.slice(0, 11).map((s, idx) => {
        const slotIdx = s.slotIndex ?? idx;
        const slotOv = roleOverrides.bySlot?.[`${tacKey}::${slotIdx}`];
        const ipBucket = getSlotPositionBucket(s.position);
        const oopBucket = getSlotPositionBucket(s.outOfPossessionPosition || s.position);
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
      tacLines.push(`Starters Used (auto-decoded from .fm save; ~ = inferred): ${starterBits.join(' | ')}`);
    }
    if (lastTactic.substitutes.length > 0) {
      tacLines.push(
        `Matchday Subs: ${lastTactic.substitutes
          .slice(0, 7)
          .map((sub) => `${sub.playerName}(${sub.position || 'Sub'}${sub.lastMatchRating != null ? `,${sub.lastMatchRating.toFixed(1)}rt` : ''})`)
          .join(' | ')}`
      );
    }
    if (lastTactic.tacticalEffectivenessNotes.length > 0) {
      tacLines.push(`Patch 27.1.0 Audit: ${lastTactic.tacticalEffectivenessNotes.slice(0, 3).join(' | ')}`);
    }
    const tacCompactLines = tacLines.filter(
      (line) => !line.startsWith('Matchday Subs: ') && !line.startsWith('Patch 27.1.0 Audit: ')
    );
    blocks.push({
      id: 'last_tactic',
      tier: 'P0',
      fullText: tacLines.join('\n'),
      compactText: tacCompactLines.join('\n'),
    });
  }

  // 3. Exact War Room Starting XI (Unified with InteractivePitchBuilder / TacticalWarRoom)
  const warRoomSolved = solveBestXi(solverPool, {
    shape: activeShape,
    customSlots,
    excludeInjured: true,
    excludeSuspended: true,
    activeSuspensions,
    nextCompetitionName,
  });

  const fullFitSolved = solveBestXi(solverPool, {
    shape: activeShape,
    customSlots,
    excludeInjured: false,
    excludeSuspended: false,
  });

  // Apply manual Pitch Builder playerId swaps on top of warRoomSolved.startingXI
  const effectiveWarRoomXi = warRoomSolved.startingXI.map((slot) => {
    const override = customSlots?.find((c) => c.slotId === slot.slotId);
    if (!override?.playerId) return slot;
    const manualPlayer = players.find((p) => p.id === override.playerId);
    if (!manualPlayer) return slot;
    return {
      ...slot,
      player: manualPlayer,
      ipRole: override.ipRole || slot.ipRole,
      oopRole: override.oopRole || slot.oopRole,
    };
  });

  if (
    state.activeLineupOverride &&
    state.activeLineupOverride.slots.length > 0
  ) {
    const ov = state.activeLineupOverride;
    const ovCompact = ov.slots
      .map(
        (s) =>
          `${s.slotId}:${s.playerName}(${s.ipRole}/${s.oopRole},C${s.condition ?? '?'}%)`
      )
      .join(' | ');
    blocks.push({
      id: 'war_room_xi',
      tier: 'P0',
      fullText: `=== ACTIVE PITCH BUILDER LINEUP OVERRIDE (${ov.shape}${ov.applyToAnalystOnly ? ' · Analyst-Only' : ''}) ===\n${ovCompact}`,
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
          `${s.label}:${s.player!.name}(${s.combinedFitPct}%,C${s.player!.condition ?? '?'}%)`
      )
      .join(' | ');
    const header =
      activeShape === '4-3-3 DM Wide'
        ? '=== WAR ROOM COMPUTED DUAL-PHASE 4-3-3 STARTING XI ==='
        : `=== WAR ROOM COMPUTED ${activeShape} STARTING XI ===`;
    blocks.push({
      id: 'war_room_xi',
      tier: 'P0',
      fullText: `${header}\nAvgFit:${warRoomSolved.averageFitPct}% | CB Lock: ${cbNames || 'N/A'}\n${xiCompact}`,
    });
  }

  // 4. 100%-Fit Full-Strength Best XI & Rotated B-Team
  if (fullFitSolved.startingXI.some((s) => s.player)) {
    const fullXiLine = fullFitSolved.startingXI
      .filter((s) => s.player)
      .map((s) => `${s.label}:${s.player!.name}(${s.player!.ability.toFixed(1)}★,${s.combinedFitPct}%)`)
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
  const ls = decoded?.leagueStanding;
  const transferAudit = buildSquadTransferAudit(
    players,
    saveDate,
    {
      balanceNum:
        hydratedFmSave?.canonicalBalanceNum ?? decoded?.finances?.balance ?? null,
      wagePayrollWeekly: decoded?.finances?.wagePayrollWeekly ?? null,
      wageBudgetWeekly: decoded?.finances?.wageBudgetWeekly ?? null,
      transferBudgetRemaining: decoded?.finances?.transferBudgetRemaining ?? null,
      balanceLabel: hydratedFmSave?.balanceLabel || balance,
      wageSpendLabel: hydratedFmSave?.wageComplianceLabel || wageSpend,
      monthlyBurnRate: hydratedFmSave?.financialRunway?.monthlyBurnRate ?? null,
    },
    hydratedFmSave?.divisionBenchmarks ?? null,
    {
      competitionName:
        ls?.competitionName ??
        hydratedFmSave?.divisionBenchmarks?.competitionName ??
        hydratedFmSave?.competitionRules?.competitionName ??
        null,
      leaguePosition: ls?.position ?? null,
      totalClubs:
        ls?.totalTeams ?? hydratedFmSave?.divisionBenchmarks?.clubCount ?? null,
      points: ls?.points ?? null,
      played: ls?.played ?? null,
      competitionRules: hydratedFmSave?.competitionRules ?? null,
      transferWindowOpen:
        typeof decoded?.transferWindows?.isOpen === 'boolean'
          ? decoded.transferWindows.isOpen
          : null,
      boardObjectiveSummary:
        hydratedFmSave?.governance?.boardObjectives?.[0]?.target ?? null,
      mentoringGroups: decoded?.mentoring ?? null,
      captainNames: [
        hydratedFmSave?.governance?.captaincy?.captainName,
        hydratedFmSave?.governance?.captaincy?.viceCaptainName,
      ].filter((n): n is string => Boolean(n && n.trim())),
    }
  );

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
      .map((w) => `${w.player.name}(${w.player.position},${formatWeeklyWage(w.player.wagePw)})`)
      .join(', ') || 'None';
  const hasDecodedCaptaincy = Boolean(
    hydratedFmSave?.governance?.captaincy &&
      (hydratedFmSave.governance.captaincy.captainUid != null ||
        hydratedFmSave.governance.captaincy.viceCaptainUid != null)
  );
  const scopeLine = hasDecodedCaptaincy
    ? 'Scope (fmsave 0.18.0): agreed future transfers/loans are not decoded — trust manager notes; captaincy armbands decoded from save.'
    : 'Scope (fmsave 0.18.0): agreed future transfers/loans & captaincy armbands are not decoded in this save — trust manager notes.';
  const calibrationLines: string[] = [
    `=== CLUB & LEAGUE LEVEL CALIBRATION + LOAN STRATEGY ===`,
    `Level: ${cal.clubTierLabel} | ${cal.standingContextLabel} | Starter Floor: ${transferAudit.tierBenchmarks.firstTeamStarterFloor.toFixed(1)}★ (Attrs >=${cal.starterAttrBaseline}/20, Standout >=${cal.standoutAttrBaseline}/20${cal.divisionMedianWeeklyWage ? `, DivMed £${cal.divisionMedianWeeklyWage}/wk` : ''})`,
    `Loans: In[${inLoanCodes}] · OutDev[${outDevNames} — Regular Starter + Recall] · WageRelief50-100%[${reliefNames}]`,
    scopeLine,
  ];
  if (transferAudit.tierBenchmarks.divisionDeficits.length > 0) {
    calibrationLines.push(
      `Div Gaps: ${transferAudit.tierBenchmarks.divisionDeficits.slice(0, 3).join(' | ')}`
    );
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
          n.players.length > 0 ||
          n.status === 'Need Signing' ||
          n.status === 'Promote Internal'
      )
      .map((n) => {
        const ranked = n.seniorPrimaryPlayers
          .slice(0, 3)
          .map((p, idx) => `#${idx + 1} ${p.name}(${p.ability.toFixed(1)}★,${formatAge(p.age)}y)`)
          .join(', ');
        const readyU21Note =
          n.firstTeamReadyYouthPlayers.length > 0
            ? `, +${n.firstTeamReadyYouthPlayers.length} ready U21 (${n.firstTeamReadyYouthPlayers
                .slice(0, 2)
                .map((p) => `${p.name} ${p.ability.toFixed(1)}★/${formatAge(p.age)}y`)
                .join(', ')})`
            : '';
        const academyNote =
          n.academyProspectPlayers.length > 0
            ? `, +${n.academyProspectPlayers.length} academy`
            : '';
        const coverNote =
          n.secondaryCoverPlayers.length > 0
            ? `, +${n.secondaryCoverPlayers.length} cover`
            : '';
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
          n.status === 'Overstocked'
      )
      .map((n) => `${n.code} (${n.status}: ${n.currentCount} senior, ${n.effectiveReadyCount} ready)`);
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
  const isSurplusPlayer = (p: PlayerRecord): boolean =>
    p.status === 'Surplus' ||
    /surplus/i.test(p.contractDetails?.promisedPlayingTime || '');

  const adviceById = new Map(
    transferAudit.playerAdvice.map((a) => [a.player.id, a])
  );

  const positionByName = new Map<string, string>(
    players.map((p) => [p.name.toLowerCase(), p.position])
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
            `${p.name}(${p.position},${formatWeeklyWage(p.wagePw)},${p.minutes}m,${p.goals}G/${p.xG.toFixed(2)}xG,${p.assists}A)`
        )
        .join(' | ')}`
    );
  }

  const sellList = transferAudit.playerAdvice.filter(
    (a) => a.verdict === 'Sell / Transfer List'
  );
  const appRecommendedOnlySales = sellList.filter(
    (a) => !isSurplusPlayer(a.player)
  );
  if (appRecommendedOnlySales.length > 0) {
    actionPlanLines.push(
      `APP ADVICE — Recommended to Sell (NOT Listed In-Game Yet): ${appRecommendedOnlySales
        .map((a) => {
          const succPart = formatYouthSuccessorPart(a.tags);
          return `${a.player.name}(${a.player.position},${formatWeeklyWage(a.player.wagePw)},InGame:${a.player.status}${succPart})`;
        })
        .join(' | ')}`
    );
  }
  const inGameListedWithYouth = sellList.filter((a) => isSurplusPlayer(a.player));
  if (inGameListedWithYouth.length > 0) {
    actionPlanLines.push(
      `Sell / Transfer List (Already Surplus In-Game): ${inGameListedWithYouth
        .map((a) => {
          const succPart = formatYouthSuccessorPart(a.tags);
          return `${a.player.name}(${a.player.position},${formatWeeklyWage(a.player.wagePw)},IN-GAME SURPLUS${succPart})`;
        })
        .join(' | ')}`
    );
  }

  const replaceList = transferAudit.playerAdvice.filter(
    (a) => a.verdict === 'Replace Before Selling'
  );
  if (replaceList.length > 0) {
    actionPlanLines.push(
      `Replace Before Selling: ${replaceList
        .map((a) => `${a.player.name}(${a.player.position},${formatWeeklyWage(a.player.wagePw)})`)
        .join(' | ')}`
    );
  }

  const promoteYouthList = transferAudit.playerAdvice.filter((a) =>
    a.tags.some((t) => t.startsWith('Promote to Backup'))
  );
  if (promoteYouthList.length > 0) {
    actionPlanLines.push(
      `Promote to Backup (DO NOT LOAN OUT): ${promoteYouthList
        .map((a) => {
          const tag = a.tags.find((t) => t.startsWith('Promote to Backup'))!;
          return `${a.player.name}(${a.player.position},${a.player.ability.toFixed(1)}★/${a.player.potential.toFixed(1)}★,${formatWeeklyWage(a.player.wagePw)},${tag})`;
        })
        .join(' | ')}`
    );
  }

  const protectList = transferAudit.playerAdvice.filter(
    (a) => a.verdict === 'Protect Youth Asset'
  );
  if (protectList.length > 0) {
    actionPlanLines.push(
      `Protect Youth Asset: ${protectList
        .map((a) => `${a.player.name}(${a.player.position},exp ${formatContractExpiry(a.player.expires)})`)
        .join(' | ')}`
    );
  }

  const renewList = transferAudit.playerAdvice.filter(
    (a) => a.verdict === 'Renew Now'
  );
  if (renewList.length > 0) {
    actionPlanLines.push(
      `Renew Now: ${renewList
        .map((a) => `${a.player.name}(${a.player.position},${formatWeeklyWage(a.player.wagePw)},exp ${formatContractExpiry(a.player.expires)})`)
        .join(' | ')}`
    );
  }

  const letExpireList = transferAudit.playerAdvice.filter(
    (a) => a.verdict === 'Let Expire'
  );
  if (letExpireList.length > 0) {
    actionPlanLines.push(
      `Let Expire: ${letExpireList
        .map((a) => `${a.player.name}(${a.player.position},${formatWeeklyWage(a.player.wagePw)},exp ${formatContractExpiry(a.player.expires)})`)
        .join(' | ')}`
    );
  }

  const loanList = transferAudit.playerAdvice.filter(
    (a) => a.verdict === 'Loan Out'
  );
  if (loanList.length > 0) {
    actionPlanLines.push(
      `Loan Out (Dev Loans — Lock Regular Starter + Recall Clause): ${loanList
        .map((a) => `${a.player.name}(${formatAge(a.player.age)}y,${a.player.ability.toFixed(1)}★/${a.player.potential.toFixed(1)}★,${a.primaryBucketCode})`)
        .join(' | ')}`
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
        line.startsWith('Loan Out')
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
      .map((a) => `${a.name}(JR${a.jumpingReach})`)
      .join(', ');
    const ltStr = setPiecePlan.leftFootTakers
      .slice(0, 2)
      .map((t) => `${t.name}(Cor${t.corners})`)
      .join(', ');
    const rtStr = setPiecePlan.rightFootTakers
      .slice(0, 2)
      .map((t) => `${t.name}(Cor${t.corners})`)
      .join(', ');
    const decodedSetPiecesLine = formatDecodedSetPiecesSummary(
      hydratedFmSave?.decodedPayload?.setPieces
    );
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
      .map(
        ({ raw, meta }) =>
          `${meta.code}:${raw.playerNames.slice(0, 2).join('>')}`
      )
      .join(' | ');

    const nextSeasonSlots = plannerSlots.filter((s) => (s.seasonOffset ?? 0) === 1);
    const nextSeasonMap = new Map<number, number>(
      nextSeasonSlots.map((s) => [s.slot, s.playerNames.length])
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
      : (decoded?.staff || []).map((s) => ({
          id: String(s.uid),
          name: s.name || MISSING_VALUE,
          role: s.role || MISSING_VALUE,
          age: s.age ?? NaN,
          nation: s.nation ?? MISSING_VALUE,
          wagePw: s.wagePw ?? null,
          expires: s.expires ?? MISSING_VALUE,
          secondaryJob: s.secondaryJob ?? null,
          jobRatings: s.jobRatings ?? null,
          scoutingKnowledge: Array.isArray(s.scoutingKnowledge)
            ? s.scoutingKnowledge
            : undefined,
          notes: '',
        }));
  if (effectiveStaff.length > 0) {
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
        const summary = formatStaffScoutingKnowledgeSummary(knowledgeList, 3);
        return summary ? `${st.name} (${summary})` : null;
      })
      .filter((entry): entry is string => Boolean(entry))
      .slice(0, 4);
    const staffPayrollLabel = formatWeeklyStaffPayroll(
      computeWeeklyStaffPayroll(effectiveStaff)
    );
    // Ratings come from the same staffRatings selectors the Staff tab renders, so the
    // Analyst cannot quote a different best coach/scout/physio than the UI.
    const ratedStaff = (effectiveStaff as StaffRecord[]).filter(
      (st) =>
        st.attributes && typeof st.attributes.attacking === 'number'
    );
    const departmentRatings = ratedStaff.slice(0, 8).map((st) => {
      const headline = getStaffHeadlineDisplay(st);
      const rating =
        headline.stars === null ? headline.label : `${headline.label} ${formatStars(headline.stars)}`;
      return `${st.name}(${classifyStaffDepartment(st)} — ${rating})`;
    });
    const departmentLeads =
      ratedStaff.length > 0
        ? buildUnifiedStaffMatrix(ratedStaff).map((row) => {
            const overload =
              row.leadUnitCount >= 3
                ? `, ${row.leadUnitCount} units overloaded`
                : '';
            return `${row.label}: ${row.leadStaffName} (${formatStars(row.stars)}${overload})`;
          })
        : [];
    // Staff payroll/ratings are UI-parity data, not an optional appendix: keep this P0 so
    // a dense squad cannot silently drop the Analyst's staff block. The compact form
    // retains payroll, unit leads, and the Preferred Job Affinity guardrail.
    const staffCompactText = `=== BACKROOM STAFF (${effectiveStaff.length}) ===\nWeekly Staff Payroll: ${staffPayrollLabel}${
      departmentLeads.length > 0
        ? `\nDepartment Leads: ${departmentLeads.join(' | ')}`
        : ''
    }${
      preferredJobs.length > 0
        ? `\n${PREFERRED_JOB_AFFINITY_CAPTION}: ${preferredJobs.slice(0, 4).join(' | ')}`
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
      }${
        departmentLeads.length > 0
          ? `\nDepartment Leads: ${departmentLeads.join(' | ')}`
          : ''
      }${
        preferredJobs.length > 0
          ? `\n${PREFERRED_JOB_AFFINITY_CAPTION}: ${preferredJobs.join(' | ')}`
          : ''
      }${
        staffKnowledgeNotes.length > 0
          ? `\nScouting Knowledge: ${staffKnowledgeNotes.join(' | ')}`
          : ''
      }`,
      compactText: staffCompactText,
    });
  }

  const inGameShortlist: RecruitmentTarget[] = decoded?.recruitmentTargets || [];
  const activeOffersLine = formatActiveTransferOffersSummary(decoded?.activeTransferOffers);
  if (
    inGameShortlist.length > 0 ||
    trackedTargets.length > 0 ||
    recruitmentCases.length > 0 ||
    activeOffersLine
  ) {
    const shortlistAudit = evaluateInGameShortlist({
      shortlistTargets: inGameShortlist.length > 0 ? inGameShortlist : trackedTargets,
      squadPlayers: players,
      audit: transferAudit,
      divisionBenchmarks: hydratedFmSave?.divisionBenchmarks ?? null,
      lastMatchTactic: lastTactic ?? null,
      transferBudgetRemaining: decoded?.finances?.transferBudgetRemaining ?? null,
    });
    const shortlistBlock = buildShortlistAnalystBlock({
      shortlistAudit,
      recruitmentCases,
      userQuery: state.userQuery,
      recentHistory: state.recentHistory,
    });
    const offersSuffix = activeOffersLine ? `\nActive Transfer Bids: ${activeOffersLine}` : '';
    blocks.push({
      id: 'recruitment',
      tier: shortlistBlock.tier,
      fullText: `${shortlistBlock.fullText}${offersSuffix}`,
      compactText: `${shortlistBlock.compactText}${offersSuffix}`,
    });
  }

  // 7. Match xG Momentum Analytics & Recent 5 Matches (placed before squad profiles so form is never trimmed)
  if (matches.length > 0) {
    const { seasons, currentSeason } = extractMatchSeasons(matches, saveDate);
    const activeSeasonScope =
      currentSeason !== 'ALL' ? currentSeason : deriveFootballSeasonLabel(saveDate);
    const scopeBreakdown = summarizeMatchesByScope(
      matches,
      activeSeasonScope !== 'Unknown Season' ? activeSeasonScope : undefined
    );

    const scopeLines: string[] = [];
    if (scopeBreakdown.competitive.played > 0) {
      scopeLines.push(
        `Competitive (${activeSeasonScope} League+Cup): ${formatBucketCompactSummary(scopeBreakdown.competitive)}`
      );
    }
    if (scopeBreakdown.league.played > 0) {
      scopeLines.push(
        `League Only (${activeSeasonScope}): ${formatBucketCompactSummary(scopeBreakdown.league)}`
      );
    }
    if (scopeBreakdown.cup.played > 0) {
      scopeLines.push(
        `Cup Only (${activeSeasonScope}): ${formatBucketCompactSummary(scopeBreakdown.cup)}`
      );
    }
    if (scopeBreakdown.friendly.played > 0) {
      scopeLines.push(
        `Friendlies Only (${activeSeasonScope} — DO NOT mix into competitive form): ${formatBucketCompactSummary(scopeBreakdown.friendly)}`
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
      (m) => classifyMatchCompetitionBucket(m.competition) !== 'friendly'
    );
    const recentToList =
      recentCompMatches.length > 0 ? recentCompMatches.slice(0, 6) : matches.slice(0, 5);
    const matchLines = recentToList.map((m) => {
      const tag = formatCompetitionBucketTag(classifyMatchCompetitionBucket(m.competition));
      const seasonTag = deriveFootballSeasonLabel(m.date);
      const outcomeSuffix = formatAnalystMatchOutcomeSuffix(m, matches);
      const xgPart =
        m.xGFor !== null && m.xGAgainst !== null
          ? ` xG ${m.xGFor.toFixed(2)}-${m.xGAgainst.toFixed(2)}`
          : '';
      const detailStats = formatCompactMatchStatsSummary(m);
      const detailPart = detailStats ? ` (${detailStats})` : '';
      return `[${tag} ${seasonTag}] ${m.date} ${m.opponent}(${m.venue}) ${m.result} ${m.score}${outcomeSuffix}${xgPart}${detailPart}`;
    });
    const matchHeader = '=== RECENT MATCHES & XG ANALYTICS (BY SEASON & COMPETITION) ===';
    const scopeBody = scopeLines.join('\n') || `Season Record: ${summary.played}GP`;
    const rollingXgLine = formatRollingXgTrendSummary(matches);
    const rollingSuffix = rollingXgLine ? `\n${rollingXgLine}` : '';
    blocks.push({
      id: 'recent_matches',
      tier: 'P1',
      fullText: `${matchHeader}\n${scopeBody}${rollingSuffix}\nRecent Results: ${matchLines.join(' | ')}`,
      compactText: `${matchHeader}\n${scopeBody}${rollingSuffix}\nRecent Results: ${matchLines.slice(0, 3).join(' | ')}`,
    });
  }

  // 7a. Decoded Club Training Schedule (when present in .fm save) — P2
  const trainingSummary = buildDecodedTrainingSummary(
    decoded?.training as Record<string, unknown> | null | undefined
  );
  if (trainingSummary) {
    blocks.push({
      id: 'training_schedule',
      tier: 'P2',
      fullText: `=== DECODED TRAINING SCHEDULE ===\n${trainingSummary.analystLine}`,
      compactText: `Training: ${trainingSummary.activeScheduleName || trainingSummary.analystLine}`,
    });
  }

  // 7a-ii. Play vs Instructions tactical alignment, Pressing Leaders & 3-tier Squad Depth verdicts (R107, R113) — P3
  const playVsInstr = buildPlayVsInstructionsReport(
    matches,
    hydratedFmSave?.lastMatchTactic ?? null,
    players
  );
  if (playVsInstr.hasEnoughData) {
    blocks.push({
      id: 'play_vs_instructions',
      tier: 'P3',
      fullText: `=== ${formatPlayVsInstructionsForAnalyst(playVsInstr)}`,
      compactText: `Play vs Instructions: ${playVsInstr.headline}`,
    });
  }

  if (players.length > 0) {
    const pressingBoard = buildSquadPressingLeaderboard(players, 5);
    const pressingLine = formatSquadPressingForAnalyst(pressingBoard);
    if (pressingLine) {
      blocks.push({
        id: 'pressing_leaders',
        tier: 'P3',
        fullText: `=== ${pressingLine}`,
        compactText: `Pressing: ${pressingBoard.headline}`,
      });
    }
    const threeTierDepth = buildThreeTierSquadDepth(players);
    blocks.push({
      id: 'three_tier_depth',
      tier: 'P3',
      fullText: `=== ${formatThreeTierDepthForAnalyst(threeTierDepth)}`,
      compactText: `3-Tier Depth: ${threeTierDepth.headline}`,
    });

    const mentoringPlan = buildMentoringOptimizationPlan(
      players,
      decoded?.mentoring || []
    );
    if (
      mentoringPlan.badInfluences.length > 0 ||
      mentoringPlan.recommendedGroups.length > 0 ||
      mentoringPlan.worthPromoting.length > 0
    ) {
      blocks.push({
        id: 'mentoring_optimizer',
        tier: 'P3',
        fullText: `=== ${formatMentoringPlanForAnalyst(mentoringPlan)}`,
        compactText: `Mentoring: ${mentoringPlan.headline}`,
      });
    }

    const seasonRecap = buildSeasonRecapReport({
      clubName: decoded?.meta?.clubName || clubName,
      saveDate: hydratedFmSave?.saveDateLabel || saveDate,
      players,
      matches,
      leagueStanding: decoded?.leagueStanding ?? null,
      bankBalance: decoded?.finances?.balance ?? null,
      runwayLabel: hydratedFmSave?.financialRunway?.status
        ? `Runway: ${hydratedFmSave.financialRunway.status}`
        : null,
    });
    if (seasonRecap.hasData) {
      blocks.push({
        id: 'season_recap_awards',
        tier: 'P3',
        fullText: `=== ${formatSeasonRecapForAnalyst(seasonRecap)}`,
        compactText: `Season Recap: ${seasonRecap.headline}`,
      });
    }
  }

  // 7b. Save-to-Save Journey Trajectory (when 2+ snapshots cached) — P0 Protected
  if (latestJourneyReport) {
    const jr = latestJourneyReport;
    const imp = jr.improved.slice(0, 4).map((i) => `${i.title}${i.deltaLabel ? ` (${i.deltaLabel})` : ''}`).join(' | ');
    const wor = jr.worsened.slice(0, 4).map((i) => `${i.title}${i.deltaLabel ? ` (${i.deltaLabel})` : ''}`).join(' | ');
    const note = jr.thingsToNote.slice(0, 3).map((i) => `${i.title}: ${i.detail}`).join(' | ');
    const fmtSigned = (n: number) => `${n >= 0 ? '+' : ''}${n}`;
    const topDeltas = jr.playerStatDeltas
      .slice(0, 4)
      .map(
        (p) =>
          `${p.name} (${fmtSigned(p.goalsDelta)}G/${fmtSigned(p.assistsDelta)}A/${fmtSigned(p.minutesDelta)}m${
            p.ratingTo != null ? `, ${p.ratingTo.toFixed(2)}rt` : ''
          })`
      )
      .join(', ');
    const compTo = jr.competitionComparison?.to;
    const compLine = compTo
      ? `Competition Split (${jr.toSeason}): League ${formatBucketCompactSummary(compTo.league)} | Cup ${formatBucketCompactSummary(compTo.cup)} | Friendlies ${formatBucketCompactSummary(compTo.friendly)}`
      : null;
    const clubPayrollPart =
      typeof jr.baseDiff.kpiDeltas.toClubWagePayrollWeekly === 'number' &&
      jr.baseDiff.kpiDeltas.toClubWagePayrollWeekly > 0
        ? `, Player Wage Bill £${jr.baseDiff.kpiDeltas.toClubWagePayrollWeekly.toLocaleString()}/wk`
        : '';
    const wageMissingPart =
      (jr.baseDiff.kpiDeltas.toWageMissingCount ?? 0) > 0
        ? `, ${jr.baseDiff.kpiDeltas.toWageMissingCount} players without decoded wage`
        : '';
    const kpiLine = `KPI Deltas: Squad ${jr.baseDiff.kpiDeltas.toSquadCount} (${jr.baseDiff.kpiDeltas.squadCountDelta >= 0 ? '+' : ''}${jr.baseDiff.kpiDeltas.squadCountDelta}), Avg ★ ${jr.baseDiff.kpiDeltas.toAvgAbility.toFixed(2)} (${jr.baseDiff.kpiDeltas.avgAbilityDelta >= 0 ? '+' : ''}${jr.baseDiff.kpiDeltas.avgAbilityDelta.toFixed(2)}★), Player Basic Wages £${jr.baseDiff.kpiDeltas.toTotalWagePw.toLocaleString()}/wk (${formatSignedCurrency(jr.baseDiff.kpiDeltas.totalWageDeltaPw)}/wk)${wageMissingPart}${clubPayrollPart}, Balance ${jr.baseDiff.kpiDeltas.fromBalance || '--'} -> ${jr.baseDiff.kpiDeltas.toBalance || '--'}`;
    const journeyHeader = `=== SAVE-TO-SAVE JOURNEY REPORT (${jr.fromDate} [${jr.fromSeason}] -> ${jr.toDate} [${jr.toSeason}], ${jr.timeline.length} saves${jr.sameSeason ? '' : ' — CROSS-SEASON'}) ===`;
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

  // 8. First-Team & Key Squad Profiles with FULL Season Stats, Wages, Standing, PosFam & Transfer Verdict (zero raw CA/PA)
  const queryLower = (state.userQuery || '').trim().toLowerCase();
  const isMentionedInQuery = (p: PlayerRecord): boolean => {
    if (!queryLower) return false;
    const fullLower = p.name.trim().toLowerCase();
    if (fullLower.length >= 3 && queryLower.includes(fullLower)) return true;
    const parts = fullLower.split(/\s+/).filter(Boolean);
    const surname = parts[parts.length - 1] || '';
    if (surname.length >= 4) {
      const escaped = surname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(queryLower)) return true;
    }
    return false;
  };

  const sortedSquad = [...players].sort((a, b) => {
    const unitA = a.teamSlot === undefined || a.teamSlot === 0 ? 0 : 1;
    const unitB = b.teamSlot === undefined || b.teamSlot === 0 ? 0 : 1;
    const hasAction = (p: PlayerRecord) => {
      const adv = adviceById.get(p.id);
      return adv && (adv.verdict !== 'Hold' || adv.tags.some((t) => t.startsWith('Promote to Backup')))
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

  const queriedPlayers = queryLower
    ? sortedSquad.filter((p) => isMentionedInQuery(p))
    : [];
  const xiPlayerIds = new Set(
    effectiveWarRoomXi
      .map((s) => s.player?.id)
      .filter((id): id is string => Boolean(id))
  );
  const promiseRiskNames = new Set(
    (gov?.playerPromiseAudits ?? [])
      .filter((a) => a.status === 'breached' || a.status === 'at_risk')
      .map((a) => a.playerName.toLowerCase())
  );
  const suspendedIds = new Set(
    players
      .filter((p) =>
        activeSuspensions.some(
          (b) =>
            (typeof p.uid === 'number' && b.playerUid === p.uid) ||
            (b.playerName && b.playerName.toLowerCase() === p.name.toLowerCase())
        )
      )
      .map((p) => p.id)
  );

  // Deterministic squad priority ordering:
  // 1) Explicitly queried players -> 2) Active War Room XI starters -> 3) Promised/banned/injured/surplus/promoted -> 4) Remaining squad
  const seenIds = new Set<string>();
  const orderedSquadPool: PlayerRecord[] = [];
  const pushUnique = (list: PlayerRecord[]) => {
    for (const p of list) {
      if (!seenIds.has(p.id)) {
        seenIds.add(p.id);
        orderedSquadPool.push(p);
      }
    }
  };
  pushUnique(queriedPlayers);
  pushUnique(sortedSquad.filter((p) => xiPlayerIds.has(p.id)));
  pushUnique(
    sortedSquad.filter((p) => {
      const adv = adviceById.get(p.id);
      return (
        suspendedIds.has(p.id) ||
        p.status === 'Injured' ||
        isSurplusPlayer(p) ||
        promiseRiskNames.has(p.name.toLowerCase()) ||
        Boolean(adv?.tags.some((t) => t.startsWith('Promote to Backup')))
      );
    })
  );
  pushUnique(sortedSquad);
  // Priority-ordered head of the pool. This is the ONLY squad table in the prompt, so the header
  // states the pool size and the block counts anything it omits.
  const profiledSquad = orderedSquadPool.slice(0, SQUAD_PROFILE_LIMIT);

  // Best Fit % must be the number the UI shows on the player card, so it is read from the exact
  // selector behind PlayerDetailModal.tsx rather than re-scored here.
  const bestFitById = new Map<string, number>();
  for (const p of profiledSquad) {
    const best = analyzePlayerCard(p, players).bestIpRole;
    if (best) bestFitById.set(p.id, best.fitPct);
  }

  const squadLines = profiledSquad.map((p) => {
    const a = p.attributes;
    const pBans = activeSuspensions.filter(
      (b) =>
        (typeof p.uid === 'number' && b.playerUid === p.uid) ||
        (b.playerName && b.playerName.toLowerCase() === p.name.toLowerCase())
    );
    const blocksNext = pBans.some((b) =>
      isSuspensionActiveForCompetition(b, nextCompetitionName)
    );
    const banTag = blocksNext
      ? ' [BANNED]'
      : pBans.length > 0
        ? ' [CUP-BAN]'
        : '';
    const injTag = p.status === 'Injured' ? ' [INJ]' : '';
    const trialTag = p.onTrial ? ' [ON TRIAL]' : '';
    const unitTag =
      p.teamSlot && p.teamSlot > 0
        ? p.squadUnit === 'U18'
          ? '[U18]'
          : p.squadUnit === 'U21'
            ? '[U21]'
            : '[RES]'
        : '';
    const standing = p.onTrial
      ? 'TRIAL'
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
              isSurplusPlayer(p) ? 'InGameSurplus:Sell' : 'AppAdvice:Sell'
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
      ? `${p.apps || '0'}/${p.minutes}m ${p.goals}G(${(p.xG || 0).toFixed(2)}xG) ${p.assists}A(${(p.xA || 0).toFixed(2)}xA) ${typeof p.rating === 'number' && p.rating > 0 ? `${p.rating.toFixed(2)}rt` : `${MISSING_VALUE}rt`}`
      : `STATS ${MISSING_VALUE}`;
    const bestFit = bestFitById.get(p.id);
    const bestFitStr = bestFit !== undefined ? `BF${bestFit}%` : `BF${MISSING_VALUE}`;
    // Badges, traits and Last-5 form live only here now that the import prompt no longer
    // repeats a second squad table.
    const badgeStr =
      p.scoutBadges && p.scoutBadges.length > 0
        ? `|B[${p.scoutBadges.slice(0, 3).join('/')}]`
        : '';
    const traitStr =
      p.traits && p.traits.length > 0 ? `|T[${p.traits.slice(0, 3).join('/')}]` : '';
    const formStr = p.last5Form
      ? `|L5 ${p.last5Form.averageRating}(${p.last5Form.trend})`
      : '';
    const hgStr = p.homeGrownClub ? '|HGC' : p.homeGrownNation ? '|HGN' : '';
    const isGkOrHasSaves =
      p.position.toUpperCase().startsWith('GK') ||
      (typeof p.savesTotal === 'number' && p.savesTotal > 0);
    const gkXgpStr =
      isGkOrHasSaves &&
      typeof p.xGPrevented === 'number' &&
      Number.isFinite(p.xGPrevented)
        ? `|xGP${p.xGPrevented >= 0 ? '+' : ''}${p.xGPrevented.toFixed(2)}`
        : '';
    const pressingSummary = formatPlayerPressingSummary(p);
    const pressingStr = pressingSummary ? `|Pr:${pressingSummary}` : '';
    const captainTag = p.isCaptain ? '|C' : p.isViceCaptain ? '|VC' : '';
    const trainingPlan = formatPlayerTrainingPlanBadge(p);
    const trainingStr = trainingPlan ? `|Tr:${trainingPlan}` : '';
    return `${p.name}${unitTag}|${p.position}|${formatAge(p.age)}y|${p.ability.toFixed(1)}★/${p.potential.toFixed(1)}★|${standing}|${formatWeeklyWage(p.wagePw)}|${formatShortContractExpiry(p.expires)}|C${p.condition ?? '?'}%|${bestFitStr}|${posFamStr ? `${posFamStr}|` : ''}${statsStr}${gkXgpStr}${pressingStr}${trainingStr}|P${a.pace}S${a.stamina}J${a.jumpingReach}Pa${a.passing}F${a.finishing}T${a.tackling}D${a.decisions}W${a.workRate}${badgeStr}${traitStr}${formStr}${hgStr}${shortVerdict}${captainTag}${trialTag}${banTag}${injTag}`;
  });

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

  blocks.push({
    id: 'squad_profiles',
    tier: 'P0',
    fullText: `${squadProfileHeader}\n${squadLines.join('\n')}`,
    renderToFit: renderSquadProfilesToFit,
  });

  // 9. Live FM27 Knowledge Hub Grounding (R123 — driven by userQuery + live save signals)
  const hasExplicitQuery = Boolean(state.userQuery && state.userQuery.trim().length > 0);
  const knowledgeSignals = {
    hasTacticalMismatch:
      playVsInstr.overallStatus === 'mismatch' ||
      playVsInstr.overallStatus === 'drifting',
    hasPressingIssue: playVsInstr.checks.some(
      (c) => c.id === 'pressing' && (c.status === 'mismatch' || c.status === 'drifting')
    ),
    hasMentoringBadInfluences: blocks.some(
      (b) => b.id === 'mentoring_optimizer' && /Bad-Influence|Bad Influence/i.test(b.fullText)
    ),
    hasContractOrWagePressure:
      (hydratedFmSave?.governance?.pendingContractRenewals?.length ?? 0) > 0 ||
      (hydratedFmSave?.governance?.agentContractDiscussions?.length ?? 0) > 0 ||
      transferAudit.expiringWithin12mCount >= 3,
    hasPromiseOrMoraleRisk: (gov?.promisesAtRiskCount ?? 0) > 0,
    hasSetPieceRoutines: Boolean(
      formatDecodedSetPiecesSummary(hydratedFmSave?.decodedPayload?.setPieces)
    ),
  };
  const knowledgeBlock = buildLiveKnowledgeGroundingBlock({
    userQuery: state.userQuery,
    signals: knowledgeSignals,
    maxEntries: hasExplicitQuery ? 2 : 1,
    maxChars: hasExplicitQuery ? 900 : 480,
  });
  if (knowledgeBlock) {
    const compactKnowledgeBlock =
      buildLiveKnowledgeGroundingBlock({
        userQuery: state.userQuery,
        signals: knowledgeSignals,
        maxEntries: 1,
        maxChars: 420,
      }) ?? undefined;
    blocks.push({
      id: 'fm27_knowledge_grounding',
      tier: hasExplicitQuery ? 'P1' : 'P2',
      fullText: knowledgeBlock,
      compactText: compactKnowledgeBlock,
    });
  }

  // Active Manager Playbook (R140): injects the user's selected template or custom
  // tactical philosophy & club aims into every live AI Analyst conversation.
  const activePlaybook = getActivePlaybook();
  blocks.push({
    id: 'personal_playbook',
    tier: 'P3',
    fullText: formatActivePlaybookForAnalyst(activePlaybook, 700),
    compactText: formatActivePlaybookForAnalyst(activePlaybook, 240),
  });

  // Verified FM27 Agent Quotes (R142): 0 chars when empty; injects manager-logged
  // interest, deal type, and quoted wage/fee for shortlisted targets into Analyst context.
  const storedAgentQuotes = readShortlistAgentQuotes();
  const agentQuotesBlock = formatAgentQuotesForAnalyst(
    inGameShortlist,
    storedAgentQuotes,
    650
  );
  if (agentQuotesBlock) {
    blocks.push({
      id: 'shortlist_agent_quotes',
      tier: 'P3',
      fullText: agentQuotesBlock,
      compactText:
        formatAgentQuotesForAnalyst(inGameShortlist, storedAgentQuotes, 260) ||
        undefined,
    });
  }

  // Meta scores are ranked across the FULL pool, not the 26 profiled players: otherwise the
  // squad's highest-meta player can be missing from the prompt's "top" list entirely.
  const researchBlock = buildAiResearchContextBlock({
    clubName: clubName || 'Club',
    players,
    includeMeta: true,
    includeDualPhase: true,
  });

  blocks.push({
    id: 'ai_research',
    tier: 'P3',
    fullText: researchBlock,
    renderToFit: (avail) =>
      avail > 180 ? researchBlock.slice(0, avail).trimEnd() : '',
  });

  return assemblePriorityBudgetedContext(
    blocks,
    MAX_LIVE_ANALYST_CONTEXT_CHARS,
    LIVE_ANALYST_SOFT_MAX_CHARS
  );
}

/**
 * Formats the multi-turn conversation history so the Tactical Analyst remembers
 * every question, tactical debate, player role change, screenshot audit, and
 * action plan from earlier turns in the session.
 */
export function buildConversationTranscript(
  turns: AnalystChatHistoryTurn[],
  maxTurns = 14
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

    const parts: string[] = [];
    if (t.screenDetected) {
      parts.push(`[Detected Context: ${t.screenDetected} | In-Game Date: ${t.inGameDate || '--'}]`);
    }
    if (t.analysisMarkdown) {
      parts.push(t.analysisMarkdown);
    }
    if (t.sourceCitations && t.sourceCitations.length > 0) {
      parts.push(`Sources: ${t.sourceCitations.join('; ')}`);
    }
    if (t.immediateClicks && t.immediateClicks.length > 0) {
      parts.push(
        `3 Immediate Clicks Recommended:\n${t.immediateClicks
          .map((c, idx) => `${idx + 1}. ${c}`)
          .join('\n')}`
      );
    }
    if (t.playerUpdatesApplied && t.playerUpdatesApplied.length > 0) {
      parts.push(
        `[Squad DB Updated: ${t.playerUpdatesApplied.slice(0, 10).join(', ')}]`
      );
    }

    const combined = parts.join('\n\n').trim();
    return {
      role: 'assistant',
      text:
        combined.length > 5500 ? `${combined.slice(0, 5500)}…` : combined,
    };
  });
}

/**
 * Applies structured player updates returned by the Tactical Analyst during chat
 * (including IP/OOP tactical role changes, squad status changes, condition, stats, and notes).
 */
export function applyAnalystPlayerUpdates(
  players: PlayerRecord[],
  updates: ExtendedPlayerAutoUpdate[]
): { updatedPlayers: PlayerRecord[]; matchedNames: string[] } {
  if (!updates || updates.length === 0 || players.length === 0) {
    return { updatedPlayers: players, matchedNames: [] };
  }

  const matchedNames: string[] = [];

  const normName = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();

  // Resolve each update to at most ONE best-matching squad player so shared surnames never collide
  const updateByPlayerId = new Map<string, ExtendedPlayerAutoUpdate>();
  for (const u of updates) {
    if (!u.name) continue;
    const target = normName(u.name);
    if (!target) continue;

    // 1. Exact full-name match
    let matched = players.find((p) => normName(p.name) === target);

    // 2. Unique full-name containment match (only when target is >= 4 chars)
    if (!matched && target.length >= 4) {
      const containMatches = players.filter((p) => {
        const pNorm = normName(p.name);
        return pNorm.includes(target) || target.includes(pNorm);
      });
      if (containMatches.length === 1) {
        matched = containMatches[0];
      }
    }

    // 3. Unique exact surname match (surname >= 4 chars and only one player has that surname)
    if (!matched) {
      const targetParts = target.split(/\s+/).filter(Boolean);
      const targetLast = targetParts[targetParts.length - 1] || '';
      if (targetLast.length >= 4) {
        const surnameMatches = players.filter((p) => {
          const pParts = normName(p.name).split(/\s+/).filter(Boolean);
          const pLast = pParts[pParts.length - 1] || '';
          return pLast === targetLast;
        });
        if (surnameMatches.length === 1) {
          matched = surnameMatches[0];
        }
      }
    }

    if (matched) {
      updateByPlayerId.set(matched.id, u);
    }
  }

  const updatedPlayers = players.map((player) => {
    const match = updateByPlayerId.get(player.id);
    if (!match) return player;

    if (!matchedNames.includes(player.name)) {
      matchedNames.push(player.name);
    }

    const addGoals =
      typeof match.goalsAdded === 'number' && !Number.isNaN(match.goalsAdded)
        ? match.goalsAdded
        : 0;
    const addAssists =
      typeof match.assistsAdded === 'number' &&
      !Number.isNaN(match.assistsAdded)
        ? match.assistsAdded
        : 0;
    const addMinutes =
      typeof match.minutesAdded === 'number' &&
      !Number.isNaN(match.minutesAdded)
        ? match.minutesAdded
        : 0;

    const validStatuses: Array<PlayerRecord['status']> = [
      'Starter',
      'Rotation',
      'Youth',
      'Surplus',
      'Injured',
    ];
    const nextStatus =
      match.status && validStatuses.includes(match.status)
        ? match.status
        : player.status;

    return {
      ...player,
      rating:
        typeof match.rating === 'number' &&
        !Number.isNaN(match.rating) &&
        match.rating > 0
          ? match.rating
          : player.rating,
      goals: player.goals + addGoals,
      assists: player.assists + addAssists,
      minutes: player.minutes + addMinutes,
      apps: addMinutes > 0 ? `${player.apps} (+1)` : player.apps,
      ipRole:
        match.ipRole && match.ipRole.trim().length > 0
          ? match.ipRole.trim()
          : player.ipRole,
      oopRole:
        match.oopRole && match.oopRole.trim().length > 0
          ? match.oopRole.trim()
          : player.oopRole,
      status: nextStatus,
      condition:
        typeof match.condition === 'number' &&
        match.condition >= 1 &&
        match.condition <= 100
          ? match.condition
          : player.condition,
      notes:
        match.notes && match.notes.trim().length > 0
          ? match.notes.trim()
          : player.notes,
    };
  });

  return { updatedPlayers, matchedNames };
}
