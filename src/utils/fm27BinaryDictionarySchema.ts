/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight zero-heavy-dependency schema, constants, types, and pure normalizer
 * for the FM27 binary calibration dictionary (`fm27_binary_dictionary_v1`).
 * Shared between `fm27BinaryDictionary.ts` and v3 campaign backups (`companionStores.ts`)
 * without pulling tactics decoders or guidance registry data into backup chunks.
 */

import { isRecord, isSafeRecordKey, readCleanString } from './storeSchemaGuards';

export const FM27_DICTIONARY_SCHEMA_VERSION = 1;
export const FM27_DICTIONARY_STORAGE_KEY = 'fm27_binary_dictionary_v1';
export const DEFAULT_FM27_DICTIONARY_BUILD = '27.2.1';
export const MAX_FM27_DICTIONARY_META_LENGTH = 40;

const LEGACY_PLAYER_INSTRUCTION_LABEL_MAP: Record<string, string> = {
  'pass it shorter': 'Shorter Passing',
  'close down more': 'Trigger Press More Often',
  'close down less': 'Trigger Press Less Often',
  'roam from position': 'Free Movement (Legacy)',
};

export function normalizePlayerInstructionLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return '';
  const canonical = LEGACY_PLAYER_INSTRUCTION_LABEL_MAP[trimmed.replace(/\s+/g, ' ').toLowerCase()];
  return canonical ?? trimmed;
}

const LEGACY_TEAM_INSTRUCTION_LABEL_MAP: Record<string, string> = {
  'play out of defence': 'Play Through Press',
  'play out of defense': 'Play Through Press',
  'fairly narrow': 'Width: Narrower',
  'fairly wide': 'Width: Wider',
  wide: 'Width: Much Wider',
  'focus play through the middle': 'Focus Play Through Middle',
  'focus play down the left': 'Focus Play Down Left',
  'focus play down the right': 'Focus Play Down Right',
  'take short kicks': 'Short Goal Kicks',
  'take long kicks': 'Long Goal Kicks',
  'roll it out': 'Short Goal Kicks',
  'time wasting': 'Waste Time More Often',
};

const BARE_TRIGGER_PRESS_LABEL_MAP: Record<string, string> = {
  'much less often': 'Trigger Press Much Less Often',
  'less often': 'Trigger Press Less Often',
  'more often': 'Trigger Press More Often',
  'much more often': 'Trigger Press Much More Often',
};

