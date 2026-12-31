/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlayerRecord } from '../types/fm27';
import { readPlayerAttribute } from './attributeValidity';

export interface PlayerDurabilityProfile {
  score: number;
  label: 'Ironman' | 'Durable' | 'Manage Load' | 'Low Sharpness' | 'Injury-Prone' | 'Unrated';
  stamina: number | null;
  naturalFitness: number | null;
  sharpness: number | null;
  isInjuryProne: boolean;
  summary: string;
}

export function normalizePlayerSharpness(
  player: PlayerRecord,
  stamina: number | null = readPlayerAttribute(player, 'stamina'),
  naturalFitness: number | null = readPlayerAttribute(player, 'naturalFitness'),
): number | null {
  const rawSharpness =
    typeof player.sharpness === 'number' && Number.isFinite(player.sharpness)
      ? Math.round(player.sharpness)
      : null;
  // Treat undecoded sharpness === 0 sentinel as absent when physical durability attributes are missing.
  return stamina === null && naturalFitness === null && rawSharpness === 0 ? null : rawSharpness;
}

/**
 * Longer-term FM27 durability & match-readiness metric combining Stamina,
 * Natural Fitness, Match Sharpness, and Injury-Proneness instead of volatile
 * single-day Condition % that fluctuates every in-game day.
 */
export function computeDurabilityProfile(player: PlayerRecord): PlayerDurabilityProfile {
  const stamina = readPlayerAttribute(player, 'stamina');
  const naturalFitness = readPlayerAttribute(player, 'naturalFitness');
  const sharpness = normalizePlayerSharpness(player, stamina, naturalFitness);
  const isInjuryProne = Boolean(
    player.scoutBadges?.some((b) => b.toLowerCase().includes('injury')),
  );

  // Weighted durability score (0–100) from decoded components only:
  // Stamina (45%) + Natural Fitness (35%) + Sharpness (20%), re-normalized to available weights.
  let weightedSum = 0;
  let totalWeight = 0;
  if (stamina !== null) {
    weightedSum += (stamina / 20) * 100 * 0.45;
    totalWeight += 0.45;
  }
  if (naturalFitness !== null) {
    weightedSum += (naturalFitness / 20) * 100 * 0.35;
    totalWeight += 0.35;
  }
  if (sharpness !== null) {
    weightedSum += sharpness * 0.2;
    totalWeight += 0.2;
  } else if (totalWeight > 0) {
    weightedSum += 80 * 0.2;
    totalWeight += 0.2;
  }
  const rawScore = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 50;
  const score = Math.max(10, Math.min(100, isInjuryProne ? rawScore - 12 : rawScore));

  let label: PlayerDurabilityProfile['label'] = 'Durable';
  if (isInjuryProne) {
    label = 'Injury-Prone';
  } else if (sharpness !== null && sharpness < 65) {
    label = 'Low Sharpness';
  } else if (
    (stamina !== null && stamina <= 10) ||
    (naturalFitness !== null && naturalFitness <= 9)
  ) {
    label = 'Manage Load';
  } else if (stamina === null && naturalFitness === null) {
    label = 'Unrated';
  } else if (
    stamina !== null &&
    stamina >= 14 &&
    naturalFitness !== null &&
    naturalFitness >= 13 &&
    (sharpness === null || sharpness >= 80)
  ) {
    label = 'Ironman';
  }

  const sharpPart = sharpness !== null ? `Sharp ${sharpness}%` : 'Sharp --';
  const summary = `Sta ${stamina ?? '--'} · NatFit ${naturalFitness ?? '--'} · ${sharpPart}${isInjuryProne ? ' · Injury-Prone' : ''}`;

  return {
    score,
    label,
    stamina,
    naturalFitness,
    sharpness,
    isInjuryProne,
    summary,
  };
}
