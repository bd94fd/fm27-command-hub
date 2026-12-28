/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { PlayerRecord } from '../types/fm27';
import { DivisionBenchmarks, PlayerAttributes } from '../types/fmSave';
import { readAttributeWithScoutFallback } from './attributeValidity';
import {
  DEFAULT_CLUB_DNA_WEIGHTS,
  DNA_STORAGE_KEY,
  readPersistedClubDnaWeights,
  type ClubDnaPillarWeights,
} from './clubDnaWeightsSchema';
import { parseFmPositionSet, type CanonicalFmPositionCode } from './fmPositionParser';
import { classifyPositionGroup } from './positionGroup';

export {
  DEFAULT_CLUB_DNA_WEIGHTS,
  DNA_STORAGE_KEY,
  readPersistedClubDnaWeights as loadPersistedClubDnaWeights,
  type ClubDnaPillarWeights,
};

export type StrategicDnaArchetypeId =
  | 'HIGH_PRESS_WINGER'
  | 'AERIAL_ANCHOR'
  | 'HIGH_XG_FINISHER'
  | 'BALL_PLAYING_REST_CB'
  | 'RELENTLESS_TRANSITION_MID'
  | 'SWEEPER_KEEPER_WALL';

export interface StrategicDnaArchetypeDefinition {
  id: StrategicDnaArchetypeId;
  label: string;
  shortLabel: string;
  positionGroups: Array<'GK' | 'DEF' | 'MID' | 'FWD'>;
  badgeTone: 'rose' | 'sky' | 'emerald' | 'amber' | 'indigo' | 'purple';
  weights: Array<{
    attr: keyof PlayerRecord['attributes'] | keyof PlayerAttributes;
    label: string;
    weight: number;
  }>;
}

export const STRATEGIC_DNA_ARCHETYPES: StrategicDnaArchetypeDefinition[] = [
  {
    id: 'HIGH_PRESS_WINGER',
    label: 'Lower-League High-Press Winger',
    shortLabel: 'High-Press Winger',
    positionGroups: ['MID', 'FWD'],
    badgeTone: 'sky',
    weights: [
      { attr: 'pace', label: 'Pac', weight: 0.24 },
      { attr: 'acceleration', label: 'Acc', weight: 0.22 },
      { attr: 'stamina', label: 'Sta', weight: 0.18 },
      { attr: 'workRate', label: 'Wor', weight: 0.16 },
      { attr: 'dribbling', label: 'Drb', weight: 0.12 },
      { attr: 'offTheBall', label: 'OtB', weight: 0.08 },
    ],
  },
  {
    id: 'AERIAL_ANCHOR',
    label: 'Aerially Dominant Anchor',
    shortLabel: 'Aerial Anchor',
    positionGroups: ['DEF', 'MID'],
    badgeTone: 'indigo',
    weights: [
      { attr: 'jumpingReach', label: 'Jum', weight: 0.26 },
      { attr: 'strength', label: 'Str', weight: 0.2 },
      { attr: 'positioning', label: 'Pos', weight: 0.2 },
      { attr: 'tackling', label: 'Tck', weight: 0.16 },
      { attr: 'heading', label: 'Hea', weight: 0.1 },
      { attr: 'decisions', label: 'Dec', weight: 0.08 },
    ],
  },
  {
    id: 'HIGH_XG_FINISHER',
    label: 'High-xG Box Finisher',
    shortLabel: 'High-xG Finisher',
    positionGroups: ['FWD', 'MID'],
    badgeTone: 'rose',
    weights: [
      { attr: 'finishing', label: 'Fin', weight: 0.26 },
      { attr: 'offTheBall', label: 'OtB', weight: 0.22 },
      { attr: 'composure', label: 'Cmp', weight: 0.18 },
      { attr: 'acceleration', label: 'Acc', weight: 0.16 },
      { attr: 'anticipation', label: 'Ant', weight: 0.1 },
      { attr: 'firstTouch', label: 'Fir', weight: 0.08 },
    ],
  },
  {
    id: 'BALL_PLAYING_REST_CB',
    label: 'Ball-Playing Rest-Defense CB',
    shortLabel: 'Rest-Defense CB',
    positionGroups: ['DEF'],
    badgeTone: 'emerald',
    weights: [
      { attr: 'positioning', label: 'Pos', weight: 0.22 },
      { attr: 'tackling', label: 'Tck', weight: 0.2 },
      { attr: 'pace', label: 'Pac', weight: 0.18 },
      { attr: 'jumpingReach', label: 'Jum', weight: 0.16 },
      { attr: 'passing', label: 'Pas', weight: 0.14 },
      { attr: 'composure', label: 'Cmp', weight: 0.1 },
    ],
  },
  {
    id: 'RELENTLESS_TRANSITION_MID',
    label: 'Relentless Transition Engine',
    shortLabel: 'Transition Engine',
    positionGroups: ['MID', 'DEF'],
    badgeTone: 'amber',
    weights: [
      { attr: 'stamina', label: 'Sta', weight: 0.22 },
      { attr: 'workRate', label: 'Wor', weight: 0.22 },
      { attr: 'decisions', label: 'Dec', weight: 0.18 },
      { attr: 'passing', label: 'Pas', weight: 0.16 },
      { attr: 'tackling', label: 'Tck', weight: 0.12 },
      { attr: 'positioning', label: 'Pos', weight: 0.1 },
    ],
  },
  {
    id: 'SWEEPER_KEEPER_WALL',
    label: 'Sweeper Keeper Wall',
    shortLabel: 'Sweeper Keeper',
    positionGroups: ['GK'],
    badgeTone: 'purple',
    weights: [
      { attr: 'reflexes', label: 'Ref', weight: 0.26 },
      { attr: 'handling', label: 'Han', weight: 0.22 },
      { attr: 'commandOfArea', label: 'Cmd', weight: 0.18 },
      { attr: 'aerialReach', label: 'Aer', weight: 0.14 },
      { attr: 'oneOnOnes', label: '1v1', weight: 0.1 },
      { attr: 'agility', label: 'Agi', weight: 0.1 },
    ],
  },
];

