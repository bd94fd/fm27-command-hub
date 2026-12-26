/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Query-aware In-Game FM27 Shortlist formatter for the live Tactical Analyst context.
 * Ensures shortlist players always carry their real decoded attributes (never invented defaults),
 * promotes the shortlist block to P0 when the manager (or recent chat history) asks about
 * shortlisted players, and highlights/sorts by any requested attribute (e.g. stamina, pace).
 */

import type { PlayerRecord, RecruitmentCase } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ShortlistAuditSummary, ShortlistTargetAdvice } from './shortlistAdviceEngine';
import {
  getAgentQuoteForTarget,
  getShortlistUnavailableReason,
  type ShortlistAgentQuoteMap,
} from './shortlistAgentQuotes';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatCompactCurrency,
  formatCompactWeeklyWageOrZero,
  type CurrencySymbol,
} from './formatting';
import { formatAge } from './displayValue';
import { readStrictTargetAttribute } from './attributeValidity';
import { evaluateTargetEligibility, type FifaEligibilityContext } from './fifaEligibility';
import { formatOptionalShortlistWage } from './analystContextGuards';
import { isShortlistLoanCandidate } from './shortlistBidRealism';
import type { WindowTransferPlan } from './windowTransferPlanner';

export type ShortlistAttributeKey = keyof PlayerRecord['attributes'];

export interface ShortlistAttributeSpec {
  key: ShortlistAttributeKey;
  shortLabel: string;
  displayName: string;
}

export interface ShortlistQueryContext {
  isShortlistFocused: boolean;
  requestedAttributes: ShortlistAttributeSpec[];
}

export interface ShortlistAnalystBlockResult {
  tier: 'P0' | 'P1';
  fullText: string;
  compactText?: string;
}

const CORE_ATTR_KEYS = new Set<ShortlistAttributeKey>([
  'pace',
  'stamina',
  'jumpingReach',
  'passing',
  'finishing',
  'tackling',
  'decisions',
  'workRate',
]);

