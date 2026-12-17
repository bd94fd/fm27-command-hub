import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ScatterMetricFormatKind } from '../components/charts/chartScaleHelpers';
import { VERIFIED_FM27_PATCH } from '../data/fm27GuidanceRegistry';
import { parseScoreGoals } from './matchScopeHelpers';

export type PlayerAttributeKey = keyof PlayerRecord['attributes'];

export type ChartViewMode = 'chart' | 'list';

export type ScatterExplorerPresetKey =
  'ageValue' | 'attackOutput' | 'transitionEngine' | 'valueEfficiency';

export type ScatterBenchmarkMode = 'squad' | 'starters';

export type ScatterMetricGroupId =
  'per90' | 'profile' | 'technical' | 'mental' | 'physical' | 'goalkeeping';

export type ScatterMetricId =
  | 'xGPer90'
  | 'xAPer90'
  | 'drbPer90'
  | 'prPassesPer90'
  | 'intPer90'
  | 'pressuresPer90'
  | 'hdrPct'
  | 'tckPct'
  | 'age'
  | 'wagePw'
  | 'marketValue'
  | 'rating'
  | 'ability'
  | 'potential'
  | PlayerAttributeKey;

export interface ScatterMetricDefinition {
  id: ScatterMetricId;
  label: string;
  shortLabel: string;
  group: ScatterMetricGroupId;
  groupLabel: string;
  formatKind: ScatterMetricFormatKind;
  higherIsBetter: boolean;
  supportsTargets: boolean;
  attributeKey?: PlayerAttributeKey;
}

export interface ScatterMetricGroupDefinition {
  id: ScatterMetricGroupId;
  label: string;
  metrics: readonly ScatterMetricDefinition[];
}

const TECHNICAL_ATTR_ENTRIES: readonly (readonly [PlayerAttributeKey, string])[] = [
  ['corners', 'Corners'],
  ['crossing', 'Crossing'],
  ['dribbling', 'Dribbling'],
  ['finishing', 'Finishing'],
  ['firstTouch', 'First Touch'],
  ['freeKicks', 'Free Kick Taking'],
  ['heading', 'Heading'],
  ['longShots', 'Long Shots'],
  ['longThrows', 'Long Throws'],
  ['marking', 'Marking'],
  ['passing', 'Passing'],
  ['penalties', 'Penalty Taking'],
  ['tackling', 'Tackling'],
  ['technique', 'Technique'],
];

const MENTAL_ATTR_ENTRIES: readonly (readonly [PlayerAttributeKey, string])[] = [
  ['aggression', 'Aggression'],
  ['anticipation', 'Anticipation'],
  ['bravery', 'Bravery'],
  ['composure', 'Composure'],
  ['concentration', 'Concentration'],
  ['decisions', 'Decisions'],
  ['determination', 'Determination'],
  ['flair', 'Flair'],
  ['leadership', 'Leadership'],
  ['offTheBall', 'Off the Ball'],
  ['positioning', 'Positioning'],
  ['teamwork', 'Teamwork'],
  ['vision', 'Vision'],
  ['workRate', 'Work Rate'],
];

const PHYSICAL_ATTR_ENTRIES: readonly (readonly [PlayerAttributeKey, string])[] = [
  ['acceleration', 'Acceleration'],
  ['agility', 'Agility'],
  ['balance', 'Balance'],
  ['jumpingReach', 'Jumping Reach'],
  ['naturalFitness', 'Natural Fitness'],
  ['pace', 'Pace'],
  ['stamina', 'Stamina'],
  ['strength', 'Strength'],
];

const GOALKEEPING_ATTR_ENTRIES: readonly (readonly [PlayerAttributeKey, string])[] = [
  ['aerialReach', 'Aerial Reach'],
  ['commandOfArea', 'Command of Area'],
  ['communication', 'Communication'],
  ['eccentricity', 'Eccentricity'],
  ['handling', 'Handling'],
  ['kicking', 'Kicking'],
  ['oneOnOnes', 'One on Ones'],
  ['punching', 'Punching'],
  ['reflexes', 'Reflexes'],
  ['rushingOut', 'Rushing Out'],
  ['throwing', 'Throwing'],
];