export interface ClubDnaEvaluationResult {
  overallDnaScore: number | null; // 0-100 hybrid score, or null when unrated
  vectorScore: number | null; // 0-100 raw role vector score, or null when unrated
  divisionCalibrationBonus: number; // -8..+12 division benchmark adjustment
  bestArchetypeId: StrategicDnaArchetypeId | null;
  bestArchetypeLabel: string;
  bestArchetypeShortLabel: string;
  badgeTone: StrategicDnaArchetypeDefinition['badgeTone'];
  pillarScores: {
    physicalIntensity: number | null;
    technicalSecurity: number | null;
    tacticalDiscipline: number | null;
    aerialDominance: number | null;
  };
  keyAttrChips: string[];
}

export type ClubDnaAttributeInput =
  | (Partial<PlayerRecord['attributes']> & {
      keyPace?: number;
      keyStamina?: number;
      keyDecision?: number;
      keyVision?: number;
    })
  | (Partial<PlayerAttributes> & {
      keyPace?: number;
      keyStamina?: number;
      keyDecision?: number;
      keyVision?: number;
    });

function readAttr(attrs: ClubDnaAttributeInput | undefined, key: string): number | null {
  return readAttributeWithScoutFallback(attrs, key);
}

function computePillarScores(
  posGroup: ReturnType<typeof classifyPositionGroup>,
  attrs: ClubDnaAttributeInput | undefined,
): ClubDnaEvaluationResult['pillarScores'] {
  const r = (k: string) => readAttr(attrs, k);
  if (posGroup === 'GK') {
    return {
      physicalIntensity: computePillarScore(
        r('reflexes'),
        0.4,
        r('agility'),
        0.3,
        r('oneOnOnes'),
        0.3,
      ),
      technicalSecurity: computePillarScore(
        r('handling'),
        0.45,
        r('kicking'),
        0.25,
        r('throwing'),
        0.15,
        r('passing'),
        0.15,
      ),
      tacticalDiscipline: computePillarScore(
        r('positioning'),
        0.3,
        r('decisions'),
        0.25,
        r('concentration'),
        0.25,
        r('anticipation'),
        0.2,
      ),
      aerialDominance: computePillarScore(
        r('aerialReach'),
        0.45,
        r('commandOfArea'),
        0.35,
        r('communication'),
        0.2,
      ),
    };
  }
  return {
    physicalIntensity: computePillarScore(
      r('pace'),
      0.3,
      r('acceleration'),
      0.25,
      r('stamina'),
      0.25,
      r('workRate'),
      0.2,
    ),
    technicalSecurity: computePillarScore(
      r('passing'),
      0.35,
      r('firstTouch'),
      0.3,
      r('technique'),
      0.2,
      r('dribbling'),
      0.15,
    ),
    tacticalDiscipline: computePillarScore(
      r('decisions'),
      0.3,
      r('positioning'),
      0.3,
      r('anticipation'),
      0.2,
      r('composure'),
      0.2,
    ),
    aerialDominance: computePillarScore(
      r('jumpingReach'),
      0.45,
      r('strength'),
      0.35,
      r('heading'),
      0.2,
    ),
  };
}

