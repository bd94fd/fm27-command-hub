/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared FM27 Mentoring Group Optimiser & Bad-Influence Flagger (R108).
 * Inspired by ziwtir/fm-mentor-optimizer, built strictly on visible FM27 data:
 * visible Personality label, Determination, Leadership, Age, Squad Unit,
 * relative star potential headroom (zero hidden attributes, zero raw CA/PA),
 * and existing decoded FM27 mentoring groups.
 */

import type { PlayerRecord } from '../types/fm27';
import { readValidAttribute } from './attributeValidity';
import { formatStarRating, MISSING_VALUE } from './formatting';

export interface DecodedMentoringGroup {
  groupNumber: number;
  label: string;
  members: string[];
}

export type PersonalityTier = 'elite' | 'solid' | 'neutral' | 'risk';

export interface PersonalityAssessment {
  tier: PersonalityTier;
  score: number;
  label: string;
  reason: string;
}

export interface BadInfluenceAlert {
  playerId: string;
  name: string;
  position: string;
  age: number;
  personality: string;
  determination: number | null;
  leadership: number | null;
  inActiveGroup: string | null;
  reason: string;
}

export interface MentoringMemberSlot {
  playerId: string;
  name: string;
  position: string;
  age: number;
  personality: string;
  determination: number | null;
  role: 'mentor' | 'mentee';
  ability: number;
  potential: number;
}

export interface RecommendedMentoringGroup {
  groupIndex: number;
  unitLabel: string;
  alreadySetUp: boolean;
  mentors: MentoringMemberSlot[];
  mentees: MentoringMemberSlot[];
  rationale: string;
}

export interface ExistingGroupAudit {
  groupNumber: number;
  label: string;
  members: string[];
  status: 'healthy' | 'bad_influence' | 'weak_mentor';
  note: string;
}

export interface YouthPromotionCandidate {
  playerId: string;
  name: string;
  position: string;
  squadUnit: string;
  age: number;
  personality: string;
  determination: number | null;
  ability: number;
  potential: number;
  suggestedGroupLabel: string;
  reason: string;
}

export interface MentoringOptimizationPlan {
  badInfluences: BadInfluenceAlert[];
  existingGroupAudits: ExistingGroupAudit[];
  recommendedGroups: RecommendedMentoringGroup[];
  worthPromoting: YouthPromotionCandidate[];
  mentorCount: number;
  menteeCount: number;
  headline: string;
}

const ELITE_PERSONALITY_SCORES: ReadonlyArray<[RegExp, number]> = [
  [/^model citizen$/i, 100],
  [/^model professional$/i, 96],
  [/^perfectionist$/i, 94],
  [/^resolute$/i, 92],
  [/^iron willed$/i, 90],
  [/^resilient$/i, 89],
  [/^driven$/i, 88],
  [/^professional$/i, 88],
  [/^spirited$/i, 86],
  [/^fairly professional$/i, 84],
];

const SOLID_PERSONALITY_SCORES: ReadonlyArray<[RegExp, number]> = [
  [/^born leader$/i, 82],
  [/^charismatic leader$/i, 81],
  [/^leader$/i, 80],
  [/^determined$/i, 80],
  [/^fairly determined$/i, 76],
  [/^very ambitious$/i, 75],
  [/^ambitious$/i, 74],
  [/^fairly ambitious$/i, 72],
  [/^devoted$/i, 76],
  [/^very loyal$/i, 74],
  [/^loyal$/i, 73],
  [/^fairly loyal$/i, 72],
  [/^honest$/i, 74],
  [/^sporting$/i, 73],
  [/^fairly sporting$/i, 72],
  [/^jovial$/i, 72],
  [/^light-?hearted$/i, 72],
];

