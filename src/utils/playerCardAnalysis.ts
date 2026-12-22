import { PlayerRecord } from '../types/fm27';
import { DivisionBenchmarks } from '../types/fmSave';
import {
  FM27_ROLES,
  Fm27RoleItem,
  getBestRolePositionFamiliarity,
  getNaturalRolesForPlayer,
  getRolePositionGroups,
  indexPositionRatingsUpper,
  inferFm27Roles,
  resolveNaturalDefaultRoles,
  scorePlayerForFm27Role,
} from './fm27RoleMatcher';
import { parseFmPositionSet, type CanonicalFmPositionCode } from './fmPositionParser';
import {
  FM27_ATTRIBUTE_LABELS,
  getCanonicalAttributeLabel,
  resolveCanonicalAttributeKey,
  type PlayerAttributeKey,
} from './fm27AttributeRegistry';
import {
  clampRoleAttributeWeight,
  resolveRoleWeightOverride,
  ROLE_PRIMARY_WEIGHT,
  ROLE_SECONDARY_WEIGHT,
  type RoleWeightOverridesMap,
} from './roleAttributeFit';
import { classifyPositionSlot } from './recruitmentHelpers';
import { classifyPositionGroup } from './positionGroup';
import { computeFm27EngineMetrics } from './fmSyncEngine';
import {
  ClubDnaEvaluationResult,
  DEFAULT_CLUB_DNA_WEIGHTS,
  evaluatePlayerClubDna,
  loadPersistedClubDnaWeights,
} from './clubDnaEngine';
import { parseContractDate, resolvePlayerContractMonthsLeft } from './contractExpiryHelper';
import { hasRecordedAppearances, readPlayerAttribute } from './attributeValidity';
import { readValidAge } from './ageValidity';
import {
  canRenewPlayerContract,
  isActiveClubPlayer,
  resolveClubWeeklyWageShare,
} from './loanSemantics';
import { formatStarRating } from './formatting';
import {
  auditPlayerIndividualTraining,
  type ActiveInjuryLike,
  type PlayerTrainingAuditResult,
} from './individualTrainingAudit';

export interface PlayerTraitInsight {
  attrKey: string;
  label: string;
  value: number;
  summary: string;
}

export type RoleFitTier = 'Natural Fit' | 'Solid' | 'Makeshift';

export interface RoleAttributeWeight {
  key: string;
  label: string;
  value: number | null;
  /** 3 for a primary priority, 1 for a secondary priority. */
  weight: number;
  /** Share of the weighted score this attribute carries, 0-100. */
  weightSharePct: number;
  /** Raw points this attribute adds to the weighted score before position familiarity, or null when missing. */
  weightedPoints: number | null;
  missing: boolean;
}

export interface RoleFitThreshold {
  key: string;
  label: string;
  value: number;
  threshold: number;
  met: boolean;
}

export interface RoleFitAlternative {
  roleName: string;
  fitPct: number;
  tier: RoleFitTier;
}

export interface RankedRoleFit {
  role: Fm27RoleItem;
  fitPct: number;
  tier: RoleFitTier;
  topSupporting: Array<{ label: string; value: number }>;
  topLimiting: Array<{ label: string; value: number }>;
  /** Every role priority in weight order, so the UI can explain the score. */
  attributeWeights: RoleAttributeWeight[];
  /** Role-specific pass/fail thresholds that explain a fit or a miss. */
  keyThresholds: RoleFitThreshold[];
  /** The next-best role, so a miss has a practical alternative. */
  nearestAlternative: RoleFitAlternative | null;
  /** True when active custom per-role attribute weights were applied to this role. */
  hasCustomWeights?: boolean;
}

export interface DurabilityAssessment {
  stamina: number | null;
  naturalFitness: number | null;
  isInjuryProne: boolean;
  tier: 'Ironman' | 'Reliable' | 'Manage Load' | 'Fragile' | 'Unrated';
  headline: string;
  advice: string;
}

export interface PhysicalVerdictCard {
  score: number | null;
  tier: 'Elite' | 'Strong' | 'Average' | 'Below Par' | 'Unrated';
  explanation: string;
  speedIndex: number | null;
  speedVerdict: string;
  aerialIndex: number | null;
  aerialVerdict: string;
  staminaIndex: number | null;
  durability: DurabilityAssessment;
}

export interface SquadDepthContext {
  positionLabel: string;
  rank: number;
  totalAtPosition: number;
  bestTeammate: PlayerRecord | null;
  summary: string;
}

export interface DevelopmentAdvice {
  stage: 'High-Upside Prospect' | 'Developing' | 'Peak Years' | 'Experienced';
  headline: string;
  trainingFocus: string[];
  note: string;
  audit: PlayerTrainingAuditResult;
}

export interface SeasonProductionState {
  mode:
    | 'fast_sync_missing'
    | 'preseason_no_matches'
    | 'stats_unavailable'
    | 'no_appearances'
    | 'has_stats';
  hasPlayed: boolean;
  finishingNote: string | null;
  creationNote: string | null;
}

export interface SeasonStatsContextOptions {
  isFastSync?: boolean;
  playedMatchesCount?: number;
}

export interface ContractStandingInsight {
  annualWage: number | null;
  monthsRemaining: number | null;
  renewalRisk: 'Expiring Soon' | 'Monitor' | 'Secure';
  promisedPlayingTime: string | null;
  promiseMismatch: string | null;
}

