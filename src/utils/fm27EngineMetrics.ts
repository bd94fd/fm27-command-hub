import type { PlayerRecord } from '../types/fm27';
import { readValidAttribute } from './attributeValidity';

export function clampIndex0To100(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Computes transparent 0–100 physical attribute indexes for a player from visible
 * FM27 attributes only (zero raw CA/PA and zero fabricated defaults for unencoded attributes).
 */
export function computeFm27EngineMetrics(player: PlayerRecord): {
  speedIndex: number | null;
  aerialIndex: number | null;
  staminaIndex: number | null;
  physicalEngineScore: number | null;
} {
  const pace = readValidAttribute(player.attributes?.pace);
  const acceleration = readValidAttribute(player.attributes?.acceleration);
  const jumpingReach = readValidAttribute(player.attributes?.jumpingReach);
  const heading = readValidAttribute(player.attributes?.heading);
  const stamina = readValidAttribute(player.attributes?.stamina);
  const naturalFitness = readValidAttribute(player.attributes?.naturalFitness);

  // Transparent 0–100 attribute-weighted relative indexes (1–20 scale normalized to 0–100)
  const speedIndex =
    pace !== null && acceleration !== null
      ? clampIndex0To100(((pace * 0.55 + acceleration * 0.45) / 20) * 100)
      : null;
  const effectiveHeading = heading ?? jumpingReach;
  const aerialIndex =
    jumpingReach !== null && effectiveHeading !== null
      ? clampIndex0To100(((jumpingReach * 0.7 + effectiveHeading * 0.3) / 20) * 100)
      : null;
  const effectiveNatFit = naturalFitness ?? stamina;
  const staminaIndex =
    stamina !== null && effectiveNatFit !== null
      ? clampIndex0To100(((stamina * 0.7 + effectiveNatFit * 0.3) / 20) * 100)
      : null;

  // Weighted physical score (0-100) emphasizing Pace, Acceleration, Jumping Reach, Stamina
  const physicalEngineScore =
    pace !== null && acceleration !== null && jumpingReach !== null && stamina !== null
      ? clampIndex0To100(pace * 1.4 + acceleration * 1.5 + jumpingReach * 1.1 + stamina * 1.0)
      : null;

  return {
    speedIndex,
    aerialIndex,
    staminaIndex,
    physicalEngineScore,
  };
}
