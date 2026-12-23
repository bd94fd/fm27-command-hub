/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared visible-only Captaincy Ranker & Succession Audit engine (R716).
 * Inspired by Mezzala's dressing_room captaincy audit, using strictly visible
 * FM27 fields (leadership, determination, teamwork, visible personality,
 * dressing-room influence, age, loan/trial status, and contract expiry).
 * Zero raw CA/PA or hidden attributes.
 */

import type { PlayerRecord } from '../types/fm27';
import { readValidAge } from './ageValidity';
import { readValidAttribute } from './attributeValidity';
import { resolvePlayerContractMonthsLeft } from './contractExpiryHelper';
import { computeDressingRoomInfluence } from './mentoringMapAndMarket';
import { scoreVisiblePersonality, type PersonalityTier } from './mentoringOptimizer';
import { isFirstTeamPlayer, isLoanedOutSquadPlayer } from './squadPoolSummary';

export const MIN_CAPTAIN_AGE = 23;
export const MIN_CAPTAIN_CONTRACT_MONTHS = 12;
export const AGEING_CAPTAIN_THRESHOLD = 33;

export interface CaptaincyHolderSummary {
  playerId: string;
  uid: number | null;
  name: string;
  position: string;
  age: number | null;
  role: 'captain' | 'vice_captain';
  leadership: number | null;
  determination: number | null;
  teamwork: number | null;
  personality: string;
  personalityTier: PersonalityTier;
  onLoan: boolean;
  contractMonthsRemaining: number | null;
  isExpiringSoon: boolean;
}

export interface CaptaincyCandidate {
  rank: number;
  playerId: string;
  uid: number | null;
  name: string;
  position: string;
  age: number;
  score: number;
  leadership: number | null;
  determination: number | null;
  teamwork: number | null;
  personality: string;
  personalityTier: PersonalityTier;
  influence: number;
  contractMonthsRemaining: number | null;
  isCurrentCaptain: boolean;
  isCurrentViceCaptain: boolean;
  strengthReasons: string[];
}

export interface ExcludedCaptaincyCandidate {
  playerId: string;
  uid: number | null;
  name: string;
  position: string;
  age: number | null;
  leadership: number | null;
  reasons: string[];
}

export type CaptaincyConcernSeverity = 'high' | 'medium' | 'info';

export interface CaptaincyConcern {
  id: string;
  severity: CaptaincyConcernSeverity;
  playerId: string | null;
  playerName: string;
  title: string;
  detail: string;
}

export interface CaptaincyAuditReport {
  currentCaptain: CaptaincyHolderSummary | null;
  currentViceCaptain: CaptaincyHolderSummary | null;
  topCandidates: CaptaincyCandidate[];
  topRecommendedSuccessor: CaptaincyCandidate | null;
  concerns: CaptaincyConcern[];
  excludedCandidates: ExcludedCaptaincyCandidate[];
  eligibleCount: number;
  headline: string;
}

function hasDecodedSquadUnitMetadata(player: PlayerRecord): boolean {
  return (
    (typeof player.teamType === 'number' &&
      Number.isFinite(player.teamType) &&
      player.teamType >= 0) ||
    (typeof player.ownerTeamType === 'number' &&
      Number.isFinite(player.ownerTeamType) &&
      player.ownerTeamType >= 0) ||
    (typeof player.squadUnit === 'string' && player.squadUnit.trim().length > 0)
  );
}

function isCaptaincyFirstTeamEligible(player: PlayerRecord): boolean {
  if (isLoanedOutSquadPlayer(player)) return false;
  if (!isFirstTeamPlayer(player)) return false;
  if (!hasDecodedSquadUnitMetadata(player)) {
    if (typeof player.teamMaxAge === 'number' && player.teamMaxAge > 0 && player.teamMaxAge <= 23) {
      return false;
    }
    const squad = (player.teamName || '').toLowerCase();
    if (
      squad.includes('u18') ||
      squad.includes('u19') ||
      squad.includes('u21') ||
      squad.includes('u23') ||
      squad.includes('youth') ||
      squad.includes('reserve')
    ) {
      return false;
    }
  }
  return true;
}

