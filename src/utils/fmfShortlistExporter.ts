/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Plan 4: AI Tactical Context Enrichment (combining Dual-Phase Roles, Meta Score & Tactical Effectiveness).
 */

import { PlayerRecord } from '../types/fm27';
import {
  evaluateDualPhaseRoles,
  recommendTrainingFromEffectiveness,
  TacticalEffectivenessFactor,
} from './dualPhaseRoleEngine';
import { evaluatePlayerMetaScore, META_SCORE_PROVENANCE } from './metaScoreEngine';
import { formatAge } from './displayValue';
import { isActiveClubPlayer } from './loanSemantics';

/**
 * Builds an AI-ready tactical & scouting summary block for Gemini prompts.
 */
export function buildAiResearchContextBlock(params: {
  clubName: string;
  players: PlayerRecord[];
  effectivenessFactors?: TacticalEffectivenessFactor[];
  includeMeta?: boolean;
  includeDualPhase?: boolean;
}): string {
  const activePlayers = params.players.filter((p) => isActiveClubPlayer(p));
  if (activePlayers.length === 0) {
    return `Club: ${params.clubName || '--'} | Status: Awaiting .fm Save (no squad data loaded).`;
  }

  const lines: string[] = [`### FM27 Research Intelligence — ${params.clubName || 'Club'}`];

  const topMeta = activePlayers
    .map((p) => ({
      player: p,
      meta: evaluatePlayerMetaScore(p),
      roles: evaluateDualPhaseRoles(p, 1),
    }))
    .sort((a, b) => (b.meta.metaScore ?? 0) - (a.meta.metaScore ?? 0))
    .slice(0, 8);

  if (params.includeMeta !== false) {
    lines.push(
      `**Top Squad Meta Scores (${META_SCORE_PROVENANCE.metaWeights.tierLabel}: ${META_SCORE_PROVENANCE.metaWeights.patchStatus}; Pot = ${META_SCORE_PROVENANCE.projectedPotential.tierLabel}; ranked across all ${activePlayers.length} players in the pool):**`,
    );
    for (const item of topMeta) {
      const m = item.meta.metaScore != null ? item.meta.metaScore.toFixed(1) : '--';
      const paM = item.meta.paMetaScore != null ? item.meta.paMetaScore.toFixed(1) : '--';
      const roleStr =
        params.includeDualPhase !== false
          ? ` | IP: ${item.roles.bestInPossession?.name ?? '--'} / OOP: ${item.roles.bestOutOfPossession?.name ?? '--'}`
          : '';
      lines.push(
        `- ${item.player.name} (${item.player.position}, ${formatAge(item.player.age)}y): Meta ${m} (Pot ${paM})${roleStr}`,
      );
    }
  }

  if (params.effectivenessFactors && params.effectivenessFactors.length > 0) {
    const recs = recommendTrainingFromEffectiveness(params.effectivenessFactors, 3);
    if (recs.length > 0) {
      lines.push('**Tactical Effectiveness Priority Training:**');
      for (const r of recs) {
        lines.push(
          `- [${r.priority}] ${r.area} — ${r.factorLabel} (${r.score}%): ${r.recommendedSession}`,
        );
      }
    }
  }

  return lines.join('\n');
}