function buildAttributeMetrics(
  entries: readonly (readonly [PlayerAttributeKey, string])[],
  group: ScatterMetricGroupId,
  groupLabel: string,
): ScatterMetricDefinition[] {
  return entries.map(([key, label]) => ({
    id: key,
    label,
    shortLabel: label,
    group,
    groupLabel,
    formatKind: 'attribute',
    higherIsBetter: true,
    supportsTargets: true,
    attributeKey: key,
  }));
}

const PER90_SCATTER_METRICS: readonly ScatterMetricDefinition[] = [
  {
    id: 'xGPer90',
    label: 'xG / 90',
    shortLabel: 'xG/90',
    group: 'per90',
    groupLabel: 'Per-90 Outputs',
    formatKind: 'per90',
    higherIsBetter: true,
    supportsTargets: false,
  },
  {
    id: 'xAPer90',
    label: 'xA / 90',
    shortLabel: 'xA/90',
    group: 'per90',
    groupLabel: 'Per-90 Outputs',
    formatKind: 'per90',
    higherIsBetter: true,
    supportsTargets: false,
  },
  {
    id: 'drbPer90',
    label: 'Dribbles / 90',
    shortLabel: 'Drb/90',
    group: 'per90',
    groupLabel: 'Per-90 Outputs',
    formatKind: 'per90',
    higherIsBetter: true,
    supportsTargets: false,
  },
  {
    id: 'prPassesPer90',
    label: 'Progressive Passes / 90',
    shortLabel: 'PrP/90',
    group: 'per90',
    groupLabel: 'Per-90 Outputs',
    formatKind: 'per90',
    higherIsBetter: true,
    supportsTargets: false,
  },
  {
    id: 'intPer90',
    label: 'Interceptions / 90',
    shortLabel: 'Int/90',
    group: 'per90',
    groupLabel: 'Per-90 Outputs',
    formatKind: 'per90',
    higherIsBetter: true,
    supportsTargets: false,
  },
  {
    id: 'pressuresPer90',
    label: 'Pressures / 90',
    shortLabel: 'Press/90',
    group: 'per90',
    groupLabel: 'Per-90 Outputs',
    formatKind: 'per90',
    higherIsBetter: true,
    supportsTargets: false,
  },
  {
    id: 'hdrPct',
    label: 'Headers Won %',
    shortLabel: 'Hdr %',
    group: 'per90',
    groupLabel: 'Per-90 Outputs',
    formatKind: 'percent',
    higherIsBetter: true,
    supportsTargets: false,
  },
  {
    id: 'tckPct',
    label: 'Tackles Won %',
    shortLabel: 'Tck %',
    group: 'per90',
    groupLabel: 'Per-90 Outputs',
    formatKind: 'percent',
    higherIsBetter: true,
    supportsTargets: false,
  },
];

const PROFILE_SCATTER_METRICS: readonly ScatterMetricDefinition[] = [
  {
    id: 'age',
    label: 'Age',
    shortLabel: 'Age',
    group: 'profile',
    groupLabel: 'Profile & Financial',
    formatKind: 'age',
    higherIsBetter: false,
    supportsTargets: true,
  },
  {
    id: 'wagePw',
    label: 'Weekly Wage',
    shortLabel: 'Wage',
    group: 'profile',
    groupLabel: 'Profile & Financial',
    formatKind: 'wagePw',
    higherIsBetter: false,
    supportsTargets: true,
  },
  {
    id: 'marketValue',
    label: 'Market / Transfer Value',
    shortLabel: 'Value',
    group: 'profile',
    groupLabel: 'Profile & Financial',
    formatKind: 'marketValue',
    higherIsBetter: true,
    supportsTargets: true,
  },
  {
    id: 'rating',
    label: 'Avg Rating',
    shortLabel: 'Rating',
    group: 'profile',
    groupLabel: 'Profile & Financial',
    formatKind: 'rating',
    higherIsBetter: true,
    supportsTargets: false,
  },
  {
    id: 'ability',
    label: 'Current Stars (1–5★)',
    shortLabel: 'Stars',
    group: 'profile',
    groupLabel: 'Profile & Financial',
    formatKind: 'stars',
    higherIsBetter: true,
    supportsTargets: false,
  },
  {
    id: 'potential',
    label: 'Potential Stars (1–5★)',
    shortLabel: 'Pot ★',
    group: 'profile',
    groupLabel: 'Profile & Financial',
    formatKind: 'stars',
    higherIsBetter: true,
    supportsTargets: false,
  },
];

