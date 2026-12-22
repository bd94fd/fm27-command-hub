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
import type { HorizontalLaneRisk, RestDefenseSlotNode } from './restDefenseEngine';

export type GamePhaseStage = 'build-up' | 'midfield' | 'final-third';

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
