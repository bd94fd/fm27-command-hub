/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { PlayerRecord } from '../types/fm27';
import { RecruitmentTarget } from '../types/fmSave';
import {
  extractComparisonAttributes,
  isPlayerRecord,
  resolveComparisonAge,
  resolveComparisonPosition,
  resolveComparisonWagePw,
} from './comparisonPlayerNormalizer';
import { readPlayerAttribute, readValidAttribute } from './attributeValidity';
import { type CanonicalFmPositionCode, parseFmPositions } from './fmPositionParser';
import { filterBroadCohort } from './percentileCohort';

export type ComparisonChartMode = 'radar' | 'pizza' | 'bars';

export type PercentileBucket = 'Elite' | 'Strong' | 'Solid' | 'Developing';

export interface ComparablePlayer {
  id: string;
  name: string;
  position: string;
  age: number;
  wagePw: number;
  subtitle: string;
  source: 'squad' | 'target';
  attributes: Record<string, number>;
}

export interface ComparisonAxisPoint {
  key: string;
  label: string;
  category: 'Physical' | 'Technical' | 'Mental' | 'Defending' | 'Attacking' | 'Goalkeeping';
  values: Array<number | null>;
  percentiles: Array<number | null>;
  buckets: Array<PercentileBucket | null>;
  leaderIndex: number | null;
}

export interface MultiPlayerComparisonDataset {
  players: ComparablePlayer[];
  colors: string[];
  isGk: boolean;
  radarAxes: ComparisonAxisPoint[];
  pizzaSlices: ComparisonAxisPoint[];
  barMetrics: ComparisonAxisPoint[];
}

export const COMPARISON_PALETTE = [
  '#10b981', // emerald-500
  '#38bdf8', // sky-400
  '#f59e0b', // amber-500
] as const;

export function getPercentileBucket(percentile: number): PercentileBucket {
  if (percentile >= 85) return 'Elite';
  if (percentile >= 65) return 'Strong';
  if (percentile >= 40) return 'Solid';
  return 'Developing';
}

export function estimateDivisionPercentile(attrValue: number): number {
  const clamped = Math.min(20, Math.max(1, Number(attrValue) || 1));
  return Math.min(99, Math.max(5, Math.round(((clamped - 4) / 14) * 100)));
}

export function computeRelativePercentile(
  rawValue: number,
  attrKey: string,
  squadBaseline?: PlayerRecord[],
): number {
  if (!squadBaseline || squadBaseline.length < 3) {
    return estimateDivisionPercentile(rawValue);
  }
  const vals = squadBaseline
    .map((p) => readPlayerAttribute(p, attrKey))
    .filter((v): v is number => v !== null);
  if (vals.length < 3) {
    return estimateDivisionPercentile(rawValue);
  }
  const below = vals.filter((v) => v < rawValue).length;
  const equal = vals.filter((v) => v === rawValue).length;
  return Math.min(99, Math.max(5, Math.round(((below + equal * 0.5) / vals.length) * 100)));
}

export function normalizePlayerForComparison(
  input: PlayerRecord | RecruitmentTarget,
): ComparablePlayer {
  const attributes = extractComparisonAttributes(input);
  const position = resolveComparisonPosition(input, '\u2014');
  const age = resolveComparisonAge(input.age) ?? 0;
  const wagePw = resolveComparisonWagePw(input) ?? 0;

  if (isPlayerRecord(input)) {
    return {
      id: input.id,
      name: input.name,
      position,
      age,
      wagePw,
      subtitle: `${input.status} · ${input.position}`,
      source: 'squad',
      attributes,
    };
  }

  return {
    id: `target-${input.uid}`,
    name: input.name,
    position,
    age,
    wagePw,
    subtitle: input.isFreeAgent
      ? `Free Agent · ${input.primaryPosition}`
      : `${input.currentClub || 'Scouted'} · ${input.primaryPosition}`,
    source: 'target',
    attributes,
  };
}

interface AxisSpec {
  key: string;
  label: string;
  category: ComparisonAxisPoint['category'];
}

const OUTFIELD_RADAR_SPECS: AxisSpec[] = [
  { key: 'pace', label: 'Pace', category: 'Physical' },
  { key: 'stamina', label: 'Stamina', category: 'Physical' },
  { key: 'passing', label: 'Passing', category: 'Technical' },
  { key: 'finishing', label: 'Finishing', category: 'Attacking' },
  { key: 'tackling', label: 'Tackling', category: 'Defending' },
  { key: 'decisions', label: 'Decisions', category: 'Mental' },
];

const GK_RADAR_SPECS: AxisSpec[] = [
  { key: 'reflexes', label: 'Reflexes', category: 'Goalkeeping' },
  { key: 'handling', label: 'Handling', category: 'Goalkeeping' },
  { key: 'aerialReach', label: 'Aerial', category: 'Goalkeeping' },
  { key: 'commandOfArea', label: 'Command', category: 'Goalkeeping' },
  { key: 'agility', label: 'Agility', category: 'Physical' },
  { key: 'positioning', label: 'Positioning', category: 'Mental' },
];

const OUTFIELD_BAR_SPECS: AxisSpec[] = [
  { key: 'pace', label: 'Pace', category: 'Physical' },
  { key: 'acceleration', label: 'Accel.', category: 'Physical' },
  { key: 'stamina', label: 'Stamina', category: 'Physical' },
  { key: 'workRate', label: 'Work Rate', category: 'Mental' },
  { key: 'decisions', label: 'Decisions', category: 'Mental' },
  { key: 'passing', label: 'Passing', category: 'Technical' },
  { key: 'firstTouch', label: '1st Touch', category: 'Technical' },
  { key: 'determination', label: 'Determ.', category: 'Mental' },
];