export interface PlayerCardAnalysis {
  bestIpRole: RankedRoleFit | null;
  bestOopRole: RankedRoleFit | null;
  topIpRoles: RankedRoleFit[];
  topOopRoles: RankedRoleFit[];
  scoutingVerdict: string;
  strengths: PlayerTraitInsight[];
  watchpoints: PlayerTraitInsight[];
  physical: PhysicalVerdictCard;
  clubDna: ClubDnaEvaluationResult;
  squadDepth: SquadDepthContext | null;
  development: DevelopmentAdvice;
  seasonProduction: SeasonProductionState;
  contractStanding: ContractStandingInsight;
}

const STRENGTH_HINTS: Record<string, string> = {
  pace: 'Stretches high lines and recovers ground quickly',
  acceleration: 'Explosive first-step burst to beat markers',
  stamina: 'Sustains high-tempo pressing deep into matches',
  jumpingReach: 'Dominates aerial duels and set-piece battles',
  strength: 'Holds off challenges and wins physical duels',
  finishing: 'Reliable composure when chances fall in the box',
  firstTouch: 'Cushions passes cleanly under pressure',
  passing: 'Progresses play accurately through the lines',
  dribbling: 'Carries the ball past defenders in 1v1s',
  crossing: 'Delivers dangerous service from wide areas',
  tackling: 'Wins the ball cleanly in defensive duels',
  marking: 'Tracks runners tightly in the box',
  heading: 'Strong aerial direction on crosses and set pieces',
  decisions: 'Consistently picks the right pass or action',
  determination: 'Drives standards and responds well when behind',
  workRate: 'Relentless off-the-ball effort in both phases',
  offTheBall: 'Finds dangerous pockets and times runs well',
  positioning: 'Reads danger early and holds defensive shape',
  anticipation: 'Reacts first to loose balls and turnovers',
  composure: 'Stays calm under heavy pressure',
  vision: 'Spots defence-splitting passes early',
  reflexes: 'Quick shot-stopping reactions from close range',
  handling: 'Secures shots cleanly without giving up rebounds',
  commandOfArea: 'Claims crosses and organises the six-yard box',
  aerialReach: 'High reach to deal with lofted balls and corners',
};

const WEAKNESS_HINTS: Record<string, string> = {
  pace: 'Can be exposed for speed in transition — avoid huge space behind',
  acceleration: 'Slower off the mark over the first five yards',
  stamina: 'Tires early — plan a substitution around 60–65 minutes',
  jumpingReach: 'Vulnerable in aerial duels — avoid direct long-ball targets',
  strength: 'Can be outmuscled in physical shoulder-to-shoulder duels',
  finishing: 'Needs high-volume chances to convert consistently',
  firstTouch: 'Can lose control when pressed tightly on reception',
  passing: 'Keep distribution simple rather than forcing risky passes',
  dribbling: 'Better releasing the ball early than taking on 1v1s',
  tackling: 'Prone to mistimed challenges if isolated defensively',
  marking: 'Can lose runners at the back post',
  decisions: 'Occasional rushed choices under pressure',
  workRate: 'Limited pressing output — pair with high-energy teammates',
  offTheBall: 'Needs direct balls into space rather than complex movement',
  positioning: 'Can be caught out of shape when transitions break',
  composure: 'Rushes key actions when closed down quickly',
  concentration: 'Risk of late-game lapses if fatigued',
  reflexes: 'Can be beaten by sharp close-range efforts',
  handling: 'May parry shots into danger areas',
};

function readRawAttr(player: PlayerRecord, key: keyof PlayerRecord['attributes']): number | null {
  return readPlayerAttribute(player, String(key));
}

export { getRealShirtNumber } from './playerShirtNumber';

export function getPrimaryPositionCode(position: string): string {
  const clean = (position || '').trim();
  if (!clean) return 'PL';
  const firstClause = clean.split(',')[0].trim();
  if (!firstClause) return 'PL';

  const parenMatch = /^([A-Za-z]+(?:\s*\/\s*[A-Za-z]+)*)\s*\(([^)]*)\)/.exec(firstClause);
  if (parenMatch) {
    const base = parenMatch[1].split('/')[0].trim().toUpperCase();
    const sides = parenMatch[2].replace(/[^A-Za-z]/g, '').toUpperCase();
    if (base === 'ST' || base === 'GK' || base === 'DM') {
      return base;
    }
    if (sides.length === 1 && (sides === 'L' || sides === 'R' || sides === 'C')) {
      return `${base}${sides}`;
    }
    return base.slice(0, 4) || 'PL';
  }

  const firstToken = firstClause
    .split(/[/\s(]+/)[0]
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase();
  if (!firstToken) return 'PL';
  if (firstToken === 'STC') return 'ST';
  return firstToken.slice(0, 4);
}

export function getPositionRelevantAttrKeys(
  position: string,
): Array<keyof PlayerRecord['attributes']> {
  const slot = classifyPositionSlot(position);
  if (slot === 'GK') {
    return [
      'reflexes',
      'handling',
      'aerialReach',
      'commandOfArea',
      'oneOnOnes',
      'agility',
      'positioning',
      'decisions',
      'kicking',
      'concentration',
    ];
  }
  if (slot === 'DC') {
    return [
      'tackling',
      'marking',
      'positioning',
      'jumpingReach',
      'heading',
      'strength',
      'pace',
      'decisions',
      'concentration',
      'passing',
    ];
  }
  if (slot === 'FB') {
    return [
      'pace',
      'acceleration',
      'stamina',
      'tackling',
      'positioning',
      'crossing',
      'workRate',
      'passing',
      'decisions',
      'marking',
    ];
  }
  if (slot === 'DM_MC') {
    return [
      'passing',
      'decisions',
      'workRate',
      'stamina',
      'tackling',
      'positioning',
      'firstTouch',
      'vision',
      'composure',
      'anticipation',
    ];
  }
  if (slot === 'AM_W') {
    return [
      'pace',
      'acceleration',
      'dribbling',
      'firstTouch',
      'offTheBall',
      'passing',
      'crossing',
      'finishing',
      'stamina',
      'workRate',
      'decisions',
    ];
  }
  // ST / CF
  return [
    'finishing',
    'offTheBall',
    'pace',
    'acceleration',
    'composure',
    'firstTouch',
    'anticipation',
    'jumpingReach',
    'stamina',
    'decisions',
    'dribbling',
  ];
}

