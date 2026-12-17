/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight zero-heavy-dependency schema, constants, and pure normalizer
 * for the rolling progression archive (`fm27_command_hub_progression_archive_v1`).
 * Shared between `progressionDiff.ts` and v3 campaign backups (`companionStores.ts`)
 * without pulling analysis engines or goalkeeper helpers into backup chunks.
 */

export const FM27_PROGRESSION_ARCHIVE_KEY = 'fm27_command_hub_progression_archive_v1';
export const MAX_PROGRESSION_SNAPSHOTS = 120;

export interface PlayerProgressionSnapshot {
  uid: number;
  name: string;
  position: string;
  age: number;
  abilityStars?: number;
  potentialStars?: number;
  onTrial?: boolean;
  attributes: Record<string, number>;
}

export interface ProgressionSnapshot {
  saveDate: string;
  clubName: string;
  capturedAt: string;
  players: Record<number, PlayerProgressionSnapshot>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeProgressionArchive(raw: unknown): ProgressionSnapshot[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is ProgressionSnapshot =>
        isRecord(item) && typeof item.saveDate === 'string' && isRecord(item.players),
    )
    .slice(-MAX_PROGRESSION_SNAPSHOTS);
}
