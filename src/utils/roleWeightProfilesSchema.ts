/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight zero-heavy-dependency schema, normalizer, cross-tab persistence,
 * and JSON import/export helpers for per-role custom visible attribute weight
 * profiles (`fm27_role_weight_profiles_v1`, R717).
 *
 * Strictly restricted to the 47 canonical visible 1–20 FM27 attributes; zero
 * raw CA, raw PA, or hidden attributes are ever accepted, stored, or exported.
 */

import type { PlayerAttributeKey } from './fm27AttributeRegistry';
import type { RoleAttributeWeightMap, RoleWeightOverridesMap } from './roleAttributeFit';
import {
  isMemoryStorage,
  resolveBrowserStorage,
  writeJsonStorage,
  type StorageLike,
  type StorageWriteResult,
} from './browserStorage';
import { publishCrossTabUpdate, subscribeCrossTabStore } from '../services/crossTabSync';
import { isRecord, readCleanString } from './storeSchemaGuards';

export const ROLE_WEIGHT_PROFILES_STORAGE_KEY = 'fm27_role_weight_profiles_v1';
export const ROLE_WEIGHT_PROFILES_SCHEMA_VERSION = 1;
export const DEFAULT_ROLE_WEIGHT_PROFILE_ID = 'default';
export const MAX_ROLE_WEIGHT_PROFILES_PER_CLUB = 12;
export const MAX_ROLE_WEIGHT_PROFILE_NAME_LENGTH = 60;
export const MAX_ROLE_KEY_LENGTH = 100;

/**
 * Canonical visible 1–20 FM27 attribute keys (mirrors FM27_ATTRIBUTE_LABELS
 * without importing the lazy attribute registry chunk into hub boot storage).
 */
export const VISIBLE_ROLE_WEIGHT_ATTRIBUTE_KEYS: readonly PlayerAttributeKey[] = [
  // Goalkeeping (11)
  'aerialReach',
  'commandOfArea',
  'communication',
  'eccentricity',
  'handling',
  'kicking',
  'oneOnOnes',
  'punching',
  'reflexes',
  'rushingOut',
  'throwing',
  // Technical (14)
  'corners',
  'crossing',
  'dribbling',
  'finishing',
  'firstTouch',
  'freeKicks',
  'heading',
  'longShots',
  'longThrows',
  'marking',
  'passing',
  'penalties',
  'tackling',
  'technique',
  // Mental (14)
  'aggression',
  'anticipation',
  'bravery',
  'composure',
  'concentration',
  'decisions',
  'determination',
  'flair',
  'leadership',
  'offTheBall',
  'positioning',
  'teamwork',
  'vision',
  'workRate',
  // Physical (8)
  'acceleration',
  'agility',
  'balance',
  'jumpingReach',
  'naturalFitness',
  'pace',
  'stamina',
  'strength',
] as const;

const VISIBLE_ATTR_KEY_SET: ReadonlySet<string> = new Set(VISIBLE_ROLE_WEIGHT_ATTRIBUTE_KEYS);

const FORBIDDEN_HIDDEN_KEY_RE =
  /(?:^|_)(?:ca|pa|currentAbility|potentialAbility|consistency|importantMatches|injuryProneness|dirtiness|versatility|adaptability|ambition|controversy|loyalty|pressure|professionalism|sportsmanship|temperament)(?:$|_)/i;

export interface RoleWeightProfile {
  id: string;
  name: string;
  updatedAt: string;
  /** Keyed by `${phase}::${roleName}` (`in::...` or `out::...`) */
  roles: Record<string, RoleAttributeWeightMap>;
}

export interface ClubRoleWeightProfilesState {
  activeProfileId: string;
  profiles: RoleWeightProfile[];
}

export interface StoredRoleWeightProfiles {
  version: 1;
  clubs: Record<string, ClubRoleWeightProfilesState>;
}

export interface ExportedRoleWeightProfilePayload {
  schemaVersion: 1;
  kind: 'fm27_role_weight_profile';
  name: string;
  roles: Record<string, RoleAttributeWeightMap>;
}

export type RoleWeightImportResult =
  | {
      ok: true;
      profile: { name: string; roles: Record<string, RoleAttributeWeightMap> };
    }
  | {
      ok: false;
      error: string;
    };

function clampStepWeight(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const snapped = Math.round(raw * 2) / 2;
  return Math.max(0, Math.min(5, snapped));
}

function isValidRoleKey(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed || trimmed.length > MAX_ROLE_KEY_LENGTH) return false;
  return (trimmed.startsWith('in::') || trimmed.startsWith('out::')) && trimmed.length > 5;
}

