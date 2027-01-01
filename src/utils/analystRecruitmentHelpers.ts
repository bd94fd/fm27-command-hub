/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared pure recruitment & budget helpers for both the live Tactical Analyst
 * (`tacticalAnalystContext.ts`) and the offline Briefing Engine
 * (`offlineBriefingEngine.ts`). Keeps post-deal budget reconciliation (R764),
 * three-way shortlist merging & agent-quote resolution, bid/loan realism
 * enrichment (R522/R765), and shared-budget window planning (R766) in strict
 * parity with the Recruitment UI and overlays (Roadmap: R809).
 */

import type { PlayerRecord } from '../types/fm27';
import type {
  DivisionBenchmarks,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
} from '../types/fmSave';
import type { SaveHistoryPoint } from '../services/saveCache';
import type { ClubDnaPillarWeights } from './clubDnaEngine';
import type { HydratedSaveState } from './fmSaveHydrator';
import type { CurrencySymbol } from './formatting';
import { resolveAnalystInGameShortlist } from './analystContextGuards';
import {
  buildPostDealBudgetLedger,
  formatPostDealBudgetLedgerForAnalyst,
  type PostDealBudgetLedger,
} from './postDealBudgetLedger';
import { mergeRecruitmentTargets } from './recruitmentTargetMerge';
import {
  evaluateInGameShortlist,
  evaluateInGameShortlistAsync,
  type ShortlistAuditSummary,
  type ShortlistTargetAdvice,
} from './shortlistAdviceEngine';
import { buildResolvedAgentQuoteMap, type ShortlistAgentQuoteMap } from './shortlistAgentQuotes';
import { isRawTargetExcludedByAgentQuote } from './shortlistAnalystContext';
import {
  attachBidRealismToShortlistAudit,
  attachBidRealismToShortlistAuditAsync,
} from './shortlistBidRealism';
import type { SquadTransferAuditSummary } from './transferAudit';
import { buildWindowTransferPlan, type WindowTransferPlan } from './windowTransferPlanner';

export interface AnalystBudgetLedgerInput {
  decoded?: HydratedSaveState['decodedPayload'] | null;
  hydratedFmSave?: HydratedSaveState | null;
  players: readonly PlayerRecord[];
  priorSnapshots?: readonly SaveHistoryPoint[] | null;
  clubName?: string | null;
  saveDate: string;
  currencySymbol: CurrencySymbol;
}

export interface AnalystBudgetLedgerResult {
  postDealBudgetLedger: PostDealBudgetLedger;
  postDealLedgerLine: string | null;
  reconciledTransferBudgetRemaining: number | null;
  pendingBidsTransferBudgetRemaining: number | null;
}

/**
 * Reconciles club transfer and weekly wage budgets against settled deals,
 * agreed deals, and open pending incoming bids using the canonical R764 ledger.
 */
export function resolveAnalystBudgetLedger(
  input: AnalystBudgetLedgerInput,
): AnalystBudgetLedgerResult {
  const { decoded, hydratedFmSave, players, priorSnapshots, clubName, saveDate, currencySymbol } =
    input;
  const agreedDeals = decoded?.agreedDeals ?? hydratedFmSave?.agreedDeals ?? null;
  const resolvedClubName =
    clubName && clubName !== '--' ? clubName : decoded?.meta?.clubName || null;

  const postDealBudgetLedger = buildPostDealBudgetLedger({
    transferBudgetRemaining: decoded?.finances?.transferBudgetRemaining ?? null,
    wagePayrollWeekly: decoded?.finances?.wagePayrollWeekly ?? null,
    wageBudgetWeekly: decoded?.finances?.wageBudgetWeekly ?? null,
    monthlyFinances: decoded?.monthlyFinances ?? null,
    players,
    agreedDeals,
    activeTransferOffers: decoded?.activeTransferOffers ?? null,
    shortlistTargets: resolveAnalystInGameShortlist(decoded, hydratedFmSave),
    priorSnapshots: priorSnapshots ?? null,
    clubName: resolvedClubName,
    saveDate,
    currencySymbol,
  });

  const postDealLedgerLine = formatPostDealBudgetLedgerForAnalyst(postDealBudgetLedger);
  const reconciledTransferBudgetRemaining =
    postDealBudgetLedger.afterSettledAndAgreed.transferBudget ??
    decoded?.finances?.transferBudgetRemaining ??
    null;
  const pendingBidsTransferBudgetRemaining =
    postDealBudgetLedger.pendingIncomingFeesOut > 0
      ? postDealBudgetLedger.ifPendingBidsComplete.transferBudget
      : null;

  return {
    postDealBudgetLedger,
    postDealLedgerLine,
    reconciledTransferBudgetRemaining,
    pendingBidsTransferBudgetRemaining,
  };
}