const ATTRIBUTE_PATTERNS: Array<{
  pattern: RegExp;
  spec: ShortlistAttributeSpec;
}> = [
  { pattern: /\bstamina\b/i, spec: { key: 'stamina', shortLabel: 'S', displayName: 'Stamina' } },
  {
    pattern: /\bpace\b|\bfast\b|\bquick\b|\bspeed\b/i,
    spec: { key: 'pace', shortLabel: 'P', displayName: 'Pace' },
  },
  {
    pattern: /\bacceleration\b|\baccel\b/i,
    spec: { key: 'acceleration', shortLabel: 'Acc', displayName: 'Acceleration' },
  },
  {
    pattern: /\bjumping(?:\s+reach)?\b|\baerial\b/i,
    spec: { key: 'jumpingReach', shortLabel: 'J', displayName: 'Jumping Reach' },
  },
  { pattern: /\bpassing\b/i, spec: { key: 'passing', shortLabel: 'Pa', displayName: 'Passing' } },
  {
    pattern: /\bfinishing\b/i,
    spec: { key: 'finishing', shortLabel: 'F', displayName: 'Finishing' },
  },
  { pattern: /\btackling\b/i, spec: { key: 'tackling', shortLabel: 'T', displayName: 'Tackling' } },
  {
    pattern: /\bdecisions?\b/i,
    spec: { key: 'decisions', shortLabel: 'D', displayName: 'Decisions' },
  },
  {
    pattern: /\bwork\s*rate\b/i,
    spec: { key: 'workRate', shortLabel: 'W', displayName: 'Work Rate' },
  },
  {
    pattern: /\bdetermination\b/i,
    spec: { key: 'determination', shortLabel: 'Det', displayName: 'Determination' },
  },
  {
    pattern: /\bfirst\s*touch\b/i,
    spec: { key: 'firstTouch', shortLabel: 'FT', displayName: 'First Touch' },
  },
  {
    pattern: /\boff\s*the\s*ball\b/i,
    spec: { key: 'offTheBall', shortLabel: 'OTB', displayName: 'Off The Ball' },
  },
  {
    pattern: /\bcomposure\b/i,
    spec: { key: 'composure', shortLabel: 'Cmp', displayName: 'Composure' },
  },
  { pattern: /\bvision\b/i, spec: { key: 'vision', shortLabel: 'Vis', displayName: 'Vision' } },
  {
    pattern: /\banticipation\b/i,
    spec: { key: 'anticipation', shortLabel: 'Ant', displayName: 'Anticipation' },
  },
  {
    pattern: /\bconcentration\b/i,
    spec: { key: 'concentration', shortLabel: 'Cnt', displayName: 'Concentration' },
  },
  {
    pattern: /\bpositioning\b/i,
    spec: { key: 'positioning', shortLabel: 'Pos', displayName: 'Positioning' },
  },
  {
    pattern: /\bteamwork\b/i,
    spec: { key: 'teamwork', shortLabel: 'Tea', displayName: 'Teamwork' },
  },
  { pattern: /\bbravery\b/i, spec: { key: 'bravery', shortLabel: 'Bra', displayName: 'Bravery' } },
  {
    pattern: /\baggression\b/i,
    spec: { key: 'aggression', shortLabel: 'Agg', displayName: 'Aggression' },
  },
  { pattern: /\bflair\b/i, spec: { key: 'flair', shortLabel: 'Fla', displayName: 'Flair' } },
  {
    pattern: /\bleadership\b/i,
    spec: { key: 'leadership', shortLabel: 'Ldr', displayName: 'Leadership' },
  },
  {
    pattern: /\bstrength\b|\bstrong\b/i,
    spec: { key: 'strength', shortLabel: 'Str', displayName: 'Strength' },
  },
  {
    pattern: /\bnatural\s*fitness\b/i,
    spec: { key: 'naturalFitness', shortLabel: 'Nat', displayName: 'Natural Fitness' },
  },
  { pattern: /\bagility\b/i, spec: { key: 'agility', shortLabel: 'Agi', displayName: 'Agility' } },
  { pattern: /\bbalance\b/i, spec: { key: 'balance', shortLabel: 'Bal', displayName: 'Balance' } },
  {
    pattern: /\bcrossing\b/i,
    spec: { key: 'crossing', shortLabel: 'Cro', displayName: 'Crossing' },
  },
  {
    pattern: /\bdribbling\b/i,
    spec: { key: 'dribbling', shortLabel: 'Dri', displayName: 'Dribbling' },
  },
  { pattern: /\bheading\b/i, spec: { key: 'heading', shortLabel: 'Hea', displayName: 'Heading' } },
  { pattern: /\bmarking\b/i, spec: { key: 'marking', shortLabel: 'Mar', displayName: 'Marking' } },
  {
    pattern: /\btechnique\b/i,
    spec: { key: 'technique', shortLabel: 'Tec', displayName: 'Technique' },
  },
  {
    pattern: /\blong\s*shots?\b/i,
    spec: { key: 'longShots', shortLabel: 'Lon', displayName: 'Long Shots' },
  },
  {
    pattern: /\breflexes\b/i,
    spec: { key: 'reflexes', shortLabel: 'Ref', displayName: 'Reflexes' },
  },
  {
    pattern: /\bhandling\b/i,
    spec: { key: 'handling', shortLabel: 'Han', displayName: 'Handling' },
  },
  {
    pattern: /\baerial\s*reach\b/i,
    spec: { key: 'aerialReach', shortLabel: 'Aer', displayName: 'Aerial Reach' },
  },
  {
    pattern: /\bone\s*on\s*ones?\b/i,
    spec: { key: 'oneOnOnes', shortLabel: '1v1', displayName: 'One On Ones' },
  },
  {
    pattern: /\bcommand\s*of\s*area\b/i,
    spec: { key: 'commandOfArea', shortLabel: 'Cmd', displayName: 'Command Of Area' },
  },
];

const SHORTLIST_INTENT_PATTERN =
  /\b(shortlist(?:ed|s)?|transfer\s*targets?|recruitment|scouted|free\s*agents?|loan\s*(?:targets?|realism|strategy|options?)|realistic\s*loans?|window\s*(?:transfer\s*)?plan|transfer\s*plan|bid\s*realism|opening\s*bid|walk-?away(?:\s*cap)?|signing\s*willingness|willingness|signings?|who\s+(?:should|can|could)\s+(?:i|we)\s+(?:sign|loan)|bring\s+in|targets?\s+(?:on|in|for))\b/i;