function computePillarComposite(
  p: ClubDnaEvaluationResult['pillarScores'],
  w: ClubDnaPillarWeights,
): number | null {
  let sum = 0;
  let total = 0;
  if (p.physicalIntensity !== null && w.physicalIntensity > 0) {
    sum += p.physicalIntensity * w.physicalIntensity;
    total += w.physicalIntensity;
  }
  if (p.technicalSecurity !== null && w.technicalSecurity > 0) {
    sum += p.technicalSecurity * w.technicalSecurity;
    total += w.technicalSecurity;
  }
  if (p.tacticalDiscipline !== null && w.tacticalDiscipline > 0) {
    sum += p.tacticalDiscipline * w.tacticalDiscipline;
    total += w.tacticalDiscipline;
  }
  if (p.aerialDominance !== null && w.aerialDominance > 0) {
    sum += p.aerialDominance * w.aerialDominance;
    total += w.aerialDominance;
  }
  return total > 0 ? sum / total : null;
}

function computeDivisionCalibrationBonus(
  posGroup: ReturnType<typeof classifyPositionGroup>,
  attrs: ClubDnaAttributeInput | undefined,
  divisionBenchmarks?: DivisionBenchmarks | null,
): number {
  const med = divisionBenchmarks?.byPositionGroup?.[posGroup]?.medianAttributes;
  if (!med) return 0;
  const benchKeys = posGroup === 'GK' ? GK_BENCHMARK_KEYS : OUTFIELD_BENCHMARK_KEYS;
  let deltaSum = 0;
  let count = 0;
  for (let i = 0; i < benchKeys.length; i++) {
    const k = benchKeys[i];
    const medVal = med[k];
    const playerVal = readAttr(attrs, k);
    if (typeof medVal === 'number' && medVal > 0 && playerVal !== null) {
      deltaSum += playerVal - medVal;
      count += 1;
    }
  }
  if (count <= 0) return 0;
  return Math.max(-8, Math.min(12, Math.round((deltaSum / count) * 2.2)));
}

