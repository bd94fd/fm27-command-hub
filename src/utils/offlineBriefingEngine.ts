import type { PlayerRecord } from '../types/fm27';
import type { ChatTurnPayload } from '../services/chatStorage';
import { FM27_KNOWLEDGE_BASE, searchFm27KnowledgeBase } from '../data/fm27KnowledgeBase';
import { resolveSaveCompatibility } from './fm27SaveCompatibility';
import { buildDynamicSetPieceRoutines } from './fmSyncEngine';
import { filterKnowledgeEntriesForGrounding } from './knowledgeGrounding';
import { buildStaffActionPlan } from './staffActionPlan';
import { formatStars } from './staffRatings';
import { buildOfflineMedicalSummary } from './squadMedicalFitness';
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