export function normalizeRoleAttributeWeightMap(raw: unknown): RoleAttributeWeightMap | null {
  if (!isRecord(raw)) return null;
  const normalized: RoleAttributeWeightMap = {};
  let totalPositive = 0;

  for (const [key, value] of Object.entries(raw)) {
    if (!VISIBLE_ATTR_KEY_SET.has(key)) continue;
    const w = clampStepWeight(value);
    if (w === null || w <= 0) continue;
    normalized[key as PlayerAttributeKey] = w;
    totalPositive += w;
  }

  return totalPositive > 0 ? normalized : null;
}

function normalizeRolesRecord(raw: unknown): Record<string, RoleAttributeWeightMap> {
  if (!isRecord(raw)) return {};
  const roles: Record<string, RoleAttributeWeightMap> = {};
  for (const [rawKey, rawMap] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (!isValidRoleKey(key)) continue;
    const normalizedMap = normalizeRoleAttributeWeightMap(rawMap);
    if (normalizedMap) {
      roles[key] = normalizedMap;
    }
  }
  return roles;
}

function normalizeProfile(raw: unknown, fallbackIndex: number): RoleWeightProfile | null {
  if (!isRecord(raw)) return null;
  const id = readCleanString(raw.id, `profile-${fallbackIndex + 1}`, 64);
  if (!id || id === DEFAULT_ROLE_WEIGHT_PROFILE_ID) return null;
  const name = readCleanString(
    raw.name,
    `Custom Profile ${fallbackIndex + 1}`,
    MAX_ROLE_WEIGHT_PROFILE_NAME_LENGTH,
  );
  const updatedAt = readCleanString(raw.updatedAt, new Date(0).toISOString(), 40);
  const roles = normalizeRolesRecord(raw.roles);
  return { id, name, updatedAt, roles };
}

export function normalizeRoleWeightProfilesStore(raw: unknown): StoredRoleWeightProfiles {
  if (!isRecord(raw) || !isRecord(raw.clubs)) {
    return { version: 1, clubs: {} };
  }
  const clubs: Record<string, ClubRoleWeightProfilesState> = {};

  for (const [clubKey, rawClub] of Object.entries(raw.clubs)) {
    const cleanClubKey = clubKey.trim();
    if (!cleanClubKey || !isRecord(rawClub)) continue;
    const rawProfiles = Array.isArray(rawClub.profiles) ? rawClub.profiles : [];
    const seenIds = new Set<string>();
    const profiles: RoleWeightProfile[] = [];

    for (
      let i = 0;
      i < rawProfiles.length && profiles.length < MAX_ROLE_WEIGHT_PROFILES_PER_CLUB;
      i++
    ) {
      const parsed = normalizeProfile(rawProfiles[i], i);
      if (!parsed || seenIds.has(parsed.id)) continue;
      seenIds.add(parsed.id);
      profiles.push(parsed);
    }

    if (profiles.length === 0) continue;

    const requestedActive = readCleanString(
      rawClub.activeProfileId,
      DEFAULT_ROLE_WEIGHT_PROFILE_ID,
      64,
    );
    const activeProfileId =
      requestedActive === DEFAULT_ROLE_WEIGHT_PROFILE_ID || seenIds.has(requestedActive)
        ? requestedActive
        : DEFAULT_ROLE_WEIGHT_PROFILE_ID;

    clubs[cleanClubKey] = { activeProfileId, profiles };
  }

  return { version: 1, clubs };
}

export function readRoleWeightProfilesStore(
  storage?: StorageLike | null,
): StoredRoleWeightProfiles {
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  if (!resolved) return { version: 1, clubs: {} };
  try {
    const raw = resolved.getItem(ROLE_WEIGHT_PROFILES_STORAGE_KEY);
    if (!raw) return { version: 1, clubs: {} };
    return normalizeRoleWeightProfilesStore(JSON.parse(raw));
  } catch {
    return { version: 1, clubs: {} };
  }
}

const sameTabListenersByStorage = new WeakMap<StorageLike, Set<() => void>>();

function notifySameTabRoleWeightListeners(storage: StorageLike | null): void {
  if (!storage) return;
  const listeners = sameTabListenersByStorage.get(storage);
  if (!listeners || listeners.size === 0) return;
  for (const listener of [...listeners]) {
    listener();
  }
}

export function subscribeRoleWeightProfilesUpdates(
  listener: () => void,
  storage?: StorageLike | null,
): () => void {
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  let unsubSameTab = () => {};
  if (resolved) {
    let listeners = sameTabListenersByStorage.get(resolved);
    if (!listeners) {
      listeners = new Set();
      sameTabListenersByStorage.set(resolved, listeners);
    }
    listeners.add(listener);
    const targetListeners = listeners;
    unsubSameTab = () => {
      targetListeners.delete(listener);
      if (targetListeners.size === 0) {
        sameTabListenersByStorage.delete(resolved);
      }
    };
  }
  const unsubCrossTab =
    resolved && !isMemoryStorage(resolved)
      ? subscribeCrossTabStore('roleWeightProfiles', () => listener())
      : () => {};
  return () => {
    unsubSameTab();
    unsubCrossTab();
  };
}