/**
 * Detects whether the current turn or recent conversation is about the shortlist / recruitment
 * targets, and extracts any specific FM27 attributes the manager asked about (e.g. stamina).
 * Checking recent history ensures short follow-ups like "names" or "which ones?" keep shortlist
 * focus and attribute sorting active.
 */
export function detectShortlistQueryContext(
  userQuery?: string,
  recentHistory?: Array<{ role: 'user' | 'assistant'; text: string }>,
): ShortlistQueryContext {
  const current = (userQuery || '').trim();
  const tailHistory = (recentHistory || []).slice(-4);
  const recentUserTexts = [
    current,
    ...tailHistory.filter((t) => t.role === 'user').map((t) => t.text),
  ].filter(Boolean);
  const combinedForIntent = [current, ...tailHistory.map((t) => t.text)].filter(Boolean).join('\n');

  const isShortlistFocused = SHORTLIST_INTENT_PATTERN.test(combinedForIntent);

  const requestedAttributes: ShortlistAttributeSpec[] = [];
  const seen = new Set<ShortlistAttributeKey>();
  const attrSearchText = recentUserTexts.join('\n');
  for (const entry of ATTRIBUTE_PATTERNS) {
    if (!seen.has(entry.spec.key) && entry.pattern.test(attrSearchText)) {
      seen.add(entry.spec.key);
      requestedAttributes.push(entry.spec);
    }
  }

  return { isShortlistFocused, requestedAttributes };
}

/**
 * Reads a real decoded 1–20 attribute from a RecruitmentTarget without inventing defaults.
 * Falls back only to legacy summary keys (`keyPace`, `keyStamina`, `keyVision`, `keyDecision`).
 */
export function readShortlistTargetAttribute(
  target: RecruitmentTarget,
  key: ShortlistAttributeKey,
): number | null {
  return readStrictTargetAttribute(target.attributes, key);
}

/**
 * Formats compact decision attributes matching `squad_profiles` (`P/S/J/Pa/F/T/D/W`),
 * plus any extra attribute specifically requested by the manager. Missing attributes are
 * omitted rather than defaulted to 0 or 10.
 */
export function formatShortlistTargetAttributes(
  target: RecruitmentTarget,
  extraAttrs: ShortlistAttributeSpec[] = [],
): string {
  const coreOrder: Array<{ key: ShortlistAttributeKey; label: string }> = [
    { key: 'pace', label: 'P' },
    { key: 'stamina', label: 'S' },
    { key: 'jumpingReach', label: 'J' },
    { key: 'passing', label: 'Pa' },
    { key: 'finishing', label: 'F' },
    { key: 'tackling', label: 'T' },
    { key: 'decisions', label: 'D' },
    { key: 'workRate', label: 'W' },
  ];

  const parts: string[] = [];
  for (const item of coreOrder) {
    const val = readShortlistTargetAttribute(target, item.key);
    if (val !== null) {
      parts.push(`${item.label}${val}`);
    }
  }

  for (const extra of extraAttrs) {
    if (CORE_ATTR_KEYS.has(extra.key)) continue;
    const val = readShortlistTargetAttribute(target, extra.key);
    if (val !== null) {
      parts.push(`${extra.shortLabel}${val}`);
    }
  }

  return parts.length > 0 ? parts.join('') : 'Attrs:--';
}

function formatEligibilityAnalystSuffix(
  target: RecruitmentTarget,
  eligibilityContext?: FifaEligibilityContext,
  separator: '|' | ',' = '|',
): string {
  const eligibility = evaluateTargetEligibility(target, eligibilityContext);
  const parts: string[] = [];
  if (eligibility.hasDualNationality && target.secondNationality) {
    parts.push(`Dual:${target.secondNationality.trim()}`);
  }
  if (eligibility.isBlockedForeignU18) {
    parts.push(
      eligibility.eligibleFromLabel
        ? `ForeignU18(Joins ${eligibility.eligibleFromLabel})`
        : 'ForeignU18(Blocked<18)',
    );
  } else if (eligibility.mayMoveAsEuMinor) {
    parts.push('EU16+Eligible');
  }
  if (eligibility.needsNoWorkPermit) {
    parts.push('NoWP');
  } else if (eligibility.hasEuEeaPassport) {
    parts.push('EU/EEA');
  }
  return parts.length > 0 ? `${separator}${parts.join(',')}` : '';
}