export const SCATTER_METRIC_GROUPS: readonly ScatterMetricGroupDefinition[] = [
  { id: 'per90', label: 'Per-90 Outputs', metrics: PER90_SCATTER_METRICS },
  { id: 'profile', label: 'Profile & Financial', metrics: PROFILE_SCATTER_METRICS },
  {
    id: 'technical',
    label: 'Technical Attributes',
    metrics: buildAttributeMetrics(TECHNICAL_ATTR_ENTRIES, 'technical', 'Technical'),
  },
  {
    id: 'mental',
    label: 'Mental Attributes',
    metrics: buildAttributeMetrics(MENTAL_ATTR_ENTRIES, 'mental', 'Mental'),
  },
  {
    id: 'physical',
    label: 'Physical Attributes',
    metrics: buildAttributeMetrics(PHYSICAL_ATTR_ENTRIES, 'physical', 'Physical'),
  },
  {
    id: 'goalkeeping',
    label: 'Goalkeeping Attributes',
    metrics: buildAttributeMetrics(GOALKEEPING_ATTR_ENTRIES, 'goalkeeping', 'Goalkeeping'),
  },
];

export const SCATTER_METRICS: readonly ScatterMetricDefinition[] = SCATTER_METRIC_GROUPS.flatMap(
  (group) => group.metrics,
);

export const SCATTER_METRIC_BY_ID: Readonly<Record<ScatterMetricId, ScatterMetricDefinition>> =
  Object.fromEntries(SCATTER_METRICS.map((m) => [m.id, m])) as Record<
    ScatterMetricId,
    ScatterMetricDefinition
  >;

export function getScatterMetricDefinition(metricId: ScatterMetricId): ScatterMetricDefinition {
  return SCATTER_METRIC_BY_ID[metricId] ?? SCATTER_METRIC_BY_ID.pace;
}

export function extractPlayerScatterValue(
  player: PlayerRecord,
  metricId: ScatterMetricId,
): number | null {
  switch (metricId) {
    case 'xGPer90':
      return Number.isFinite(player.xGPer90) ? player.xGPer90 : 0;
    case 'xAPer90':
      return Number.isFinite(player.xAPer90) ? player.xAPer90 : 0;
    case 'drbPer90':
      return Number.isFinite(player.drbPer90) ? player.drbPer90 : 0;
    case 'prPassesPer90':
      return Number.isFinite(player.prPassesPer90) ? player.prPassesPer90 : 0;
    case 'intPer90':
      return Number.isFinite(player.intPer90) ? player.intPer90 : 0;
    case 'pressuresPer90':
      return typeof player.pressuresPer90 === 'number' && Number.isFinite(player.pressuresPer90)
        ? player.pressuresPer90
        : null;
    case 'hdrPct':
      return Number.isFinite(player.hdrPct) ? player.hdrPct : 0;
    case 'tckPct':
      return Number.isFinite(player.tckPct) ? player.tckPct : 0;
    case 'age':
      return typeof player.age === 'number' && Number.isFinite(player.age) && player.age > 0
        ? player.age
        : null;
    case 'wagePw':
      return typeof player.wagePw === 'number' &&
        Number.isFinite(player.wagePw) &&
        player.wagePw > 0
        ? player.wagePw
        : null;
    case 'marketValue':
      return typeof player.marketValue === 'number' &&
        Number.isFinite(player.marketValue) &&
        player.marketValue > 0
        ? player.marketValue
        : null;
    case 'rating':
      return typeof player.rating === 'number' &&
        Number.isFinite(player.rating) &&
        player.rating > 0
        ? player.rating
        : null;
    case 'ability':
      return typeof player.ability === 'number' &&
        Number.isFinite(player.ability) &&
        player.ability > 0
        ? player.ability
        : null;
    case 'potential':
      return typeof player.potential === 'number' &&
        Number.isFinite(player.potential) &&
        player.potential > 0
        ? player.potential
        : null;
    default: {
      const val = player.attributes?.[metricId];
      return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : null;
    }
  }
}