function scoreArchetypeBest(
  posGroup: ReturnType<typeof classifyPositionGroup>,
  posCodes: ReadonlySet<CanonicalFmPositionCode>,
  attrs: ClubDnaAttributeInput | undefined,
): {
  bestDef: StrategicDnaArchetypeDefinition | null;
  bestArchRaw: number | null;
  fallbackBadgeTone: StrategicDnaArchetypeDefinition['badgeTone'];
} {
  let matchedAny = false;
  let fallbackBadgeTone: StrategicDnaArchetypeDefinition['badgeTone'] =
    STRATEGIC_DNA_ARCHETYPES[0].badgeTone;
  let bestDef: StrategicDnaArchetypeDefinition | null = null;
  let bestArchRaw: number | null = null;

  for (let pass = 0; pass < 2; pass++) {
    if (pass === 1 && matchedAny) break;
    for (let i = 0; i < STRATEGIC_DNA_ARCHETYPES.length; i++) {
      const def = STRATEGIC_DNA_ARCHETYPES[i];
      if (pass === 0) {
        if (!matchesCandidateArchetype(def, posGroup, posCodes)) continue;
        if (!matchedAny) fallbackBadgeTone = def.badgeTone;
        matchedAny = true;
      }
      let weightedSum = 0;
      let totalWeight = 0;
      for (let j = 0; j < def.weights.length; j++) {
        const w = def.weights[j];
        const val = readAttr(attrs, String(w.attr));
        if (val !== null) {
          weightedSum += val * w.weight;
          totalWeight += w.weight;
        }
      }
      if (totalWeight <= 0) continue;
      const archPct = Math.round((weightedSum / totalWeight / 20) * 100);
      if (bestArchRaw === null || archPct > bestArchRaw) {
        bestArchRaw = archPct;
        bestDef = def;
      }
    }
  }

  return { bestDef, bestArchRaw, fallbackBadgeTone };
}

function finalizeDnaVectorAndOverall(
  posGroup: ReturnType<typeof classifyPositionGroup>,
  attrs: ClubDnaAttributeInput | undefined,
  bestArchRaw: number | null,
  customPillarComposite: number | null,
  divisionBenchmarks?: DivisionBenchmarks | null,
): { vectorScore: number; divisionCalibrationBonus: number; overallDnaScore: number } {
  const vectorScore =
    bestArchRaw !== null && customPillarComposite !== null
      ? Math.round(bestArchRaw * 0.65 + customPillarComposite * 0.35)
      : bestArchRaw !== null
        ? bestArchRaw
        : Math.round(customPillarComposite!);
  const divisionCalibrationBonus = computeDivisionCalibrationBonus(
    posGroup,
    attrs,
    divisionBenchmarks,
  );
  return {
    vectorScore,
    divisionCalibrationBonus,
    overallDnaScore: Math.max(25, Math.min(99, Math.round(vectorScore + divisionCalibrationBonus))),
  };
}

/**
 * Evaluates any squad player or scouted target against the 6 Strategic v3.0 Club DNA Archetypes
 * and the user's custom 4-pillar Club DNA weights + optional Division Benchmark calibration.
 * Zero raw CA/PA is ever accessed or exposed.
 */
export function evaluatePlayerClubDna(
  position: string,
  attrs: ClubDnaAttributeInput | undefined,
  pillarWeights: ClubDnaPillarWeights = DEFAULT_CLUB_DNA_WEIGHTS,
  divisionBenchmarks?: DivisionBenchmarks | null,
): ClubDnaEvaluationResult {
  const posGroup = classifyPositionGroup(position || 'MC');
  const posCodes = parseFmPositionSet(position);
  const pillarScores = computePillarScores(posGroup, attrs);
  const customPillarComposite = computePillarComposite(pillarScores, pillarWeights);
  const { bestDef, bestArchRaw, fallbackBadgeTone } = scoreArchetypeBest(posGroup, posCodes, attrs);

  if (bestArchRaw === null && customPillarComposite === null) {
    return {
      overallDnaScore: null,
      vectorScore: null,
      divisionCalibrationBonus: 0,
      bestArchetypeId: null,
      bestArchetypeLabel: 'Unrated',
      bestArchetypeShortLabel: 'Unrated',
      badgeTone: fallbackBadgeTone,
      pillarScores,
      keyAttrChips: [],
    };
  }

  const { vectorScore, divisionCalibrationBonus, overallDnaScore } = finalizeDnaVectorAndOverall(
    posGroup,
    attrs,
    bestArchRaw,
    customPillarComposite,
    divisionBenchmarks,
  );

  const keyAttrChips: string[] = [];
  if (bestDef) {
    for (let i = 0; i < bestDef.weights.length && keyAttrChips.length < 3; i++) {
      const w = bestDef.weights[i];
      const val = readAttr(attrs, String(w.attr));
      if (val !== null) keyAttrChips.push(`${w.label} ${Math.round(val)}`);
    }
  }

  return {
    overallDnaScore,
    vectorScore,
    divisionCalibrationBonus,
    bestArchetypeId: bestDef?.id ?? null,
    bestArchetypeLabel: bestDef?.label ?? 'Unrated',
    bestArchetypeShortLabel: bestDef?.shortLabel ?? 'Unrated',
    badgeTone: bestDef?.badgeTone ?? fallbackBadgeTone,
    pillarScores,
    keyAttrChips,
  };
}

