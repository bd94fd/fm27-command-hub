/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure selectors for Wave 9 mobile-first football analytics visuals (R85-R89).
 * Zero fake data, zero raw CA/PA, strict TypeScript, and shared formatters only.
 */

import type { PlayerRecord } from '../types/fm27';

export type AnalyticsDeckTabId =
  | 'pitch'
  | 'radar'
  | 'scatter'
  | 'xg'
  | 'depth';

export interface AnalyticsDeckTabOption {
  id: AnalyticsDeckTabId;
  label: string;
  shortLabel: string;
}

export const ANALYTICS_DECK_TABS: readonly AnalyticsDeckTabOption[] = [
  { id: 'pitch', label: 'Pitch Zone Heatmap', shortLabel: 'Pitch Map' },
  { id: 'radar', label: 'Radar & Pizza', shortLabel: 'Radar' },
  { id: 'scatter', label: 'Scatter Explorer', shortLabel: 'Scatter' },
  { id: 'xg', label: 'xG Momentum', shortLabel: 'xG Trend' },
  { id: 'depth', label: 'Depth & Planner', shortLabel: 'Depth' },
];

export function resolveInitialAnalyticsDeckTab(
  hasMatches: boolean
): AnalyticsDeckTabId {
  void hasMatches;
  return 'pitch';
}

export type PitchZoneCode =
  | 'LW'
  | 'ST'
  | 'RW'
  | 'AM'
  | 'CM'
  | 'DM'
  | 'LB'
  | 'CB'
  | 'RB'
  | 'GK';

export type PitchZoneHealth = 'strong' | 'adequate' | 'thin' | 'gap';

export interface PitchZoneSummary {
  code: PitchZoneCode;
  label: string;
  count: number;
  topStars: number | null;
  avgStars: number | null;
  health: PitchZoneHealth;
  players: PlayerRecord[];
}

const ZONE_DEFINITIONS: ReadonlyArray<{
  code: PitchZoneCode;
  label: string;
  match: RegExp;
}> = [
  { code: 'LW', label: 'Left Wing', match: /\b(?:AML|ML|LW)\b/i },
  { code: 'ST', label: 'Striker', match: /\b(?:ST|STC|CF)\b/i },
  { code: 'RW', label: 'Right Wing', match: /\b(?:AMR|MR|RW)\b/i },
  { code: 'AM', label: 'Attacking Mid', match: /\b(?:AMC|AM)\b/i },
  { code: 'CM', label: 'Central Mid', match: /\b(?:MC|CM)\b/i },
  { code: 'DM', label: 'Defensive Mid', match: /\b(?:DM|DMC)\b/i },
  { code: 'LB', label: 'Left Back', match: /\b(?:DL|WBL|LB)\b/i },
  { code: 'CB', label: 'Centre Back', match: /\b(?:DC|CB)\b/i },
  { code: 'RB', label: 'Right Back', match: /\b(?:DR|WBR|RB)\b/i },
  { code: 'GK', label: 'Goalkeeper', match: /\bGK\b/i },
];

function collectPlayerPositionTokens(player: PlayerRecord): string {
  const tokens = [player.position || ''];
  if (Array.isArray(player.secondaryPositions)) {
    tokens.push(...player.secondaryPositions);
  }
  return tokens.join(' ').replace(/[(),/]/g, ' ');
}

/**
 * Builds a 10-zone vertical pitch strength heatmap directly from decoded squad
 * players (zero fake data, zero raw CA/PA — relative stars and real depth only).
 */
export function buildPitchZoneHeatmap(
  players: readonly PlayerRecord[]
): PitchZoneSummary[] {
  return ZONE_DEFINITIONS.map((zone) => {
    const matched = players
      .filter((p) => zone.match.test(collectPlayerPositionTokens(p)))
      .sort((a, b) => (b.ability || 0) - (a.ability || 0));

    const rated = matched.filter(
      (p) => typeof p.ability === 'number' && Number.isFinite(p.ability) && p.ability > 0
    );
    const topStars =
      rated.length > 0 ? Number(Math.max(...rated.map((p) => p.ability)).toFixed(1)) : null;
    const avgStars =
      rated.length > 0
        ? Number(
            (rated.reduce((sum, p) => sum + p.ability, 0) / rated.length).toFixed(1)
          )
        : null;

    let health: PitchZoneHealth = 'gap';
    if (matched.length === 0) {
      health = 'gap';
    } else if (matched.length >= 2 && (topStars ?? 0) >= 3.0) {
      health = 'strong';
    } else if (matched.length >= 2 || (topStars ?? 0) >= 3.0) {
      health = 'adequate';
    } else {
      health = 'thin';
    }

    return {
      code: zone.code,
      label: zone.label,
      count: matched.length,
      topStars,
      avgStars,
      health,
      players: matched,
    };
  });
}
