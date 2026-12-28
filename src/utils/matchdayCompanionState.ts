/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Compact localStorage persistence for the Matchday Touchline Companion:
 * checklist progress keyed by (saveDate, nextFixture) and wake-lock preference.
 */

import { publishCrossTabUpdate } from '../services/crossTabSync';
import {
  isMemoryStorage,
  resolveBrowserStorage,
  writeJsonStorage,
  type ReadonlyStorage,
  type StorageLike,
} from './browserStorage';
import { isSafeRecordKey } from './storeSchemaGuards';

export const FM27_MATCHDAY_COMPANION_KEY = 'fm27_command_hub_matchday_companion_v1';
export const MAX_STORED_MATCHDAY_FIXTURES = 5;
const MAX_STORED_FIXTURES = MAX_STORED_MATCHDAY_FIXTURES;

export interface PersistedMatchdayCompanionState {
  checkedByFixture: Record<string, Record<string, boolean>>;
  fixtureOrder: string[];
  wakeLockEnabled: boolean;
}

export function buildMatchdayFixtureKey(saveDate: string, nextFixture: string): string {
  const safeDate = (saveDate || '--').trim() || '--';
  const safeFixture = (nextFixture || '--').trim() || '--';
  return `${safeDate}::${safeFixture}`;
}

function emptyCompanionState(): PersistedMatchdayCompanionState {
  return {
    checkedByFixture: {},
    fixtureOrder: [],
    wakeLockEnabled: false,
  };
}

export function normalizeMatchdayCompanionState(raw: unknown): PersistedMatchdayCompanionState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return emptyCompanionState();
  }
  const parsed = raw as Partial<PersistedMatchdayCompanionState>;
  const checkedByFixture: Record<string, Record<string, boolean>> = {};
  if (
    parsed.checkedByFixture &&
    typeof parsed.checkedByFixture === 'object' &&
    !Array.isArray(parsed.checkedByFixture)
  ) {
    for (const [fixtureKey, map] of Object.entries(parsed.checkedByFixture)) {
      if (
        !isSafeRecordKey(fixtureKey) ||
        !isSafeRecordKey(fixtureKey.trim()) ||
        !map ||
        typeof map !== 'object' ||
        Array.isArray(map)
      ) {
        continue;
      }
      const cleanMap: Record<string, boolean> = {};
      for (const [itemId, val] of Object.entries(map)) {
        if (val === true && isSafeRecordKey(itemId) && isSafeRecordKey(itemId.trim())) {
          cleanMap[itemId] = true;
        }
      }
      if (Object.keys(cleanMap).length > 0) {
        checkedByFixture[fixtureKey] = cleanMap;
      }
    }
  }
  const fixtureOrder = (
    Array.isArray(parsed.fixtureOrder)
      ? parsed.fixtureOrder.filter(
          (k): k is string =>
            typeof k === 'string' && isSafeRecordKey(k) && Object.hasOwn(checkedByFixture, k),
        )
      : Object.keys(checkedByFixture)
  ).slice(-MAX_STORED_FIXTURES);

  const prunedChecked: Record<string, Record<string, boolean>> = {};
  for (const key of fixtureOrder) {
    if (Object.hasOwn(checkedByFixture, key)) prunedChecked[key] = checkedByFixture[key];
  }

  return {
    checkedByFixture: prunedChecked,
    fixtureOrder,
    wakeLockEnabled: Boolean(parsed.wakeLockEnabled),
  };
}

export function loadMatchdayCompanionState(
  storage: ReadonlyStorage | null = resolveBrowserStorage(),
): PersistedMatchdayCompanionState {
  if (!storage) {
    return emptyCompanionState();
  }
  try {
    const raw = storage.getItem(FM27_MATCHDAY_COMPANION_KEY);
    if (!raw) return emptyCompanionState();
    return normalizeMatchdayCompanionState(JSON.parse(raw));
  } catch {
    return emptyCompanionState();
  }
}

export function saveMatchdayCompanionState(
  state: PersistedMatchdayCompanionState,
  storage: Pick<StorageLike, 'setItem'> | null = resolveBrowserStorage(),
): boolean {
  const normalized = normalizeMatchdayCompanionState(state);
  const result = writeJsonStorage(FM27_MATCHDAY_COMPANION_KEY, normalized, storage);
  if (result.ok && !isMemoryStorage(storage)) {
    publishCrossTabUpdate('matchdayCompanion');
  }
  return result.ok;
}

export function toggleMatchdayChecklistItem(
  state: PersistedMatchdayCompanionState,
  fixtureKey: string,
  itemId: string,
): PersistedMatchdayCompanionState {
  const prevFixture = state.checkedByFixture[fixtureKey] ?? {};
  const nextVal = !prevFixture[itemId];
  const nextFixtureMap: Record<string, boolean> = { ...prevFixture };
  if (nextVal) {
    nextFixtureMap[itemId] = true;
  } else {
    delete nextFixtureMap[itemId];
  }

  const nextCheckedByFixture = { ...state.checkedByFixture };
  const nextOrder = state.fixtureOrder.filter((k) => k !== fixtureKey);

  if (Object.keys(nextFixtureMap).length > 0) {
    nextCheckedByFixture[fixtureKey] = nextFixtureMap;
    nextOrder.push(fixtureKey);
  } else {
    delete nextCheckedByFixture[fixtureKey];
  }

  return {
    checkedByFixture: nextCheckedByFixture,
    fixtureOrder: nextOrder.slice(-MAX_STORED_FIXTURES),
    wakeLockEnabled: state.wakeLockEnabled,
  };
}

export function clearMatchdayChecklistForFixture(
  state: PersistedMatchdayCompanionState,
  fixtureKey: string,
): PersistedMatchdayCompanionState {
  if (!state.checkedByFixture[fixtureKey]) return state;
  const nextCheckedByFixture = { ...state.checkedByFixture };
  delete nextCheckedByFixture[fixtureKey];
  return {
    checkedByFixture: nextCheckedByFixture,
    fixtureOrder: state.fixtureOrder.filter((k) => k !== fixtureKey),
    wakeLockEnabled: state.wakeLockEnabled,
  };
}

export function restoreMatchdayChecklistForFixture(
  state: PersistedMatchdayCompanionState,
  fixtureKey: string,
  checkedItems: Record<string, boolean>,
): PersistedMatchdayCompanionState {
  const trueOnly: Record<string, boolean> = {};
  for (const [id, checked] of Object.entries(checkedItems)) {
    if (checked) trueOnly[id] = true;
  }
  if (Object.keys(trueOnly).length === 0) return state;
  const nextOrder = state.fixtureOrder.filter((k) => k !== fixtureKey);
  nextOrder.push(fixtureKey);
  return {
    checkedByFixture: {
      ...state.checkedByFixture,
      [fixtureKey]: trueOnly,
    },
    fixtureOrder: nextOrder.slice(-MAX_STORED_FIXTURES),
    wakeLockEnabled: state.wakeLockEnabled,
  };
}
