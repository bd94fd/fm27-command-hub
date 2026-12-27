/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight visible-attribute intensity safety & trait audit rules (Roadmap: R519).
 * Kept free of fm27Roles.json so SquadTrainingView can display live summary counts
 * without pulling role catalogs into shared-lazy-squad-views.
 */

import type { PlayerRecord } from '../types/fm27';
import type { IndividualTrainingIntensity } from '../types/fmSave';
import { readPlayerAttribute } from './attributeValidity';
import { getCanonicalAttributeLabel, type PlayerAttributeKey } from './fm27AttributeRegistry';
import { isActiveClubPlayer } from './loanSemantics';
import { normalizePlayerNameKey, normalizePlayerUid } from './playerIdentity';
import { classifyPositionSlot } from './recruitmentHelpers';

export interface ActiveInjuryLike {
  playerUid?: number | null;
  playerName?: string | null;
  typeName?: string | null;
  severity?: string | null;
  cause?: string | null;
  kind?: string | null;
}

export type NormalizedIntensity = IndividualTrainingIntensity | 'heavy' | null;

export interface IntensityAuditStatus {
  liveIntensity: NormalizedIntensity;
  liveIntensityLabel: string;
  livePlanLabel: string | null;
  weakerFootTraining: boolean;
  recommendedIntensity: 'half' | 'normal' | 'double';
  recommendedLabel: string;
  isMismatch: boolean;
  severity: 'critical' | 'warning' | 'optimal' | 'neutral';
  statusLabel: string;
  reasons: string[];
  hasActiveInjury: boolean;
  hasRecurringInjury: boolean;
  isVeteran: boolean;
  isLowNaturalFitness: boolean;
}

export interface TraitRecommendation {
  trait: string;
  action: 'learn' | 'unlearn';
  reason: string;
  supportingAttributes: Array<{ key: PlayerAttributeKey; label: string; value: number }>;
}

export interface SquadTrainingAuditSummary {
  totalAudited: number;
  intensityAlertCount: number;
  traitActionCount: number;
  flaggedCount: number;
}

const VETERAN_AGE_THRESHOLD = 32;
const LOW_NATURAL_FITNESS_THRESHOLD = 11;
const TRAIT_LEARN_MIN = 15;
const TRAIT_UNLEARN_BELOW = 13;

export interface TraitRuleDefinition {
  trait: string;
  aliases: readonly string[];
  attributes: readonly PlayerAttributeKey[];
  outfieldOnly?: boolean;
}

/**
 * 8 visible-attribute player trait rules aligned with mezzala's training_plan.py.
 * Learn when all supporting visible attributes >= 15 (and trait not yet learned).
 * Unlearn when trait is already present and any supporting visible attribute < 13.
 */
export const VISIBLE_TRAIT_RULES: readonly TraitRuleDefinition[] = [
  {
    trait: 'Places Shots',
    aliases: ['places shots'],
    attributes: ['finishing', 'composure'],
    outfieldOnly: true,
  },
  {
    trait: 'Shoots From Distance',
    aliases: ['shoots from distance'],
    attributes: ['longShots', 'technique'],
    outfieldOnly: true,
  },
  {
    trait: 'Tries Killer Balls Often',
    aliases: ['tries killer balls often', 'tries killer balls'],
    attributes: ['vision', 'passing'],
    outfieldOnly: true,
  },
  {
    trait: 'Dictates Tempo',
    aliases: ['dictates tempo'],
    attributes: ['decisions', 'composure', 'passing'],
    outfieldOnly: true,
  },
  {
    trait: 'Switches Ball to Other Flank',
    aliases: ['switches ball to other flank', 'switches ball to other wing'],
    attributes: ['passing', 'vision', 'technique'],
    outfieldOnly: true,
  },
  {
    trait: 'Arrives Late in Opponent Area',
    aliases: ['arrives late in opponent area', 'arrives late in box'],
    attributes: ['offTheBall', 'anticipation', 'stamina'],
    outfieldOnly: true,
  },
  {
    trait: 'Cuts Inside From Both Wings',
    aliases: ['cuts inside from both wings', 'cuts inside'],
    attributes: ['dribbling', 'agility', 'technique'],
    outfieldOnly: true,
  },
  {
    trait: 'Plays Short Simple Passes',
    aliases: ['plays short simple passes'],
    attributes: ['passing', 'firstTouch'],
    outfieldOnly: true,
  },
];