export interface BestIpRoleFit {
  role: Fm27RoleItem;
  fitPct: number;
}

/**
 * Lightweight In Possession best-fit selector returning exact `role` and `fitPct`
 * parity with `analyzePlayerCard(player, squadPlayers).bestIpRole` without computing
 * Out of Possession rankings, squad benchmarks, physical/depth/season verdicts,
 * or `localStorage` Club DNA reads.
 */
export function getBestIpRoleFitForPlayer(player: PlayerRecord): BestIpRoleFit | null {
  const indexedPositionRatings = indexPositionRatingsUpper(player.positionRatings);
  const primaryPositionCodes = parseFmPositionSet(player.position);
  const combinedPositionCodes =
    player.secondaryPositions && player.secondaryPositions.length > 0
      ? parseFmPositionSet(
          [player.position || '', ...player.secondaryPositions].filter(Boolean).join(', '),
        )
      : primaryPositionCodes;

  const naturalRoles = getNaturalRolesForPlayer(player, 'In Possession', {
    indexedPositionRatings,
    combinedPositionCodes,
  });
  const pool =
    naturalRoles.length > 0 ? naturalRoles : FM27_ROLES.filter((r) => r.phase === 'In Possession');
  if (pool.length === 0) return null;

  const slotContext = {
    indexedPositionRatings,
    primaryPositionCodes,
    combinedPositionCodes,
  };

  if (player.ipRole) {
    const lowerIpRole = player.ipRole.toLowerCase();
    const existing = pool.find((r) => r.name.toLowerCase() === lowerIpRole);
    if (existing) {
      return {
        role: existing,
        fitPct: scorePlayerForFm27Role(player, existing, slotContext) ?? 0,
      };
    }
  }

  let bestRole: Fm27RoleItem | null = null;
  let bestScore = -1;
  for (let i = 0; i < pool.length; i++) {
    const role = pool[i];
    const score = scorePlayerForFm27Role(player, role, slotContext);
    if (score !== null && score > bestScore) {
      bestScore = score;
      bestRole = role;
    }
  }

  if (bestRole !== null) {
    return { role: bestRole, fitPct: bestScore };
  }

  const inferred = inferFm27Roles(player.position, player.attributes, player.positionRatings);
  const fallbackRole = pool.find((r) => r.name === inferred.ipRole) ?? pool[0];
  return fallbackRole ? { role: fallbackRole, fitPct: 0 } : null;
}