export function formatShortlistRealismTokens(
  item: ShortlistTargetAdvice,
  separator: '|' | ',' = '|',
  md = false,
): string {
  const parts: string[] = [];
  if (
    (isShortlistLoanCandidate(item) || item.budget.dealRoute === 'loan_option') &&
    item.loanRealism
  ) {
    parts.push(md ? `Loan: **${item.loanRealism.verdict}**` : `Loan:${item.loanRealism.verdict}`);
  }
  if (item.willingness && item.willingness.verdict !== 'Unknown') {
    parts.push(`${md ? 'Willingness: ' : 'Will:'}${item.willingness.verdict}`);
  }
  const bid = item.bidEstimate;
  if (item.budget.dealRoute === 'cash_fee' && bid?.openingBidLabel && bid?.walkAwayLabel) {
    parts.push(
      md
        ? `Est. Bid ${bid.openingBidLabel} (walk-away ${bid.walkAwayLabel})`
        : `Bid:${bid.openingBidLabel}-${bid.walkAwayLabel}`,
    );
  } else if (bid?.u24TribunalWarning) {
    parts.push(md ? 'U24 Tribunal Warning' : 'U24Tribunal');
  }
  const sep = md ? ' · ' : separator;
  return parts.length > 0 ? `${sep}${parts.join(sep)}` : '';
}

export function countRealisticLoanCandidates(items: readonly ShortlistTargetAdvice[]): {
  loanCandidateCount: number;
  realisticLoanCount: number;
  hasLoanRealism: boolean;
} {
  let loanCandidateCount = 0;
  let realisticLoanCount = 0;
  let hasLoanRealism = false;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (isShortlistLoanCandidate(item)) {
      loanCandidateCount += 1;
      if (item.loanRealism) {
        hasLoanRealism = true;
        if (item.loanRealism.verdict === 'Realistic') {
          realisticLoanCount += 1;
        }
      }
    }
  }
  return { loanCandidateCount, realisticLoanCount, hasLoanRealism };
}

export function formatWindowTransferPlanLines(
  plan: WindowTransferPlan,
  focused: boolean,
  offlineMarkdown = false,
): string[] {
  if (plan.slots.length === 0) return [];
  const cs = plan.currencySymbol;
  const remCash =
    plan.remainingRoom.transferCash !== null
      ? formatCompactCurrency(plan.remainingRoom.transferCash, cs)
      : '--';
  const remWage =
    plan.remainingRoom.weeklyWageRoom !== null
      ? formatCompactWeeklyWageOrZero(plan.remainingRoom.weeklyWageRoom, cs)
      : '--';

  if (!focused) {
    const picks = plan.slots
      .slice(0, 4)
      .map((slot) => `${slot.bucketCode}:${slot.picked ? slot.picked.playerName : 'Unfilled'}`)
      .join(' | ');
    const more = plan.slots.length > 4 ? ` (+${plan.slots.length - 4})` : '';
    return [
      `Window Plan (${plan.budgetStatusLabel} · ${plan.filledSlotCount}/${plan.slots.length} slots · Rem ${remCash}/${remWage}): ${picks}${more}`,
    ];
  }

  const slotSummaries = plan.slots.map((slot) => {
    if (offlineMarkdown) {
      return slot.picked
        ? `${slot.bucketCode}: ${slot.picked.playerName} (${slot.picked.dealRouteLabel})`
        : `${slot.bucketCode}: Unfilled (${slot.primaryIssueLabel})`;
    }
    if (!slot.picked) {
      return `${slot.bucketCode}:Unfilled(${slot.primaryIssueLabel})`;
    }
    const feeStr =
      slot.picked.estimatedFee > 0 ? formatCompactCurrency(slot.picked.estimatedFee, cs) : 'NoFee';
    const wageStr =
      slot.picked.expectedWagePw > 0
        ? formatCompactWeeklyWageOrZero(slot.picked.expectedWagePw, cs)
        : 'Wage--';
    return `${slot.bucketCode}:${slot.picked.playerName}(${slot.picked.dealRouteLabel},${feeStr},${wageStr})`;
  });

  const header = `Window Transfer Plan (${plan.budgetStatusLabel} · ${plan.filledSlotCount}/${plan.slots.length} slots · Rem Cash ${remCash} · Rem Wage ${remWage})`;
  const lines: string[] = [
    offlineMarkdown
      ? `- **${header}:** ${slotSummaries.join(' | ')}`
      : `${header}: ${slotSummaries.join(' | ')}`,
  ];

  const warnings = plan.slots
    .filter((slot): slot is typeof slot & { warning: string } => Boolean(slot.warning))
    .slice(0, 3)
    .map((slot) => `${slot.bucketCode}: ${slot.warning}`);
  if (warnings.length > 0) {
    lines.push(
      offlineMarkdown
        ? `- **Window Plan Warnings:** ${warnings.join(' | ')}`
        : `Window Plan Warnings: ${warnings.join(' | ')}`,
    );
  }

  return lines;
}