export function normalizeTeamInstructionLabel(label: string, category?: string): string {
  const trimmed = label.trim();
  if (!trimmed) return '';
  const normalizedKey = trimmed.replace(/\s+/g, ' ').toLowerCase();
  const direct = LEGACY_TEAM_INSTRUCTION_LABEL_MAP[normalizedKey];
  if (direct) return direct;

  if (normalizedKey.startsWith('trigger press:')) {
    const barePress = BARE_TRIGGER_PRESS_LABEL_MAP[normalizedKey.slice(14).trim()];
    if (barePress) return barePress;
  }

  const normalizedCategory = (category ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (normalizedCategory === 'trigger press' || normalizedCategory === 'pressing intensity') {
    const barePress = BARE_TRIGGER_PRESS_LABEL_MAP[normalizedKey];
    if (barePress) return barePress;
  }

  return trimmed;
}

export type DictionaryProvenance =
  'verified_seed' | 'diff_calibrated' | 'user_confirmed' | 'imported';

export type TeamInstructionPhase = 'in_possession' | 'in_transition' | 'out_of_possession';

export interface RoleDictionaryEntry {
  /** Key format: `${positionBucket}::${phase}::${roleCoreKey}` */
  key: string;
  positionBucket: string;
  phase: 'ip' | 'oop';
  roleBits: string | null;
  trailBits: string | null;
  roleCoreSignature: string | null;
  roleName: string;
  provenance: DictionaryProvenance;
  updatedAtIso: string;
  notes?: string;
}

export interface TeamInstructionByteMapping {
  /** Key format: `ti_${byteIndex}_${value}` (or `ti_${byteIndex}_mask_${bitMask}`) */
  key: string;
  byteIndex: number; // 0..18
  matchType: 'exact_value' | 'bitmask';
  matchValue: number; // exact byte value or bitmask
  phase: TeamInstructionPhase;
  category: string;
  label: string;
  provenance: DictionaryProvenance;
  updatedAtIso: string;
}

export interface StyleCodeMapping {
  styleCode: number;
  styleName: string;
  provenance: DictionaryProvenance;
  updatedAtIso: string;
}

export interface PlayerInstructionUnitMapping {
  /** Key format: `${phase}::${unitSignature}` */
  key: string;
  phase: 'ip' | 'oop';
  unitSignature: string; // e.g. "0b.4.1.0.0"
  label: string;
  provenance: DictionaryProvenance;
  updatedAtIso: string;
}

export type GovernanceTargetField =
  'board_confidence' | 'supporter_confidence' | 'job_security' | 'manager_wage_pw';

export type GovernanceValueEncoding =
  'u8_percent_0_100' | 'u8_grade_0_12' | 'u8_scale_0_20' | 'u16_le' | 'u32_le';

export interface GovernanceOffsetRule {
  id: string;
  targetField: GovernanceTargetField;
  section: string;
  anchorLabel: string;
  /** Byte offset relative to the probe window's start (index into u8Values) */
  relOffset: number;
  encoding: GovernanceValueEncoding;
  provenance: DictionaryProvenance;
  updatedAtIso: string;
  notes?: string;
}

export interface Fm27BinaryDictionary {
  schemaVersion: number;
  fmBuild: string;
  updatedAtIso: string;
  roleMappings: Record<string, RoleDictionaryEntry>;
  teamInstructionMappings: Record<string, TeamInstructionByteMapping>;
  styleCodeMappings: Record<string, StyleCodeMapping>;
  playerInstructionMappings: Record<string, PlayerInstructionUnitMapping>;
  governanceOffsetRules: Record<string, GovernanceOffsetRule>;
}

export const DICT_MAP_KEYS = [
  'roleMappings',
  'teamInstructionMappings',
  'styleCodeMappings',
  'playerInstructionMappings',
  'governanceOffsetRules',
] as const;

export type Fm27BinaryDictionaryMapKey = (typeof DICT_MAP_KEYS)[number];

export interface NormalizeFm27BinaryDictionaryOptions {
  fallbackFmBuild?: string;
  fallbackUpdatedAtIso?: string;
}

function hasNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidDictionaryEntry(
  mapKey: Fm27BinaryDictionaryMapKey,
  entry: Record<string, unknown>,
): boolean {
  switch (mapKey) {
    case 'roleMappings':
      return hasNonEmptyString(entry.key) && hasNonEmptyString(entry.roleName);
    case 'teamInstructionMappings':
      return (
        hasNonEmptyString(entry.key) &&
        hasNonEmptyString(entry.label) &&
        typeof entry.byteIndex === 'number' &&
        Number.isInteger(entry.byteIndex) &&
        entry.byteIndex >= 0 &&
        entry.byteIndex <= 18 &&
        typeof entry.matchValue === 'number' &&
        Number.isFinite(entry.matchValue)
      );
    case 'styleCodeMappings':
      return (
        typeof entry.styleCode === 'number' &&
        Number.isFinite(entry.styleCode) &&
        hasNonEmptyString(entry.styleName)
      );
    case 'playerInstructionMappings':
      return hasNonEmptyString(entry.key) && hasNonEmptyString(entry.label);
    case 'governanceOffsetRules':
      return (
        hasNonEmptyString(entry.id) &&
        hasNonEmptyString(entry.section) &&
        hasNonEmptyString(entry.anchorLabel) &&
        typeof entry.relOffset === 'number' &&
        Number.isInteger(entry.relOffset) &&
        entry.relOffset >= 0
      );
  }
}

export function normalizeFm27BinaryDictionary(
  raw: unknown,
  options?: NormalizeFm27BinaryDictionaryOptions,
): Fm27BinaryDictionary {
  const fallbackFmBuild = options?.fallbackFmBuild ?? DEFAULT_FM27_DICTIONARY_BUILD;
  const fallbackUpdatedAtIso = options?.fallbackUpdatedAtIso ?? new Date().toISOString();

  if (!isRecord(raw)) {
    return {
      schemaVersion: FM27_DICTIONARY_SCHEMA_VERSION,
      fmBuild: fallbackFmBuild,
      updatedAtIso: fallbackUpdatedAtIso,
      roleMappings: {},
      teamInstructionMappings: {},
      styleCodeMappings: {},
      playerInstructionMappings: {},
      governanceOffsetRules: {},
    };
  }

  const maps: Record<Fm27BinaryDictionaryMapKey, Record<string, unknown>> = {
    roleMappings: {},
    teamInstructionMappings: {},
    styleCodeMappings: {},
    playerInstructionMappings: {},
    governanceOffsetRules: {},
  };

  for (const key of DICT_MAP_KEYS) {
    const clean: Record<string, unknown> = {};
    const src = raw[key];
    if (isRecord(src)) {
      for (const [k, v] of Object.entries(src)) {
        const trimmedKey = k.trim();
        if (
          trimmedKey &&
          isSafeRecordKey(k) &&
          isSafeRecordKey(trimmedKey) &&
          isRecord(v) &&
          isValidDictionaryEntry(key, v)
        ) {
          if (key === 'playerInstructionMappings' && typeof v.label === 'string') {
            clean[k] = {
              ...v,
              label: normalizePlayerInstructionLabel(v.label),
            };
          } else if (key === 'teamInstructionMappings' && typeof v.label === 'string') {
            clean[k] = {
              ...v,
              label: normalizeTeamInstructionLabel(
                v.label,
                typeof v.category === 'string' ? v.category : undefined,
              ),
            };
          } else {
            clean[k] = v;
          }
        }
      }
    }
    maps[key] = clean;
  }

  return {
    schemaVersion:
      typeof raw.schemaVersion === 'number' && Number.isFinite(raw.schemaVersion)
        ? raw.schemaVersion
        : FM27_DICTIONARY_SCHEMA_VERSION,
    fmBuild: readCleanString(raw.fmBuild, fallbackFmBuild, MAX_FM27_DICTIONARY_META_LENGTH),
    updatedAtIso: readCleanString(
      raw.updatedAtIso,
      fallbackUpdatedAtIso,
      MAX_FM27_DICTIONARY_META_LENGTH,
    ),
    roleMappings: maps.roleMappings as Fm27BinaryDictionary['roleMappings'],
    teamInstructionMappings:
      maps.teamInstructionMappings as Fm27BinaryDictionary['teamInstructionMappings'],
    styleCodeMappings: maps.styleCodeMappings as Fm27BinaryDictionary['styleCodeMappings'],
    playerInstructionMappings:
      maps.playerInstructionMappings as Fm27BinaryDictionary['playerInstructionMappings'],
    governanceOffsetRules:
      maps.governanceOffsetRules as Fm27BinaryDictionary['governanceOffsetRules'],
  };
}