export function extractTargetScatterValue(
  target: RecruitmentTarget,
  metricId: ScatterMetricId,
): number | null {
  const def = getScatterMetricDefinition(metricId);
  if (!def.supportsTargets) return null;

  if (metricId === 'age') {
    return typeof target.age === 'number' && Number.isFinite(target.age) && target.age > 0
      ? target.age
      : null;
  }
  if (metricId === 'wagePw') {
    if (
      typeof target.currentWagePw === 'number' &&
      Number.isFinite(target.currentWagePw) &&
      target.currentWagePw > 0
    ) {
      return target.currentWagePw;
    }
    if (
      typeof target.demandedWageEur === 'number' &&
      Number.isFinite(target.demandedWageEur) &&
      target.demandedWageEur > 0
    ) {
      return target.demandedWageEur;
    }
    return null;
  }
  if (metricId === 'marketValue') {
    return typeof target.transferValue === 'number' &&
      Number.isFinite(target.transferValue) &&
      target.transferValue > 0
      ? target.transferValue
      : null;
  }

  const attrs = target.attributes;
  if (!attrs) return null;
  const attrKey = def.attributeKey;
  if (!attrKey) return null;
  const direct = attrs[attrKey];
  if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) {
    return direct;
  }
  if (attrKey === 'pace' && typeof attrs.keyPace === 'number' && attrs.keyPace > 0) {
    return attrs.keyPace;
  }
  if (attrKey === 'stamina' && typeof attrs.keyStamina === 'number' && attrs.keyStamina > 0) {
    return attrs.keyStamina;
  }
  if (attrKey === 'vision' && typeof attrs.keyVision === 'number' && attrs.keyVision > 0) {
    return attrs.keyVision;
  }
  if (attrKey === 'decisions' && typeof attrs.keyDecision === 'number' && attrs.keyDecision > 0) {
    return attrs.keyDecision;
  }
  return null;
}

/**
 * Merges shortlisted/scouted targets with manually tracked targets, deduplicating by `uid`.
 */
export function mergeUniqueRecruitmentTargets(
  scoutedTargets: readonly RecruitmentTarget[] | null | undefined,
  trackedTargets: readonly RecruitmentTarget[] | null | undefined,
): RecruitmentTarget[] {
  const seen = new Set<number>();
  const merged: RecruitmentTarget[] = [];
  for (const list of [trackedTargets, scoutedTargets]) {
    if (!Array.isArray(list)) continue;
    for (const target of list) {
      if (!target || typeof target.uid !== 'number' || seen.has(target.uid)) continue;
      seen.add(target.uid);
      merged.push(target);
    }
  }
  return merged;
}

export interface ResponsiveChartBox {
  width: number;
  height: number;
  padL: number;
  padR: number;
  padT: number;
  padB: number;
  plotW: number;
  plotH: number;
  dotRadius: number;
  selectedDotRadius: number;
  hitRadius: number;
  axisFontClass: string;
  labelFontClass: string;
}

/**
 * Returns mobile-tuned vs desktop SVG geometry so dense charts stay legible
 * at 360px–430px (no 540px-to-320px shrink-down of text or tiny touch targets).
 */