function formatShortlistItemCompactLine(
  item: ShortlistTargetAdvice,
  extraAttrs: ShortlistAttributeSpec[],
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
  eligibilityContext?: FifaEligibilityContext,
): string {
  const attrStr = formatShortlistTargetAttributes(item.target, extraAttrs);
  const club = item.target.currentClub || (item.target.isFreeAgent ? 'Free' : 'Unknown');
  const wage = formatOptionalShortlistWage(item.budget.expectedWagePw, currencySymbol);
  const upgradeNote =
    item.tier === 'direct_xi_upgrade' && item.targetIncumbent
      ? `|upgrades ${item.targetIncumbent.name} +${(item.footballDelta ?? 0).toFixed(1)}`
      : '';
  const realismNote = formatShortlistRealismTokens(item, '|');
  const budgetNote = !item.budget.passesBudgetGate ? `|Blocked:${item.budget.budgetSummary}` : '';
  const eligibilityNote = formatEligibilityAnalystSuffix(item.target, eligibilityContext, '|');
  return `${item.target.name}|${item.target.primaryPosition}|${formatAge(item.target.age)}y|${club}|${item.tierLabel}|${item.budget.feeLabel}|${wage}|${item.bestIpRole}/${item.bestOopRole} ${item.ipRoleFitPct}%|${item.character.personalityLabel}|${attrStr}${realismNote}${upgradeNote}${budgetNote}${eligibilityNote}`;
}

export const SHORTLIST_FAST_PATH_TARGET_LIMIT = 40;

export function isRawTargetExcludedByAgentQuote(
  target: RecruitmentTarget,
  agentQuotes?: ShortlistAgentQuoteMap,
): boolean {
  const quote = agentQuotes ? getAgentQuoteForTarget(agentQuotes, target.uid) : null;
  const reason = getShortlistUnavailableReason(target, quote);
  return reason === 'not_interested' || reason === 'dismissed' || reason === 'not_for_sale';
}

function isTargetExcludedByAgentQuote(
  item: ShortlistTargetAdvice,
  agentQuotes?: ShortlistAgentQuoteMap,
): boolean {
  return isRawTargetExcludedByAgentQuote(item.target, agentQuotes);
}

/**
 * Emits a compact P1 recruitment summary block without running `evaluateInGameShortlist`,
 * used on non-recruitment turns when the merged shortlist exceeds
 * `SHORTLIST_FAST_PATH_TARGET_LIMIT` and `SHORTLIST_EVAL_CACHE` is cold.
 */
export function buildCompactShortlistSummaryBlock(input: {
  shortlistTargets: readonly RecruitmentTarget[];
  recruitmentCases: RecruitmentCase[];
  agentQuotes?: ShortlistAgentQuoteMap;
}): ShortlistAnalystBlockResult {
  const { shortlistTargets, recruitmentCases, agentQuotes } = input;
  let excludedCount = 0;
  for (let i = 0; i < shortlistTargets.length; i++) {
    if (isRawTargetExcludedByAgentQuote(shortlistTargets[i], agentQuotes)) {
      excludedCount += 1;
    }
  }
  const activeCount = shortlistTargets.length - excludedCount;
  const recLines: string[] = [
    `=== MANAGER'S IN-GAME FM27 SHORTLIST (${shortlistTargets.length} PLAYERS · ${activeCount} ACTIVE) ===`,
    `(${activeCount} active shortlist player${activeCount === 1 ? '' : 's'} available — ask about the shortlist for full rankings, role fits, and budget analysis)`,
  ];
  if (excludedCount > 0) {
    recLines.push(
      `(${excludedCount} shortlisted target${excludedCount === 1 ? '' : 's'} excluded as Not Interested/Dismissed; see logged agent quotes)`,
    );
  }
  if (recruitmentCases.length > 0) {
    recLines.push(
      `Active Recruitment Briefs: ${recruitmentCases
        .slice(0, 4)
        .map((c) => `${c.position}[${c.stage}]: ${c.playerName} (${c.targetIpRole})`)
        .join(' | ')}`,
    );
  }
  return {
    tier: 'P1',
    fullText: recLines.join('\n'),
    compactText: recLines.length > 2 ? [recLines[0], recLines[1]].join('\n') : undefined,
  };
}

