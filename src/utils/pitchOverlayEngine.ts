/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure deterministic helpers for R372:
 * - 3-stage game-phase vertical shifts (Build-Up, Midfield, Final Third)
 * - Combined IP-to-OOP transition vectors and distance labels
 * - Inverted opponent formation & block height markers (5 presets × 3 blocks)
 * - Opposing horizontal lane marker counts
 *
 * Strictly zero raw CA/PA and FM27 dual-phase IP/OOP role compliant.
 */

import type { SolvedSlot } from './bestXiSolver';
import { abbreviatePitchRole } from './pitchLensHelpers';
import type { HorizontalLaneRisk, PitchPhaseMode, RestDefenseSlotNode } from './restDefenseEngine';
import type { PresetTeamInstructions } from '../services/fmStorage';

export type GamePhaseStage = 'build-up' | 'midfield' | 'final-third';

export interface BallPosition {
  x: number;
  y: number;
}

export type PressingLineOfEngagement = 'high-press' | 'mid-block' | 'low-block';
export type PressingIntensityLevel = 'much-less' | 'less' | 'standard' | 'more' | 'much-more';

export interface BallSimulationOptions {
  ball: BallPosition;
  mode: PitchPhaseMode;
  lineOfEngagement?: PressingLineOfEngagement;
  pressingIntensity?: PressingIntensityLevel;
}

export interface PassingLane {
  fromSlotId: string;
  toSlotId: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  blocked: boolean;
  blockerId: string | null;
}

export interface PitchZoneOverload {
  zoneIndex: number;
  row: number;
  col: number;
  xStart: number;
  xEnd: number;
  yStart: number;
  yEnd: number;
  teamCount: number;
  oppCount: number;
  diff: number;
  label: string;
}

export interface FreeOpponentAlert {
  opponentId: string;
  label: string;
  x: number;
  y: number;
  nearestMarkerDistanceMeters: number;
}

export interface PresserStepOut {
  slotId: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  engageLineY: number;
  active: boolean;
}

export interface BallSimulationScene {
  adjustedCoords: PhaseAdjustedSlotCoords[];
  ballCarrierSlotId: string | null;
  presserStepOut: PresserStepOut | null;
  engageLineY: number;
  opponentMarkers: OpponentMarker[];
  passingLanes: PassingLane[];
  zoneOverloads: PitchZoneOverload[];
  freeOpponents: FreeOpponentAlert[];
  activeZoneLabel: string;
}

export const DEFAULT_BALL_POSITION: BallPosition = { x: 50, y: 42 };

export const ENGAGE_LINE_Y: Readonly<Record<PressingLineOfEngagement, number>> = {
  'high-press': 32,
  'mid-block': 52,
  'low-block': 68,
};

const PRESSING_STEP_SCALE: Readonly<Record<PressingIntensityLevel, number>> = {
  'much-less': 0.22,
  less: 0.34,
  standard: 0.48,
  more: 0.62,
  'much-more': 0.76,
};

const GAME_PHASE_BALL_PRESET_Y: Readonly<Record<GamePhaseStage, number>> = {
  'build-up': 78,
  midfield: 50,
  'final-third': 22,
};

const ZONE_COL_LABELS = [
  'Left Flank',
  'Left Half-Space',
  'Centre',
  'Right Half-Space',
  'Right Flank',
] as const;
const ZONE_ROW_LABELS = ['Final Third', 'Midfield', 'Build-Up'] as const;

export const GAME_PHASE_STAGES: readonly { id: GamePhaseStage; label: string }[] = [
  { id: 'build-up', label: 'Build-Up' },
  { id: 'midfield', label: 'Midfield' },
  { id: 'final-third', label: 'Final Third' },
];

export type OpponentFormationKey = '4-3-3 DM Wide' | '4-2-3-1' | '4-4-2' | '3-4-2-1' | '5-3-2';

export const OPPONENT_FORMATION_PRESETS: readonly OpponentFormationKey[] = [
  '4-3-3 DM Wide',
  '4-2-3-1',
  '4-4-2',
  '3-4-2-1',
  '5-3-2',
];

export type OpponentBlockHeight = 'high-press' | 'mid-block' | 'low-block';

export const OPPONENT_BLOCK_HEIGHTS: readonly { id: OpponentBlockHeight; label: string }[] = [
  { id: 'high-press', label: 'High Press' },
  { id: 'mid-block', label: 'Mid Block' },
  { id: 'low-block', label: 'Low Block' },
];