export function getResponsiveChartBox(
  kind: 'scatter' | 'xgTrend' | 'sparkline',
  isMobile: boolean,
): ResponsiveChartBox {
  if (kind === 'xgTrend') {
    const width = isMobile ? 360 : 540;
    const height = isMobile ? 225 : 215;
    const padL = isMobile ? 34 : 38;
    const padR = isMobile ? 14 : 16;
    const padT = 18;
    const padB = isMobile ? 38 : 34;
    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      plotW: width - padL - padR,
      plotH: height - padT - padB,
      dotRadius: isMobile ? 4.2 : 3.5,
      selectedDotRadius: isMobile ? 6 : 5,
      hitRadius: isMobile ? 16 : 10,
      axisFontClass: 'type-meta',
      labelFontClass: 'type-meta',
    };
  }

  if (kind === 'sparkline') {
    const width = isMobile ? 320 : 360;
    const height = isMobile ? 124 : 110;
    const padL = 22;
    const padR = 22;
    const padT = 18;
    const padB = 20;
    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      plotW: width - padL - padR,
      plotH: height - padT - padB,
      dotRadius: isMobile ? 4.5 : 3.5,
      selectedDotRadius: isMobile ? 6.5 : 5,
      hitRadius: isMobile ? 16 : 11,
      axisFontClass: 'type-meta',
      labelFontClass: 'type-meta',
    };
  }

  // Scatter plot (InteractiveScatterExplorer)
  const width = isMobile ? 360 : 520;
  const height = isMobile ? 255 : 265;
  const padL = isMobile ? 54 : 60;
  const padR = isMobile ? 16 : 18;
  const padT = 20;
  const padB = isMobile ? 36 : 36;
  return {
    width,
    height,
    padL,
    padR,
    padT,
    padB,
    plotW: width - padL - padR,
    plotH: height - padT - padB,
    dotRadius: isMobile ? 5.5 : 4.5,
    selectedDotRadius: isMobile ? 7.5 : 6.5,
    hitRadius: isMobile ? 16 : 11,
    axisFontClass: 'type-meta',
    labelFontClass: 'type-meta',
  };
}

export interface PaddedRadialViewBox {
  minX: number;
  minY: number;
  fullSize: number;
  viewBox: string;
}

/**
 * Pads radial SVG viewBoxes symmetrically so outer axis/slice labels never clip
 * or overflow horizontally on 360px phones (eliminating `overflow-visible` leaks).
 */
export function getPaddedRadialViewBox(size: number, pad = 28): PaddedRadialViewBox {
  const safeSize = Math.max(120, Math.round(size));
  const safePad = Math.max(0, Math.round(pad));
  const fullSize = safeSize + safePad * 2;
  return {
    minX: -safePad,
    minY: -safePad,
    fullSize,
    viewBox: `${-safePad} ${-safePad} ${fullSize} ${fullSize}`,
  };
}

/**
 * Deterministic tooltip/inspect selection:
 * - On touch devices, tapping pins an item (`pinned`).
 * - Desktop hover previews (`hovered`) when nothing is pinned, or while moving over other points.
 */
export function resolveTouchTooltipSelection<T>(
  pinned: T | null,
  hovered: T | null,
  fallback: T | null = null,
): T | null {
  return hovered ?? pinned ?? fallback;
}

export interface RankedScatterRow {
  rank: number;
  player: PlayerRecord;
  xVal: number;
  yVal: number;
  score: number;
  quadrantLabel: string;
  quadrantTone: 'emerald' | 'sky' | 'amber' | 'rose';
}

export function classifyScatterQuadrant(
  preset: ScatterExplorerPresetKey,
  xVal: number,
  yVal: number,
  midX: number,
  midY: number,
): { label: string; tone: 'emerald' | 'sky' | 'amber' | 'rose' } {
  const highX = xVal >= midX;
  const highY = yVal >= midY;

  if (preset === 'transitionEngine') {
    if (highX && highY) return { label: `Elite ${VERIFIED_FM27_PATCH} Runner`, tone: 'emerald' };
    if (highX && !highY) return { label: 'Explosive (Sub Risk)', tone: 'amber' };
    if (!highX && highY) return { label: 'Tireless Engine', tone: 'sky' };
    return { label: 'Fatigue / Speed Risk', tone: 'rose' };
  }

  if (preset === 'attackOutput') {
    if (highX && highY) return { label: 'Dual Goal + Creator', tone: 'emerald' };
    if (highX && !highY) return { label: 'Box Finisher', tone: 'sky' };
    if (!highX && highY) return { label: 'Chance Creator', tone: 'sky' };
    return { label: 'Low Attack Volume', tone: 'amber' };
  }

  if (preset === 'valueEfficiency') {
    if (!highX && highY) return { label: 'Bargain Performer', tone: 'emerald' };
    if (highX && highY) return { label: 'Paid Leader', tone: 'sky' };
    if (!highX && !highY) return { label: 'Low-Wage Depth', tone: 'amber' };
    return { label: 'Overpaid Output', tone: 'rose' };
  }

  // ageValue
  if (!highX && highY) return { label: 'High-Value Young Core', tone: 'emerald' };
  if (!highX && !highY) return { label: 'Low-Cost Youth', tone: 'sky' };
  if (highX && highY) return { label: 'High-Cost Veteran', tone: 'amber' };
  return { label: 'Experienced Cover', tone: 'amber' };
}

