/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight zero-heavy-dependency schema, allowlists, and pure normalizer
 * for persisted Squad table custom column layouts (`fm27_squad_custom_columns_v1`).
 * Shared between `squadViewHelpers.ts` and v3 campaign backups (`companionStores.ts`)
 * without pulling squad evaluation engines into backup chunks.
 */

import { isRecord } from './storeSchemaGuards';

export const COLUMN_PREFS_STORAGE_KEY = 'fm27_squad_custom_columns_v1';

export const SQUAD_VIEW_PRESET_IDS = [
  'overview',
  'durability',
  'stats',
  'physical',
  'attributes',
  'contracts',
] as const;

export type SquadViewPresetId = (typeof SQUAD_VIEW_PRESET_IDS)[number];

export const SQUAD_COLUMN_IDS = [
  'pos',
  'age',
  'stars',
  'roles',
  'durability',
  'dna',
  'availability',
  'staminaFit',
  'badges',
  'foot',
  'condSharp',
  'morale',
  'apps',
  'rating',
  'goalsXg',
  'assistsXa',
  'prPasses',
  'duels',
  'last5',
  'engine',
  'physCore',
  'speedJump',
  'heightFoot',
  'mentalKey',
  'techKey',
  'wage',
  'expiry',
  'renewalRisk',
  'value',
  'status',
  'devStage',
] as const;

export type SquadColumnId = (typeof SQUAD_COLUMN_IDS)[number];

export type PersistedColumnMap = Partial<Record<SquadViewPresetId, SquadColumnId[]>>;

const VALID_SQUAD_COLUMN_IDS = new Set<string>(SQUAD_COLUMN_IDS);

export function normalizeSquadCustomColumns(raw: unknown): PersistedColumnMap {
  if (!isRecord(raw)) return {};
  const out: PersistedColumnMap = {};
  for (const presetId of SQUAD_VIEW_PRESET_IDS) {
    const list = raw[presetId];
    if (!Array.isArray(list)) continue;
    const valid = list.filter(
      (id): id is SquadColumnId => typeof id === 'string' && VALID_SQUAD_COLUMN_IDS.has(id),
    );
    if (valid.length > 0) {
      out[presetId] = valid;
    }
  }
  return out;
}
