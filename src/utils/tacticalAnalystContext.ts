import { FM27_GUIDANCE_REGISTRY } from '../data/fm27GuidanceRegistry';
import {
  applyCustomSlotOverrides,
  isSuspensionActiveForCompetition,
  solveBestXiWarRoomAndFullFit,
} from './bestXiSolver';
import {
  buildClubGovernanceState,
  buildLastMatchTacticBlueprint,
  formatActiveTransferOffersSummary,
  formatAgentContractDiscussionsSummary,
  formatBoardRequestsSummary,
  formatCaptaincySummary,
  formatPendingContractRenewalsSummary,
  formatPlayerPressingSummary,
  formatPlayerTrainingPlanBadge,
  formatStaffScoutingKnowledgeSummary,
} from './clubGovernanceAndTactics';
import {
  buildFixtureRunInSummary,
  formatMatchPrepContextForAnalyst,
  isMatchPrepQuery,
} from './fixtureRunIn';
import { loadFm27BinaryDictionary } from './fm27BinaryDictionary';
import {
  buildTacticOverrideKey,
  getSlotPositionBucket,
  loadTacticRoleOverrides,
} from './fm27TacticRoleInference';
import { buildDynamicSetPieceRoutines } from './fmSyncEngine';
import { buildLoanWatchSummary, formatLoanWatchForAnalyst } from './loanWatch';
import {
  formatActivePlaybookForAnalyst,
  getActivePlaybook,
  readPersonalPlaybookStore,
} from './personalPlaybook';
import { resolveActiveSavedTacticIndex } from './pitchTacticHelpers';
import {
  buildAnalystWindowTransferPlan,
  evaluateAndEnrichAnalystShortlist,
  evaluateAndEnrichAnalystShortlistAsync,
  resolveAnalystBudgetLedger,
  resolveAnalystShortlistPool,
} from './analystRecruitmentHelpers';
import { hasWarmShortlistEvaluationCache } from './shortlistAdviceEngine';
import {
  applyAgentQuotesToTargets,
  formatAgentQuotesForAnalyst,
  readShortlistAgentQuotes,
} from './shortlistAgentQuotes';
import {
  buildCompactShortlistSummaryBlock,
  buildShortlistAnalystBlock,
  detectShortlistQueryContext,
} from './shortlistAnalystContext';
import { buildSquadTransferAudit, buildTransferAuditLeagueContext } from './transferAudit';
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
import {
  buildMentoringOptimizationPlan,
  formatMentoringPlanForAnalyst,
  hasMentoringBadInfluences,
} from './mentoringOptimizer';
import { buildCaptaincyAudit, formatCaptaincyAuditForAnalyst } from './captaincyAudit';
import { buildSeasonRecapReport, formatSeasonRecapForAnalyst } from './seasonRecapAwards';
import {
  buildProjectedWageRoomSummary,
  formatProjectedWageRoomForAnalyst,
} from './projectedWageRoom';
import {
  formatSaveCompatibilityForAnalyst,
  resolveFm27PatchLabel,
  resolveFmsaveVersion,
  resolveSaveCompatibility,
} from './fm27SaveCompatibility';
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
import { hydrateStaff } from './hydrateStaff';
import { buildDecodedTrainingSummary, formatDecodedSetPiecesSummary } from './trainingPlanner';
import { buildLiveKnowledgeGroundingBlock } from './knowledgeGrounding';
import { getBestIpRoleFitForPlayer } from './playerCardAnalysis';
import { normalizeJobVacancy, normalizePositiveClubReputation } from './jobVacancies';
import {
  buildSquadMedicalFitnessReport,
  formatMedicalInjurySummary,
  formatMedicalReadinessForAnalyst,
  normalizeFitnessPercent,
} from './squadMedicalFitness';
import {
  buildLiveTacticalAnalystContextWithDeps,
  type LiveAnalystDomainDeps,
  type LiveAnalystStateInput,
} from './tacticalAnalystContextAsync';

export * from './tacticalAnalystContextAsync';

/**
 * Returns true when any adjacent pair of upcoming fixtures (up to 8 matches)
 * is separated by 4 days or fewer, sharing the single rule in `buildFixtureRunInSummary`.
 * Missing or invalid dates are ignored safely without producing NaN.
 */
