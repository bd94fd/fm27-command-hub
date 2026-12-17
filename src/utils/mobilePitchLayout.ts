/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlayerRecord } from '../types/fm27';
import type { ActiveSuspensionRecord } from '../types/fmSave';
import {
  computeDurabilityProfile,
  isSuspensionActiveForCompetition,
  type PlayerDurabilityProfile,
  type SolvedSlot,
} from './bestXiSolver';
import { isGoalkeeperPlayer } from './goalkeeperHelpers';
import type { SquadColumnId, SquadViewPresetId } from './squadViewHelpers';

export interface MobilePitchCoord {
  slotId: string;
  x: number;
  y: number;
}

export interface MobilePitchLayoutOptions {
  minX?: number;
  maxX?: number;
  minY?: number;
  maxY?: number;
  minDx?: number;
  minDy?: number;
  iterations?: number;
  pitchWidthPx?: number;
  pitchHeightPx?: number;
  nodeWidthPx?: number;
  nodeHeightPx?: number;
  minGapPx?: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function ceil1(value: number): number {
  return Math.ceil(value * 10) / 10;
}

function floor1(value: number): number {
  return Math.floor(value * 10) / 10;
}

function isPositiveFinite(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Deterministic collision-avoidance solver for mobile pitch nodes (< 640px).
 * Keeps every compact node comfortably inside the pitch bounds and ensures no
 * two player badges overlap horizontally or vertically in IP, OOP, or Rest Defence.
 */
export function resolveMobilePitchCoordinates(
  nodes: MobilePitchCoord[],
  options: MobilePitchLayoutOptions = {},
): Map<string, { x: number; y: number }> {
  const hasWidthPx = isPositiveFinite(options.pitchWidthPx);
  const hasHeightPx = isPositiveFinite(options.pitchHeightPx);
  const nodeWidthPx = isPositiveFinite(options.nodeWidthPx) ? options.nodeWidthPx : 66;
  const nodeHeightPx = isPositiveFinite(options.nodeHeightPx) ? options.nodeHeightPx : 52;
  const minGapPx =
    typeof options.minGapPx === 'number' &&
    Number.isFinite(options.minGapPx) &&
    options.minGapPx >= 0
      ? options.minGapPx
      : 4;

  const computedMinX = hasWidthPx
    ? clamp(ceil1(((nodeWidthPx / 2 + minGapPx) / options.pitchWidthPx!) * 100), 4, 45)
    : 12;
  const computedMaxX = hasWidthPx
    ? clamp(floor1(100 - ((nodeWidthPx / 2 + minGapPx) / options.pitchWidthPx!) * 100), 55, 96)
    : 88;
  const computedMinY = hasHeightPx
    ? clamp(ceil1(((nodeHeightPx / 2 + minGapPx) / options.pitchHeightPx!) * 100), 4, 45)
    : 9;
  const computedMaxY = hasHeightPx
    ? clamp(floor1(100 - ((nodeHeightPx / 2 + minGapPx) / options.pitchHeightPx!) * 100), 55, 96)
    : 91;

  // Add a 0.2% rounding safety margin when converting from pixels so round1() never re-introduces overlap
  const computedMinDx = hasWidthPx
    ? ((nodeWidthPx + minGapPx) / options.pitchWidthPx!) * 100 + 0.2
    : 20;
  const computedMinDy = hasHeightPx
    ? ((nodeHeightPx + minGapPx) / options.pitchHeightPx!) * 100 + 0.2
    : 13.5;

  const minX = options.minX ?? computedMinX;
  const maxX = options.maxX ?? computedMaxX;
  const minY = options.minY ?? computedMinY;
  const maxY = options.maxY ?? computedMaxY;
  const minDx = options.minDx ?? computedMinDx;
  const minDy = options.minDy ?? computedMinDy;
  const iterations = options.iterations ?? (hasWidthPx || hasHeightPx ? 48 : 20);

  const working = nodes.map((n, index) => ({
    slotId: n.slotId,
    index,
    x: clamp(n.x, minX, maxX),
    y: clamp(n.y, minY, maxY),
  }));

  for (let iter = 0; iter < iterations; iter += 1) {
    let moved = false;

    for (let i = 0; i < working.length; i += 1) {
      for (let j = i + 1; j < working.length; j += 1) {
        const a = working[i];
        const b = working[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const absDx = Math.abs(dx);
        const absDy = Math.abs(dy);

        if (absDx < minDx && absDy < minDy) {
          moved = true;
          const overlapX = minDx - absDx;
          const overlapY = minDy - absDy;

          const preferHorizontal =
            overlapX / minDx <= overlapY / minDy && iter < Math.floor(iterations * 0.75);

          if (preferHorizontal) {
            const dir = dx === 0 ? (a.index < b.index ? 1 : -1) : Math.sign(dx);
            const targetPush = overlapX + 0.35;
            const halfPush = targetPush / 2;
            const prevAx = a.x;
            const prevBx = b.x;
            const nextAx = clamp(prevAx - dir * halfPush, minX, maxX);
            const nextBx = clamp(prevBx + dir * halfPush, minX, maxX);
            const movedA = Math.abs(nextAx - prevAx);
            const movedB = Math.abs(nextBx - prevBx);
            const remaining = targetPush - (movedA + movedB);
            a.x = nextAx;
            b.x = nextBx;
            if (remaining > 0.05) {
              if (movedA < halfPush) {
                b.x = clamp(b.x + dir * remaining, minX, maxX);
              } else if (movedB < halfPush) {
                a.x = clamp(a.x - dir * remaining, minX, maxX);
              }
            }
            // If horizontal space is still saturated (e.g. >4 nodes on one line), nudge vertically too
            if (Math.abs(b.x - a.x) < minDx - 0.1) {
              const vDir = dy === 0 ? (a.index < b.index ? 1 : -1) : Math.sign(dy);
              const vShift = overlapY / 2 + 0.35;
              a.y = clamp(a.y - vDir * vShift, minY, maxY);
              b.y = clamp(b.y + vDir * vShift, minY, maxY);
            }
          } else {
            const dir = dy === 0 ? (a.index < b.index ? 1 : -1) : Math.sign(dy);
            const targetPush = overlapY + 0.35;
            const halfPush = targetPush / 2;
            const prevAy = a.y;
            const prevBy = b.y;
            const nextAy = clamp(prevAy - dir * halfPush, minY, maxY);
            const nextBy = clamp(prevBy + dir * halfPush, minY, maxY);
            const movedA = Math.abs(nextAy - prevAy);
            const movedB = Math.abs(nextBy - prevBy);
            const remaining = targetPush - (movedA + movedB);
            a.y = nextAy;
            b.y = nextBy;
            if (remaining > 0.05) {
              if (movedA < halfPush) {
                b.y = clamp(b.y + dir * remaining, minY, maxY);
              } else if (movedB < halfPush) {
                a.y = clamp(a.y - dir * remaining, minY, maxY);
              }
            }
          }
        }
      }
    }

    if (!moved) break;
  }

  const resolved = new Map<string, { x: number; y: number }>();
  for (const item of working) {
    resolved.set(item.slotId, {
      x: round1(clamp(item.x, minX, maxX)),
      y: round1(clamp(item.y, minY, maxY)),
    });
  }
  return resolved;
}

const SURNAME_PARTICLES = new Set([
  'van',
  'von',
  'de',
  'del',
  'della',
  'di',
  'da',
  'dos',
  'das',
  'el',
  'al',
  'le',
  'la',
  'st',
  'st.',
  'san',
  'ter',
  'ten',
  'den',
]);

/**
 * Extracts a crisp, readable surname for compact mobile pitch badges.
 */
export function formatMobileSurname(fullName: string): string {
  const cleaned = (fullName || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return 'Empty';
  const parts = cleaned.split(' ');
  if (parts.length === 1) return parts[0];

  const last = parts[parts.length - 1];
  const prev = parts[parts.length - 2];
  if (prev && SURNAME_PARTICLES.has(prev.toLowerCase())) {
    const combined = `${prev} ${last}`;
    if (combined.length <= 12) return combined;
  }
  return last;
}

export interface BenchRailEntry {
  player: PlayerRecord;
  isGoalkeeper: boolean;
  isSurplus: boolean;
  stamina: number | null;
  durabilityLabel: PlayerDurabilityProfile['label'];
  cupBanOnly: boolean;
}

function isPlayerSurplus(p: PlayerRecord): boolean {
  if (p.status === 'Surplus') return true;
  const promised = p.contractDetails?.promisedPlayingTime || '';
  return /surplus/i.test(promised);
}

/**
 * Selects a realistic, mobile-friendly matchday bench rail (up to `maxBench`
 * subs, reserving 1 GK slot first) from squad players not in `activeSlots`.
 * Enforces the Surplus Law and competition-specific suspension rules.
 */
export function buildBenchRailPlayers(
  players: PlayerRecord[],
  activeSlots: SolvedSlot[],
  activeSuspensions: ActiveSuspensionRecord[] = [],
  nextCompetitionName: string | null = null,
  maxBench = 9,
): BenchRailEntry[] {
  const starterIds = new Set(
    activeSlots.map((s) => s.player?.id).filter((id): id is string => Boolean(id)),
  );

  const suspensionByName = new Map<string, ActiveSuspensionRecord[]>();
  for (const ban of activeSuspensions) {
    const key = (ban.playerName || '').trim().toLowerCase();
    if (!key) continue;
    const list = suspensionByName.get(key) || [];
    list.push(ban);
    suspensionByName.set(key, list);
  }

  const eligible: BenchRailEntry[] = [];
  for (const p of players) {
    if (starterIds.has(p.id)) continue;
    if (p.status === 'Injured') continue;

    const combinedBans = [
      ...(p.activeSuspensions || []),
      ...(suspensionByName.get(p.name.trim().toLowerCase()) || []),
    ];
    const bannedNextMatch = combinedBans.some((b) =>
      isSuspensionActiveForCompetition(b, nextCompetitionName),
    );
    if (bannedNextMatch) continue;

    const cupBanOnly = combinedBans.length > 0 && !bannedNextMatch;
    const dur = computeDurabilityProfile(p);
    eligible.push({
      player: p,
      isGoalkeeper: isGoalkeeperPlayer(p),
      isSurplus: isPlayerSurplus(p),
      stamina: dur.stamina,
      durabilityLabel: dur.label,
      cupBanOnly,
    });
  }

  const compareBenchPriority = (a: BenchRailEntry, b: BenchRailEntry): number => {
    // Surplus Law: active cover always ahead of Surplus To Requirements
    if (a.isSurplus !== b.isSurplus) return a.isSurplus ? 1 : -1;
    // First-team squad (slot 0 / undefined) ahead of reserves/youth unless higher ability
    const aUnit = a.player.teamSlot === undefined || a.player.teamSlot === 0 ? 0 : 1;
    const bUnit = b.player.teamSlot === undefined || b.player.teamSlot === 0 ? 0 : 1;
    const scoreA = (a.player.ability || 0) * 18 + (a.stamina ?? 0) * 0.45 - aUnit * 3;
    const scoreB = (b.player.ability || 0) * 18 + (b.stamina ?? 0) * 0.45 - bUnit * 3;
    if (Math.abs(scoreB - scoreA) > 0.01) return scoreB - scoreA;
    return a.player.name.localeCompare(b.player.name);
  };

  const gks = eligible.filter((e) => e.isGoalkeeper).sort(compareBenchPriority);
  const outfield = eligible.filter((e) => !e.isGoalkeeper).sort(compareBenchPriority);

  const selected: BenchRailEntry[] = [];
  if (gks.length > 0 && maxBench > 0) {
    selected.push(gks[0]);
  }
  const remainingSlots = Math.max(0, maxBench - selected.length);
  selected.push(...outfield.slice(0, remainingSlots));

  // If fewer outfield players than bench spots, backfill with extra GKs if present
  if (selected.length < maxBench && gks.length > 1) {
    selected.push(...gks.slice(1, 1 + (maxBench - selected.length)));
  }

  return selected;
}

const COMPLEMENTARY_CARD_KPIS: Record<SquadViewPresetId, SquadColumnId[]> = {
  overview: ['durability', 'dna', 'rating', 'wage', 'value', 'expiry'],
  durability: ['durability', 'staminaFit', 'condSharp', 'availability', 'apps'],
  stats: ['apps', 'rating', 'goalsXg', 'assistsXa'],
  physical: ['engine', 'physCore', 'speedJump', 'durability'],
  attributes: ['mentalKey', 'techKey', 'physCore', 'durability'],
  contracts: ['wage', 'expiry', 'renewalRisk', 'value'],
};

/**
 * Guarantees every mobile Squad card displays a complete 4-KPI block
 * (2×2 on phones, 4-across on sm+) without duplicate metric tiles.
 */
export function resolveCompleteCardColumns(
  cardMetricColumns: SquadColumnId[],
  presetId: SquadViewPresetId = 'overview',
): SquadColumnId[] {
  const unique: SquadColumnId[] = [];
  for (const col of cardMetricColumns) {
    if (!unique.includes(col)) unique.push(col);
  }
  const fallbacks = COMPLEMENTARY_CARD_KPIS[presetId] || COMPLEMENTARY_CARD_KPIS.overview;
  for (const col of fallbacks) {
    if (unique.length >= 4) break;
    if (!unique.includes(col)) unique.push(col);
  }
  return unique.slice(0, 4);
}