export interface PhaseAdjustedSlotCoords {
  slotId: string;
  ipX: number;
  ipY: number;
  oopX: number;
  oopY: number;
  restX: number;
  restY: number;
  shiftY: number;
}

export type TransitionShiftSeverity = 'Minimal' | 'Moderate' | 'High';

export interface CombinedTransitionVector {
  slotId: string;
  label: string;
  oopRole: string;
  oopRoleCode: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  distanceUnits: number;
  distanceMeters: number;
  severity: TransitionShiftSeverity;
  shiftLabel: string;
  hasShift: boolean;
}

export interface OpponentMarker {
  id: string;
  label: string;
  line: 'GK' | 'DEF' | 'MID' | 'ATT';
  x: number;
  y: number;
}

export interface OpposingLaneMatchup {
  lane: HorizontalLaneRisk['lane'];
  opponentCount: number;
  formationLabel: OpponentFormationKey;
  blockLabel: string;
  summaryLabel: string;
}

const HIGH_ATTACKING_WIDE_DEF_IP = new Set([
  'wing-back',
  'advanced wing-back',
  'playmaking wing-back',
]);

function clampPitchCoord(val: number, min = 8, max = 92): number {
  return Math.max(min, Math.min(max, Math.round(val * 10) / 10));
}

function roundToTenth(val: number): number {
  return Math.round(val * 10) / 10;
}

/**
 * Computes a deterministic vertical pitch percentage shift for a slot based on
 * the active game-phase stage and FM27 IP/OOP role semantics.
 *
 * Pitch vertical convention: 0 = opposition goal, 100 = own goal.
 * - Build-Up: positive shift (deeper toward own goal)
 * - Midfield: 0 (baseline balanced shape)
 * - Final Third: negative shift (higher toward opposition goal)
 */
export function computeGamePhaseVerticalShift(
  slot: Pick<SolvedSlot, 'positionGroup' | 'ipRole' | 'oopRole'>,
  stage: GamePhaseStage,
): number {
  if (stage === 'midfield') return 0;

  const grp = (slot.positionGroup || '').toLowerCase();
  const ip = (slot.ipRole || '').toLowerCase();
  const oop = (slot.oopRole || '').toLowerCase();

  if (grp.includes('goalkeeper')) {
    const isSweepingOrBallPlaying = oop.includes('sweeper') || ip.includes('ball-playing');
    if (stage === 'build-up') {
      return isSweepingOrBallPlaying ? 1 : 2;
    }
    return isSweepingOrBallPlaying ? -6 : -3;
  }

  if (grp.includes('centre-back')) {
    if (stage === 'build-up') {
      return ip.includes('ball-playing') || ip.includes('wide') ? 7 : 6;
    }
    return ip.includes('ball-playing') || ip.includes('wide') ? -12 : -10;
  }

  if (grp.includes('full-back') || grp.includes('wing-back')) {
    const isHighWide = HIGH_ATTACKING_WIDE_DEF_IP.has(ip);
    const isInsideFb = ip.includes('inside full-back');
    if (stage === 'build-up') {
      return isHighWide ? 5 : isInsideFb ? 8 : 7;
    }
    return isHighWide ? -14 : isInsideFb ? -8 : -11;
  }

  if (grp.includes('defensive midfielder')) {
    const isDropping = ip.includes('half-back') || oop.includes('dropping');
    if (stage === 'build-up') {
      return isDropping ? 10 : 8;
    }
    return isDropping ? -8 : -10;
  }

  if (grp.includes('central midfielder')) {
    const isForwardRunner =
      ip.includes('box-to-box') || ip.includes('channel') || ip.includes('attacking');
    if (stage === 'build-up') {
      return isForwardRunner ? 8 : 9;
    }
    return isForwardRunner ? -13 : -10;
  }

  if (grp.includes('attacking midfielder')) {
    if (stage === 'build-up') {
      return oop.includes('tracking') ? 9 : 7;
    }
    return -8;
  }

  if (grp.includes('wide midfielder') || grp.includes('winger')) {
    if (stage === 'build-up') {
      return oop.includes('tracking') ? 9 : 7;
    }
    return ip.includes('inside forward') || ip.includes('winger') ? -9 : -7;
  }

  // Striker
  if (stage === 'build-up') {
    return ip.includes('deep-lying') ? 10 : 7;
  }
  return -5;
}