export interface AnalystShortlistPoolInput {
  inGameShortlist?: readonly RecruitmentTarget[] | null;
  trackedTargets?: readonly RecruitmentTarget[] | null;
  importedScoutingTargets?: readonly RecruitmentTarget[] | null;
  storedAgentQuotes?: ShortlistAgentQuoteMap;
}

export interface AnalystShortlistPoolResult {
  effectiveShortlistTargets: RecruitmentTarget[];
  allShortlistSourceTargets: RecruitmentTarget[];
  resolvedAgentQuotes: ShortlistAgentQuoteMap;
}

/**
 * Merges the in-game shortlist, manually tracked targets, and imported scouting
 * targets without mutating inputs, and builds the cross-UID resolved agent-quote map.
 */
export function resolveAnalystShortlistPool(
  input: AnalystShortlistPoolInput,
): AnalystShortlistPoolResult {
  const inGameShortlist = input.inGameShortlist ?? [];
  const trackedTargets = input.trackedTargets ?? [];
  const importedScoutingTargets = input.importedScoutingTargets ?? [];
  const storedAgentQuotes = input.storedAgentQuotes ?? {};

  const allShortlistSourceTargets: RecruitmentTarget[] = [
    ...inGameShortlist,
    ...trackedTargets,
    ...importedScoutingTargets,
  ];
  const effectiveShortlistTargets: RecruitmentTarget[] = mergeRecruitmentTargets(
    inGameShortlist,
    trackedTargets,
    importedScoutingTargets,
  );
  const resolvedAgentQuotes = buildResolvedAgentQuoteMap(
    effectiveShortlistTargets,
    storedAgentQuotes,
    allShortlistSourceTargets,
  );

  return {
    effectiveShortlistTargets,
    allShortlistSourceTargets,
    resolvedAgentQuotes,
  };
}

export interface EvaluateAndEnrichAnalystShortlistInput {
  shortlistTargets: RecruitmentTarget[];
  squadPlayers: PlayerRecord[];
  audit: SquadTransferAuditSummary;
  divisionBenchmarks?: DivisionBenchmarks | null;
  lastMatchTactic?: LastMatchTacticBlueprint | null;
  clubDnaWeights?: ClubDnaPillarWeights;
  transferBudgetRemaining?: number | null;
  pendingBidsTransferBudgetRemaining?: number | null;
  managedClubReputation?: number | null;
  managedClubCountry?: string | null;
  gameDateIso?: string | null;
}

/**
 * Runs `evaluateInGameShortlist` and enriches non-empty results with
 * `attachBidRealismToShortlistAudit` (reusing its WeakMap caches) so live and
 * offline AI Analysts share the exact same loan realism, signing willingness,
 * opening-bid / walk-away estimates, and U24 tribunal warnings as the UI.
 */
export function evaluateAndEnrichAnalystShortlist(
  input: EvaluateAndEnrichAnalystShortlistInput,
): ShortlistAuditSummary {
  const {
    shortlistTargets,
    squadPlayers,
    audit,
    divisionBenchmarks = null,
    lastMatchTactic = null,
    clubDnaWeights,
    transferBudgetRemaining = null,
    pendingBidsTransferBudgetRemaining = null,
    managedClubReputation = null,
    managedClubCountry = null,
    gameDateIso = null,
  } = input;

  const baseSummary = evaluateInGameShortlist({
    shortlistTargets,
    squadPlayers,
    audit,
    divisionBenchmarks,
    lastMatchTactic,
    clubDnaWeights,
    transferBudgetRemaining,
    pendingBidsTransferBudgetRemaining,
    managedClubCountry,
    gameDateIso,
  });

  if (shortlistTargets.length === 0 || baseSummary.items.length === 0) {
    return baseSummary;
  }

  return attachBidRealismToShortlistAudit(baseSummary, {
    audit,
    transferBudgetRemaining,
    pendingBidsTransferBudgetRemaining,
    managedClubReputation,
    managedClubCountry,
    gameDateIso,
  });
}

