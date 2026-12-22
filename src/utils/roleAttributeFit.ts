/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared weighted attribute-fit helper used by both fm27RoleMatcher.ts and
 * dualPhaseRoleEngine.ts so both engines evaluate identical attribute lists
 * and weights while preserving each caller's positional-familiarity gating.
 */

import type { PlayerRecord } from '../types/fm27';
import { isCanonicalAttributeKey, type PlayerAttributeKey } from './fm27AttributeRegistry';

export const ROLE_PRIMARY_WEIGHT = 3;
export const ROLE_SECONDARY_WEIGHT = 1;
export const ROLE_WEIGHT_MIN = 0;
export const ROLE_WEIGHT_MAX = 5;
export const ROLE_WEIGHT_STEP = 0.5;

export type RoleWeightPhaseKey = 'in' | 'out';

export type RoleAttributeWeightMap = Partial<Record<PlayerAttributeKey, number>>;

/**
 * Per-role custom visible-attribute weights keyed by `${phase}::${roleName}`
 * (where `phase` is `'in'` or `'out'`).
 */
export type RoleWeightOverridesMap = Readonly<Record<string, RoleAttributeWeightMap>>;

export interface RoleAttributeSpec {
  readonly primary: readonly PlayerAttributeKey[];
  readonly secondary: readonly PlayerAttributeKey[];
}

export interface WeightedAttributeFitOptions {
  /**
   * Optional 1–20 fallback value used when an attribute is missing or <= 0.
   * When omitted, missing attributes are skipped from the weighted average.
   */
  missingFallback?: number;
  /**
   * Optional per-role custom weight override map over visible 1–20 attributes
   * (0.0–5.0 in 0.5 steps). Falls back to the default 3:1 formula when omitted
   * or when total positive weight is 0.
   */
  customWeights?: RoleAttributeWeightMap | null;
}

/**
 * Builds the canonical storage/lookup key for a role's custom attribute weights.
 */
export function buildRoleWeightKey(phase: RoleWeightPhaseKey, roleName: string): string {
  return `${phase}::${roleName.trim()}`;
}

/**
 * Clamps a numeric weight to [0.0, 5.0] in 0.5 increments.
 * Returns 0 for non-finite inputs.
 */
export function clampRoleAttributeWeight(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const snapped = Math.round(value * 2) / 2;
  return Math.max(ROLE_WEIGHT_MIN, Math.min(ROLE_WEIGHT_MAX, snapped));
}

/**
 * Builds the default 3:1 weight map for a role's canonical primary/secondary attributes.
 */
export function buildDefaultRoleWeightMap(spec: RoleAttributeSpec): RoleAttributeWeightMap {
  const weights: RoleAttributeWeightMap = {};
  for (let i = 0; i < spec.secondary.length; i++) {
    weights[spec.secondary[i]] = ROLE_SECONDARY_WEIGHT;
  }
  for (let i = 0; i < spec.primary.length; i++) {
    weights[spec.primary[i]] = ROLE_PRIMARY_WEIGHT;
  }
  return weights;
}

/**
 * Resolves a custom attribute weight override map for a specific phase + role name.
 * Returns null when no override exists or all entries have <= 0 weight.
 */
export function resolveRoleWeightOverride(
  overrides: RoleWeightOverridesMap | null | undefined,
  phase: RoleWeightPhaseKey,
  roleName: string,
): RoleAttributeWeightMap | null {
  if (!overrides || !roleName) return null;
  const candidate = overrides[buildRoleWeightKey(phase, roleName)];
  if (!candidate) return null;
  for (const [key, rawWeight] of Object.entries(candidate)) {
    if (isCanonicalAttributeKey(key) && clampRoleAttributeWeight(rawWeight as number) > 0) {
      return candidate;
    }
  }
  return null;
}

/**
 * Fast arithmetic rounding to 1 decimal place matching `Number(value.toFixed(1))`
 * across IEEE 754 binary64 inputs. Falls back to `toFixed(1)` only when `value * 10`
 * lands within an epsilon of a `.5` midpoint where binary64 representation can differ
 * from exact decimal half-up rounding.
 */
export function roundToOneDecimal(value: number): number {
  const scaled = value * 10;
  const frac = scaled - Math.floor(scaled);
  if (frac === 0.5 || Math.abs(frac - 0.5) < 1e-12) {
    return Number(value.toFixed(1));
  }
  return Math.round(scaled) / 10;
}

/**
 * Computes a 0–100 weighted attribute fit score on the FM27 1–20 attribute scale
 * using optional clamped custom weights (0.0–5.0 in 0.5 steps) over visible
 * attributes, falling back to canonical 3:1 (primary : secondary) weights when
 * no custom override exists or total custom weight is 0.
 *
 * Returns null when no attributes contribute positive weight.
 */
export function computeWeightedAttributeFit(
  spec: RoleAttributeSpec,
  attrs: Partial<PlayerRecord['attributes']> | null | undefined,
  options?: WeightedAttributeFitOptions,
): number | null {
  const safeAttrs = attrs ?? {};
  const fallback = options?.missingFallback;
  const customWeights = options?.customWeights;

  if (customWeights) {
    let customTotal = 0;
    let customWeightSum = 0;
    let hasPositiveConfiguredWeight = false;

    for (const [key, rawWeight] of Object.entries(customWeights)) {
      if (!isCanonicalAttributeKey(key)) continue;
      const w = clampRoleAttributeWeight(rawWeight as number);
      if (w <= 0) continue;
      hasPositiveConfiguredWeight = true;
      const rawVal = safeAttrs[key];
      if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) {
        const clamped = Math.min(20, Math.max(1, rawVal));
        customTotal += w * clamped;
        customWeightSum += w;
      } else if (fallback !== undefined) {
        customTotal += w * fallback;
        customWeightSum += w;
      }
    }

    if (hasPositiveConfiguredWeight) {
      if (customWeightSum === 0) return null;
      const avg = customTotal / customWeightSum;
      return roundToOneDecimal(((avg - 1) / 19) * 100);
    }
  }

  let total = 0;
  let weight = 0;

  for (let i = 0; i < spec.primary.length; i++) {
    const rawVal = safeAttrs[spec.primary[i]];
    if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) {
      const clamped = Math.min(20, Math.max(1, rawVal));
      total += ROLE_PRIMARY_WEIGHT * clamped;
      weight += ROLE_PRIMARY_WEIGHT;
    } else if (fallback !== undefined) {
      total += ROLE_PRIMARY_WEIGHT * fallback;
      weight += ROLE_PRIMARY_WEIGHT;
    }
  }

  for (let i = 0; i < spec.secondary.length; i++) {
    const rawVal = safeAttrs[spec.secondary[i]];
    if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) {
      const clamped = Math.min(20, Math.max(1, rawVal));
      total += ROLE_SECONDARY_WEIGHT * clamped;
      weight += ROLE_SECONDARY_WEIGHT;
    } else if (fallback !== undefined) {
      total += ROLE_SECONDARY_WEIGHT * fallback;
      weight += ROLE_SECONDARY_WEIGHT;
    }
  }

  if (weight === 0) return null;
  const avg = total / weight;
  return roundToOneDecimal(((avg - 1) / 19) * 100);
}