export function rankScatterExplorerPlayers(
  players: PlayerRecord[],
  preset: ScatterExplorerPresetKey,
  getX: (p: PlayerRecord) => number | undefined,
  getY: (p: PlayerRecord) => number | undefined,
  midX: number,
  midY: number,
): RankedScatterRow[] {
  const safeMidX = Math.max(1, Math.abs(midX));
  const safeMidY = Math.max(0.01, Math.abs(midY));

  const scored = players.map((player) => {
    const rawX = getX(player);
    const rawY = getY(player);
    const xVal = typeof rawX === 'number' && Number.isFinite(rawX) ? rawX : 0;
    const yVal = typeof rawY === 'number' && Number.isFinite(rawY) ? rawY : 0;
    const quadrant = classifyScatterQuadrant(preset, xVal, yVal, midX, midY);

    let score = 0;
    if (preset === 'transitionEngine') {
      // Pace + Stamina combined score for high-tempo transitions
      score = xVal + yVal;
    } else if (preset === 'attackOutput') {
      score = xVal + yVal;
    } else if (preset === 'valueEfficiency') {
      // Higher rating relative to wage ratio ranks best
      score = yVal - (xVal / safeMidX) * 0.25;
    } else {
      // Age vs Value/Wage: surface highest value/wage asset first, slight youth tiebreak
      score = yVal / safeMidY - xVal * 0.005;
    }

    return {
      player,
      xVal,
      yVal,
      score,
      quadrantLabel: quadrant.label,
      quadrantTone: quadrant.tone,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.player.ability || 0) - (a.player.ability || 0);
  });

  return scored.map((row, index) => ({
    rank: index + 1,
    ...row,
  }));
}

export type ScatterPlotEntry =
  | {
      kind: 'squad';
      id: string;
      player: PlayerRecord;
      xVal: number;
      yVal: number;
    }
  | {
      kind: 'target';
      id: string;
      target: RecruitmentTarget;
      xVal: number;
      yVal: number;
    };

export interface RankedScatterEntry {
  rank: number;
  entry: ScatterPlotEntry;
  xVal: number;
  yVal: number;
  score: number;
  quadrantLabel: string;
  quadrantTone: 'emerald' | 'sky' | 'amber' | 'rose';
}

export interface CustomQuadrantCornerLabels {
  bestCorner: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
  worstCorner: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
  bestLabel: string;
  worstLabel: string;
}

export function classifyCustomScatterQuadrant(
  xMetric: ScatterMetricDefinition,
  yMetric: ScatterMetricDefinition,
  xVal: number,
  yVal: number,
  midX: number,
  midY: number,
  activePreset: ScatterExplorerPresetKey | null = null,
): { label: string; tone: 'emerald' | 'sky' | 'amber' | 'rose' } {
  if (activePreset) {
    return classifyScatterQuadrant(activePreset, xVal, yVal, midX, midY);
  }
  const xBetter = xMetric.higherIsBetter ? xVal >= midX : xVal <= midX;
  const yBetter = yMetric.higherIsBetter ? yVal >= midY : yVal <= midY;

  if (xBetter && yBetter) {
    return { label: 'Upgrade Zone', tone: 'emerald' };
  }
  if (xBetter && !yBetter) {
    return {
      label: xMetric.higherIsBetter
        ? `${xMetric.shortLabel} Leader`
        : `Lower ${xMetric.shortLabel}`,
      tone: 'sky',
    };
  }
  if (!xBetter && yBetter) {
    return {
      label: yMetric.higherIsBetter
        ? `${yMetric.shortLabel} Leader`
        : `Lower ${yMetric.shortLabel}`,
      tone: 'sky',
    };
  }
  return { label: 'Depth Risk', tone: 'rose' };
}