/**
 * Applies the selected game-phase vertical shift to every slot's IP, OOP, and
 * Rest-Defense coordinates while keeping all nodes safely inside pitch bounds.
 */
export function applyGamePhaseToNodes(
  nodes: readonly RestDefenseSlotNode[],
  stage: GamePhaseStage,
): PhaseAdjustedSlotCoords[] {
  return nodes.map((node) => {
    const shiftY = computeGamePhaseVerticalShift(node, stage);
    return {
      slotId: node.slotId,
      ipX: node.ipX,
      ipY: clampPitchCoord(node.ipY + shiftY, 8, 92),
      oopX: node.oopX,
      oopY: clampPitchCoord(node.oopY + shiftY, 8, 92),
      restX: node.restX,
      restY: clampPitchCoord(node.restY + shiftY, 8, 92),
      shiftY,
    };
  });
}

/**
 * Builds IP-to-OOP transition vectors for Combined mode, computing Euclidean
 * shift distance, approximate recovery meters, severity tier, and OOP role code.
 */
export function buildCombinedTransitionVectors(
  adjustedNodes: readonly PhaseAdjustedSlotCoords[],
  rawNodes: readonly RestDefenseSlotNode[],
): CombinedTransitionVector[] {
  const rawMap = new Map(rawNodes.map((n) => [n.slotId, n]));
  return adjustedNodes.map((adj) => {
    const raw = rawMap.get(adj.slotId);
    const dx = adj.oopX - adj.ipX;
    const dy = adj.oopY - adj.ipY;
    const distanceUnits = roundToTenth(Math.hypot(dx, dy));
    // Standard pitch length is ~105m; 1% pitch unit ≈ 1.05m
    const distanceMeters = Math.round(distanceUnits * 1.05);
    const hasShift = distanceUnits >= 2;
    const severity: TransitionShiftSeverity =
      distanceUnits >= 15 ? 'High' : distanceUnits >= 6 ? 'Moderate' : 'Minimal';
    const shiftLabel = hasShift ? `${severity} (${distanceMeters}m recovery)` : 'Minimal (0m hold)';
    const oopRole = raw?.oopRole ?? '';

    return {
      slotId: adj.slotId,
      label: raw?.label ?? adj.slotId,
      oopRole,
      oopRoleCode: abbreviatePitchRole(oopRole, 'oop'),
      fromX: adj.ipX,
      fromY: adj.ipY,
      toX: adj.oopX,
      toY: adj.oopY,
      distanceUnits,
      distanceMeters,
      severity,
      shiftLabel,
      hasShift,
    };
  });
}

interface OpponentBaseTemplate {
  id: string;
  label: string;
  line: 'GK' | 'DEF' | 'MID' | 'ATT';
  x: number;
  y: number;
}

/**
 * Baseline Mid-Block coordinates on an inverted pitch grid
 * (opponent defends top goal at y=0 and attacks downward toward y=100).
 */