function computePillarScore(
  v1: number | null,
  w1: number,
  v2: number | null,
  w2: number,
  v3: number | null,
  w3: number,
  v4: number | null = null,
  w4 = 0,
): number | null {
  let weightedSum = 0;
  let totalWeight = 0;
  if (v1 !== null) {
    weightedSum += v1 * w1;
    totalWeight += w1;
  }
  if (v2 !== null) {
    weightedSum += v2 * w2;
    totalWeight += w2;
  }
  if (v3 !== null) {
    weightedSum += v3 * w3;
    totalWeight += w3;
  }
  if (v4 !== null && w4 > 0) {
    weightedSum += v4 * w4;
    totalWeight += w4;
  }
  if (totalWeight <= 0) return null;
  return Math.round((weightedSum / totalWeight / 20) * 100);
}

const GK_BENCHMARK_KEYS = [
  'reflexes',
  'handling',
  'commandOfArea',
  'aerialReach',
  'positioning',
  'decisions',
] as const;
const OUTFIELD_BENCHMARK_KEYS = ['pace', 'stamina', 'passing', 'tackling', 'decisions'] as const;

function matchesCandidateArchetype(
  a: StrategicDnaArchetypeDefinition,
  posGroup: ReturnType<typeof classifyPositionGroup>,
  posCodes: ReadonlySet<CanonicalFmPositionCode>,
): boolean {
  if (posGroup === 'GK') return a.id === 'SWEEPER_KEEPER_WALL';
  if (a.id === 'SWEEPER_KEEPER_WALL') return false;
  if (
    posCodes.has('AML') ||
    posCodes.has('AMC') ||
    posCodes.has('AMR') ||
    posCodes.has('ML') ||
    posCodes.has('MR')
  ) {
    return a.id === 'HIGH_PRESS_WINGER' || a.id === 'HIGH_XG_FINISHER';
  }
  if (posCodes.has('ST')) {
    return a.id === 'HIGH_XG_FINISHER' || a.id === 'HIGH_PRESS_WINGER';
  }
  if (posCodes.has('DC')) {
    return a.id === 'BALL_PLAYING_REST_CB' || a.id === 'AERIAL_ANCHOR';
  }
  return a.positionGroups.includes(posGroup);
}

/**
 * Lightweight score-only variant of `evaluatePlayerClubDna` for hot loops (e.g. shortlist
 * evaluation) that only need `overallDnaScore` and never read `keyAttrChips` or badge metadata.
 */
export function evaluatePlayerClubDnaScore(
  position: string,
  attrs: ClubDnaAttributeInput | undefined,
  pillarWeights: ClubDnaPillarWeights = DEFAULT_CLUB_DNA_WEIGHTS,
  divisionBenchmarks?: DivisionBenchmarks | null,
): number | null {
  const posGroup = classifyPositionGroup(position || 'MC');
  const posCodes = parseFmPositionSet(position);
  const customPillarComposite = computePillarComposite(
    computePillarScores(posGroup, attrs),
    pillarWeights,
  );
  const { bestArchRaw } = scoreArchetypeBest(posGroup, posCodes, attrs);
  if (bestArchRaw === null && customPillarComposite === null) return null;
  return finalizeDnaVectorAndOverall(
    posGroup,
    attrs,
    bestArchRaw,
    customPillarComposite,
    divisionBenchmarks,
  ).overallDnaScore;
}