export function getCustomQuadrantCornerLabels(
  xMetric: ScatterMetricDefinition,
  yMetric: ScatterMetricDefinition,
  activePreset: ScatterExplorerPresetKey | null = null,
): CustomQuadrantCornerLabels {
  if (activePreset === 'ageValue') {
    return {
      bestCorner: 'top-left',
      worstCorner: 'bottom-right',
      bestLabel: 'High-Value Young Core',
      worstLabel: 'Experienced Cover',
    };
  }
  if (activePreset === 'attackOutput') {
    return {
      bestCorner: 'top-right',
      worstCorner: 'bottom-left',
      bestLabel: 'Dual Goal + Creator',
      worstLabel: 'Low Attack Volume',
    };
  }
  if (activePreset === 'transitionEngine') {
    return {
      bestCorner: 'top-right',
      worstCorner: 'bottom-left',
      bestLabel: `Elite ${VERIFIED_FM27_PATCH} Runner`,
      worstLabel: 'Fatigue / Speed Risk',
    };
  }
  if (activePreset === 'valueEfficiency') {
    return {
      bestCorner: 'top-left',
      worstCorner: 'bottom-right',
      bestLabel: 'Bargain Performers',
      worstLabel: 'Overpaid Output',
    };
  }

  const bestCorner: CustomQuadrantCornerLabels['bestCorner'] =
    xMetric.higherIsBetter && yMetric.higherIsBetter
      ? 'top-right'
      : !xMetric.higherIsBetter && yMetric.higherIsBetter
        ? 'top-left'
        : xMetric.higherIsBetter && !yMetric.higherIsBetter
          ? 'bottom-right'
          : 'bottom-left';
  const worstCorner: CustomQuadrantCornerLabels['worstCorner'] =
    bestCorner === 'top-right'
      ? 'bottom-left'
      : bestCorner === 'top-left'
        ? 'bottom-right'
        : bestCorner === 'bottom-right'
          ? 'top-left'
          : 'top-right';

  return {
    bestCorner,
    worstCorner,
    bestLabel: 'Upgrade Zone',
    worstLabel: 'Depth Risk',
  };
}

export function rankScatterExplorerEntries(
  entries: readonly ScatterPlotEntry[],
  xMetric: ScatterMetricDefinition,
  yMetric: ScatterMetricDefinition,
  midX: number,
  midY: number,
  activePreset: ScatterExplorerPresetKey | null = null,
): RankedScatterEntry[] {
  const safeSpanX = Math.max(
    0.01,
    entries.length > 1
      ? Math.max(...entries.map((e) => e.xVal)) - Math.min(...entries.map((e) => e.xVal))
      : Math.abs(midX) || 1,
  );
  const safeSpanY = Math.max(
    0.01,
    entries.length > 1
      ? Math.max(...entries.map((e) => e.yVal)) - Math.min(...entries.map((e) => e.yVal))
      : Math.abs(midY) || 1,
  );
  const xDir = xMetric.higherIsBetter ? 1 : -1;
  const yDir = yMetric.higherIsBetter ? 1 : -1;

  const scored = entries.map((entry) => {
    const quadrant = classifyCustomScatterQuadrant(
      xMetric,
      yMetric,
      entry.xVal,
      entry.yVal,
      midX,
      midY,
      activePreset,
    );

    let score = 0;
    if (activePreset === 'transitionEngine' || activePreset === 'attackOutput') {
      score = entry.xVal + entry.yVal;
    } else if (activePreset === 'valueEfficiency') {
      const safeMidX = Math.max(1, Math.abs(midX));
      score = entry.yVal - (entry.xVal / safeMidX) * 0.25;
    } else if (activePreset === 'ageValue') {
      const safeMidY = Math.max(0.01, Math.abs(midY));
      score = entry.yVal / safeMidY - entry.xVal * 0.005;
    } else {
      // Polarity-aware normalized composite score with slight Y-axis priority so swapping axes
      // produces deterministic ordering changes when X and Y contributions differ.
      const normX = (xDir * (entry.xVal - midX)) / safeSpanX;
      const normY = (yDir * (entry.yVal - midY)) / safeSpanY;
      score = normY * 1.05 + normX;
    }

    return {
      entry,
      xVal: entry.xVal,
      yVal: entry.yVal,
      score,
      quadrantLabel: quadrant.label,
      quadrantTone: quadrant.tone,
    };
  });

  scored.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    const yDiff = yDir * (b.yVal - a.yVal);
    if (Math.abs(yDiff) > 1e-9) return yDiff;
    const xDiff = xDir * (b.xVal - a.xVal);
    if (Math.abs(xDiff) > 1e-9) return xDiff;
    const aAbility = a.entry.kind === 'squad' ? a.entry.player.ability || 0 : 0;
    const bAbility = b.entry.kind === 'squad' ? b.entry.player.ability || 0 : 0;
    if (bAbility !== aAbility) return bAbility - aAbility;
    const aName = a.entry.kind === 'squad' ? a.entry.player.name : a.entry.target.name;
    const bName = b.entry.kind === 'squad' ? b.entry.player.name : b.entry.target.name;
    return aName.localeCompare(bName);
  });

  return scored.map((row, index) => ({
    rank: index + 1,
    ...row,
  }));
}

