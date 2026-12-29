/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure helpers for the R137 Head-to-Head Compare redesign:
 * - Position-aware grouping & search for the Compare Player Picker
 * - Compact scannable Edge Chips for the Verdict banner
 * - Meaningful >= 2 attribute delta highlighting
 *
 * Zero fake data and zero raw CA/PA.
 */

import type { PlayerRecord } from '../types/fm27';
import type { HeadToHeadEdgeCallout, HeadToHeadSide } from './headToHeadComparison';
import { formatPlayerSurname } from './playerSurname';

export interface GroupedComparePickerPlayers {
  samePosition: PlayerRecord[];
  others: PlayerRecord[];
}

export interface CompactEdgeChip {
  key: string;
  category: string;
  shortLabel: string;
  winner: HeadToHeadSide;
  winnerName: string;
  detail: string;
}

const POSITION_GROUP_TOKENS: readonly { group: string; pattern: RegExp }[] = [
  { group: 'GK', pattern: /\bGK\b/i },
  { group: 'ST', pattern: /\bST\b/i },
  {
    group: 'WINGER',
    pattern: /\bAM\s*\([RL]+\)|\bAML\b|\bAMR\b|\bM\s*\([RL]+\)|\bML\b|\bMR\b|\bLW\b|\bRW\b/i,
  },
  { group: 'AM', pattern: /\bAM\s*\(C\)|\bAMC\b|\bAM\b/i },
  { group: 'CM', pattern: /\bM\s*\(C\)|\bMC\b|\bCM\b/i },
  { group: 'DM', pattern: /\bDM\b/i },
  { group: 'FB', pattern: /\bD\s*\([RL]+\)|\bWB\b|\bDL\b|\bDR\b|\bLB\b|\bRB\b|\bLWB\b|\bRWB\b/i },
  { group: 'CB', pattern: /\bD\s*\(C\)|\bDC\b|\bCB\b/i },
];

export function extractPositionGroups(position: string | undefined): Set<string> {
  const groups = new Set<string>();
  const raw = (position || '').trim();
  if (!raw) return groups;
  for (const entry of POSITION_GROUP_TOKENS) {
    if (entry.pattern.test(raw)) {
      groups.add(entry.group);
    }
  }
  return groups;
}

export function sharesPositionGroup(posA: string | undefined, posB: string | undefined): boolean {
  const groupsA = extractPositionGroups(posA);
  const groupsB = extractPositionGroups(posB);
  if (groupsA.size === 0 || groupsB.size === 0) return false;
  for (const g of groupsA) {
    if (groupsB.has(g)) return true;
  }
  return false;
}

/**
 * Group squad players for the Compare Player Picker:
 * - Same-position teammates first (sorted by ability desc, then name)
 * - Remaining squad players second (sorted by ability desc, then name)
 * - Excludes the opposite side's currently selected player when provided
 * - Filters by name or position query (case-insensitive)
 */
export function groupPlayersForComparePicker(
  players: readonly PlayerRecord[],
  anchorPosition: string | undefined,
  excludeId?: string,
  query?: string,
): GroupedComparePickerPlayers {
  const q = (query || '').trim().toLowerCase();
  const filtered = players.filter((p) => {
    if (excludeId && p.id === excludeId) return false;
    if (!q) return true;
    return p.name.toLowerCase().includes(q) || (p.position || '').toLowerCase().includes(q);
  });

  const sorted = [...filtered].sort((a, b) => {
    const abDiff = (b.ability || 0) - (a.ability || 0);
    if (Math.abs(abDiff) > 0.01) return abDiff;
    return a.name.localeCompare(b.name);
  });

  const samePosition: PlayerRecord[] = [];
  const others: PlayerRecord[] = [];
  for (const p of sorted) {
    if (sharesPositionGroup(anchorPosition, p.position)) {
      samePosition.push(p);
    } else {
      others.push(p);
    }
  }

  return { samePosition, others };
}

/**
 * Convert verbose HeadToHeadEdgeCallout rows into compact scannable Edge Chips
 * for the R137 Verdict banner.
 */
export function buildCompactEdgeChips(edges: readonly HeadToHeadEdgeCallout[]): CompactEdgeChip[] {
  return edges.map((edge) => {
    const shortWinner =
      edge.winner === 'even'
        ? 'Even'
        : formatPlayerSurname(edge.winnerName, { emptyFallback: edge.winnerName });
    return {
      key: edge.category,
      category: edge.category,
      shortLabel: `${edge.category}: ${shortWinner}`,
      winner: edge.winner,
      winnerName: edge.winnerName,
      detail: edge.detail,
    };
  });
}

/**
 * Highlight meaningful attribute differences (>= 2 points on FM's 1–20 scale)
 * when both values are known (> 0).
 */
export function computeAttributeHighlight(va: number, vb: number): HeadToHeadSide {
  if (va <= 0 || vb <= 0) return 'even';
  const diff = va - vb;
  if (diff >= 2) return 'left';
  if (diff <= -2) return 'right';
  return 'even';
}

/**
 * Identify the clear attribute leader across 2+ players (default >= 2 points
 * ahead of the runner-up on FM's 1–20 scale) among known values (> 0).
 * Returns the winning player's index, or null on ties, gaps under minGap, or
 * fewer than two known values.
 */
export function computeMultiAttributeLeader(values: readonly number[], minGap = 2): number | null {
  const known: Array<{ index: number; value: number }> = [];
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (Number.isFinite(value) && value > 0) {
      known.push({ index, value });
    }
  }
  if (known.length < 2) return null;
  known.sort((a, b) => b.value - a.value);
  return known[0].value - known[1].value >= minGap ? known[0].index : null;
}