const RISK_PERSONALITY_PATTERNS: ReadonlyArray<[RegExp, number, string]> = [
  [/^slack$/i, 20, 'Slack personality drags down mentee professionalism and training effort.'],
  [/^casual$/i, 25, 'Casual personality lowers training standards in mentoring groups.'],
  [/^spineless$/i, 25, 'Spineless personality harms pressure handling and resolve.'],
  [/^low self-?belief$/i, 28, 'Low Self-Belief weakens mentee composure and resilience.'],
  [/^low determination$/i, 30, 'Low Determination pulls down mentee Determination over time.'],
  [/^easily discouraged$/i, 30, 'Easily Discouraged hurts mentee mental resilience.'],
  [/^unambitious$/i, 34, 'Unambitious slows youth drive and long-term development.'],
  [/^temperamental$/i, 35, 'Temperamental can pass poor temperament onto young players.'],
  [/^volatile$/i, 36, 'Volatile personality creates disciplinary and temperament risk.'],
  [/^confrontational$/i, 36, 'Confrontational personality risks passing poor temperament.'],
  [/^fickle$/i, 38, 'Fickle personality reduces loyalty and stability in youth prospects.'],
  [/^mercenary$/i, 38, 'Mercenary personality lowers loyalty in young mentees.'],
];

export function scoreVisiblePersonality(
  personality: string | null | undefined,
  determination: number | null | undefined,
): PersonalityAssessment {
  const label = (personality || '').trim() || 'Unknown';
  const det =
    typeof determination === 'number' && Number.isFinite(determination) ? determination : null;

  for (const [re, score] of ELITE_PERSONALITY_SCORES) {
    if (re.test(label)) {
      return {
        tier: 'elite',
        score,
        label,
        reason: `${label} is a top-tier FM27 mentoring personality.`,
      };
    }
  }

  for (const [re, score, reason] of RISK_PERSONALITY_PATTERNS) {
    if (re.test(label)) {
      return { tier: 'risk', score, label, reason };
    }
  }

  if (det !== null && det <= 8) {
    return {
      tier: 'risk',
      score: 35,
      label,
      reason: `Low visible Determination (${det}/20) can pull mentee Determination down.`,
    };
  }

  for (const [re, score] of SOLID_PERSONALITY_SCORES) {
    if (re.test(label)) {
      return {
        tier: 'solid',
        score,
        label,
        reason: `${label} provides a positive senior example.`,
      };
    }
  }

  if (/^balanced$/i.test(label) && det !== null && det >= 14) {
    return {
      tier: 'solid',
      score: 74,
      label,
      reason: `Balanced personality backed by strong Determination (${det}/20).`,
    };
  }

  return {
    tier: 'neutral',
    score: det !== null && det >= 12 ? 62 : 55,
    label,
    reason: `${label} is neutral for mentoring — look for an Elite or Solid role model.`,
  };
}

type TacticalUnit = 'Goalkeepers' | 'Defenders' | 'Midfielders' | 'Attackers';