export function rankRolesForPlayer(
  player: PlayerRecord,
  phase: 'In Possession' | 'Out of Possession',
  precomputed?: {
    naturalRoles?: readonly Fm27RoleItem[];
    indexedPositionRatings?: ReadonlyMap<string, number> | null;
    primaryPositionCodes?: ReadonlySet<CanonicalFmPositionCode>;
    combinedPositionCodes?: ReadonlySet<CanonicalFmPositionCode>;
    customRoleWeights?: RoleWeightOverridesMap | null;
  },
): RankedRoleFit[] {
  const indexedPositionRatings =
    precomputed?.indexedPositionRatings !== undefined
      ? precomputed.indexedPositionRatings
      : indexPositionRatingsUpper(player.positionRatings);
  const primaryPositionCodes =
    precomputed?.primaryPositionCodes ?? parseFmPositionSet(player.position);
  const combinedPositionCodes =
    precomputed?.combinedPositionCodes ??
    (player.secondaryPositions && player.secondaryPositions.length > 0
      ? parseFmPositionSet(
          [player.position || '', ...player.secondaryPositions].filter(Boolean).join(', '),
        )
      : primaryPositionCodes);
  const naturalRoles =
    precomputed?.naturalRoles ??
    getNaturalRolesForPlayer(player, phase, {
      indexedPositionRatings,
      combinedPositionCodes,
    });
  const pool = naturalRoles.length > 0 ? naturalRoles : FM27_ROLES.filter((r) => r.phase === phase);
  const slotContext = {
    indexedPositionRatings,
    primaryPositionCodes,
    combinedPositionCodes,
    customRoleWeights: precomputed?.customRoleWeights,
  };
  const phaseKey = phase === 'Out of Possession' ? 'out' : 'in';

  return pool
    .map((role) => {
      const fitPct = scorePlayerForFm27Role(player, role, slotContext) ?? 0;
      const tier: RankedRoleFit['tier'] =
        fitPct >= 68 ? 'Natural Fit' : fitPct >= 54 ? 'Solid' : 'Makeshift';
      const customOverride = resolveRoleWeightOverride(
        precomputed?.customRoleWeights,
        phaseKey,
        role.name,
      );

      const priorityValues: Array<{
        key: string;
        label: string;
        value: number | null;
        weight: number;
        isPrimary: boolean;
        missing: boolean;
      }> = [];
      const pushAttr = (camelKey: PlayerAttributeKey, weight: number, isPrimary: boolean) => {
        const rawVal = readRawAttr(player, camelKey);
        priorityValues.push({
          key: camelKey,
          label: getCanonicalAttributeLabel(camelKey),
          value: rawVal,
          weight,
          isPrimary,
          missing: rawVal === null,
        });
      };
      if (customOverride) {
        for (const [rawKey, rawWeight] of Object.entries(customOverride)) {
          const camelKey = resolveCanonicalAttributeKey(rawKey);
          if (!camelKey) continue;
          const w = clampRoleAttributeWeight(rawWeight as number);
          if (w <= 0) continue;
          pushAttr(camelKey, w, w >= 3);
        }
      } else if (role.attributes) {
        for (const camelKey of role.attributes.primary) {
          pushAttr(camelKey, ROLE_PRIMARY_WEIGHT, true);
        }
        for (const camelKey of role.attributes.secondary) {
          pushAttr(camelKey, ROLE_SECONDARY_WEIGHT, false);
        }
      } else {
        for (const [rawKey, pTier] of Object.entries(role.priorities || {})) {
          const camelKey = resolveCanonicalAttributeKey(rawKey);
          if (!camelKey) continue;
          const isPrimary = pTier === 'primary';
          pushAttr(camelKey, isPrimary ? ROLE_PRIMARY_WEIGHT : ROLE_SECONDARY_WEIGHT, isPrimary);
        }
      }

      const presentValues = priorityValues.filter(
        (
          x,
        ): x is {
          key: string;
          label: string;
          value: number;
          weight: number;
          isPrimary: boolean;
          missing: boolean;
        } => x.value !== null,
      );
      const sortedDesc = [...presentValues].sort((a, b) => b.value - a.value);
      const sortedAsc = [...presentValues].sort((a, b) => a.value - b.value);
      const totalWeight = priorityValues.reduce((sum, item) => sum + item.weight, 0);
      const attributeWeights: RoleAttributeWeight[] = priorityValues
        .map((item) => {
          const weight = item.weight;
          return {
            key: item.key,
            label: item.label,
            value: item.value,
            weight,
            weightSharePct: totalWeight > 0 ? Number(((weight / totalWeight) * 100).toFixed(0)) : 0,
            weightedPoints:
              item.value !== null
                ? Number((((item.value / 20) * 100 * weight) / Math.max(1, totalWeight)).toFixed(1))
                : null,
            missing: item.missing,
          };
        })
        .sort((a, b) => b.weight - a.weight || (b.value ?? -1) - (a.value ?? -1));

      const primary = presentValues.filter((x) => x.isPrimary).map((x) => x.value);
      const secondary = presentValues.filter((x) => !x.isPrimary);
      const avg = (values: number[]) =>
        values.length > 0
          ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1))
          : 0;
      const keyThresholds: RoleFitThreshold[] = [];
      if (primary.length > 0) {
        const primaryAvg = avg(primary);
        const primaryMin = Math.min(...primary);
        const primaryMax = Math.max(...primary);
        keyThresholds.push(
          {
            key: 'primary_avg',
            label: 'Primary average',
            value: primaryAvg,
            threshold: 12,
            met: primaryAvg >= 12,
          },
          {
            key: 'primary_min',
            label: 'Lowest primary',
            value: primaryMin,
            threshold: 10,
            met: primaryMin >= 10,
          },
          {
            key: 'primary_max',
            label: 'Best primary',
            value: primaryMax,
            threshold: 15,
            met: primaryMax >= 15,
          },
        );
      }
      if (secondary.length > 0) {
        const secondaryAvg = avg(secondary.map((x) => x.value));
        keyThresholds.push({
          key: 'secondary_avg',
          label: 'Secondary average',
          value: secondaryAvg,
          threshold: 10,
          met: secondaryAvg >= 10,
        });
      }
      const familiarity = getBestRolePositionFamiliarity(
        player,
        getRolePositionGroups(role),
        undefined,
        indexedPositionRatings,
      );
      if (familiarity !== null) {
        keyThresholds.push({
          key: 'position_familiarity',
          label: 'Position familiarity',
          value: familiarity,
          threshold: 12,
          met: familiarity >= 12,
        });
      }

      return {
        role,
        fitPct,
        tier,
        topSupporting: sortedDesc.slice(0, 3).map(({ label, value }) => ({ label, value })),
        topLimiting: sortedAsc
          .filter((x) => x.value <= 10)
          .slice(0, 2)
          .map(({ label, value }) => ({ label, value })),
        attributeWeights,
        keyThresholds,
        nearestAlternative: null,
        ...(customOverride ? { hasCustomWeights: true } : {}),
      };
    })
    .sort((a, b) => b.fitPct - a.fitPct)
    .map((fit, index, ranked) => {
      const next = ranked[index + 1] ?? null;
      return {
        ...fit,
        nearestAlternative: next
          ? { roleName: next.role.name, fitPct: next.fitPct, tier: next.tier }
          : null,
      };
    });
}