const OPPONENT_MID_BLOCK_TEMPLATES: Record<OpponentFormationKey, readonly OpponentBaseTemplate[]> =
  {
    '4-3-3 DM Wide': [
      { id: 'opp-gk', label: 'GK', line: 'GK', x: 50, y: 7 },
      { id: 'opp-lb', label: 'LB', line: 'DEF', x: 18, y: 20 },
      { id: 'opp-lcb', label: 'CB', line: 'DEF', x: 38, y: 19 },
      { id: 'opp-rcb', label: 'CB', line: 'DEF', x: 62, y: 19 },
      { id: 'opp-rb', label: 'RB', line: 'DEF', x: 82, y: 20 },
      { id: 'opp-dm', label: 'DM', line: 'MID', x: 50, y: 31 },
      { id: 'opp-lcm', label: 'CM', line: 'MID', x: 34, y: 40 },
      { id: 'opp-rcm', label: 'CM', line: 'MID', x: 66, y: 40 },
      { id: 'opp-lw', label: 'LW', line: 'ATT', x: 18, y: 52 },
      { id: 'opp-st', label: 'ST', line: 'ATT', x: 50, y: 55 },
      { id: 'opp-rw', label: 'RW', line: 'ATT', x: 82, y: 52 },
    ],
    '4-2-3-1': [
      { id: 'opp-gk', label: 'GK', line: 'GK', x: 50, y: 7 },
      { id: 'opp-lb', label: 'LB', line: 'DEF', x: 18, y: 20 },
      { id: 'opp-lcb', label: 'CB', line: 'DEF', x: 38, y: 19 },
      { id: 'opp-rcb', label: 'CB', line: 'DEF', x: 62, y: 19 },
      { id: 'opp-rb', label: 'RB', line: 'DEF', x: 82, y: 20 },
      { id: 'opp-ldm', label: 'DM', line: 'MID', x: 39, y: 33 },
      { id: 'opp-rdm', label: 'DM', line: 'MID', x: 61, y: 33 },
      { id: 'opp-lam', label: 'LW', line: 'MID', x: 18, y: 45 },
      { id: 'opp-cam', label: 'AM', line: 'MID', x: 50, y: 45 },
      { id: 'opp-ram', label: 'RW', line: 'MID', x: 82, y: 45 },
      { id: 'opp-st', label: 'ST', line: 'ATT', x: 50, y: 56 },
    ],
    '4-4-2': [
      { id: 'opp-gk', label: 'GK', line: 'GK', x: 50, y: 7 },
      { id: 'opp-lb', label: 'LB', line: 'DEF', x: 18, y: 19 },
      { id: 'opp-lcb', label: 'CB', line: 'DEF', x: 38, y: 18 },
      { id: 'opp-rcb', label: 'CB', line: 'DEF', x: 62, y: 18 },
      { id: 'opp-rb', label: 'RB', line: 'DEF', x: 82, y: 19 },
      { id: 'opp-lm', label: 'LM', line: 'MID', x: 16, y: 36 },
      { id: 'opp-lcm', label: 'CM', line: 'MID', x: 39, y: 37 },
      { id: 'opp-rcm', label: 'CM', line: 'MID', x: 61, y: 37 },
      { id: 'opp-rm', label: 'RM', line: 'MID', x: 84, y: 36 },
      { id: 'opp-lst', label: 'ST', line: 'ATT', x: 40, y: 53 },
      { id: 'opp-rst', label: 'ST', line: 'ATT', x: 60, y: 53 },
    ],
    '3-4-2-1': [
      { id: 'opp-gk', label: 'GK', line: 'GK', x: 50, y: 7 },
      { id: 'opp-lcb', label: 'CB', line: 'DEF', x: 28, y: 20 },
      { id: 'opp-ccb', label: 'CB', line: 'DEF', x: 50, y: 18 },
      { id: 'opp-rcb', label: 'CB', line: 'DEF', x: 72, y: 20 },
      { id: 'opp-lwb', label: 'WB', line: 'MID', x: 14, y: 35 },
      { id: 'opp-lcm', label: 'CM', line: 'MID', x: 39, y: 36 },
      { id: 'opp-rcm', label: 'CM', line: 'MID', x: 61, y: 36 },
      { id: 'opp-rwb', label: 'WB', line: 'MID', x: 86, y: 35 },
      { id: 'opp-lam', label: 'AM', line: 'ATT', x: 35, y: 47 },
      { id: 'opp-ram', label: 'AM', line: 'ATT', x: 65, y: 47 },
      { id: 'opp-st', label: 'ST', line: 'ATT', x: 50, y: 56 },
    ],
    '5-3-2': [
      { id: 'opp-gk', label: 'GK', line: 'GK', x: 50, y: 7 },
      { id: 'opp-lwb', label: 'WB', line: 'DEF', x: 14, y: 23 },
      { id: 'opp-lcb', label: 'CB', line: 'DEF', x: 32, y: 19 },
      { id: 'opp-ccb', label: 'CB', line: 'DEF', x: 50, y: 18 },
      { id: 'opp-rcb', label: 'CB', line: 'DEF', x: 68, y: 19 },
      { id: 'opp-rwb', label: 'WB', line: 'DEF', x: 86, y: 23 },
      { id: 'opp-lcm', label: 'CM', line: 'MID', x: 32, y: 38 },
      { id: 'opp-ccm', label: 'CM', line: 'MID', x: 50, y: 36 },
      { id: 'opp-rcm', label: 'CM', line: 'MID', x: 68, y: 38 },
      { id: 'opp-lst', label: 'ST', line: 'ATT', x: 39, y: 53 },
      { id: 'opp-rst', label: 'ST', line: 'ATT', x: 61, y: 53 },
    ],
  };

