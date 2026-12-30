import { buildDynamicSetPieceRoutines } from './fmSyncEngine';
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
};

export function buildLiveTacticalAnalystContext(state: LiveAnalystStateInput): string {
  return buildLiveTacticalAnalystContextWithDeps(state, SYNC_LIVE_ANALYST_DEPS);
}
