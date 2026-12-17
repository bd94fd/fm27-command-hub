/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Compact localStorage persistence for the Matchday Touchline Companion:
 * checklist progress keyed by (saveDate, nextFixture) and wake-lock preference.
 */

import { publishCrossTabUpdate } from '../services/crossTabSync';
import { resolveBrowserStorage, writeJsonStorage, type StorageLike } from './browserStorage';

export const FM27_MATCHDAY_COMPANION_KEY = 'fm27_command_hub_matchday_companion_v1';
const MAX_STORED_FIXTURES = 5;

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

export function loadMatchdayCompanionState(): PersistedMatchdayCompanionState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return emptyCompanionState();
  }
  try {
    const raw = window.localStorage.getItem(FM27_MATCHDAY_COMPANION_KEY);
    if (!raw) return emptyCompanionState();
    const parsed = JSON.parse(raw) as Partial<PersistedMatchdayCompanionState>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return emptyCompanionState();
    }
    const checkedByFixture: Record<string, Record<string, boolean>> = {};
    if (
      parsed.checkedByFixture &&
      typeof parsed.checkedByFixture === 'object' &&
      !Array.isArray(parsed.checkedByFixture)
    ) {
      for (const [fixtureKey, map] of Object.entries(parsed.checkedByFixture)) {
        if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
        const cleanMap: Record<string, boolean> = {};
        for (const [itemId, val] of Object.entries(map)) {
          if (val === true) cleanMap[itemId] = true;
        }
        if (Object.keys(cleanMap).length > 0) {
          checkedByFixture[fixtureKey] = cleanMap;
        }
      }
    }
    const fixtureOrder = Array.isArray(parsed.fixtureOrder)
      ? parsed.fixtureOrder.filter(
          (k): k is string => typeof k === 'string' && Boolean(checkedByFixture[k]),
        )
      : Object.keys(checkedByFixture);

    return {
      checkedByFixture,
      fixtureOrder,
      wakeLockEnabled: Boolean(parsed.wakeLockEnabled),
    };
  } catch {
    return emptyCompanionState();
  }
}

export function saveMatchdayCompanionState(
  state: PersistedMatchdayCompanionState,
  storage: Pick<StorageLike, 'setItem'> | null = resolveBrowserStorage(),
): boolean {
  const order = state.fixtureOrder
    .filter((key) => {
      const items = state.checkedByFixture[key];
      return Boolean(items && Object.values(items).some(Boolean));
    })
    .slice(-MAX_STORED_FIXTURES);

  const prunedChecked: Record<string, Record<string, boolean>> = {};
  for (const key of order) {
    const items = state.checkedByFixture[key];
    if (!items) continue;
    const trueOnly: Record<string, boolean> = {};
    for (const [id, checked] of Object.entries(items)) {
      if (checked) trueOnly[id] = true;
    }
    if (Object.keys(trueOnly).length > 0) {
      prunedChecked[key] = trueOnly;
    }
  }

  const result = writeJsonStorage(
    FM27_MATCHDAY_COMPANION_KEY,
    {
      checkedByFixture: prunedChecked,
      fixtureOrder: order,
      wakeLockEnabled: Boolean(state.wakeLockEnabled),
    },
    storage,
  );
  if (result.ok) {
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