const BLOCK_LINE_OFFSETS: Record<OpponentBlockHeight, Record<OpponentMarker['line'], number>> = {
  'high-press': { GK: 4, DEF: 13, MID: 14, ATT: 14 },
  'mid-block': { GK: 0, DEF: 0, MID: 0, ATT: 0 },
  'low-block': { GK: -1, DEF: -7, MID: -11, ATT: -13 },
};

/**
 * Generates 11 inverted opponent markers for the selected formation preset
 * and defensive block height.
 */
export function buildOpponentMarkers(
  formation: OpponentFormationKey,
  blockHeight: OpponentBlockHeight,
): OpponentMarker[] {
  const template = OPPONENT_MID_BLOCK_TEMPLATES[formation];
  const offsets = BLOCK_LINE_OFFSETS[blockHeight];
  return template.map((item) => ({
    id: item.id,
    label: item.label,
    line: item.line,
    x: item.x,
    y: clampPitchCoord(item.y + offsets[item.line], 6, 86),
  }));
}

export function getOpponentBlockLabel(blockHeight: OpponentBlockHeight): string {
  return OPPONENT_BLOCK_HEIGHTS.find((b) => b.id === blockHeight)?.label ?? 'Mid Block';
}

/**
 * Maps a pitch X coordinate (0–100) to one of the 5 canonical horizontal lanes
 * matching `restDefenseEngine.ts`.
 */
export function resolveHorizontalLaneForX(x: number): HorizontalLaneRisk['lane'] {
  if (x < 24) return 'Left Flank';
  if (x < 41) return 'Left Half-Space';
  if (x < 59) return 'Central Zone 5';
  if (x < 76) return 'Right Half-Space';
  return 'Right Flank';
}

/**
 * Counts how many opposing outfield markers occupy the same horizontal lane as
 * a given player X coordinate.
 */
export function countOpponentsInLane(
  markers: readonly OpponentMarker[],
  x: number,
  formation: OpponentFormationKey,
  blockHeight: OpponentBlockHeight,
): OpposingLaneMatchup {
  const lane = resolveHorizontalLaneForX(x);
  const opponentCount = markers.filter(
    (marker) => marker.line !== 'GK' && resolveHorizontalLaneForX(marker.x) === lane,
  ).length;
  const blockLabel = getOpponentBlockLabel(blockHeight);
  const unit = opponentCount === 1 ? 'opponent' : 'opponents';
  return {
    lane,
    opponentCount,
    formationLabel: formation,
    blockLabel,
    summaryLabel: `${opponentCount} ${unit} (${formation} ${blockLabel})`,
  };
}

/**
 * Returns the canonical ball Y coordinate (0 = opp goal, 100 = own goal) for a quick stage preset.
 */
export function getBallPresetYForStage(stage: GamePhaseStage): number {
  return GAME_PHASE_BALL_PRESET_Y[stage];
}

/**
 * Maps a continuous ball Y coordinate (0–100) to the nearest 3-stage vertical third.
 */
export function resolveStageFromBallY(ballY: number): GamePhaseStage {
  if (ballY < 33.33) return 'final-third';
  if (ballY > 66.67) return 'build-up';
  return 'midfield';
}

/**
 * Resolves the active Line of Engagement from preset team instructions or decoded FM27 tactic.
 */
export function resolveLineOfEngagementFromInstructions(
  instructions?: PresetTeamInstructions | null,
  savedTactic?: { lineOfEngagement?: string | null } | null,
): PressingLineOfEngagement {
  const oopList = instructions?.outOfPossession ?? [];
  const joined = `${oopList.join(' ')} ${savedTactic?.lineOfEngagement ?? ''}`.toLowerCase();
  if (joined.includes('high press')) return 'high-press';
  if (joined.includes('low block')) return 'low-block';
  return 'mid-block';
}

/**
 * Resolves the active Pressing Intensity from preset team instructions or decoded FM27 tactic.
 */
export function resolvePressingIntensityFromInstructions(
  instructions?: PresetTeamInstructions | null,
  savedTactic?: { pressingIntensity?: string | null } | null,
): PressingIntensityLevel {
  const oopList = instructions?.outOfPossession ?? [];
  const joined = `${oopList.join(' ')} ${savedTactic?.pressingIntensity ?? ''}`.toLowerCase();
  if (joined.includes('much more often')) return 'much-more';
  if (joined.includes('more often')) return 'more';
  if (joined.includes('much less often')) return 'much-less';
  if (joined.includes('less often')) return 'less';
  return 'standard';
}

