/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight zero-heavy-dependency schema, constants, and pure normalizer
 * for confirmed tactic role overrides (`fm27_tactic_role_overrides_v1`).
 * Shared between `fm27TacticRoleInference.ts` and v3 campaign backups (`companionStores.ts`)
 * without pulling tactics inference engines into backup chunks.
 */

import { isRecord, isSafeRecordKey, readCleanString } from './storeSchemaGuards';

export const TACTIC_ROLE_OVERRIDES_STORAGE_KEY = 'fm27_tactic_role_overrides_v1';
export const MAX_TACTIC_ROLE_NAME_LENGTH = 80;

export interface StoredTacticRoleOverrides {
  /** Keyed by `${tacticKey}::${slotIndex}` */
  bySlot: Record<string, { ipRole?: string; oopRole?: string }>;
  /** Keyed by `${posBucket}::${phase}::${binaryFingerprint}` */
  byFingerprint: Record<string, string>;
}

export function normalizeTacticRoleOverrides(raw: unknown): StoredTacticRoleOverrides {
  if (!isRecord(raw)) return { bySlot: {}, byFingerprint: {} };

  const bySlot: StoredTacticRoleOverrides['bySlot'] = {};
  if (isRecord(raw.bySlot)) {
    for (const [k, v] of Object.entries(raw.bySlot)) {
      const trimmedKey = k.trim();
      if (!trimmedKey || !isSafeRecordKey(k) || !isSafeRecordKey(trimmedKey) || !isRecord(v)) {
        continue;
      }
      const ipRole = readCleanString(v.ipRole, '', MAX_TACTIC_ROLE_NAME_LENGTH);
      const oopRole = readCleanString(v.oopRole, '', MAX_TACTIC_ROLE_NAME_LENGTH);
      if (ipRole || oopRole) {
        bySlot[k] = { ...(ipRole ? { ipRole } : {}), ...(oopRole ? { oopRole } : {}) };
      }
    }
  }

  const byFingerprint: StoredTacticRoleOverrides['byFingerprint'] = {};
  if (isRecord(raw.byFingerprint)) {
    for (const [k, v] of Object.entries(raw.byFingerprint)) {
      const trimmedKey = k.trim();
      const role =
        trimmedKey && isSafeRecordKey(k) && isSafeRecordKey(trimmedKey)
          ? readCleanString(v, '', MAX_TACTIC_ROLE_NAME_LENGTH)
          : '';
      if (role) byFingerprint[k] = role;
    }
  }

  return { bySlot, byFingerprint };
}