function classifyTacticalUnit(position: string): TacticalUnit {
  const p = (position || '').toUpperCase();
  if (/\bGK\b/.test(p)) return 'Goalkeepers';
  if (/\b(DC|CB|SW|DL|DR|WBL|WBR|LB|RB|LWB|RWB)\b/.test(p) || /D\s*\(/.test(p)) {
    return 'Defenders';
  }
  if (/\b(ST|STC|CF|AML|AMR|AMC|LW|RW)\b/.test(p) || /AM\s*\(/.test(p) || /ST\s*\(/.test(p)) {
    return 'Attackers';
  }
  return 'Midfielders';
}

function toMemberSlot(p: PlayerRecord, role: 'mentor' | 'mentee'): MentoringMemberSlot {
  return {
    playerId: p.id,
    name: p.name,
    position: p.position,
    age: p.age,
    personality: p.personality || 'Unknown',
    determination: readValidAttribute(p.attributes.determination),
    role,
    ability: p.ability,
    potential: p.potential,
  };
}

function isFirstTeamPool(p: PlayerRecord): boolean {
  return !p.squadUnit || p.squadUnit === 'First Team';
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

export function buildMentoringOptimizationPlan(
  players: PlayerRecord[],
  existingGroups: DecodedMentoringGroup[] = [],
): MentoringOptimizationPlan {
  if (players.length === 0) {
    return {
      badInfluences: [],
      existingGroupAudits: [],
      recommendedGroups: [],
      worthPromoting: [],
      mentorCount: 0,
      menteeCount: 0,
      headline: 'Import a .fm save to audit mentoring groups and flag bad influences.',
    };
  }

  const byNormName = new Map<string, PlayerRecord>();
  for (const p of players) {
    byNormName.set(normalizeName(p.name), p);
  }

  const activeGroupByMember = new Map<string, string>();
  for (const g of existingGroups) {
    const groupTitle = g.label || `Group ${g.groupNumber}`;
    for (const m of g.members || []) {
      activeGroupByMember.set(normalizeName(m), groupTitle);
    }
  }

  const firstTeam = players.filter(isFirstTeamPool);
  const youthPool = players.filter((p) => !isFirstTeamPool(p));

  // 1. Bad influences among senior First Team players
  const badInfluences: BadInfluenceAlert[] = firstTeam
    .filter((p) => p.age >= 24)
    .map((p) => {
      const assessment = scoreVisiblePersonality(p.personality, p.attributes.determination);
      return { player: p, assessment };
    })
    .filter(({ assessment }) => assessment.tier === 'risk')
    .sort((a, b) => {
      const aActive = activeGroupByMember.has(normalizeName(a.player.name)) ? 1 : 0;
      const bActive = activeGroupByMember.has(normalizeName(b.player.name)) ? 1 : 0;
      if (bActive !== aActive) return bActive - aActive;
      return (
        (b.player.attributes.leadership ?? 0) - (a.player.attributes.leadership ?? 0) ||
        b.player.age - a.player.age
      );
    })
    .map(({ player, assessment }) => ({
      playerId: player.id,
      name: player.name,
      position: player.position,
      age: player.age,
      personality: player.personality || 'Unknown',
      determination: readValidAttribute(player.attributes.determination),
      leadership: readValidAttribute(player.attributes.leadership),
      inActiveGroup: activeGroupByMember.get(normalizeName(player.name)) ?? null,
      reason: assessment.reason,
    }));

  // 2. Audit existing decoded FM27 mentoring groups
  const existingGroupAudits: ExistingGroupAudit[] = existingGroups.map((g) => {
    const resolved = (g.members || [])
      .map((m) => byNormName.get(normalizeName(m)))
      .filter((p): p is PlayerRecord => Boolean(p));

    const badSenior = resolved.find(
      (p) =>
        p.age >= 24 &&
        scoreVisiblePersonality(p.personality, p.attributes.determination).tier === 'risk',
    );
    const hasStrongMentor = resolved.some(
      (p) =>
        p.age >= 23 &&
        ['elite', 'solid'].includes(
          scoreVisiblePersonality(p.personality, p.attributes.determination).tier,
        ),
    );

    if (badSenior) {
      return {
        groupNumber: g.groupNumber,
        label: g.label || `Group ${g.groupNumber}`,
        members: g.members,
        status: 'bad_influence',
        note: `Remove ${badSenior.name} (${badSenior.personality || 'Low Det'}) — risk of passing weak habits onto younger group members.`,
      };
    }
    if (!hasStrongMentor && resolved.length > 0) {
      return {
        groupNumber: g.groupNumber,
        label: g.label || `Group ${g.groupNumber}`,
        members: g.members,
        status: 'weak_mentor',
        note: 'No Elite or Solid senior mentor (23+) detected — add a stronger role model so youngsters gain Determination and professionalism.',
      };
    }
    return {
      groupNumber: g.groupNumber,
      label: g.label || `Group ${g.groupNumber}`,
      members: g.members,
      status: 'healthy',
      note: 'Already set up cleanly with positive senior influence.',
    };
  });

  // 3. Build recommended First Team mentoring groups (prefer matching tactical units)
  const mentorCandidates = firstTeam
    .filter((p) => {
      const assessment = scoreVisiblePersonality(p.personality, p.attributes.determination);
      const isSeniorEnough = p.age >= 24 || (p.age >= 22 && (p.attributes.leadership ?? 0) >= 13);
      return isSeniorEnough && (assessment.tier === 'elite' || assessment.tier === 'solid');
    })
    .sort((a, b) => {
      const sa = scoreVisiblePersonality(a.personality, a.attributes.determination).score;
      const sb = scoreVisiblePersonality(b.personality, b.attributes.determination).score;
      if (sb !== sa) return sb - sa;
      return (b.attributes.leadership ?? 0) - (a.attributes.leadership ?? 0) || b.age - a.age;
    });

  const menteeCandidates = firstTeam
    .filter((p) => {
      const assessment = scoreVisiblePersonality(p.personality, p.attributes.determination);
      const headroom = p.potential - p.ability;
      const isYouthTarget = p.age <= 21 || (p.age <= 22 && headroom >= 0.5);
      return isYouthTarget && assessment.score < 85;
    })
    .sort((a, b) => {
      const headroomDiff = b.potential - b.ability - (a.potential - a.ability);
      if (headroomDiff !== 0) return headroomDiff;
      return b.potential - a.potential || a.age - b.age;
    });

  const usedMentorIds = new Set<string>();
  const usedMenteeIds = new Set<string>();
  const recommendedGroups: RecommendedMentoringGroup[] = [];

  const unitsOrder: TacticalUnit[] = ['Defenders', 'Midfielders', 'Attackers', 'Goalkeepers'];
  for (const unit of unitsOrder) {
    if (recommendedGroups.length >= 4) break;
    const unitMentors = mentorCandidates.filter(
      (m) => !usedMentorIds.has(m.id) && classifyTacticalUnit(m.position) === unit,
    );
    const unitMentees = menteeCandidates.filter(
      (m) => !usedMenteeIds.has(m.id) && classifyTacticalUnit(m.position) === unit,
    );

    if (unitMentors.length === 0 || unitMentees.length === 0) continue;

    const pickedMentors = unitMentors.slice(0, unitMentees.length >= 2 ? 2 : 1);
    const pickedMentees = unitMentees.slice(0, 3);
    for (const m of pickedMentors) usedMentorIds.add(m.id);
    for (const m of pickedMentees) usedMenteeIds.add(m.id);

    const groupMemberNames = new Set(
      [...pickedMentors, ...pickedMentees].map((p) => normalizeName(p.name)),
    );
    const alreadySetUp = existingGroups.some((eg) => {
      const egSet = new Set((eg.members || []).map(normalizeName));
      let overlap = 0;
      for (const n of groupMemberNames) {
        if (egSet.has(n)) overlap++;
      }
      return overlap >= Math.min(3, groupMemberNames.size);
    });

    const leadMentor = pickedMentors[0]!;
    recommendedGroups.push({
      groupIndex: recommendedGroups.length + 1,
      unitLabel: `${unit} Unit`,
      alreadySetUp,
      mentors: pickedMentors.map((m) => toMemberSlot(m, 'mentor')),
      mentees: pickedMentees.map((m) => toMemberSlot(m, 'mentee')),
      rationale: `${leadMentor.name} (${leadMentor.personality || 'Solid'}, Det ${readValidAttribute(leadMentor.attributes.determination) ?? MISSING_VALUE}) anchors ${pickedMentees.length} ${unit.toLowerCase()} prospect${pickedMentees.length === 1 ? '' : 's'} training in the same unit.`,
    });
  }

  // Cross-unit fallback if spare strong mentors and unpaired mentees remain
  const remainingMentors = mentorCandidates.filter((m) => !usedMentorIds.has(m.id));
  const remainingMentees = menteeCandidates.filter((m) => !usedMenteeIds.has(m.id));
  if (recommendedGroups.length < 4 && remainingMentors.length > 0 && remainingMentees.length > 0) {
    const pickedMentors = remainingMentors.slice(0, 2);
    const pickedMentees = remainingMentees.slice(0, 3);
    const leadMentor = pickedMentors[0]!;
    recommendedGroups.push({
      groupIndex: recommendedGroups.length + 1,
      unitLabel: 'Mixed First-Team Group',
      alreadySetUp: false,
      mentors: pickedMentors.map((m) => toMemberSlot(m, 'mentor')),
      mentees: pickedMentees.map((m) => toMemberSlot(m, 'mentee')),
      rationale: `Pairs remaining role model ${leadMentor.name} (${leadMentor.personality || 'Solid'}) with ${pickedMentees.length} unpaired first-team prospect${pickedMentees.length === 1 ? '' : 's'}.`,
    });
  }

  // 4. U21 / U18 Youth "Worth Promoting" to First Team for mentoring
  const worthPromoting: YouthPromotionCandidate[] =
    mentorCandidates.length === 0
      ? []
      : youthPool
          .filter((p) => {
            const assessment = scoreVisiblePersonality(p.personality, p.attributes.determination);
            const headroom = p.potential - p.ability;
            return p.age <= 20 && p.potential >= 3.0 && headroom >= 1.0 && assessment.score < 75;
          })
          .sort((a, b) => b.potential - a.potential || a.age - b.age)
          .slice(0, 5)
          .map((p) => {
            const unit = classifyTacticalUnit(p.position);
            const matchingGroup =
              recommendedGroups.find((g) => g.unitLabel.startsWith(unit)) ??
              recommendedGroups[0] ??
              null;
            return {
              playerId: p.id,
              name: p.name,
              position: p.position,
              squadUnit: p.squadUnit || 'Youth',
              age: p.age,
              personality: p.personality || 'Unknown',
              determination: readValidAttribute(p.attributes.determination),
              ability: p.ability,
              potential: p.potential,
              suggestedGroupLabel: matchingGroup ? matchingGroup.unitLabel : `${unit} Mentor Group`,
              reason: `${formatStarRating(p.potential)} potential (${p.personality || 'Neutral'}, Det ${readValidAttribute(p.attributes.determination) ?? MISSING_VALUE}) — move to First Team training to join mentoring while still available for ${p.squadUnit || 'Youth'} matches.`,
            };
          });

  const activeBadCount = badInfluences.filter((b) => b.inActiveGroup !== null).length;
  const headline =
    activeBadCount > 0
      ? `${activeBadCount} bad influence${activeBadCount === 1 ? '' : 's'} currently inside active mentoring groups — remove first.`
      : badInfluences.length > 0
        ? `${badInfluences.length} senior bad influence${badInfluences.length === 1 ? '' : 's'} flagged to keep out · ${recommendedGroups.length} recommended group${recommendedGroups.length === 1 ? '' : 's'}.`
        : recommendedGroups.length > 0
          ? `Zero bad-influence seniors detected · ${recommendedGroups.length} clean mentoring group${recommendedGroups.length === 1 ? '' : 's'} ready (${worthPromoting.length} youth worth promoting).`
          : 'No eligible senior mentor + U21 mentee pairings in the current first-team squad.';

  return {
    badInfluences,
    existingGroupAudits,
    recommendedGroups,
    worthPromoting,
    mentorCount: mentorCandidates.length,
    menteeCount: menteeCandidates.length,
    headline,
  };
}

export function formatMentoringPlanForAnalyst(plan: MentoringOptimizationPlan): string {
  const lines: string[] = [`MENTORING OPTIMISER (${plan.headline}):`];

  if (plan.badInfluences.length > 0) {
    const badList = plan.badInfluences
      .slice(0, 4)
      .map(
        (b) =>
          `${b.name} (${b.position}, ${b.age}y, ${b.personality}, Det ${b.determination ?? MISSING_VALUE}${b.inActiveGroup ? ` · IN ${b.inActiveGroup}` : ''})`,
      )
      .join('; ');
    lines.push(`- Bad Influences to Keep Out: ${badList}`);
  }

  for (const g of plan.recommendedGroups) {
    const mentors = g.mentors.map((m) => `${m.name} (${m.position}, ${m.personality})`).join(', ');
    const mentees = g.mentees.map((m) => `${m.name} (${m.position}, ${m.age}y)`).join(', ');
    lines.push(
      `- ${g.unitLabel}${g.alreadySetUp ? ' [Already Set Up]' : ''}: Mentors=[${mentors}] -> Mentees=[${mentees}]`,
    );
  }

  if (plan.worthPromoting.length > 0) {
    const promo = plan.worthPromoting
      .slice(0, 3)
      .map(
        (y) =>
          `${y.name} (${y.position}, ${y.squadUnit}, ${y.age}y, ${formatStarRating(y.potential)} pot)`,
      )
      .join('; ');
    lines.push(`- Youth Worth Promoting for Mentoring: ${promo}`);
  }

  return lines.join('\n');
}