const INTENSITY_DISPLAY_LABELS: Record<Exclude<NormalizedIntensity, null>, string> = {
  half: 'Half intensity',
  normal: 'Normal intensity',
  double: 'Double intensity',
  automatic: 'Auto intensity',
  heavy: 'Heavy intensity',
};

function normalizeIntensity(
  raw: IndividualTrainingIntensity | string | null | undefined,
): NormalizedIntensity {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === 'half' ||
    normalized === 'normal' ||
    normalized === 'double' ||
    normalized === 'automatic'
  ) {
    return normalized;
  }
  if (normalized === 'heavy' || normalized === 'heavy load' || normalized === 'double intensity') {
    return normalized === 'double intensity' ? 'double' : 'heavy';
  }
  return null;
}

function formatLivePlanLabel(
  liveIntensity: NormalizedIntensity,
  weakerFootTraining: boolean,
): string | null {
  const parts: string[] = [];
  if (liveIntensity) {
    parts.push(INTENSITY_DISPLAY_LABELS[liveIntensity]);
  }
  if (weakerFootTraining) {
    parts.push('Weaker foot');
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

function matchPlayerInjuries(
  player: PlayerRecord,
  activeInjuries?: readonly ActiveInjuryLike[] | null,
): ActiveInjuryLike[] {
  if (!Array.isArray(activeInjuries) || activeInjuries.length === 0) return [];
  const playerUid = normalizePlayerUid(player.uid);
  const normalizedName = normalizePlayerNameKey(player.name);
  return activeInjuries.filter((injury) => {
    const injuryUid = normalizePlayerUid(injury.playerUid);
    if (playerUid !== null && injuryUid !== null) {
      return injuryUid === playerUid;
    }
    const injuryName = normalizePlayerNameKey(injury.playerName);
    if (injuryName.length > 0 && normalizedName.length > 0) {
      return injuryName === normalizedName;
    }
    return false;
  });
}

function isRecurringInjuryRecord(record: ActiveInjuryLike): boolean {
  const combined = [record.typeName, record.cause, record.kind, record.severity]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ')
    .toLowerCase();
  return /\brecurr|\bchronic\b|\brelapse\b/.test(combined);
}

export function evaluateIntensityAudit(
  player: PlayerRecord,
  naturalFitness: number | null,
  activeInjuries?: readonly ActiveInjuryLike[] | null,
): IntensityAuditStatus {
  const liveIntensity = normalizeIntensity(player.individualTrainingIntensity);
  const weakerFootTraining = player.weakerFootTraining === true;
  const livePlanLabel = formatLivePlanLabel(liveIntensity, weakerFootTraining);
  const liveIntensityLabel = liveIntensity ? INTENSITY_DISPLAY_LABELS[liveIntensity] : 'Not set';

  const matchedInjuries = matchPlayerInjuries(player, activeInjuries);
  const hasActiveInjury = player.status === 'Injured' || matchedInjuries.length > 0;
  const hasRecurringInjury =
    matchedInjuries.length >= 2 || matchedInjuries.some(isRecurringInjuryRecord);
  const isVeteran =
    typeof player.age === 'number' &&
    Number.isFinite(player.age) &&
    player.age >= VETERAN_AGE_THRESHOLD;
  const isLowNaturalFitness =
    naturalFitness !== null && naturalFitness < LOW_NATURAL_FITNESS_THRESHOLD;

  const reasons: string[] = [];
  if (hasActiveInjury) reasons.push('Injured');
  if (hasRecurringInjury) reasons.push('Recurring injury');
  if (isVeteran) reasons.push(`Age ${Math.round(player.age)}`);
  if (isLowNaturalFitness && naturalFitness !== null) reasons.push(`Nat Fit ${naturalFitness}`);

  const recommendedIntensity: 'half' | 'normal' | 'double' = hasActiveInjury
    ? 'half'
    : hasRecurringInjury || isVeteran || isLowNaturalFitness
      ? 'normal'
      : 'double';

  const recommendedLabel =
    recommendedIntensity === 'half'
      ? 'Lower to Half'
      : recommendedIntensity === 'normal'
        ? 'Lower to Normal'
        : 'Optimal';

  const INTENSITY_RANK: Partial<Record<Exclude<NormalizedIntensity, null>, number>> = {
    half: 1,
    normal: 2,
    double: 3,
    heavy: 3,
  };
  const liveRank = liveIntensity ? INTENSITY_RANK[liveIntensity] : undefined;
  const recommendedRank = INTENSITY_RANK[recommendedIntensity] ?? 3;
  const isMismatch = liveRank !== undefined && liveRank > recommendedRank;

  if (isMismatch) {
    const primaryReason = reasons[0] ?? 'Workload risk';
    return {
      liveIntensity,
      liveIntensityLabel,
      livePlanLabel,
      weakerFootTraining,
      recommendedIntensity,
      recommendedLabel,
      isMismatch: true,
      severity: hasActiveInjury ? 'critical' : 'warning',
      statusLabel: `${recommendedLabel} · ${primaryReason}`,
      reasons,
      hasActiveInjury,
      hasRecurringInjury,
      isVeteran,
      isLowNaturalFitness,
    };
  }

  if (liveIntensity === null) {
    return {
      liveIntensity: null,
      liveIntensityLabel: 'Not set',
      livePlanLabel,
      weakerFootTraining,
      recommendedIntensity,
      recommendedLabel,
      isMismatch: false,
      severity: 'neutral',
      statusLabel: 'Not set',
      reasons,
      hasActiveInjury,
      hasRecurringInjury,
      isVeteran,
      isLowNaturalFitness,
    };
  }

  return {
    liveIntensity,
    liveIntensityLabel,
    livePlanLabel,
    weakerFootTraining,
    recommendedIntensity,
    recommendedLabel: 'Optimal',
    isMismatch: false,
    severity: 'optimal',
    statusLabel: 'Optimal',
    reasons,
    hasActiveInjury,
    hasRecurringInjury,
    isVeteran,
    isLowNaturalFitness,
  };
}

function playerHasTrait(normalizedTraits: readonly string[], rule: TraitRuleDefinition): boolean {
  for (const existing of normalizedTraits) {
    if (
      rule.aliases.some(
        (alias) => existing === alias || existing.includes(alias) || alias.includes(existing),
      )
    ) {
      return true;
    }
  }
  return false;
}

export function evaluateVisibleTraitRules(player: PlayerRecord): {
  traitsToLearn: TraitRecommendation[];
  traitsToUnlearn: TraitRecommendation[];
} {
  const isGk = classifyPositionSlot(player.position) === 'GK';
  const normalizedTraits = (Array.isArray(player.traits) ? player.traits : [])
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    .map((t) => t.trim().toLowerCase());

  const traitsToLearn: TraitRecommendation[] = [];
  const traitsToUnlearn: TraitRecommendation[] = [];

  for (const rule of VISIBLE_TRAIT_RULES) {
    const hasTrait = playerHasTrait(normalizedTraits, rule);
    const measured: Array<{ key: PlayerAttributeKey; label: string; value: number }> = [];
    for (const key of rule.attributes) {
      const value = readPlayerAttribute(player, key);
      if (value !== null) {
        measured.push({ key, label: getCanonicalAttributeLabel(key), value });
      }
    }

    if (hasTrait) {
      const weakSupporting = measured.filter((m) => m.value < TRAIT_UNLEARN_BELOW);
      if (weakSupporting.length > 0) {
        traitsToUnlearn.push({
          trait: rule.trait,
          action: 'unlearn',
          reason: weakSupporting.map((m) => `${m.label} ${m.value}`).join(', '),
          supportingAttributes: weakSupporting,
        });
      }
      continue;
    }

    if (rule.outfieldOnly && isGk) continue;
    if (measured.length < rule.attributes.length) continue;

    if (measured.every((m) => m.value >= TRAIT_LEARN_MIN)) {
      traitsToLearn.push({
        trait: rule.trait,
        action: 'learn',
        reason: measured.map((m) => `${m.label} ${m.value}`).join(', '),
        supportingAttributes: measured,
      });
    }
  }

  return { traitsToLearn, traitsToUnlearn };
}

export function summarizeSquadTrainingAudit(
  players: readonly PlayerRecord[],
  activeInjuries?: readonly ActiveInjuryLike[] | null,
): SquadTrainingAuditSummary {
  let totalAudited = 0;
  let intensityAlertCount = 0;
  let traitActionCount = 0;
  for (const player of players) {
    if (!isActiveClubPlayer(player)) continue;
    totalAudited += 1;
    const naturalFitness = readPlayerAttribute(player, 'naturalFitness');
    const intensity = evaluateIntensityAudit(player, naturalFitness, activeInjuries);
    if (intensity.isMismatch) intensityAlertCount += 1;
    const { traitsToLearn, traitsToUnlearn } = evaluateVisibleTraitRules(player);
    traitActionCount += traitsToLearn.length + traitsToUnlearn.length;
  }

  return {
    totalAudited,
    intensityAlertCount,
    traitActionCount,
    flaggedCount: intensityAlertCount,
  };
}
