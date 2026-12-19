/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight zero-heavy-dependency schema, constants, and pure normalizer
 * for persisted Club DNA pillar weights (`fm27_club_dna_weights_v3`).
 * Shared between `clubDnaEngine.ts` and v3 campaign backups (`companionStores.ts`)
 * without pulling recruitment helpers or archetype tables into backup chunks.
 */

import {
  isMemoryStorage,
  resolveBrowserStorage,
  writeJsonStorage,
  type StorageLike,
  type StorageWriteResult,
} from './browserStorage';
import { publishCrossTabUpdate } from '../services/crossTabSync';
import { isRecord } from './storeSchemaGuards';

export const DNA_STORAGE_KEY = 'fm27_club_dna_weights_v3';
export const CLUB_DNA_WEIGHT_MIN = 0;
export const CLUB_DNA_WEIGHT_MAX = 100;

export interface ClubDnaPillarWeights {
  physicalIntensity: number;
  technicalSecurity: number;
  tacticalDiscipline: number;
  aerialDominance: number;
}

export const DEFAULT_CLUB_DNA_WEIGHTS: ClubDnaPillarWeights = {
  physicalIntensity: 35,
  technicalSecurity: 25,
  tacticalDiscipline: 25,
  aerialDominance: 15,
};

function clampWeight(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(CLUB_DNA_WEIGHT_MIN, Math.min(CLUB_DNA_WEIGHT_MAX, value))
    : fallback;
}

/**
 * Normalizes a persisted Club DNA weights object.
 * Returns `null` when input is not an object or contains zero numeric pillar fields.
 */
export function normalizeClubDnaWeights(raw: unknown): ClubDnaPillarWeights | null {
  if (!isRecord(raw)) return null;
  const hasAnyNumeric =
    typeof raw.physicalIntensity === 'number' ||
    typeof raw.technicalSecurity === 'number' ||
    typeof raw.tacticalDiscipline === 'number' ||
    typeof raw.aerialDominance === 'number';
  if (!hasAnyNumeric) return null;

  return {
    physicalIntensity: clampWeight(
      raw.physicalIntensity,
      DEFAULT_CLUB_DNA_WEIGHTS.physicalIntensity,
    ),
    technicalSecurity: clampWeight(
      raw.technicalSecurity,
      DEFAULT_CLUB_DNA_WEIGHTS.technicalSecurity,
    ),
    tacticalDiscipline: clampWeight(
      raw.tacticalDiscipline,
      DEFAULT_CLUB_DNA_WEIGHTS.tacticalDiscipline,
    ),
    aerialDominance: clampWeight(raw.aerialDominance, DEFAULT_CLUB_DNA_WEIGHTS.aerialDominance),
  };
}

export function readPersistedClubDnaWeights(storage?: StorageLike | null): ClubDnaPillarWeights {
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  if (!resolved) return { ...DEFAULT_CLUB_DNA_WEIGHTS };
  try {
    const raw = resolved.getItem(DNA_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CLUB_DNA_WEIGHTS };
    return normalizeClubDnaWeights(JSON.parse(raw)) ?? { ...DEFAULT_CLUB_DNA_WEIGHTS };
  } catch {
    return { ...DEFAULT_CLUB_DNA_WEIGHTS };
  }
}

export function writePersistedClubDnaWeights(
  weights: ClubDnaPillarWeights,
  storage?: StorageLike | null,
): StorageWriteResult {
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  const normalized = normalizeClubDnaWeights(weights) ?? { ...DEFAULT_CLUB_DNA_WEIGHTS };
  const result = writeJsonStorage(DNA_STORAGE_KEY, normalized, resolved);
  if (result.ok && !isMemoryStorage(resolved)) {
    publishCrossTabUpdate('clubDnaWeights');
  }
  return result;
}