export interface EvaluateAndEnrichAnalystShortlistAsyncOptions {
  signal?: AbortSignal;
  sliceBudgetMs?: number;
}

/**
 * Time-sliced cancellable counterpart to `evaluateAndEnrichAnalystShortlist` (R873).
 * Yields between 16ms macrotask slices during both shortlist evaluation and bid-realism
 * enrichment while preserving identical outputs, WeakMap caches, and AbortSignal cancellation.
 */
export async function evaluateAndEnrichAnalystShortlistAsync(
  input: EvaluateAndEnrichAnalystShortlistInput,
  asyncOptions: EvaluateAndEnrichAnalystShortlistAsyncOptions = {},
): Promise<ShortlistAuditSummary | null> {
  if (asyncOptions.signal?.aborted) return null;
  const {
    shortlistTargets,
    squadPlayers,
    audit,
    divisionBenchmarks = null,
    lastMatchTactic = null,
    clubDnaWeights,
    transferBudgetRemaining = null,
    pendingBidsTransferBudgetRemaining = null,
    managedClubReputation = null,
    managedClubCountry = null,
    gameDateIso = null,
  } = input;

  const baseSummary = await evaluateInGameShortlistAsync(
    {
      shortlistTargets,
      squadPlayers,
      audit,
      divisionBenchmarks,
      lastMatchTactic,
      clubDnaWeights,
      transferBudgetRemaining,
      pendingBidsTransferBudgetRemaining,
      managedClubCountry,
      gameDateIso,
    },
    asyncOptions,
  );
  if (baseSummary === null || asyncOptions.signal?.aborted) return null;

  if (shortlistTargets.length === 0 || baseSummary.items.length === 0) {
    return baseSummary;
  }

  return attachBidRealismToShortlistAuditAsync(
    baseSummary,
    {
      audit,
      transferBudgetRemaining,
      pendingBidsTransferBudgetRemaining,
      managedClubReputation,
      managedClubCountry,
      gameDateIso,
    },
    asyncOptions,
  );
}

export interface BuildAnalystWindowTransferPlanInput {
  audit: SquadTransferAuditSummary;
  shortlistAudit: ShortlistAuditSummary;
  postDealBudgetLedger?: PostDealBudgetLedger | null;
  agentQuotes?: ShortlistAgentQuoteMap;
  currencySymbol?: CurrencySymbol;
}

/**
 * Builds the shared-budget multi-position Window Transfer Plan (R766) when
 * enriched shortlist targets exist, excluding targets marked Not Interested,
 * Not For Sale, or Dismissed so they never appear as plan picks or warnings.
 */
export function buildAnalystWindowTransferPlan(
  input: BuildAnalystWindowTransferPlanInput,
): WindowTransferPlan | null {
  const { audit, shortlistAudit, postDealBudgetLedger = null, agentQuotes, currencySymbol } = input;
  if (shortlistAudit.items.length === 0) {
    return null;
  }
  const filteredByBucketCode: Record<string, ShortlistTargetAdvice[]> = {};
  let activeCount = 0;
  for (const [bucketCode, items] of Object.entries(shortlistAudit.byBucketCode)) {
    const activeBucketItems = items.filter(
      (item) => !isRawTargetExcludedByAgentQuote(item.target, agentQuotes),
    );
    filteredByBucketCode[bucketCode] = activeBucketItems;
    activeCount += activeBucketItems.length;
  }
  if (activeCount === 0) {
    return null;
  }
  return buildWindowTransferPlan({
    audit,
    shortlistByBucketCode: filteredByBucketCode,
    postDealBudgetLedger,
    currencySymbol,
  });
}