function buildStrengthReasons(
  leadership: number | null,
  determination: number | null,
  teamwork: number | null,
  personalityLabel: string,
  personalityTier: PersonalityTier,
  influence: number,
  contractMonths: number | null,
): string[] {
  const reasons: string[] = [];
  if (leadership !== null && leadership >= 15) {
    reasons.push(`Strong leadership (${leadership}/20)`);
  } else if (leadership !== null && leadership >= 12) {
    reasons.push(`Solid leadership (${leadership}/20)`);
  }
  if (personalityTier === 'elite') {
    reasons.push(`${personalityLabel} personality`);
  } else if (personalityTier === 'solid') {
    reasons.push(`Positive ${personalityLabel} profile`);
  }
  if (determination !== null && determination >= 15) {
    reasons.push(`High determination (${determination}/20)`);
  }
  if (teamwork !== null && teamwork >= 15) {
    reasons.push(`High teamwork (${teamwork}/20)`);
  }
  if (influence >= 70) {
    reasons.push(`High dressing-room influence (${influence}/100)`);
  }
  if (contractMonths !== null && contractMonths >= 24) {
    reasons.push(`Secure contract (${contractMonths}m left)`);
  }
  if (reasons.length === 0) {
    reasons.push('Eligible permanent senior option');
  }
  return reasons.slice(0, 4);
}

function buildHolderSummary(
  player: PlayerRecord,
  role: 'captain' | 'vice_captain',
  saveDate?: string | null,
): CaptaincyHolderSummary {
  const leadership = readValidAttribute(player.attributes?.leadership);
  const determination = readValidAttribute(player.attributes?.determination);
  const teamwork = readValidAttribute(player.attributes?.teamwork);
  const personalityEval = scoreVisiblePersonality(player.personality, determination);
  const contractMonths = resolvePlayerContractMonthsLeft(player, saveDate);
  const age = readValidAge(player.age);

  return {
    playerId: player.id,
    uid: typeof player.uid === 'number' && Number.isFinite(player.uid) ? player.uid : null,
    name: player.name,
    position: player.position,
    age,
    role,
    leadership,
    determination,
    teamwork,
    personality: personalityEval.label,
    personalityTier: personalityEval.tier,
    onLoan: Boolean(player.onLoan),
    contractMonthsRemaining: contractMonths,
    isExpiringSoon: contractMonths !== null && contractMonths < MIN_CAPTAIN_CONTRACT_MONTHS,
  };
}

/**
 * Deterministic visible-only captaincy score (0–100 scale):
 * - Double-weighted visible Leadership (2x attribute weight)
 * - Visible Determination & Teamwork
 * - Visible Personality assessment (`scoreVisiblePersonality`)
 * - Dressing-room influence (`computeDressingRoomInfluence`)
 */
export function scoreCaptaincyCandidate(
  player: PlayerRecord,
  squadMaxAbility: number,
): {
  score: number;
  leadership: number | null;
  determination: number | null;
  teamwork: number | null;
  personalityLabel: string;
  personalityTier: PersonalityTier;
  influence: number;
} {
  const leadership = readValidAttribute(player.attributes?.leadership);
  const determination = readValidAttribute(player.attributes?.determination);
  const teamwork = readValidAttribute(player.attributes?.teamwork);
  const personalityEval = scoreVisiblePersonality(player.personality, determination);
  const influence = computeDressingRoomInfluence(player, squadMaxAbility);

  // Neutral fallbacks when partial CSV/HTML imports omit individual attributes
  const effLead = leadership ?? 10;
  const effDet = determination ?? 10;
  const effTeam = teamwork ?? 10;

  // Double-weighted leadership (2 * effLead) alongside determination (1x) and teamwork (1x)
  // Attribute component: max (2*20 + 20 + 20) = 80 -> scaled to 56 pts
  const attrScore = ((effLead * 2 + effDet + effTeam) / 80) * 56;
  // Visible personality component (0-100) -> scaled to 24 pts
  const personalityScore = (personalityEval.score / 100) * 24;
  // Dressing-room influence component (0-100) -> scaled to 20 pts
  const influenceScore = (influence / 100) * 20;

  const score = Math.max(
    0,
    Math.min(100, Math.round(attrScore + personalityScore + influenceScore)),
  );

  return {
    score,
    leadership,
    determination,
    teamwork,
    personalityLabel: personalityEval.label,
    personalityTier: personalityEval.tier,
    influence,
  };
}