export interface RankedAgeValueRow {
  rank: number;
  player: PlayerRecord;
  xVal: number;
  yVal: number;
}

export function rankAgeValuePlayers(
  players: PlayerRecord[],
  getX: (p: PlayerRecord) => number,
  getY: (p: PlayerRecord) => number,
): RankedAgeValueRow[] {
  const rows = players.map((player) => ({
    player,
    xVal: getX(player),
    yVal: getY(player),
  }));
  rows.sort((a, b) => {
    if (b.yVal !== a.yVal) return b.yVal - a.yVal;
    return (b.player.ability || 0) - (a.player.ability || 0);
  });
  return rows.map((row, idx) => ({ rank: idx + 1, ...row }));
}

export interface XgMomentumRankedRow {
  match: MatchLogEntry;
  goalsFor: number;
  goalsAgainst: number;
  xgFor: number;
  xgAgainst: number;
  xgDiff: number;
  finishingDelta: number;
  verdict: string;
  verdictTone: 'emerald' | 'sky' | 'amber' | 'rose';
}

export function describeMatchXgVerdict(
  xgDiff: number,
  finishingDelta: number,
): { verdict: string; tone: 'emerald' | 'sky' | 'amber' | 'rose' } {
  if (xgDiff >= 0.75 && finishingDelta >= -0.25) {
    return {
      verdict: `Dominated chances (+${xgDiff.toFixed(2)} xG)`,
      tone: 'emerald',
    };
  }
  if (xgDiff >= 0.5 && finishingDelta < -0.5) {
    return {
      verdict: `Wasteful finishing (${finishingDelta.toFixed(2)} vs xG)`,
      tone: 'amber',
    };
  }
  if (finishingDelta >= 0.65) {
    return {
      verdict: `Clinical finishing (+${finishingDelta.toFixed(2)} vs xG)`,
      tone: 'sky',
    };
  }
  if (xgDiff <= -0.6) {
    return {
      verdict: `Out-created (${xgDiff.toFixed(2)} xG diff)`,
      tone: 'rose',
    };
  }
  return {
    verdict: `Tight xG battle (${xgDiff >= 0 ? '+' : ''}${xgDiff.toFixed(2)})`,
    tone: 'sky',
  };
}

/**
 * Returns newest-first ranked list of matches with xG difference, finishing delta,
 * and plain-English football explanation for mobile scanning.
 */
export function buildXgMomentumRankedRows(
  xgMatchesChronological: MatchLogEntry[],
): XgMomentumRankedRow[] {
  return [...xgMatchesChronological].reverse().map((match) => {
    const [goalsFor, goalsAgainst] = parseScoreGoals(match.score);
    const xgFor = match.xGFor ?? 0;
    const xgAgainst = match.xGAgainst ?? 0;
    const xgDiff = xgFor - xgAgainst;
    const finishingDelta = goalsFor - xgFor;
    const { verdict, tone } = describeMatchXgVerdict(xgDiff, finishingDelta);
    return {
      match,
      goalsFor,
      goalsAgainst,
      xgFor,
      xgAgainst,
      xgDiff,
      finishingDelta,
      verdict,
      verdictTone: tone,
    };
  });
}