export function hasUpcomingFixtureCongestion(
  upcomingFixtures:
    ReadonlyArray<{ dateIso?: string | null; dateDmy?: string | null }> | null | undefined,
): boolean {
  return buildFixtureRunInSummary(upcomingFixtures).hasCongestion;
}

const SYNC_LIVE_ANALYST_DEPS: LiveAnalystDomainDeps = {
  buildDynamicSetPieceRoutines,
  buildPlayVsInstructionsReport,
  formatPlayVsInstructionsForAnalyst,
  buildThreeTierSquadDepth,
  formatThreeTierDepthForAnalyst,
  buildSquadPressingLeaderboard,
  formatSquadPressingForAnalyst,
  buildMentoringOptimizationPlan,
  formatMentoringPlanForAnalyst,
  hasMentoringBadInfluences,
  buildCaptaincyAudit,
  formatCaptaincyAuditForAnalyst,
  buildSeasonRecapReport,
  formatSeasonRecapForAnalyst,
  buildProjectedWageRoomSummary,
  formatProjectedWageRoomForAnalyst,
  formatSaveCompatibilityForAnalyst,
  resolveFm27PatchLabel,
  resolveFmsaveVersion,
  resolveSaveCompatibility,
  buildCashflowLedgerSummary,
  buildSponsorshipPanelRows,
  filterUsableSponsorshipDeals,
  buildUnifiedStaffMatrix,
  classifyStaffDepartment,
  computeWeeklyStaffPayroll,
  formatStaffJobRatings,
  formatStars,
  formatWeeklyStaffPayroll,
  getStaffHeadlineDisplay,
  isStaffContractExpiringSoon,
  PREFERRED_JOB_AFFINITY_CAPTION,
  hydrateStaff,
  buildDecodedTrainingSummary,
  formatDecodedSetPiecesSummary,
  buildLiveKnowledgeGroundingBlock,
  getBestIpRoleFitForPlayer,
  normalizeJobVacancy,
  normalizePositiveClubReputation,
  buildSquadMedicalFitnessReport,
  formatMedicalInjurySummary,
  formatMedicalReadinessForAnalyst,
  normalizeFitnessPercent,
  hasWarmShortlistEvaluationCache,
  buildAnalystWindowTransferPlan,
  evaluateAndEnrichAnalystShortlist,
  evaluateAndEnrichAnalystShortlistAsync,
  resolveAnalystBudgetLedger,
  resolveAnalystShortlistPool,
  buildCompactShortlistSummaryBlock,
  buildShortlistAnalystBlock,
  detectShortlistQueryContext,
  buildLoanWatchSummary,
  formatLoanWatchForAnalyst,
  applyAgentQuotesToTargets,
  formatAgentQuotesForAnalyst,
  readShortlistAgentQuotes,
  buildClubGovernanceState,
  buildLastMatchTacticBlueprint,
  formatActiveTransferOffersSummary,
  formatAgentContractDiscussionsSummary,
  formatBoardRequestsSummary,
  formatCaptaincySummary,
  formatPendingContractRenewalsSummary,
  formatPlayerPressingSummary,
  formatPlayerTrainingPlanBadge,
  formatStaffScoutingKnowledgeSummary,
  buildTacticOverrideKey,
  getSlotPositionBucket,
  loadTacticRoleOverrides,
  loadFm27BinaryDictionary,
  buildSquadTransferAudit,
  buildTransferAuditLeagueContext,
  applyCustomSlotOverrides,
  isSuspensionActiveForCompetition,
  solveBestXiWarRoomAndFullFit,
  resolveActiveSavedTacticIndex,
  guidanceRegistry: FM27_GUIDANCE_REGISTRY,
  buildFixtureRunInSummary,
  formatMatchPrepContextForAnalyst,
  isMatchPrepQuery,
  formatActivePlaybookForAnalyst,
  getActivePlaybook,
  readPersonalPlaybookStore,
};

export function buildLiveTacticalAnalystContext(state: LiveAnalystStateInput): string {
  return buildLiveTacticalAnalystContextWithDeps(state, SYNC_LIVE_ANALYST_DEPS);
}
