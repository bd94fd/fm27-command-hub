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
  leadership?: number | null;
  role: 'mentor' | 'mentee';
  ability: number;
  potential: number;
}

export interface DeterminationSlipRisk {
  playerId: string;
  playerName: string;
  menteeDetermination: number;
  mentorWeightedDetermination: number;
  gap: number;
  message: string;
}

export interface BadInfluenceMemberRisk {
  playerId: string;
  name: string;
  personality: string;
  determination: number | null;
  reason: string;
}

export interface MentoringGroupHealth {
  totalPlayers: number;
  isUndersized: boolean;
  hasMentor: boolean;
  hasMentee: boolean;
  mentorWeightedDetermination: number | null;
  badInfluenceMembers: BadInfluenceMemberRisk[];
  determinationSlipRisks: DeterminationSlipRisk[];
  status: 'healthy' | 'warning' | 'invalid';
  isValid: boolean;
  warnings: string[];
}

export interface RecommendedMentoringGroup {
  groupIndex: number;
  unitLabel: string;
  alreadySetUp: boolean;
  undersized: boolean;
  mentors: MentoringMemberSlot[];
  mentees: MentoringMemberSlot[];
  health: MentoringGroupHealth;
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

function formatNumberCompact(value: number): string {
  const fixed = Math.round(value * 10) / 10;
  return Number.isInteger(fixed) ? String(fixed) : fixed.toFixed(1);
}

/**
 * Pure health evaluator for a mentoring group using strictly visible FM27 data:
 * group size (minimum 3 players), bad-influence seniors, and visible Determination
 * slip risk (mentee visible Determination >= 2 points above mentor weighted Determination).
 */
export function evaluateGroupHealth(group: {
  mentors: readonly MentoringMemberSlot[];
  mentees: readonly MentoringMemberSlot[];
}): MentoringGroupHealth {
  const mentors = group.mentors;
  const mentees = group.mentees;
  const totalPlayers = mentors.length + mentees.length;
  const isUndersized = totalPlayers < 3;
  const hasMentor = mentors.length > 0;
  const hasMentee = mentees.length > 0;

  const badInfluenceMembers: BadInfluenceMemberRisk[] = [];
  for (const member of [...mentors, ...mentees]) {
    const isSeniorOrMentor = member.role === 'mentor' || member.age >= 24;
    if (!isSeniorOrMentor) continue;
    const assessment = scoreVisiblePersonality(member.personality, member.determination);
    if (assessment.tier === 'risk') {
      badInfluenceMembers.push({
        playerId: member.playerId,
        name: member.name,
        personality: member.personality || 'Unknown',
        determination: member.determination,
        reason: assessment.reason,
      });
    }
  }

  let weightedDetSum = 0;
  let weightTotal = 0;
  for (const mentor of mentors) {
    if (
      typeof mentor.determination !== 'number' ||
      !Number.isFinite(mentor.determination) ||
      mentor.determination < 1 ||
      mentor.determination > 20
    ) {
      continue;
    }
    const weight =
      typeof mentor.leadership === 'number' &&
      Number.isFinite(mentor.leadership) &&
      mentor.leadership > 0
        ? mentor.leadership
        : 10;
    weightedDetSum += mentor.determination * weight;
    weightTotal += weight;
  }

  const mentorWeightedDetermination =
    weightTotal > 0 ? Math.round((weightedDetSum / weightTotal) * 10) / 10 : null;

  const determinationSlipRisks: DeterminationSlipRisk[] = [];
  if (mentorWeightedDetermination !== null) {
    for (const mentee of mentees) {
      if (
        typeof mentee.determination !== 'number' ||
        !Number.isFinite(mentee.determination) ||
        mentee.determination < 1 ||
        mentee.determination > 20
      ) {
        continue;
      }
      const gap = Math.round((mentee.determination - mentorWeightedDetermination) * 10) / 10;
      if (gap >= 2) {
        const gapLabel = formatNumberCompact(gap);
        const avgLabel = formatNumberCompact(mentorWeightedDetermination);
        determinationSlipRisks.push({
          playerId: mentee.playerId,
          playerName: mentee.name,
          menteeDetermination: mentee.determination,
          mentorWeightedDetermination,
          gap,
          message: `Det slip risk: ${mentee.name} (Det ${mentee.determination}) is ${gapLabel} points above mentor average (${avgLabel})`,
        });
      }
    }
  }

  const warnings: string[] = [];
  if (isUndersized) {
    const needed = 3 - totalPlayers;
    warnings.push(
      `Undersized group (${totalPlayers}/3 players) — add ${needed} more player${needed === 1 ? '' : 's'} for a valid FM27 mentoring group.`,
    );
  }
  if (!hasMentor) {
    warnings.push('No senior mentor assigned — add an Elite or Solid role model.');
  }
  if (!hasMentee) {
    warnings.push('No youngster assigned — add at least one prospect to mentor.');
  }
  for (const bad of badInfluenceMembers) {
    warnings.push(
      `Bad-influence senior: ${bad.name} (${bad.personality}, Det ${bad.determination ?? MISSING_VALUE}) — remove from group.`,
    );
  }
  for (const slip of determinationSlipRisks) {
    warnings.push(slip.message);
  }

  const isValid = !isUndersized && hasMentor && hasMentee && badInfluenceMembers.length === 0;
  const status: MentoringGroupHealth['status'] = !isValid
    ? 'invalid'
    : determinationSlipRisks.length > 0
      ? 'warning'
      : 'healthy';

  return {
    totalPlayers,
    isUndersized,
    hasMentor,
    hasMentee,
    mentorWeightedDetermination,
    badInfluenceMembers,
    determinationSlipRisks,
    status,
    isValid,
    warnings,
  };
}

function toMemberSlot(p: PlayerRecord, role: 'mentor' | 'mentee'): MentoringMemberSlot {
  return {
    playerId: p.id,
    name: p.name,
    position: p.position,
    age: p.age,
    personality: p.personality || 'Unknown',
    determination: readValidAttribute(p.attributes.determination),
    leadership: readValidAttribute(p.attributes.leadership),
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

  const mentorIdSet = new Set(mentorCandidates.map((m) => m.id));
  const menteeCandidates = firstTeam
    .filter((p) => {
      if (mentorIdSet.has(p.id)) return false;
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

  const isGroupAlreadySetUp = (members: readonly PlayerRecord[]): boolean => {
    const groupMemberNames = new Set(members.map((p) => normalizeName(p.name)));
    return existingGroups.some((eg) => {
      const egSet = new Set((eg.members || []).map(normalizeName));
      let overlap = 0;
      for (const n of groupMemberNames) {
        if (egSet.has(n)) overlap++;
      }
      return overlap >= Math.min(3, groupMemberNames.size);
    });
  };

  const pushRecommendedGroup = (
    unitLabel: string,
    pickedMentors: PlayerRecord[],
    pickedMentees: PlayerRecord[],
    rationale: string,
  ): void => {
    const mentorSlots = pickedMentors.map((m) => toMemberSlot(m, 'mentor'));
    const menteeSlots = pickedMentees.map((m) => toMemberSlot(m, 'mentee'));
    const health = evaluateGroupHealth({ mentors: mentorSlots, mentees: menteeSlots });
    recommendedGroups.push({
      groupIndex: recommendedGroups.length + 1,
      unitLabel,
      alreadySetUp: isGroupAlreadySetUp([...pickedMentors, ...pickedMentees]),
      undersized: health.isUndersized,
      mentors: mentorSlots,
      mentees: menteeSlots,
      health,
      rationale,
    });
  };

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
    // Defer 2-player unit pairs so they can fold into a valid 3+ cross-unit group.
    if (unitMentors.length + unitMentees.length < 3) continue;

    const pickedMentors = unitMentors.slice(
      0,
      unitMentees.length === 1 ? 2 : Math.min(2, unitMentors.length),
    );
    const pickedMentees = unitMentees.slice(0, 3);
    for (const m of pickedMentors) usedMentorIds.add(m.id);
    for (const m of pickedMentees) usedMenteeIds.add(m.id);

    const leadMentor = pickedMentors[0]!;
    pushRecommendedGroup(
      `${unit} Unit`,
      pickedMentors,
      pickedMentees,
      `${leadMentor.name} (${leadMentor.personality || 'Solid'}, Det ${readValidAttribute(leadMentor.attributes.determination) ?? MISSING_VALUE}) anchors ${pickedMentees.length} ${unit.toLowerCase()} prospect${pickedMentees.length === 1 ? '' : 's'} training in the same unit.`,
    );
  }

  // Cross-unit fallback: fold remaining mentors and mentees (including deferred 2-player unit pairs)
  // into valid 3+ player mixed groups.
  while (recommendedGroups.length < 4) {
    const remainingMentors = mentorCandidates.filter((m) => !usedMentorIds.has(m.id));
    const remainingMentees = menteeCandidates.filter((m) => !usedMenteeIds.has(m.id));
    if (
      remainingMentors.length === 0 ||
      remainingMentees.length === 0 ||
      remainingMentors.length + remainingMentees.length < 3
    ) {
      break;
    }
    const pickedMentors = remainingMentors.slice(
      0,
      remainingMentees.length === 1 ? 2 : Math.min(2, remainingMentors.length),
    );
    const pickedMentees = remainingMentees.slice(0, 3);
    for (const m of pickedMentors) usedMentorIds.add(m.id);
    for (const m of pickedMentees) usedMenteeIds.add(m.id);

    const leadMentor = pickedMentors[0]!;
    pushRecommendedGroup(
      'Mixed First-Team Group',
      pickedMentors,
      pickedMentees,
      `Pairs remaining role model ${leadMentor.name} (${leadMentor.personality || 'Solid'}) with ${pickedMentees.length} unpaired first-team prospect${pickedMentees.length === 1 ? '' : 's'}.`,
    );
  }

  // Handle a leftover 2-player pair (1 mentor + 1 mentee): fold into an existing group with room
  // (up to 5 players) if one exists, otherwise emit marked explicitly as undersized (< 3 players).
  const finalMentors = mentorCandidates.filter((m) => !usedMentorIds.has(m.id));
  const finalMentees = menteeCandidates.filter((m) => !usedMenteeIds.has(m.id));
  if (finalMentors.length > 0 && finalMentees.length > 0) {
    const leftoverMentor = finalMentors[0]!;
    const leftoverMentee = finalMentees[0]!;
    const expandable = recommendedGroups.find((g) => g.mentors.length + g.mentees.length <= 3);
    if (expandable) {
      usedMentorIds.add(leftoverMentor.id);
      usedMenteeIds.add(leftoverMentee.id);
      expandable.mentors = [...expandable.mentors, toMemberSlot(leftoverMentor, 'mentor')];
      expandable.mentees = [...expandable.mentees, toMemberSlot(leftoverMentee, 'mentee')];
      expandable.unitLabel = 'Mixed First-Team Group';
      expandable.health = evaluateGroupHealth({
        mentors: expandable.mentors,
        mentees: expandable.mentees,
      });
      expandable.undersized = expandable.health.isUndersized;
      expandable.rationale = `${expandable.mentors[0]?.name ?? leftoverMentor.name} anchors a mixed ${expandable.mentors.length + expandable.mentees.length}-player group folding in ${leftoverMentor.name} and ${leftoverMentee.name} so every group meets FM27's 3-player minimum.`;
    } else if (recommendedGroups.length < 4) {
      usedMentorIds.add(leftoverMentor.id);
      usedMenteeIds.add(leftoverMentee.id);
      const mentorUnit = classifyTacticalUnit(leftoverMentor.position);
      const menteeUnit = classifyTacticalUnit(leftoverMentee.position);
      const label = mentorUnit === menteeUnit ? `${mentorUnit} Unit` : 'Mixed First-Team Group';
      pushRecommendedGroup(
        label,
        [leftoverMentor],
        [leftoverMentee],
        `Undersized 2-player pairing (${leftoverMentor.name} + ${leftoverMentee.name}) — promote a youth prospect or add a third player before creating this group in FM27.`,
      );
    }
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

export interface MentoringChecklistGroupInput {
  label: string;
  mentors: readonly MentoringMemberSlot[];
  mentees: readonly MentoringMemberSlot[];
  applied?: boolean;
}

/**
 * Formats a mentoring plan as a plain-text FM27 setup checklist for clipboard export.
 * Strictly visible FM27 data only — zero hidden attributes, zero raw CA/PA.
 */
export function formatMentoringPlanChecklist(
  groups: readonly MentoringChecklistGroupInput[],
  clubName?: string,
): string {
  const header = clubName?.trim()
    ? `FM27 Mentoring Plan — ${clubName.trim()}`
    : 'FM27 Mentoring Plan';
  const lines: string[] = [header];
  if (groups.length === 0) {
    lines.push('No mentoring groups configured.');
    return lines.join('\n');
  }

  groups.forEach((group, idx) => {
    const health = evaluateGroupHealth(group);
    const check = group.applied ? '[x]' : '[ ]';
    const sizeNote = health.isUndersized
      ? `${health.totalPlayers} players, undersized (<3)`
      : `${health.totalPlayers} players, 3+ valid`;
    lines.push('');
    lines.push(`${check} Group ${idx + 1} · ${group.label} (${sizeNote})`);
    const mentorsText =
      group.mentors.length > 0
        ? group.mentors
            .map((m) => `${m.name} (${m.personality}, Det ${m.determination ?? MISSING_VALUE})`)
            .join(', ')
        : 'None';
    const menteesText =
      group.mentees.length > 0
        ? group.mentees
            .map(
              (m) =>
                `${m.name} (${m.age}y, ${formatStarRating(m.potential)} pot, Det ${m.determination ?? MISSING_VALUE})`,
            )
            .join(', ')
        : 'None';
    lines.push(`  Mentors: ${mentorsText}`);
    lines.push(`  Mentees: ${menteesText}`);
    if (health.warnings.length > 0) {
      for (const warning of health.warnings) {
        lines.push(`  Warning: ${warning}`);
      }
    } else {
      lines.push('  Health: Clean (No Det slip risk)');
    }
  });

  return lines.join('\n');
}
