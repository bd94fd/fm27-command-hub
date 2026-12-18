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
  normalizeClubDnaWeights,
  type ClubDnaPillarWeights,
} from './clubDnaWeightsSchema';
import { getPositionGroup } from './recruitmentHelpers';
import { resolveBrowserStorage, type StorageLike } from './browserStorage';

export { DEFAULT_CLUB_DNA_WEIGHTS, DNA_STORAGE_KEY, type ClubDnaPillarWeights };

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

export function loadPersistedClubDnaWeights(storage?: StorageLike | null): ClubDnaPillarWeights {
  try {
    const resolved = storage === undefined ? resolveBrowserStorage() : storage;
    if (!resolved) {
      return { ...DEFAULT_CLUB_DNA_WEIGHTS };
    }
    const raw = resolved.getItem(DNA_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CLUB_DNA_WEIGHTS };
    return normalizeClubDnaWeights(JSON.parse(raw)) ?? { ...DEFAULT_CLUB_DNA_WEIGHTS };
  } catch {
    return { ...DEFAULT_CLUB_DNA_WEIGHTS };
  }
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

function computeWeightedPillarScore(
  entries: ReadonlyArray<readonly [number | null, number]>,
): number | null {
  let weightedSum = 0;
  let totalWeight = 0;
  for (let i = 0; i < entries.length; i++) {
    const [val, weight] = entries[i];
    if (val !== null && weight > 0) {
      weightedSum += val * weight;
      totalWeight += weight;
    }
  }
  if (totalWeight <= 0) return null;
  return Math.round((weightedSum / totalWeight / 20) * 100);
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
  const posGroup = getPositionGroup(position || 'MC');
  const posUpper = (position || '').toUpperCase();

  // 1. Compute 4 Pillar Scores (0-100) from decoded attributes only, renormalizing weights
  let pillarScores: ClubDnaEvaluationResult['pillarScores'];
  if (posGroup === 'GK') {
    const ref = readAttr(attrs, 'reflexes');
    const agi = readAttr(attrs, 'agility');
    const oneVOne = readAttr(attrs, 'oneOnOnes');

    const han = readAttr(attrs, 'handling');
    const kic = readAttr(attrs, 'kicking');
    const thr = readAttr(attrs, 'throwing');
    const pas = readAttr(attrs, 'passing');

    const pos = readAttr(attrs, 'positioning');
    const dec = readAttr(attrs, 'decisions');
    const con = readAttr(attrs, 'concentration');
    const ant = readAttr(attrs, 'anticipation');

    const aer = readAttr(attrs, 'aerialReach');
    const cmd = readAttr(attrs, 'commandOfArea');
    const com = readAttr(attrs, 'communication');

    pillarScores = {
      physicalIntensity: computeWeightedPillarScore([
        [ref, 0.4],
        [agi, 0.3],
        [oneVOne, 0.3],
      ]),
      technicalSecurity: computeWeightedPillarScore([
        [han, 0.45],
        [kic, 0.25],
        [thr, 0.15],
        [pas, 0.15],
      ]),
      tacticalDiscipline: computeWeightedPillarScore([
        [pos, 0.3],
        [dec, 0.25],
        [con, 0.25],
        [ant, 0.2],
      ]),
      aerialDominance: computeWeightedPillarScore([
        [aer, 0.45],
        [cmd, 0.35],
        [com, 0.2],
      ]),
    };
  } else {
    const pac = readAttr(attrs, 'pace');
    const acc = readAttr(attrs, 'acceleration');
    const sta = readAttr(attrs, 'stamina');
    const wor = readAttr(attrs, 'workRate');

    const pas = readAttr(attrs, 'passing');
    const fir = readAttr(attrs, 'firstTouch');
    const tec = readAttr(attrs, 'technique');
    const drb = readAttr(attrs, 'dribbling');

    const dec = readAttr(attrs, 'decisions');
    const pos = readAttr(attrs, 'positioning');
    const ant = readAttr(attrs, 'anticipation');
    const cmp = readAttr(attrs, 'composure');

    const jum = readAttr(attrs, 'jumpingReach');
    const str = readAttr(attrs, 'strength');
    const hea = readAttr(attrs, 'heading');

    pillarScores = {
      physicalIntensity: computeWeightedPillarScore([
        [pac, 0.3],
        [acc, 0.25],
        [sta, 0.25],
        [wor, 0.2],
      ]),
      technicalSecurity: computeWeightedPillarScore([
        [pas, 0.35],
        [fir, 0.3],
        [tec, 0.2],
        [drb, 0.15],
      ]),
      tacticalDiscipline: computeWeightedPillarScore([
        [dec, 0.3],
        [pos, 0.3],
        [ant, 0.2],
        [cmp, 0.2],
      ]),
      aerialDominance: computeWeightedPillarScore([
        [jum, 0.45],
        [str, 0.35],
        [hea, 0.2],
      ]),
    };
  }

  let pillarWeightedSum = 0;
  let totalPillarWeight = 0;
  const pillarEntries: ReadonlyArray<readonly [number | null, number]> = [
    [pillarScores.physicalIntensity, pillarWeights.physicalIntensity],
    [pillarScores.technicalSecurity, pillarWeights.technicalSecurity],
    [pillarScores.tacticalDiscipline, pillarWeights.tacticalDiscipline],
    [pillarScores.aerialDominance, pillarWeights.aerialDominance],
  ];
  for (let i = 0; i < pillarEntries.length; i++) {
    const [score, weight] = pillarEntries[i];
    if (score !== null && weight > 0) {
      pillarWeightedSum += score * weight;
      totalPillarWeight += weight;
    }
  }
  const customPillarComposite =
    totalPillarWeight > 0 ? pillarWeightedSum / totalPillarWeight : null;

  // 2. Score candidate archetypes matching player's position group
  const candidateArchetypes = STRATEGIC_DNA_ARCHETYPES.filter((a) => {
    if (posGroup === 'GK') return a.id === 'SWEEPER_KEEPER_WALL';
    if (a.id === 'SWEEPER_KEEPER_WALL') return false;
    if (posUpper.includes('AM') || posUpper.includes('ML') || posUpper.includes('MR')) {
      return a.id === 'HIGH_PRESS_WINGER' || a.id === 'HIGH_XG_FINISHER';
    }
    if (posUpper.includes('ST') || posUpper.includes('CF')) {
      return a.id === 'HIGH_XG_FINISHER' || a.id === 'HIGH_PRESS_WINGER';
    }
    if (posUpper.includes('DC') || posUpper.includes('CB')) {
      return a.id === 'BALL_PLAYING_REST_CB' || a.id === 'AERIAL_ANCHOR';
    }
    return a.positionGroups.includes(posGroup);
  });

  const pool = candidateArchetypes.length > 0 ? candidateArchetypes : STRATEGIC_DNA_ARCHETYPES;

  let bestDef: StrategicDnaArchetypeDefinition | null = null;
  let bestArchRaw: number | null = null;
  let bestChips: string[] = [];

  for (const def of pool) {
    let weightedSum = 0;
    let totalWeight = 0;
    const chips: string[] = [];
    for (const w of def.weights) {
      const val = readAttr(attrs, String(w.attr));
      if (val !== null) {
        weightedSum += val * w.weight;
        totalWeight += w.weight;
        if (chips.length < 3) {
          chips.push(`${w.label} ${Math.round(val)}`);
        }
      }
    }
    if (totalWeight <= 0) continue;
    const archPct = Math.round((weightedSum / totalWeight / 20) * 100);
    if (bestArchRaw === null || archPct > bestArchRaw) {
      bestArchRaw = archPct;
      bestDef = def;
      bestChips = chips;
    }
  }

  if (bestArchRaw === null && customPillarComposite === null) {
    return {
      overallDnaScore: null,
      vectorScore: null,
      divisionCalibrationBonus: 0,
      bestArchetypeId: null,
      bestArchetypeLabel: 'Unrated',
      bestArchetypeShortLabel: 'Unrated',
      badgeTone: pool[0].badgeTone,
      pillarScores,
      keyAttrChips: [],
    };
  }

  // Combine 65% best archetype vector + 35% custom Club DNA pillar slider composite
  const vectorScore =
    bestArchRaw !== null && customPillarComposite !== null
      ? Math.round(bestArchRaw * 0.65 + customPillarComposite * 0.35)
      : bestArchRaw !== null
        ? bestArchRaw
        : Math.round(customPillarComposite!);

  // 3. Division Benchmark Calibration (Hybrid 80% Vector / 20% Division Z-Delta)
  let divisionCalibrationBonus = 0;
  const divBench = divisionBenchmarks?.byPositionGroup?.[posGroup];
  if (divBench && divBench.medianAttributes) {
    const med = divBench.medianAttributes;
    const benchKeys =
      posGroup === 'GK'
        ? ['reflexes', 'handling', 'commandOfArea', 'aerialReach', 'positioning', 'decisions']
        : ['pace', 'stamina', 'passing', 'tackling', 'decisions'];
    let deltaSum = 0;
    let count = 0;
    for (const k of benchKeys) {
      const medVal = med[k];
      const playerVal = readAttr(attrs, k);
      if (typeof medVal === 'number' && medVal > 0 && playerVal !== null) {
        deltaSum += playerVal - medVal;
        count += 1;
      }
    }
    if (count > 0) {
      const avgDelta = deltaSum / count;
      divisionCalibrationBonus = Math.max(-8, Math.min(12, Math.round(avgDelta * 2.2)));
    }
  }

  const overallDnaScore = Math.max(
    25,
    Math.min(99, Math.round(vectorScore + divisionCalibrationBonus)),
  );

  return {
    overallDnaScore,
    vectorScore,
    divisionCalibrationBonus,
    bestArchetypeId: bestDef?.id ?? null,
    bestArchetypeLabel: bestDef?.label ?? 'Unrated',
    bestArchetypeShortLabel: bestDef?.shortLabel ?? 'Unrated',
    badgeTone: bestDef?.badgeTone ?? pool[0].badgeTone,
    pillarScores,
    keyAttrChips: bestChips,
  };
}
