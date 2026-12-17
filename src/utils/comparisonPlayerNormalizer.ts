/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared player normalization helpers for comparison engines
 * (headToHeadComparison.ts and playerComparisonEngine.ts).
 */

import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { readValidAttribute } from './attributeValidity';

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0;
}

export function isPlayerRecord(input: PlayerRecord | RecruitmentTarget): input is PlayerRecord {
  return 'ipRole' in input || 'status' in input;
}

export function extractComparisonAttributes(
  input: PlayerRecord | RecruitmentTarget,
): Record<string, number> {
  const raw = input.attributes || {};
  const attrs: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    const valid = readValidAttribute(value);
    if (valid !== null) {
      attrs[key] = valid;
    }
  }

  if (!isPlayerRecord(input)) {
    const targetAttrs = input.attributes || {};
    const keyPace = readValidAttribute(targetAttrs.keyPace);
    if (attrs.pace === undefined && keyPace !== null) {
      attrs.pace = keyPace;
    }
    const keyVision = readValidAttribute(targetAttrs.keyVision);
    if (attrs.vision === undefined && keyVision !== null) {
      attrs.vision = keyVision;
    }
    const keyDecision = readValidAttribute(targetAttrs.keyDecision);
    if (attrs.decisions === undefined && keyDecision !== null) {
      attrs.decisions = keyDecision;
    }
    const keyStamina = readValidAttribute(targetAttrs.keyStamina);
    if (attrs.stamina === undefined && keyStamina !== null) {
      attrs.stamina = keyStamina;
    }
  }

  return attrs;
}

export function resolveComparisonWagePw(input: PlayerRecord | RecruitmentTarget): number | null {
  if (isPlayerRecord(input)) {
    return isPositiveFiniteNumber(input.wagePw) ? input.wagePw : null;
  }
  if (isPositiveFiniteNumber(input.currentWagePw)) {
    return input.currentWagePw;
  }
  if (isPositiveFiniteNumber(input.demandedWageEur)) {
    return input.demandedWageEur;
  }
  return null;
}

export function resolveComparisonAge(age: number | null | undefined): number | null {
  return isPositiveFiniteNumber(age) ? Math.round(age) : null;
}

export function resolveComparisonPosition(
  input: PlayerRecord | RecruitmentTarget,
  fallback: string,
): string {
  const raw = isPlayerRecord(input) ? input.position : input.primaryPosition;
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return trimmed.length > 0 ? trimmed : fallback;
}