export function writeRoleWeightProfilesStore(
  store: StoredRoleWeightProfiles,
  storage?: StorageLike | null,
): StorageWriteResult {
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  const normalized = normalizeRoleWeightProfilesStore(store);
  const result = writeJsonStorage(ROLE_WEIGHT_PROFILES_STORAGE_KEY, normalized, resolved);
  if (result.ok) {
    notifySameTabRoleWeightListeners(resolved);
    if (!isMemoryStorage(resolved)) {
      publishCrossTabUpdate('roleWeightProfiles');
    }
  }
  return result;
}

export function getClubRoleWeightState(
  store: StoredRoleWeightProfiles,
  clubKey: string,
): ClubRoleWeightProfilesState {
  const cleanKey = clubKey.trim() || 'general';
  return (
    store.clubs[cleanKey] ?? {
      activeProfileId: DEFAULT_ROLE_WEIGHT_PROFILE_ID,
      profiles: [],
    }
  );
}

export function getActiveRoleWeightMapForClub(
  store: StoredRoleWeightProfiles,
  clubKey: string,
): RoleWeightOverridesMap {
  const clubState = getClubRoleWeightState(store, clubKey);
  if (clubState.activeProfileId === DEFAULT_ROLE_WEIGHT_PROFILE_ID) {
    return {};
  }
  const active = clubState.profiles.find((p) => p.id === clubState.activeProfileId);
  return active ? active.roles : {};
}

export function exportRoleWeightProfileJson(profile: {
  name: string;
  roles: Record<string, RoleAttributeWeightMap>;
}): string {
  const payload: ExportedRoleWeightProfilePayload = {
    schemaVersion: 1,
    kind: 'fm27_role_weight_profile',
    name: readCleanString(profile.name, 'Custom Role Weights', MAX_ROLE_WEIGHT_PROFILE_NAME_LENGTH),
    roles: normalizeRolesRecord(profile.roles),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseImportedRoleWeightProfileJson(rawJson: string): RoleWeightImportResult {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { ok: false, error: 'Paste or upload a JSON role weight profile to import.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax. Check commas, quotes, and braces.' };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: 'Imported profile must be a JSON object.' };
  }

  if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== 1) {
    return {
      ok: false,
      error: `Unsupported profile schema version (${String(parsed.schemaVersion)}). Expected version 1.`,
    };
  }

  if (parsed.kind !== undefined && parsed.kind !== 'fm27_role_weight_profile') {
    return {
      ok: false,
      error: 'Unrecognized JSON file type. Expected an FM27 Role Weight Profile export.',
    };
  }

  if (!isRecord(parsed.roles)) {
    return {
      ok: false,
      error: 'Profile JSON must include a "roles" object keyed by "in::<Role>" or "out::<Role>".',
    };
  }

  // Explicitly reject hidden attributes or CA/PA keys rather than silently importing them.
  for (const [roleKey, rawWeights] of Object.entries(parsed.roles)) {
    if (!isValidRoleKey(roleKey)) {
      return {
        ok: false,
        error: `Invalid role key "${roleKey}". Keys must start with "in::" or "out::".`,
      };
    }
    if (!isRecord(rawWeights)) {
      return {
        ok: false,
        error: `Role "${roleKey}" weights must be an object of visible attribute numbers (0–5).`,
      };
    }
    for (const [attrKey, rawVal] of Object.entries(rawWeights)) {
      if (FORBIDDEN_HIDDEN_KEY_RE.test(attrKey)) {
        return {
          ok: false,
          error: `Blocked unsupported field "${attrKey}". Only visible 1–20 FM27 attributes are allowed.`,
        };
      }
      if (!VISIBLE_ATTR_KEY_SET.has(attrKey)) {
        return {
          ok: false,
          error: `Unknown attribute key "${attrKey}" in "${roleKey}". Use canonical visible FM27 attribute keys.`,
        };
      }
      if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) {
        return {
          ok: false,
          error: `Weight for "${attrKey}" in "${roleKey}" must be a finite number between 0 and 5.`,
        };
      }
    }
  }

  const normalizedRoles = normalizeRolesRecord(parsed.roles);
  if (Object.keys(normalizedRoles).length === 0) {
    return {
      ok: false,
      error: 'Imported profile contains no roles with positive attribute weights.',
    };
  }

  const name = readCleanString(
    parsed.name,
    'Imported Role Profile',
    MAX_ROLE_WEIGHT_PROFILE_NAME_LENGTH,
  );

  return {
    ok: true,
    profile: { name, roles: normalizedRoles },
  };
}
