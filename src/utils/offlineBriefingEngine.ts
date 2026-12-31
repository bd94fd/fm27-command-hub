import type { PlayerRecord } from '../types/fm27';
import type { ChatTurnPayload } from '../services/chatStorage';
import { FM27_KNOWLEDGE_BASE, searchFm27KnowledgeBase } from '../data/fm27KnowledgeBase';
import { FM27_GUIDANCE_REGISTRY } from '../data/fm27GuidanceRegistry';
import {
  applyCustomSlotOverrides,
  isSuspensionActiveForCompetition,
  solveBestXi,
} from './bestXiSolver';
import {
  buildClubGovernanceState,
  buildLastMatchTacticBlueprint,
  formatPlayerMoraleLabel,
} from './clubGovernanceAndTactics';
import { buildFixtureRunInSummary, computeManagedXiOutfieldProfile } from './fixtureRunIn';
import { loadFm27BinaryDictionary } from './fm27BinaryDictionary';
import { resolveSaveCompatibility } from './fm27SaveCompatibility';
import { loadTacticRoleOverrides } from './fm27TacticRoleInference';
import { buildDynamicSetPieceRoutines } from './fmSyncEngine';
import { filterKnowledgeEntriesForGrounding } from './knowledgeGrounding';
import { buildLoanWatchSummary, formatLoanWatchForAnalyst } from './loanWatch';
import { resolveActiveSavedTacticIndex } from './pitchTacticHelpers';
import {
  buildAnalystWindowTransferPlan,
  evaluateAndEnrichAnalystShortlist,
  evaluateAndEnrichAnalystShortlistAsync,
  resolveAnalystBudgetLedger,
  resolveAnalystShortlistPool,
} from './analystRecruitmentHelpers';
import { hasWarmShortlistEvaluationCache, mapExactSlotToBucketCode } from './shortlistAdviceEngine';
import {
  applyAgentQuotesToTargets,
  formatAgentQuoteBadge,
  getAgentQuoteForTarget,
  readShortlistAgentQuotes,
} from './shortlistAgentQuotes';
import {
  countRealisticLoanCandidates,
  detectShortlistQueryContext,
  formatShortlistRealismTokens,
  formatShortlistTargetAttributes,
  formatWindowTransferPlanLines,
  isRawTargetExcludedByAgentQuote,
  readShortlistTargetAttribute,
} from './shortlistAnalystContext';
import { buildStaffActionPlan } from './staffActionPlan';
import { formatStars } from './staffRatings';
import { buildOfflineMedicalSummary } from './squadMedicalFitness';
import { buildSquadTransferAudit, buildTransferAuditLeagueContext } from './transferAudit';
import {
  buildOfflineTacticalBriefingCore,
  classifyOfflineBriefingIntentWithDeps,
  createSearchGroundedKnowledge,
  resolveOfflineBriefingIntentWithDeps,
  type OfflineBriefingDomainDeps,
  type OfflineBriefingInput,
  type OfflineBriefingIntent,
  type OfflineBriefingResponse,
} from './offlineBriefingAsync';

export {
  buildOfflineTacticalBriefingAsync,
  resolveOfflineBriefingIntentFast,
  type OfflineBriefingAsyncOptions,
  type OfflineBriefingInput,
  type OfflineBriefingIntent,
  type OfflineBriefingResponse,
} from './offlineBriefingAsync';

const syncSearchKb = createSearchGroundedKnowledge(
  searchFm27KnowledgeBase,
  FM27_KNOWLEDGE_BASE.length,
  filterKnowledgeEntriesForGrounding,
);

const SYNC_OFFLINE_BRIEFING_DEPS: OfflineBriefingDomainDeps = {
  resolveSaveCompatibility,
  buildDynamicSetPieceRoutines,
  buildStaffActionPlan,
  formatStars,
  buildOfflineMedicalSummary,
  searchGroundedKnowledge: syncSearchKb,
  hasWarmShortlistEvaluationCache,
  mapExactSlotToBucketCode,
  countRealisticLoanCandidates,
  detectShortlistQueryContext,
  formatShortlistRealismTokens,
  formatShortlistTargetAttributes,
  formatWindowTransferPlanLines,
  isRawTargetExcludedByAgentQuote,
  readShortlistTargetAttribute,
  buildAnalystWindowTransferPlan,
  evaluateAndEnrichAnalystShortlist,
  evaluateAndEnrichAnalystShortlistAsync,
  resolveAnalystBudgetLedger,
  resolveAnalystShortlistPool,
  applyAgentQuotesToTargets,
  formatAgentQuoteBadge,
  getAgentQuoteForTarget,
  readShortlistAgentQuotes,
  buildLoanWatchSummary,
  formatLoanWatchForAnalyst,
  buildClubGovernanceState,
  buildLastMatchTacticBlueprint,
  formatPlayerMoraleLabel,
  loadTacticRoleOverrides,
  loadFm27BinaryDictionary,
  buildSquadTransferAudit,
  buildTransferAuditLeagueContext,
  applyCustomSlotOverrides,
  isSuspensionActiveForCompetition,
  solveBestXi,
  resolveActiveSavedTacticIndex,
  guidanceRegistry: FM27_GUIDANCE_REGISTRY,
  buildFixtureRunInSummary,
  computeManagedXiOutfieldProfile,
};

/**
 * Classifies a manager's question so offline replies lead with the exact topic
 * requested instead of always printing a fixed 5-section dump.
 */
export function classifyOfflineBriefingIntent(
  userQuery?: string,
  activeBuild: string | null = null,
  players?: readonly PlayerRecord[],
): OfflineBriefingIntent {
  return classifyOfflineBriefingIntentWithDeps(userQuery, activeBuild, players, syncSearchKb);
}

/**
 * Resolves the effective offline intent including short follow-up turns.
 */
export function resolveOfflineBriefingIntent(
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
    syncSearchKb,
  );
}

/**
 * Deterministic, 100% local FM27 Director of Football & Tactical Briefing engine.
 * Works fully offline, never fabricates data, and never exposes raw CA/PA.
 */
export function buildOfflineTacticalBriefing(input: OfflineBriefingInput): OfflineBriefingResponse {
  return buildOfflineTacticalBriefingCore(input, undefined, SYNC_OFFLINE_BRIEFING_DEPS);
}