export function evaluateDurability(player: PlayerRecord): DurabilityAssessment {
  const stamina = readRawAttr(player, 'stamina');
  const naturalFitness = readRawAttr(player, 'naturalFitness');
  const isInjuryProne = (player.scoutBadges || []).includes('Injury-Prone');

  if (stamina === null) {
    return {
      stamina: null,
      naturalFitness,
      isInjuryProne,
      tier: 'Unrated',
      headline: 'Stamina not decoded in save export',
      advice: isInjuryProne
        ? 'Injury-Prone badge recorded, but stamina attribute is unavailable for durability scoring.'
        : 'Stamina attribute is unavailable for durability scoring.',
    };
  }

  const effectiveFit = naturalFitness ?? stamina;

  if (stamina >= 14 && effectiveFit >= 13 && !isInjuryProne) {
    return {
      stamina,
      naturalFitness,
      isInjuryProne,
      tier: 'Ironman',
      headline: 'Built for 90-minute double gameweeks',
      advice: `Stamina ${stamina}/20${naturalFitness ? ` and Natural Fitness ${naturalFitness}/20` : ''} let him press late and recover quickly between fixtures.`,
    };
  }
  if (stamina >= 11 && !isInjuryProne) {
    return {
      stamina,
      naturalFitness,
      isInjuryProne,
      tier: 'Reliable',
      headline: 'Comfortable 75–90 minute starter',
      advice: `Stamina ${stamina}/20${naturalFitness ? ` · Natural Fitness ${naturalFitness}/20` : ''}. Rotate during congested double-gameweek runs.`,
    };
  }
  if (stamina <= 7 || (isInjuryProne && stamina <= 10)) {
    return {
      stamina,
      naturalFitness,
      isInjuryProne,
      tier: 'Fragile',
      headline: "Plan sub around 60–65' or use as impact sub",
      advice: `Low Stamina (${stamina}/20)${isInjuryProne ? ' plus Injury-Prone flag' : ''} means he fades sharply after the hour mark.`,
    };
  }
  return {
    stamina,
    naturalFitness,
    isInjuryProne,
    tier: 'Manage Load',
    headline: "Sub around 70' in high-tempo games",
    advice: `Stamina ${stamina}/20${isInjuryProne ? ' (Injury-Prone)' : ''}. Manage minutes carefully when pressing high.`,
  };
}

export function evaluatePhysicalVerdict(
  player: PlayerRecord,
  squadPlayers: PlayerRecord[] = [],
): PhysicalVerdictCard {
  const base = computeFm27EngineMetrics(player);
  const slot = classifyPositionSlot(player.position);
  const pace = readRawAttr(player, 'pace');
  const acc = readRawAttr(player, 'acceleration');
  const sta = readRawAttr(player, 'stamina');
  const jum = readRawAttr(player, 'jumpingReach');
  const hea = readRawAttr(player, 'heading');
  const agi = readRawAttr(player, 'agility');

  // Position-aware physical score (0-100) only when all required slot attributes are decoded
  let weighted: number | null = null;
  if (slot === 'DC') {
    if (jum !== null && pace !== null && acc !== null && sta !== null) {
      weighted = jum * 1.6 + pace * 1.3 + acc * 1.1 + sta * 1.0;
    }
  } else if (slot === 'GK') {
    if (agi !== null && jum !== null && acc !== null && sta !== null) {
      weighted = agi * 1.8 + jum * 1.5 + acc * 0.9 + sta * 0.8;
    }
  } else if (slot === 'AM_W' || slot === 'FB') {
    if (pace !== null && acc !== null && sta !== null && agi !== null) {
      weighted = pace * 1.7 + acc * 1.7 + sta * 1.2 + agi * 0.4;
    }
  } else if (slot === 'ST') {
    if (pace !== null && acc !== null && sta !== null && jum !== null) {
      weighted = pace * 1.6 + acc * 1.6 + sta * 1.0 + jum * 0.8;
    }
  } else if (sta !== null && pace !== null && acc !== null && jum !== null) {
    weighted = sta * 1.5 + pace * 1.3 + acc * 1.2 + jum * 1.0;
  }

  const score = weighted !== null ? Math.min(100, Math.max(10, Math.round(weighted))) : null;
  const tier: PhysicalVerdictCard['tier'] =
    score === null
      ? 'Unrated'
      : score >= 72
        ? 'Elite'
        : score >= 58
          ? 'Strong'
          : score >= 45
            ? 'Average'
            : 'Below Par';

  const explanation =
    slot === 'DC'
      ? 'Weighted for centre-backs (Jumping Reach, Pace, Acceleration & Stamina).'
      : slot === 'GK'
        ? 'Weighted for goalkeepers (Agility, Jumping Reach & physical sharpness).'
        : slot === 'AM_W' || slot === 'FB'
          ? 'Weighted for wide runners (Pace, Acceleration & Stamina — not penalised for height).'
          : slot === 'ST'
            ? 'Weighted for forwards (Pace, Acceleration, Stamina & Aerial presence).'
            : 'Weighted for midfielders (Stamina, Pace, Acceleration & Duels).';

  let speedVerdict: string;
  if (pace === null || acc === null) {
    speedVerdict = 'Pace / Acceleration not decoded';
  } else {
    speedVerdict =
      pace >= 15 || acc >= 15
        ? 'Explosive — stretches any defence'
        : pace >= 12
          ? 'Quick — handles transitions well'
          : pace >= 9
            ? 'Average pace — relies on positioning'
            : 'Slow — protect against balls in behind';

    const decodedPacePeers = squadPlayers
      .filter((p) => isActiveClubPlayer(p))
      .map((p) => readRawAttr(p, 'pace'))
      .filter((v): v is number => v !== null);
    if (decodedPacePeers.length >= 5) {
      const fasterCount = decodedPacePeers.filter((pVal) => pVal > pace).length;
      const rankPct = Math.round(
        ((decodedPacePeers.length - fasterCount) / decodedPacePeers.length) * 100,
      );
      if (rankPct >= 85) {
        speedVerdict = `Top ${Math.max(5, 100 - rankPct)}% fastest in your squad`;
      } else if (rankPct <= 25) {
        speedVerdict = 'Bottom quarter for speed in your squad';
      }
    }
  }

  const heightStr = player.heightCm ? `${player.heightCm} cm` : null;
  let aerialVerdict: string;
  if (jum === null) {
    aerialVerdict = 'Jumping Reach not decoded';
  } else if (jum >= 14) {
    aerialVerdict = `Dominant in the air${heightStr ? ` (${heightStr})` : ''} — primary set-piece target`;
  } else if (jum >= 10) {
    aerialVerdict = `Competitive aerially${heightStr ? ` (${heightStr})` : ''}${hea !== null ? ` (Heading ${hea}/20)` : ''}`;
  } else {
    aerialVerdict = `Weak in the air${heightStr ? ` (${heightStr})` : ''} — keep passes to feet or into channels`;
  }

  return {
    score,
    tier,
    explanation,
    speedIndex: pace !== null && acc !== null ? base.speedIndex : null,
    speedVerdict,
    aerialIndex: jum !== null ? base.aerialIndex : null,
    aerialVerdict,
    staminaIndex: sta !== null ? base.staminaIndex : null,
    durability: evaluateDurability(player),
  };
}