/**
 * Continuously interpolates vertical phase shift from ball Y (0 = opp goal, 100 = own goal)
 * between Final Third (y=20), Midfield (y=50), and Build-Up (y=80) using the canonical
 * role-aware vertical shift endpoints.
 */
export function computeContinuousPhaseShift(
  slot: Pick<SolvedSlot, 'positionGroup' | 'ipRole' | 'oopRole'>,
  ballY: number,
): number {
  const clampedY = Math.max(0, Math.min(100, ballY));
  if (clampedY === 50) return 0;
  if (clampedY < 50) {
    const t = Math.min(1, (50 - clampedY) / 30);
    return roundToTenth(computeGamePhaseVerticalShift(slot, 'final-third') * t);
  }
  const t = Math.min(1, (clampedY - 50) / 30);
  return roundToTenth(computeGamePhaseVerticalShift(slot, 'build-up') * t);
}

/**
 * Computes horizontal ball-side shifted X coordinate for a slot.
 * - In possession: shifts toward the ball while far-side wingers/wide midfielders hold width.
 * - Out of possession: compacts horizontally around center by 0.88 and shifts toward the ball.
 */
export function computeHorizontalBallShift(
  baseX: number,
  node: Pick<RestDefenseSlotNode, 'positionGroup' | 'flank'>,
  ballX: number,
  isOutOfPossession: boolean,
): number {
  const clampedBallX = Math.max(0, Math.min(100, ballX));
  const dx = clampedBallX - 50;
  const grp = (node.positionGroup || '').toLowerCase();

  if (grp.includes('goalkeeper')) {
    return clampPitchCoord(baseX + dx * 0.12, 34, 66);
  }

  if (isOutOfPossession) {
    const compacted = 50 + (baseX - 50) * 0.88;
    return clampPitchCoord(compacted + dx * 0.34, 8, 92);
  }

  const isWideAttacker = grp.includes('winger') || grp.includes('wide midfielder');
  const isFarSideWinger =
    isWideAttacker && ((dx > 4 && node.flank === 'L') || (dx < -4 && node.flank === 'R'));
  const shiftFactor = isFarSideWinger ? 0.08 : 0.28;
  return clampPitchCoord(baseX + dx * shiftFactor, 8, 92);
}

function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  const projX = ax + t * abx;
  const projY = ay + t * aby;
  return Math.hypot(px - projX, py - projY);
}

function resolveZoneIndices(x: number, y: number): { col: number; row: number; zoneIndex: number } {
  const col = Math.max(0, Math.min(4, Math.floor(Math.max(0, Math.min(99.99, x)) / 20)));
  const row = Math.max(0, Math.min(2, Math.floor(Math.max(0, Math.min(99.99, y)) / (100 / 3))));
  return { col, row, zoneIndex: row * 5 + col };
}

/**
 * Simulates a complete continuous ball-zone tactical scene:
 * - Continuous vertical phase interpolation + horizontal ball-side shifting
 * - Ball-responsive opponent markers (when Opposition overlay is active)
 * - Nearest IP outfield ball carrier assignment
 * - OOP Line of Engagement presser step-out scaled by Pressing Intensity
 * - Open vs opponent-blocked passing lanes from the ball carrier
 * - 5×3 (15-zone) team-vs-opponent overload counts
 * - Free-opponent (>10m from nearest marker) alerts
 */