const SEVERITY_ORDER: Record<CaptaincyConcernSeverity, number> = {
  high: 0,
  medium: 1,
  info: 2,
};

/**
 * Runs a strictly visible-only Captaincy Ranker & Succession Audit across the
 * first-team squad.
 */
export function buildCaptaincyAudit(
  players: ReadonlyArray<PlayerRecord>,
  saveDate?: string | null,
): CaptaincyAuditReport {
  const activeSquad = players.filter((p) => !isLoanedOutSquadPlayer(p));
  const firstTeam = activeSquad.filter((p) => isCaptaincyFirstTeamEligible(p));
  const pool = firstTeam.length > 0 ? firstTeam : activeSquad;

  const squadMaxAbility =
    pool.reduce((max, p) => (Number.isFinite(p.ability) && p.ability > max ? p.ability : max), 0) ||
    5;

  let currentCaptain: CaptaincyHolderSummary | null = null;
  let currentViceCaptain: CaptaincyHolderSummary | null = null;

  const scoredEligible: Array<Omit<CaptaincyCandidate, 'rank'>> = [];
  const excludedCandidates: ExcludedCaptaincyCandidate[] = [];

  for (const player of pool) {
    if (player.isCaptain && !currentCaptain) {
      currentCaptain = buildHolderSummary(player, 'captain', saveDate);
    }
    if (player.isViceCaptain && !currentViceCaptain) {
      currentViceCaptain = buildHolderSummary(player, 'vice_captain', saveDate);
    }

    const age = readValidAge(player.age);
    const contractMonths = resolvePlayerContractMonthsLeft(player, saveDate);
    const leadership = readValidAttribute(player.attributes?.leadership);

    const exclusionReasons: string[] = [];
    if (player.onTrial) {
      exclusionReasons.push('On trial');
    }
    if (player.onLoan) {
      exclusionReasons.push('On loan (not permanent)');
    }
    if (age === null) {
      exclusionReasons.push('Age unavailable');
    } else if (age < MIN_CAPTAIN_AGE) {
      exclusionReasons.push(`Under ${MIN_CAPTAIN_AGE} (age ${age})`);
    }
    if (contractMonths === null) {
      if (!player.onTrial) {
        exclusionReasons.push('Contract expiry unknown (< 12m unverified)');
      }
    } else if (contractMonths < MIN_CAPTAIN_CONTRACT_MONTHS) {
      exclusionReasons.push(`Contract expires in ${contractMonths}m (< 12m)`);
    }

    if (exclusionReasons.length > 0) {
      excludedCandidates.push({
        playerId: player.id,
        uid: typeof player.uid === 'number' && Number.isFinite(player.uid) ? player.uid : null,
        name: player.name,
        position: player.position,
        age,
        leadership,
        reasons: exclusionReasons,
      });
      continue;
    }

    const scored = scoreCaptaincyCandidate(player, squadMaxAbility);
    scoredEligible.push({
      playerId: player.id,
      uid: typeof player.uid === 'number' && Number.isFinite(player.uid) ? player.uid : null,
      name: player.name,
      position: player.position,
      age: age as number,
      score: scored.score,
      leadership: scored.leadership,
      determination: scored.determination,
      teamwork: scored.teamwork,
      personality: scored.personalityLabel,
      personalityTier: scored.personalityTier,
      influence: scored.influence,
      contractMonthsRemaining: contractMonths,
      isCurrentCaptain: Boolean(player.isCaptain),
      isCurrentViceCaptain: Boolean(player.isViceCaptain),
      strengthReasons: buildStrengthReasons(
        scored.leadership,
        scored.determination,
        scored.teamwork,
        scored.personalityLabel,
        scored.personalityTier,
        scored.influence,
        contractMonths,
      ),
    });
  }

  scoredEligible.sort(
    (a, b) =>
      b.score - a.score ||
      (b.leadership ?? 0) - (a.leadership ?? 0) ||
      b.influence - a.influence ||
      a.name.localeCompare(b.name),
  );

  const topCandidates: CaptaincyCandidate[] = scoredEligible.slice(0, 3).map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
  }));

  const topRecommendedSuccessor =
    topCandidates.find((c) => !c.isCurrentCaptain) ?? topCandidates[0] ?? null;

  excludedCandidates.sort(
    (a, b) => (b.leadership ?? -1) - (a.leadership ?? -1) || a.name.localeCompare(b.name),
  );

  // Evaluate succession & dressing-room concerns
  const concerns: CaptaincyConcern[] = [];

  const evaluateHolder = (holder: CaptaincyHolderSummary) => {
    const roleLabel = holder.role === 'captain' ? 'Club Captain' : 'Vice-Captain';
    if (holder.onLoan) {
      concerns.push({
        id: `loanee_${holder.role}_${holder.playerId}`,
        severity: 'high',
        playerId: holder.playerId,
        playerName: holder.name,
        title: `${roleLabel} is on loan`,
        detail: `${holder.name} holds the ${roleLabel.toLowerCase()} role while on loan and may leave at season end.`,
      });
    }
    if (holder.isExpiringSoon && holder.contractMonthsRemaining !== null) {
      concerns.push({
        id: `expiring_${holder.role}_${holder.playerId}`,
        severity: 'high',
        playerId: holder.playerId,
        playerName: holder.name,
        title: `${roleLabel} contract under 12m`,
        detail: `${holder.name} has ${holder.contractMonthsRemaining}m remaining — renew or prepare a permanent successor.`,
      });
    }
    if (holder.personalityTier === 'risk') {
      concerns.push({
        id: `risk_personality_${holder.role}_${holder.playerId}`,
        severity: 'high',
        playerId: holder.playerId,
        playerName: holder.name,
        title: `${roleLabel} has risk personality`,
        detail: `${holder.name} (${holder.personality}) can undermine dressing-room standards and youth mentoring.`,
      });
    }
  };

  if (currentCaptain) {
    evaluateHolder(currentCaptain);
    const vcInTop3 =
      currentViceCaptain !== null &&
      topCandidates.some((c) => c.playerId === currentViceCaptain?.playerId);
    if (
      currentCaptain.age !== null &&
      currentCaptain.age >= AGEING_CAPTAIN_THRESHOLD &&
      !vcInTop3
    ) {
      concerns.push({
        id: `ageing_captain_${currentCaptain.playerId}`,
        severity: 'medium',
        playerId: currentCaptain.playerId,
        playerName: currentCaptain.name,
        title: 'Ageing captain without top-ranked vice-captain',
        detail: `${currentCaptain.name} is ${currentCaptain.age} and no current vice-captain ranks in the top 3 permanent candidates.`,
      });
    }
  }

  if (currentViceCaptain) {
    evaluateHolder(currentViceCaptain);
  }

  // Flag high-influence negative-personality squad members
  for (const player of pool) {
    if (player.onTrial) continue;
    const det = readValidAttribute(player.attributes?.determination);
    const pEval = scoreVisiblePersonality(player.personality, det);
    if (pEval.tier !== 'risk') continue;
    const influence = computeDressingRoomInfluence(player, squadMaxAbility);
    if (influence >= 55) {
      const alreadyFlaggedAsHolder =
        player.id === currentCaptain?.playerId || player.id === currentViceCaptain?.playerId;
      if (!alreadyFlaggedAsHolder) {
        concerns.push({
          id: `high_influence_risk_${player.id}`,
          severity: 'medium',
          playerId: player.id,
          playerName: player.name,
          title: 'High-influence risk personality',
          detail: `${player.name} (${pEval.label}, influence ${influence}/100) carries dressing-room weight with a negative visible personality.`,
        });
      }
    }
  }

  concerns.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      a.playerName.localeCompare(b.playerName),
  );

  const highCount = concerns.filter((c) => c.severity === 'high').length;
  const headline =
    topCandidates.length === 0
      ? 'No permanent first-team players aged 23+ with 12+ contract months currently qualify for captaincy.'
      : highCount > 0
        ? `${highCount} high-priority captaincy succession risk${highCount === 1 ? '' : 's'} flagged — top permanent candidate: ${topCandidates[0].name} (${topCandidates[0].score}/100).`
        : `Top permanent captain candidate: ${topCandidates[0].name} (${topCandidates[0].score}/100) from ${scoredEligible.length} eligible senior players.`;

  return {
    currentCaptain,
    currentViceCaptain,
    topCandidates,
    topRecommendedSuccessor,
    concerns,
    excludedCandidates,
    eligibleCount: scoredEligible.length,
    headline,
  };
}