export function evaluateSeasonProduction(
  player: PlayerRecord,
  squadPlayers: PlayerRecord[] = [],
  options?: SeasonStatsContextOptions,
): SeasonProductionState {
  const hasPlayed =
    (player.minutes || 0) > 0 ||
    hasRecordedAppearances(player.apps) ||
    (player.goals || 0) > 0 ||
    (player.assists || 0) > 0;

  if (!hasPlayed) {
    const squadHasAnyStats = squadPlayers.some(
      (p) =>
        (p.minutes || 0) > 0 ||
        hasRecordedAppearances(p.apps) ||
        (p.goals || 0) > 0 ||
        (p.assists || 0) > 0,
    );
    let mode: SeasonProductionState['mode'] = 'no_appearances';
    if (squadPlayers.length > 0 && !squadHasAnyStats) {
      if (options?.isFastSync === true) {
        mode = 'fast_sync_missing';
      } else if (options?.isFastSync === false) {
        mode =
          typeof options.playedMatchesCount === 'number' && options.playedMatchesCount === 0
            ? 'preseason_no_matches'
            : 'stats_unavailable';
      } else {
        mode = 'fast_sync_missing';
      }
    }
    return {
      mode,
      hasPlayed: false,
      finishingNote: null,
      creationNote: null,
    };
  }

  let finishingNote: string | null = null;
  if (player.xG > 0.5) {
    const diff = player.goals - player.xG;
    if (diff >= 1.0) finishingNote = `Clinical — scoring +${diff.toFixed(1)} above xG`;
    else if (diff <= -1.0) finishingNote = `Cold finishing — ${diff.toFixed(1)} below xG`;
    else finishingNote = 'Finishing right in line with xG';
  }

  let creationNote: string | null = null;
  if (player.xA > 0.5) {
    const diff = player.assists - player.xA;
    if (diff >= 1.0) creationNote = 'Teammates converting his chances well';
    else if (diff <= -1.0) creationNote = 'Creating chances teammates are missing';
  }

  return {
    mode: 'has_stats',
    hasPlayed: true,
    finishingNote,
    creationNote,
  };
}

export function evaluateSquadDepth(
  player: PlayerRecord,
  squadPlayers: PlayerRecord[],
): SquadDepthContext | null {
  if (!squadPlayers || squadPlayers.length === 0) return null;
  const targetSlot = classifyPositionSlot(player.position);
  const slotLabels: Record<ReturnType<typeof classifyPositionSlot>, string> = {
    GK: 'Goalkeepers',
    DC: 'Centre-Backs',
    FB: 'Full-Backs / Wing-Backs',
    DM_MC: 'Central Midfielders',
    AM_W: 'Wingers / Attacking Mids',
    ST: 'Strikers',
  };

  const safeNum = (v: number): number => (Number.isFinite(v) ? v : -1);
  const peers = squadPlayers
    .filter((p) => isActiveClubPlayer(p) && classifyPositionSlot(p.position) === targetSlot)
    .sort(
      (a, b) =>
        safeNum(b.ability) - safeNum(a.ability) || safeNum(b.potential) - safeNum(a.potential),
    );

  if (peers.length === 0) return null;

  const idx = peers.findIndex((p) => p.id === player.id);
  let rank: number;
  if (idx >= 0) {
    rank = idx + 1;
  } else {
    const insertIdx = peers.findIndex(
      (p) =>
        safeNum(player.ability) > safeNum(p.ability) ||
        (safeNum(player.ability) === safeNum(p.ability) &&
          safeNum(player.potential) > safeNum(p.potential)),
    );
    rank = insertIdx >= 0 ? insertIdx + 1 : peers.length + 1;
  }
  const bestTeammate = peers.find((p) => p.id !== player.id) || null;
  const label = slotLabels[targetSlot];

  return {
    positionLabel: label,
    rank,
    totalAtPosition: idx >= 0 ? peers.length : peers.length + 1,
    bestTeammate,
    summary:
      idx >= 0
        ? `#${rank} of ${peers.length} ${label} in your squad (by current ability)`
        : `Would rank #${rank} among your ${peers.length} ${label}`,
  };
}