const GK_BAR_SPECS: AxisSpec[] = [
  { key: 'reflexes', label: 'Reflexes', category: 'Goalkeeping' },
  { key: 'handling', label: 'Handling', category: 'Goalkeeping' },
  { key: 'oneOnOnes', label: '1v1s', category: 'Goalkeeping' },
  { key: 'aerialReach', label: 'Aerial', category: 'Goalkeeping' },
  { key: 'commandOfArea', label: 'Command', category: 'Goalkeeping' },
  { key: 'kicking', label: 'Kicking', category: 'Goalkeeping' },
  { key: 'positioning', label: 'Positioning', category: 'Mental' },
  { key: 'decisions', label: 'Decisions', category: 'Mental' },
];

const ATTACKER_PIZZA_CODES = new Set<CanonicalFmPositionCode>(['ST', 'AML', 'AMC', 'AMR']);
const DEFENDER_PIZZA_CODES = new Set<CanonicalFmPositionCode>([
  'DC',
  'DL',
  'DR',
  'WBL',
  'WBR',
  'DM',
]);

function getPizzaSpecsForPosition(position: string): AxisSpec[] {
  const codes = parseFmPositions(position);
  if (codes.includes('GK')) {
    return GK_BAR_SPECS;
  }
  if (codes.some((code) => ATTACKER_PIZZA_CODES.has(code))) {
    return [
      { key: 'finishing', label: 'Finishing', category: 'Attacking' },
      { key: 'offTheBall', label: 'Off Ball', category: 'Attacking' },
      { key: 'firstTouch', label: '1st Touch', category: 'Technical' },
      { key: 'passing', label: 'Passing', category: 'Technical' },
      { key: 'pace', label: 'Pace', category: 'Physical' },
      { key: 'acceleration', label: 'Accel.', category: 'Physical' },
      { key: 'decisions', label: 'Decisions', category: 'Mental' },
      { key: 'workRate', label: 'Work Rate', category: 'Mental' },
    ];
  }
  if (codes.some((code) => DEFENDER_PIZZA_CODES.has(code))) {
    return [
      { key: 'tackling', label: 'Tackling', category: 'Defending' },
      { key: 'marking', label: 'Marking', category: 'Defending' },
      { key: 'positioning', label: 'Positioning', category: 'Defending' },
      { key: 'jumpingReach', label: 'Jumping', category: 'Physical' },
      { key: 'pace', label: 'Pace', category: 'Physical' },
      { key: 'stamina', label: 'Stamina', category: 'Physical' },
      { key: 'passing', label: 'Passing', category: 'Technical' },
      { key: 'decisions', label: 'Decisions', category: 'Mental' },
    ];
  }
  return [
    { key: 'passing', label: 'Passing', category: 'Technical' },
    { key: 'firstTouch', label: '1st Touch', category: 'Technical' },
    { key: 'vision', label: 'Vision', category: 'Mental' },
    { key: 'decisions', label: 'Decisions', category: 'Mental' },
    { key: 'workRate', label: 'Work Rate', category: 'Mental' },
    { key: 'stamina', label: 'Stamina', category: 'Physical' },
    { key: 'pace', label: 'Pace', category: 'Physical' },
    { key: 'tackling', label: 'Tackling', category: 'Defending' },
  ];
}

function buildPoints(
  specs: AxisSpec[],
  players: ComparablePlayer[],
  squadBaseline?: PlayerRecord[],
): ComparisonAxisPoint[] {
  return specs.map((spec) => {
    const values = players.map((p) => readValidAttribute(p.attributes[spec.key]));
    const percentiles = values.map((v) =>
      v !== null ? computeRelativePercentile(v, spec.key, squadBaseline) : null,
    );
    const buckets = percentiles.map((pct) => (pct !== null ? getPercentileBucket(pct) : null));

    let leaderIndex: number | null = null;
    if (values.length > 1) {
      const decoded = values
        .map((v, i) => (v !== null ? { v, i } : null))
        .filter((entry): entry is { v: number; i: number } => entry !== null);
      if (decoded.length > 0) {
        const maxVal = Math.max(...decoded.map((d) => d.v));
        const leaders = decoded.filter((d) => d.v === maxVal).map((d) => d.i);
        leaderIndex = leaders.length === 1 ? leaders[0] : null;
      }
    }

    return {
      key: spec.key,
      label: spec.label,
      category: spec.category,
      values,
      percentiles,
      buckets,
      leaderIndex,
    };
  });
}

export function buildMultiPlayerComparison(
  inputs: Array<PlayerRecord | RecruitmentTarget | ComparablePlayer>,
  squadBaseline?: PlayerRecord[],
): MultiPlayerComparisonDataset {
  const players: ComparablePlayer[] = inputs
    .slice(0, 3)
    .map((item) => ('subtitle' in item ? item : normalizePlayerForComparison(item)));
  const isGk =
    players.length > 0 && players.every((p) => parseFmPositions(p.position).includes('GK'));

  const primaryPos = players[0]?.position || 'MC';
  const radarSpecs = isGk ? GK_RADAR_SPECS : OUTFIELD_RADAR_SPECS;
  const pizzaSpecs = getPizzaSpecsForPosition(primaryPos);
  const barSpecs = isGk ? GK_BAR_SPECS : OUTFIELD_BAR_SPECS;
  const cohortBaseline = squadBaseline ? filterBroadCohort(squadBaseline, isGk) : undefined;

  return {
    players,
    colors: players.map((_, i) => COMPARISON_PALETTE[i % COMPARISON_PALETTE.length]),
    isGk,
    radarAxes: buildPoints(radarSpecs, players, cohortBaseline),
    pizzaSlices: buildPoints(pizzaSpecs, players, cohortBaseline),
    barMetrics: buildPoints(barSpecs, players, cohortBaseline),
  };
}