export function formatCaptaincyAuditForAnalyst(report: CaptaincyAuditReport): string {
  const lines: string[] = [];
  if (report.topCandidates.length > 0) {
    lines.push(
      `Captaincy Top 3 Permanent Candidates (visible-only, age 23+, >=12m contract): ${report.topCandidates
        .map(
          (c) =>
            `#${c.rank} ${c.name} (${c.position}, ${c.age}y, score ${c.score}/100, Lead ${c.leadership ?? '?'}, Det ${c.determination ?? '?'}, Team ${c.teamwork ?? '?'}, ${c.personality}${c.isCurrentCaptain ? ', Current C' : c.isCurrentViceCaptain ? ', Current VC' : ''})`,
        )
        .join(' | ')}`,
    );
  }
  if (report.concerns.length > 0) {
    lines.push(
      `Captaincy & Dressing-Room Concerns (${report.concerns.length}): ${report.concerns
        .slice(0, 5)
        .map((c) => `[${c.severity.toUpperCase()}] ${c.playerName}: ${c.title} — ${c.detail}`)
        .join(' | ')}`,
    );
  }
  return lines.join('\n');
}

export function buildCaptaincyAuditPrompt(report: CaptaincyAuditReport): string {
  const holders = [
    report.currentCaptain ? `Captain: ${report.currentCaptain.name}` : 'Captain: Unassigned',
    report.currentViceCaptain
      ? `Vice-Captain: ${report.currentViceCaptain.name}`
      : 'Vice-Captain: Unassigned',
  ].join(', ');
  const top = report.topCandidates
    .map(
      (c) => `#${c.rank} ${c.name} (${c.score}/100, Lead ${c.leadership ?? '?'}, ${c.personality})`,
    )
    .join('; ');
  const alerts =
    report.concerns.length > 0
      ? ` Alerts: ${report.concerns
          .slice(0, 3)
          .map((c) => `${c.playerName} (${c.title})`)
          .join('; ')}.`
      : '';
  return `Audit our FM27 club captaincy and succession plan. Current holders: ${holders}. Top 3 permanent candidates: ${top || 'none eligible'}.${alerts} Recommend: (1) Whether to keep or change the armband now, (2) Who should be Vice-Captain for succession, and (3) Any dressing-room risk to manage before the next window.`;
}