export function simulateBallPhaseScene(
  nodes: readonly RestDefenseSlotNode[],
  baseOpponents: readonly OpponentMarker[],
  options: BallSimulationOptions,
): BallSimulationScene {
  const ballX = clampPitchCoord(options.ball.x, 4, 96);
  const ballY = clampPitchCoord(options.ball.y, 4, 96);
  const lineOfEngagement = options.lineOfEngagement ?? 'mid-block';
  const pressingIntensity = options.pressingIntensity ?? 'standard';
  const engageLineY = ENGAGE_LINE_Y[lineOfEngagement];
  const isOop = options.mode === 'oop';

  const nodeById = new Map(nodes.map((n) => [n.slotId, n]));

  // 1. Shift team nodes continuously in Y and X
  const adjustedCoords: PhaseAdjustedSlotCoords[] = nodes.map((node) => {
    const shiftY = computeContinuousPhaseShift(node, ballY);
    const ipX = computeHorizontalBallShift(node.ipX, node, ballX, false);
    const oopX = computeHorizontalBallShift(node.oopX, node, ballX, true);
    const restX = computeHorizontalBallShift(node.restX, node, ballX, false);
    return {
      slotId: node.slotId,
      ipX,
      ipY: clampPitchCoord(node.ipY + shiftY, 8, 92),
      oopX,
      oopY: clampPitchCoord(node.oopY + shiftY, 8, 92),
      restX,
      restY: clampPitchCoord(node.restY + shiftY, 8, 92),
      shiftY,
    };
  });

  // 2. Shift opponent markers responsively to ball side & vertical compression
  const ballDx = ballX - 50;
  const ballDy = ballY - 50;
  const opponentMarkers: OpponentMarker[] = baseOpponents.map((marker) => {
    if (marker.line === 'GK') {
      return {
        ...marker,
        x: clampPitchCoord(marker.x + ballDx * 0.1, 36, 64),
        y: clampPitchCoord(marker.y + ballDy * 0.05, 5, 16),
      };
    }
    const compactX = 50 + (marker.x - 50) * (isOop ? 0.96 : 0.88);
    const shiftedX = clampPitchCoord(compactX + ballDx * 0.3, 8, 92);
    const shiftedY = clampPitchCoord(marker.y + ballDy * 0.24, 10, 86);
    return {
      ...marker,
      x: shiftedX,
      y: shiftedY,
    };
  });

  const getActiveXY = (adj: PhaseAdjustedSlotCoords): { x: number; y: number } => {
    if (options.mode === 'oop') return { x: adj.oopX, y: adj.oopY };
    if (options.mode === 'rest-defense') return { x: adj.restX, y: adj.restY };
    return { x: adj.ipX, y: adj.ipY };
  };

  // 3. Nearest outfield player: IP ball carrier OR OOP presser step-out
  let ballCarrierSlotId: string | null = null;
  let presserStepOut: PresserStepOut | null = null;

  const outfieldCoords = adjustedCoords.filter((adj) => {
    const n = nodeById.get(adj.slotId);
    return n ? !n.positionGroup.toLowerCase().includes('goalkeeper') : true;
  });

  if (outfieldCoords.length > 0) {
    let nearest = outfieldCoords[0];
    let bestDist = Infinity;
    for (const adj of outfieldCoords) {
      const pos = getActiveXY(adj);
      const dist = Math.hypot(pos.x - ballX, pos.y - ballY);
      if (dist < bestDist) {
        bestDist = dist;
        nearest = adj;
      }
    }

    if (!isOop) {
      ballCarrierSlotId = nearest.slotId;
      // Nudge carrier toward the ball while preserving clear separation from the 44px ball token
      const curPos = getActiveXY(nearest);
      const minTokenClearance = 13;
      const maxMove = Math.max(0, bestDist - minTokenClearance);
      const stepFactor = bestDist > 0 ? Math.min(0.45, maxMove / bestDist) : 0;
      const nextX = clampPitchCoord(curPos.x + (ballX - curPos.x) * stepFactor, 8, 92);
      const nextY = clampPitchCoord(curPos.y + (ballY - curPos.y) * stepFactor, 8, 92);
      if (options.mode === 'rest-defense') {
        nearest.restX = nextX;
        nearest.restY = nextY;
      } else {
        nearest.ipX = nextX;
        nearest.ipY = nextY;
      }
    } else {
      const pressActive = ballY >= engageLineY;
      const fromX = nearest.oopX;
      const fromY = nearest.oopY;
      const scale = PRESSING_STEP_SCALE[pressingIntensity];
      const toX = pressActive ? clampPitchCoord(fromX + (ballX - fromX) * scale, 8, 92) : fromX;
      const toY = pressActive ? clampPitchCoord(fromY + (ballY - fromY) * scale, 8, 92) : fromY;
      if (pressActive) {
        nearest.oopX = toX;
        nearest.oopY = toY;
      }
      presserStepOut = {
        slotId: nearest.slotId,
        fromX,
        fromY,
        toX,
        toY,
        engageLineY,
        active: pressActive,
      };
    }
  }

  // 4. Open vs opponent-blocked passing lanes from ball carrier (IP / Combined / Rest-Defense)
  const passingLanes: PassingLane[] = [];
  if (!isOop && ballCarrierSlotId) {
    const carrier = adjustedCoords.find((c) => c.slotId === ballCarrierSlotId);
    if (carrier) {
      const from = getActiveXY(carrier);
      const oppOutfield = opponentMarkers.filter((m) => m.line !== 'GK');
      const teammates = adjustedCoords
        .filter((c) => c.slotId !== ballCarrierSlotId)
        .map((c) => ({ slotId: c.slotId, pos: getActiveXY(c) }))
        .filter((t) => {
          const dist = Math.hypot(t.pos.x - from.x, t.pos.y - from.y);
          return dist >= 6 && dist <= 52;
        })
        .sort(
          (a, b) =>
            Math.hypot(a.pos.x - from.x, a.pos.y - from.y) -
            Math.hypot(b.pos.x - from.x, b.pos.y - from.y),
        )
        .slice(0, 6);

      for (const mate of teammates) {
        let blockerId: string | null = null;
        for (const opp of oppOutfield) {
          // Ensure opponent lies roughly between carrier and receiver
          const distToSeg = pointToSegmentDistance(
            opp.x,
            opp.y,
            from.x,
            from.y,
            mate.pos.x,
            mate.pos.y,
          );
          if (distToSeg <= 5.5) {
            blockerId = opp.id;
            break;
          }
        }
        passingLanes.push({
          fromSlotId: ballCarrierSlotId,
          toSlotId: mate.slotId,
          fromX: from.x,
          fromY: from.y,
          toX: mate.pos.x,
          toY: mate.pos.y,
          blocked: blockerId !== null,
          blockerId,
        });
      }
    }
  }

  // 5. 5×3 (15-zone) overload grid
  const zoneOverloads: PitchZoneOverload[] = [];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 5; col++) {
      const zoneIndex = row * 5 + col;
      zoneOverloads.push({
        zoneIndex,
        row,
        col,
        xStart: col * 20,
        xEnd: (col + 1) * 20,
        yStart: roundToTenth((row * 100) / 3),
        yEnd: roundToTenth(((row + 1) * 100) / 3),
        teamCount: 0,
        oppCount: 0,
        diff: 0,
        label: `${ZONE_ROW_LABELS[row]} ${ZONE_COL_LABELS[col]}`,
      });
    }
  }

  for (const adj of outfieldCoords) {
    const pos = getActiveXY(adj);
    const { zoneIndex } = resolveZoneIndices(pos.x, pos.y);
    zoneOverloads[zoneIndex].teamCount += 1;
  }
  for (const opp of opponentMarkers) {
    if (opp.line === 'GK') continue;
    const { zoneIndex } = resolveZoneIndices(opp.x, opp.y);
    zoneOverloads[zoneIndex].oppCount += 1;
  }
  for (const zone of zoneOverloads) {
    zone.diff = zone.teamCount - zone.oppCount;
  }

  // 6. Free opponents (>10m from nearest outfield marker)
  const freeOpponents: FreeOpponentAlert[] = [];
  if (opponentMarkers.length > 0 && outfieldCoords.length > 0) {
    for (const opp of opponentMarkers) {
      if (opp.line === 'GK') continue;
      let minDistUnits = Infinity;
      for (const adj of outfieldCoords) {
        const pos = getActiveXY(adj);
        const d = Math.hypot(opp.x - pos.x, opp.y - pos.y);
        if (d < minDistUnits) minDistUnits = d;
      }
      const distMeters = roundToTenth(minDistUnits * 1.05);
      if (distMeters > 10) {
        freeOpponents.push({
          opponentId: opp.id,
          label: opp.label,
          x: opp.x,
          y: opp.y,
          nearestMarkerDistanceMeters: distMeters,
        });
      }
    }
  }

  const activeBallZone = resolveZoneIndices(ballX, ballY);
  const activeZone = zoneOverloads[activeBallZone.zoneIndex];
  const activeZoneLabel = activeZone ? activeZone.label : 'Midfield Centre';

  return {
    adjustedCoords,
    ballCarrierSlotId,
    presserStepOut,
    engageLineY,
    opponentMarkers,
    passingLanes,
    zoneOverloads,
    freeOpponents,
    activeZoneLabel,
  };
}