export function evaluateContractStanding(
  player: PlayerRecord,
  saveDate?: string | null,
): ContractStandingInsight {
  if (player.onTrial === true) {
    return {
      annualWage: null,
      monthsRemaining: null,
      renewalRisk: 'Secure',
      promisedPlayingTime: 'On Trial',
      promiseMismatch: null,
    };
  }

  const clubWeeklyWage = resolveClubWeeklyWageShare(player);
  const annualWage = clubWeeklyWage !== null ? Math.round(clubWeeklyWage * 52) : null;
  const rawExpires = (player.expires || '').trim();
  const hasValidSaveDate = parseContractDate(saveDate) !== null;
  const monthsRemaining =
    !hasValidSaveDate &&
    rawExpires !== '--' &&
    rawExpires !== 'N/A' &&
    typeof player.contractExpiryMonths === 'number' &&
    Number.isFinite(player.contractExpiryMonths)
      ? player.contractExpiryMonths
      : resolvePlayerContractMonthsLeft(player, saveDate);

  const renewalRisk: ContractStandingInsight['renewalRisk'] = !canRenewPlayerContract(player)
    ? 'Secure'
    : monthsRemaining !== null && monthsRemaining <= 6
      ? 'Expiring Soon'
      : monthsRemaining !== null && monthsRemaining <= 12
        ? 'Monitor'
        : 'Secure';

  const promisedPlayingTime = player.contractDetails?.promisedPlayingTime || null;
  let promiseMismatch: string | null = null;
  if (promisedPlayingTime) {
    const pLower = promisedPlayingTime.toLowerCase();
    const isHighPromise =
      pLower.includes('star') || pLower.includes('important') || pLower.includes('regular');
    if (isHighPromise && (player.status === 'Rotation' || player.status === 'Surplus')) {
      promiseMismatch = `Promised "${promisedPlayingTime}" in his contract, but currently listed as ${player.status} — morale risk if he doesn't start.`;
    }
  }

  return {
    annualWage,
    monthsRemaining,
    renewalRisk,
    promisedPlayingTime,
    promiseMismatch,
  };
}

export function evaluateDevelopmentAdvice(
  player: PlayerRecord,
  bestIpRole: RankedRoleFit | null,
  activeInjuries?: readonly ActiveInjuryLike[] | null,
): DevelopmentAdvice {
  const headroom = Math.max(0, Number((player.potential - player.ability).toFixed(1)));
  const audit = auditPlayerIndividualTraining(player, {
    activeInjuries,
    primaryRole: bestIpRole?.role ?? null,
  });

  const trainingFocus: string[] = audit.recommendedFocus.map((item) => item.label);
  if (trainingFocus.length === 0) {
    trainingFocus.push('Role-specific tactical sharpness');
  }

  const validAge = readValidAge(player.age);
  if (validAge !== null && validAge <= 21 && headroom >= 1.0) {
    return {
      stage: 'High-Upside Prospect',
      headline: `Big growth window (+${headroom.toFixed(1)}★ upside)`,
      trainingFocus: trainingFocus.slice(0, 3),
      note: 'Prioritise regular competitive minutes (or a loan where he starts every week) to unlock his potential.',
      audit,
    };
  }
  if (validAge !== null && validAge <= 24 && headroom >= 0.5) {
    return {
      stage: 'Developing',
      headline: `Room to grow (+${headroom.toFixed(1)}★ upside)`,
      trainingFocus: trainingFocus.slice(0, 3),
      note: 'Still improving — focus individual training on his weakest key role attributes.',
      audit,
    };
  }
  if (validAge !== null && validAge >= 29) {
    return {
      stage: 'Experienced',
      headline: 'Experienced — focus on maintenance & mentoring',
      trainingFocus: trainingFocus.slice(0, 3),
      note: 'Attributes are largely set; manage training intensity to protect pace and stamina.',
      audit,
    };
  }
  return {
    stage: 'Peak Years',
    headline: 'In his prime — maximise matchday output',
    trainingFocus: trainingFocus.slice(0, 3),
    note: 'At or near peak ability; tailor tactical role to highlight his strongest traits.',
    audit,
  };
}