export function buildShortlistAnalystBlock(input: {
  shortlistAudit: ShortlistAuditSummary;
  recruitmentCases: RecruitmentCase[];
  userQuery?: string;
  recentHistory?: Array<{ role: 'user' | 'assistant'; text: string }>;
  maxFocusedChars?: number;
  currencySymbol?: CurrencySymbol;
  agentQuotes?: ShortlistAgentQuoteMap;
  managedClubCountry?: string | null;
  gameDateIso?: string | null;
  windowTransferPlan?: WindowTransferPlan | null;
}): ShortlistAnalystBlockResult {
  const {
    shortlistAudit,
    recruitmentCases,
    userQuery,
    recentHistory,
    maxFocusedChars = 4200,
    currencySymbol = DEFAULT_CURRENCY_SYMBOL,
    agentQuotes,
    managedClubCountry = null,
    gameDateIso = null,
    windowTransferPlan = null,
  } = input;
  const eligibilityContext: FifaEligibilityContext = {
    managedClubCountry,
    gameDateIso,
  };

  const excludedActionableCount = shortlistAudit.items.filter(
    (item) => item.isActionable && isTargetExcludedByAgentQuote(item, agentQuotes),
  ).length;
  const effectiveActionableCount = Math.max(
    0,
    shortlistAudit.actionableCount - excludedActionableCount,
  );
  const activeItems = shortlistAudit.items.filter(
    (item) => !isTargetExcludedByAgentQuote(item, agentQuotes),
  );
  const excludedCount = shortlistAudit.items.length - activeItems.length;
  const { loanCandidateCount, realisticLoanCount, hasLoanRealism } =
    countRealisticLoanCandidates(activeItems);
  const realisticLoanHeaderSuffix =
    loanCandidateCount > 0 && hasLoanRealism
      ? ` · ${realisticLoanCount} REALISTIC LOAN${realisticLoanCount === 1 ? '' : 'S'}`
      : '';

  const queryCtx = detectShortlistQueryContext(userQuery, recentHistory);
  const extraAttrs = queryCtx.requestedAttributes.filter((a) => !CORE_ATTR_KEYS.has(a.key));
  const attrLegendExtra =
    extraAttrs.length > 0
      ? ` ${extraAttrs.map((a) => `${a.shortLabel}=${a.displayName}`).join(' ')}`
      : '';
  const attrLegend = `Attr key: P=Pace S=Stamina J=JumpingReach Pa=Passing F=Finishing T=Tackling D=Decisions W=WorkRate${attrLegendExtra}`;

  if (queryCtx.isShortlistFocused && shortlistAudit.items.length > 0) {
    const primaryRequestedAttr = queryCtx.requestedAttributes[0] ?? null;
    const sortedItems = [...activeItems].sort((a, b) => {
      if (primaryRequestedAttr) {
        const valA = readShortlistTargetAttribute(a.target, primaryRequestedAttr.key) ?? -1;
        const valB = readShortlistTargetAttribute(b.target, primaryRequestedAttr.key) ?? -1;
        if (valB !== valA) return valB - valA;
      }
      return b.priorityScore - a.priorityScore;
    });

    const headerLines: string[] = [
      `=== MANAGER'S IN-GAME FM27 SHORTLIST (${shortlistAudit.items.length} PLAYERS · ${effectiveActionableCount} BUDGET-READY${realisticLoanHeaderSuffix}) ===`,
      attrLegend,
    ];

    if (primaryRequestedAttr) {
      const rankedWithAttr = sortedItems
        .map((item) => ({
          item,
          val: readShortlistTargetAttribute(item.target, primaryRequestedAttr.key),
        }))
        .filter(
          (entry): entry is { item: ShortlistTargetAdvice; val: number } => entry.val !== null,
        );

      if (rankedWithAttr.length > 0) {
        const topSummary = rankedWithAttr
          .slice(0, 10)
          .map(
            ({ item, val }) =>
              `${item.target.name}(${item.target.primaryPosition},${primaryRequestedAttr.shortLabel}${val},${item.budget.feeLabel},${formatOptionalShortlistWage(item.budget.expectedWagePw, currencySymbol)},${item.tierLabel})`,
          )
          .join(' | ');
        headerLines.push(
          `Top Shortlist by ${primaryRequestedAttr.displayName} (${rankedWithAttr.length} with decoded ${primaryRequestedAttr.displayName}): ${topSummary}`,
        );
      } else {
        headerLines.push(
          `Top Shortlist by ${primaryRequestedAttr.displayName}: No shortlist players have a decoded ${primaryRequestedAttr.displayName} value in this save.`,
        );
      }
    }

    const planLines = windowTransferPlan
      ? formatWindowTransferPlanLines(windowTransferPlan, true)
      : [];
    const trailingFooterLines: string[] = [];
    if (excludedCount > 0) {
      trailingFooterLines.push(
        `(${excludedCount} shortlisted target${excludedCount === 1 ? '' : 's'} excluded as Not Interested/Dismissed; see logged agent quotes)`,
      );
    }
    if (recruitmentCases.length > 0) {
      trailingFooterLines.push(
        `Active Recruitment Briefs: ${recruitmentCases
          .slice(0, 4)
          .map((c) => `${c.position}[${c.stage}]: ${c.playerName} (${c.targetIpRole})`)
          .join(' | ')}`,
      );
    }
    const planFooterBlock = [...planLines, ...trailingFooterLines];
    const planFooterChars = planFooterBlock.length > 0 ? 1 + planFooterBlock.join('\n').length : 0;

    const lines: string[] = [...headerLines];
    let usedChars = lines.join('\n').length;
    let includedCount = 0;

    for (const item of sortedItems) {
      const line = formatShortlistItemCompactLine(
        item,
        queryCtx.requestedAttributes,
        currencySymbol,
        eligibilityContext,
      );
      const reserveForFooter = 72 + planFooterChars;
      if (usedChars + 1 + line.length + reserveForFooter > maxFocusedChars && includedCount > 0) {
        break;
      }
      lines.push(line);
      usedChars += 1 + line.length;
      includedCount += 1;
    }

    const omitted = sortedItems.length - includedCount;
    if (omitted > 0) {
      lines.push(`(+${omitted} additional shortlist players omitted for context budget)`);
    }
    for (const extraLine of planFooterBlock) {
      const candidateLen = lines.join('\n').length + 1 + extraLine.length;
      if (candidateLen <= maxFocusedChars) {
        lines.push(extraLine);
      } else if (lines.join('\n').length < maxFocusedChars - 40) {
        const remainingBudget = maxFocusedChars - lines.join('\n').length - 4;
        if (remainingBudget > 20) {
          lines.push(`${extraLine.slice(0, remainingBudget).trimEnd()}...`);
        }
      }
    }

    return {
      tier: 'P0',
      fullText: lines.join('\n'),
    };
  }

  // Standard (non-shortlist-focused) turn: keep concise bucketed overview WITH attributes.
  const recLines: string[] = [
    `=== MANAGER'S IN-GAME FM27 SHORTLIST (${shortlistAudit.items.length} PLAYERS · ${effectiveActionableCount} BUDGET-READY${realisticLoanHeaderSuffix}) ===`,
    attrLegend,
  ];
  let listedCount = 0;

  const eligibleDirectUpgrades = shortlistAudit.directUpgrades.filter(
    (u) => !isTargetExcludedByAgentQuote(u, agentQuotes),
  );
  if (eligibleDirectUpgrades.length > 0) {
    const slice = eligibleDirectUpgrades.slice(0, 5);
    listedCount += slice.length;
    recLines.push(
      `Direct First-Team Upgrades (Budget-Approved): ${slice
        .map(
          (u) =>
            `${u.target.name}(${u.target.primaryPosition},${formatAge(u.target.age)}y,${u.target.currentClub || 'Free'},${u.budget.feeLabel},${formatOptionalShortlistWage(u.budget.expectedWagePw, currencySymbol)},${u.character.personalityLabel},upgrades ${u.targetIncumbent?.name || u.bucketCode} +${(u.footballDelta ?? 0).toFixed(1)},${u.bestIpRole}/${u.bestOopRole},${formatShortlistTargetAttributes(u.target)}${formatShortlistRealismTokens(u, ',')}${formatEligibilityAnalystSuffix(u.target, eligibilityContext, ',')})`,
        )
        .join(' | ')}`,
    );
  }
  const eligibleGapFillersNow = shortlistAudit.gapFillersNow.filter(
    (g) => !isTargetExcludedByAgentQuote(g, agentQuotes),
  );
  if (eligibleGapFillersNow.length > 0) {
    const slice = eligibleGapFillersNow.slice(0, 5);
    listedCount += slice.length;
    recLines.push(
      `Immediate Gap Fillers (Budget-Approved): ${slice
        .map(
          (g) =>
            `${g.target.name}(${g.target.primaryPosition},${formatAge(g.target.age)}y,${g.budget.feeLabel},${formatOptionalShortlistWage(g.budget.expectedWagePw, currencySymbol)},${g.character.personalityLabel},${g.bestIpRole} ${g.ipRoleFitPct}%,${formatShortlistTargetAttributes(g.target)}${formatShortlistRealismTokens(g, ',')}${formatEligibilityAnalystSuffix(g.target, eligibilityContext, ',')})`,
        )
        .join(' | ')}`,
    );
  }
  const eligibleSecondary = [
    ...shortlistAudit.cheaperBackups,
    ...shortlistAudit.futureSuccessors,
  ].filter((s) => !isTargetExcludedByAgentQuote(s, agentQuotes));
  if (eligibleSecondary.length > 0) {
    const secondary = eligibleSecondary.slice(0, 4);
    listedCount += secondary.length;
    recLines.push(
      `Cheaper Backups & Future U23 Successors: ${secondary
        .map(
          (s) =>
            `${s.target.name}(${s.target.primaryPosition},${formatAge(s.target.age)}y,${s.tierLabel},${s.budget.feeLabel},${formatOptionalShortlistWage(s.budget.expectedWagePw, currencySymbol)},${s.character.personalityLabel},${formatShortlistTargetAttributes(s.target)}${formatShortlistRealismTokens(s, ',')}${formatEligibilityAnalystSuffix(s.target, eligibilityContext, ',')})`,
        )
        .join(' | ')}`,
    );
  }
  const eligibleBudgetBlocked = shortlistAudit.budgetBlocked.filter(
    (b) => !isTargetExcludedByAgentQuote(b, agentQuotes),
  );
  if (eligibleBudgetBlocked.length > 0) {
    const slice = eligibleBudgetBlocked.slice(0, 3);
    listedCount += slice.length;
    recLines.push(
      `Shortlist Watch (Fee/Wage Blocked Today): ${slice
        .map(
          (b) =>
            `${b.target.name}(${b.target.primaryPosition},${formatAge(b.target.age)}y,${b.budget.budgetSummary},${formatShortlistTargetAttributes(b.target)}${formatShortlistRealismTokens(b, ',')}${formatEligibilityAnalystSuffix(b.target, eligibilityContext, ',')})`,
        )
        .join(' | ')}`,
    );
  }

  if (windowTransferPlan) {
    recLines.push(...formatWindowTransferPlanLines(windowTransferPlan, false));
  }

  const remaining = activeItems.length - listedCount;
  if (remaining > 0) {
    recLines.push(
      `(+${remaining} additional shortlist players available — ask about the shortlist to inspect all ${activeItems.length})`,
    );
  }
  if (excludedCount > 0) {
    recLines.push(
      `(${excludedCount} shortlisted target${excludedCount === 1 ? '' : 's'} excluded as Not Interested/Dismissed; see logged agent quotes)`,
    );
  }

  if (recruitmentCases.length > 0) {
    recLines.push(
      `Active Recruitment Briefs: ${recruitmentCases
        .slice(0, 4)
        .map((c) => `${c.position}[${c.stage}]: ${c.playerName} (${c.targetIpRole})`)
        .join(' | ')}`,
    );
  }

  return {
    tier: 'P1',
    fullText: recLines.join('\n'),
    compactText:
      recLines.length > 3 ? [recLines[0], recLines[1], recLines[2]].join('\n') : undefined,
  };
}