export function analyzePlayerCard(
  player: PlayerRecord,
  squadPlayers: PlayerRecord[] = [],
  divisionBenchmarks?: DivisionBenchmarks | null,
  seasonStatsContext?: SeasonStatsContextOptions,
  saveDate?: string | null,
  activeInjuries?: readonly ActiveInjuryLike[] | null,
  customRoleWeights?: RoleWeightOverridesMap | null,
): PlayerCardAnalysis {
  const indexedPositionRatings = indexPositionRatingsUpper(player.positionRatings);
  const primaryPositionCodes = parseFmPositionSet(player.position);
  const combinedPositionCodes =
    player.secondaryPositions && player.secondaryPositions.length > 0
      ? parseFmPositionSet(
          [player.position || '', ...player.secondaryPositions].filter(Boolean).join(', '),
        )
      : primaryPositionCodes;
  const ipNaturalRoles = getNaturalRolesForPlayer(player, 'In Possession', {
    indexedPositionRatings,
    combinedPositionCodes,
  });
  const oopNaturalRoles = getNaturalRolesForPlayer(player, 'Out of Possession', {
    indexedPositionRatings,
    combinedPositionCodes,
  });

  const topIpRoles = rankRolesForPlayer(player, 'In Possession', {
    naturalRoles: ipNaturalRoles,
    indexedPositionRatings,
    primaryPositionCodes,
    combinedPositionCodes,
    customRoleWeights,
  });
  const topOopRoles = rankRolesForPlayer(player, 'Out of Possession', {
    naturalRoles: oopNaturalRoles,
    indexedPositionRatings,
    primaryPositionCodes,
    combinedPositionCodes,
    customRoleWeights,
  });
  const defaults = resolveNaturalDefaultRoles(player, {
    ipNaturalRoles,
    oopNaturalRoles,
    indexedPositionRatings,
    primaryPositionCodes,
    combinedPositionCodes,
  });

  const bestIpRole =
    topIpRoles.find((r) => r.role.name === defaults.ipRole) || topIpRoles[0] || null;
  const bestOopRole =
    topOopRoles.find((r) => r.role.name === defaults.oopRole) || topOopRoles[0] || null;

  const relevantKeys = getPositionRelevantAttrKeys(player.position);
  const scoredAttrs = relevantKeys
    .map((key) => {
      const val = readRawAttr(player, key);
      if (val === null) return null;
      return {
        attrKey: String(key),
        label: FM27_ATTRIBUTE_LABELS[key] ?? String(key),
        value: val,
      };
    })
    .filter((x): x is { attrKey: string; label: string; value: number } => x !== null);

  // Calibrate strength & watchpoint floors to this club & division level (never hardcoded Premier League numbers)
  const posGrp = classifyPositionGroup(player.position);
  const divMedMap = divisionBenchmarks?.byPositionGroup?.[posGrp]?.medianAttributes;
  const benchmarkValues: number[] = [];
  if (divMedMap) {
    for (const key of relevantKeys) {
      const v = divMedMap[key];
      if (typeof v === 'number' && v > 0) benchmarkValues.push(v);
    }
  }
  const activeSquadPlayers = squadPlayers.filter((sp) => isActiveClubPlayer(sp));
  if (benchmarkValues.length === 0 && activeSquadPlayers.length >= 4) {
    const peerPool = activeSquadPlayers.filter(
      (sp) => sp.teamSlot === undefined || sp.teamSlot === 0,
    );
    const activePool = peerPool.length >= 4 ? peerPool : activeSquadPlayers;
    for (const sp of activePool) {
      for (const key of relevantKeys) {
        const v = readRawAttr(sp, key);
        if (v !== null) benchmarkValues.push(v);
      }
    }
  }
  benchmarkValues.sort((a, b) => a - b);
  const baselineAttr =
    benchmarkValues.length > 0 ? benchmarkValues[Math.floor(benchmarkValues.length / 2)] : 11;
  const strengthFloor = Math.max(10, Math.min(15, Math.round(baselineAttr + 1)));
  const watchpointCeiling = Math.max(7, Math.min(12, Math.round(baselineAttr - 2)));
  const levelLabel = divisionBenchmarks?.competitionName || 'squad level';

  const strengths: PlayerTraitInsight[] = [...scoredAttrs]
    .sort((a, b) => b.value - a.value)
    .filter((a) => a.value >= strengthFloor)
    .slice(0, 4)
    .map((item) => ({
      ...item,
      summary:
        STRENGTH_HINTS[item.attrKey] || `Standout ${item.label.toLowerCase()} for ${levelLabel}`,
    }));

  const watchpoints: PlayerTraitInsight[] = [...scoredAttrs]
    .sort((a, b) => a.value - b.value)
    .filter((a) => a.value <= watchpointCeiling)
    .slice(0, 3)
    .map((item) => ({
      ...item,
      summary:
        WEAKNESS_HINTS[item.attrKey] ||
        `Below ${levelLabel} standard (${baselineAttr.toFixed(0)}/20) — cover tactically`,
    }));

  const physical = evaluatePhysicalVerdict(player, squadPlayers);
  const dnaWeights = loadPersistedClubDnaWeights() || DEFAULT_CLUB_DNA_WEIGHTS;
  const clubDna = evaluatePlayerClubDna(
    player.position,
    player.attributes,
    dnaWeights,
    divisionBenchmarks,
  );
  const squadDepth = evaluateSquadDepth(player, squadPlayers);
  const development = evaluateDevelopmentAdvice(player, bestIpRole, activeInjuries);
  const seasonProduction = evaluateSeasonProduction(player, squadPlayers, seasonStatsContext);
  const contractStanding = evaluateContractStanding(player, saveDate);

  // Build concise, plain-English scouting verdict anchored to team & league level
  const topStrengthText =
    strengths.length >= 2
      ? `${strengths[0].label} (${strengths[0].value}) and ${strengths[1].label} (${strengths[1].value})`
      : strengths.length === 1
        ? `${strengths[0].label} (${strengths[0].value})`
        : `balanced attributes around your ${levelLabel} baseline (${Math.round(baselineAttr)}/20)`;

  const bestRoleText = bestIpRole
    ? `${bestIpRole.role.name} (${bestIpRole.fitPct}% fit)`
    : player.ipRole || player.position;

  const watchpointText =
    watchpoints.length > 0
      ? `Main watchpoint is ${watchpoints[0].label} (${watchpoints[0].value})${
          physical.durability.tier === 'Fragile'
            ? ', and low stamina means planning a sub around 60 minutes.'
            : '.'
        }`
      : physical.durability.tier === 'Fragile'
        ? 'Low stamina means he is best planned as a 60-minute starter or impact sub.'
        : 'No major attribute liabilities for his role.';

  const posWord =
    posGrp === 'GK'
      ? 'goalkeeper'
      : posGrp === 'DEF'
        ? 'defender'
        : posGrp === 'FWD'
          ? 'forward'
          : 'midfielder';

  const scoutingVerdict = `${formatStarRating(player.ability)} ${posWord} whose standout traits are ${topStrengthText}. Best deployed as a ${bestRoleText}. ${watchpointText}`;

  return {
    bestIpRole,
    bestOopRole,
    topIpRoles: topIpRoles.slice(0, 4),
    topOopRoles: topOopRoles.slice(0, 4),
    scoutingVerdict,
    strengths,
    watchpoints,
    physical,
    clubDna,
    squadDepth,
    development,
    seasonProduction,
    contractStanding,
  };
}
