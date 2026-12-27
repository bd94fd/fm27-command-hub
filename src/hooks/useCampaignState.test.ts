/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {
  FM27_STORAGE_KEY,
  FM27_TRACKED_TARGETS_KEY,
  type FmHubPersistedState,
} from '../services/fmStorage.ts';
import { resetCrossTabSyncForTests } from '../services/crossTabSync.ts';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache.ts';
import { subscribeFeedback, type FeedbackMessage } from '../utils/feedbackBus.ts';
import type { PlayerRecord } from '../types/fm27.ts';
import type { RecruitmentTarget } from '../types/fmSave.ts';
import type { HydratedSaveState } from '../utils/fmSaveHydrator.ts';
import { useCampaignState } from './useCampaignState.ts';
import { useSavePersistence } from './useSavePersistence.ts';

interface HookDispatcher {
  useState: <T>(initial: T | (() => T)) => [T, (next: T | ((prev: T) => T)) => void];
  useMemo: <T>(factory: () => T, deps?: readonly unknown[]) => T;
  useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => T;
  useRef: <T>(initial: T) => { current: T };
  useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => void;
}

interface ReactInternals {
  H: HookDispatcher | null;
}

function getReactInternals(): ReactInternals {
  const rec = React as unknown as Record<string, unknown>;
  const internals = rec.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE as
    ReactInternals | undefined;
  if (!internals) {
    throw new Error('React 19 client internals unavailable for hook harness');
  }
  return internals;
}

function depsChanged(
  prev: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

/**
 * Minimal synchronous React hook runner for Node unit tests (no jsdom required).
 * Implements useState, useMemo, useCallback, useRef, and useEffect with exact
 * Object.is dependency semantics so hook memoization and effect firing can be
 * asserted directly across state updates.
 */
function createHookHarness<TResult>(renderHook: () => TResult) {
  const slots: unknown[] = [];
  const effectCleanups = new Map<number, (() => void) | void>();
  let pendingEffects: Array<{ idx: number; effect: () => void | (() => void) }> = [];
  let cursor = 0;
  let currentResult!: TResult;

  const dispatcher: HookDispatcher = {
    useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
      const idx = cursor++;
      if (idx >= slots.length) {
        const value = typeof initial === 'function' ? (initial as () => T)() : initial;
        slots.push(value);
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = slots[idx] as T;
        slots[idx] = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      };
      return [slots[idx] as T, setState];
    },
    useMemo<T>(factory: () => T, deps?: readonly unknown[]): T {
      const idx = cursor++;
      const existing = slots[idx] as { value: T; deps?: readonly unknown[] } | undefined;
      if (existing && !depsChanged(existing.deps, deps)) {
        return existing.value;
      }
      const value = factory();
      slots[idx] = { value, deps };
      return value;
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]): T {
      const idx = cursor++;
      const existing = slots[idx] as { fn: T; deps?: readonly unknown[] } | undefined;
      if (existing && !depsChanged(existing.deps, deps)) {
        return existing.fn;
      }
      slots[idx] = { fn, deps };
      return fn;
    },
    useRef<T>(initial: T): { current: T } {
      const idx = cursor++;
      if (idx >= slots.length) {
        slots.push({ current: initial });
      }
      return slots[idx] as { current: T };
    },
    useEffect(effect: () => void | (() => void), deps?: readonly unknown[]) {
      const idx = cursor++;
      const existing = slots[idx] as { deps?: readonly unknown[] } | undefined;
      if (!existing || depsChanged(existing.deps, deps)) {
        slots[idx] = { deps };
        pendingEffects.push({ idx, effect });
      }
    },
  };

  const render = (): TResult => {
    const internals = getReactInternals();
    const prevDispatcher = internals.H;
    cursor = 0;
    pendingEffects = [];
    internals.H = dispatcher;
    try {
      currentResult = renderHook();
    } finally {
      internals.H = prevDispatcher;
    }
    for (const pending of pendingEffects) {
      const prevCleanup = effectCleanups.get(pending.idx);
      if (typeof prevCleanup === 'function') prevCleanup();
      effectCleanups.set(pending.idx, pending.effect());
    }
    return currentResult;
  };

  const unmount = () => {
    for (const cleanup of effectCleanups.values()) {
      if (typeof cleanup === 'function') cleanup();
    }
    effectCleanups.clear();
  };

  return { render, unmount };
}

test('updating trackedTargets in useCampaignState keeps snapshot reference stable and triggers zero autosaves', async () => {
  const storageMap = new Map<string, string>();
  const savedKeys: string[] = [];
  const timers = new Map<number, () => void>();
  let nextTimerId = 1;

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  const prevDocument = (globalThis as unknown as { document?: unknown }).document;

  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, val: string) => {
        savedKeys.push(key);
        storageMap.set(key, val);
      },
      removeItem: (key: string) => storageMap.delete(key),
      clear: () => storageMap.clear(),
    },
    setTimeout: (fn: () => void) => {
      const id = nextTimerId++;
      timers.set(id, fn);
      return id;
    },
    clearTimeout: (id: number) => {
      timers.delete(id);
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as unknown as { document: unknown }).document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const flushTimers = () => {
    const callbacks = Array.from(timers.values());
    timers.clear();
    for (const cb of callbacks) cb();
  };

  let persistedCallbacks = 0;
  const harness = createHookHarness(() => {
    const owner = useCampaignState();
    useSavePersistence({
      snapshot: owner.snapshot,
      onRestore: owner.restoreSnapshot,
      onJourneyReport: () => {},
      onPersisted: () => {
        persistedCallbacks += 1;
      },
    });
    return owner;
  });

  try {
    const initial = harness.render();
    // Allow the cold-start IndexedDB recency check microtask to open the autosave gate.
    await new Promise((r) => setTimeout(r, 10));
    // Re-render once with a persisted player + date edit so we establish an active baseline snapshot.
    initial.setPlayers([
      { id: 'p1', name: 'Mbey Epolo', position: 'ST (C)' } as unknown as PlayerRecord,
    ]);
    initial.setSaveDate('18/09/2027');
    const afterBaselineEdit = harness.render();
    flushTimers();
    await new Promise((r) => setTimeout(r, 10));

    const baselineSnapshot = afterBaselineEdit.snapshot;
    const savesBeforeToggle = savedKeys.filter((k) => k === FM27_STORAGE_KEY).length;
    assert.equal(savesBeforeToggle, 1, 'persisted field edit should trigger one autosave');

    const trackedTarget: RecruitmentTarget = {
      uid: 9001,
      name: 'Lucas Janssens',
      age: 21,
      nationality: 'Belgium',
      primaryPosition: 'AMR',
      isFreeAgent: true,
      contractExpiryMonths: 0,
      demandedWageEur: 350,
      attributes: { pace: 15, acceleration: 15 },
    };

    // Track and then untrack a scouted target.
    afterBaselineEdit.setTrackedTargets([trackedTarget]);
    const afterTrack = harness.render();
    assert.equal(afterTrack.campaign.trackedTargets.length, 1);
    assert.equal(
      Object.is(afterTrack.snapshot, baselineSnapshot),
      true,
      'tracking a scout target must not change snapshot reference',
    );
    assert.equal(timers.size, 0, 'tracking a scout target must not schedule an autosave timer');

    afterTrack.setTrackedTargets([]);
    const afterUntrack = harness.render();
    assert.equal(afterUntrack.campaign.trackedTargets.length, 0);
    assert.equal(
      Object.is(afterUntrack.snapshot, baselineSnapshot),
      true,
      'untracking a scout target must not change snapshot reference',
    );
    flushTimers();
    await new Promise((r) => setTimeout(r, 10));

    const savesAfterToggles = savedKeys.filter((k) => k === FM27_STORAGE_KEY).length;
    assert.equal(
      savesAfterToggles,
      savesBeforeToggle,
      'toggling trackedTargets must invoke savePersistedFmState zero times',
    );
    assert.equal(persistedCallbacks, 1);

    // Confirm a real persisted campaign edit still updates snapshot and triggers autosave.
    afterUntrack.setSaveDate('25/09/2027');
    const afterSecondEdit = harness.render();
    assert.equal(Object.is(afterSecondEdit.snapshot, baselineSnapshot), false);
    assert.equal(afterSecondEdit.snapshot.saveDate, '25/09/2027');
    flushTimers();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(
      savedKeys.filter((k) => k === FM27_STORAGE_KEY).length,
      savesBeforeToggle + 1,
      'persisted campaign edits must continue to trigger autosave',
    );
  } finally {
    harness.unmount();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
    if (prevDocument === undefined) {
      delete (globalThis as unknown as { document?: unknown }).document;
    } else {
      (globalThis as unknown as { document?: unknown }).document = prevDocument;
    }
  }
});

test('R196: useCampaignState preserves per-formation customSlotsByShape across formation switches', () => {
  const harness = createHookHarness(() => useCampaignState());
  try {
    const initial = harness.render();
    assert.equal(initial.campaign.activeShape, '4-3-3 DM Wide');
    assert.deepEqual(initial.campaign.customSlots, []);

    const slots433 = [
      { slotId: 'ST', playerId: 'p12', ipRole: 'Poacher', oopRole: 'Tracking Centre Forward' },
    ];
    initial.setCustomSlots(slots433);
    const after433Edit = harness.render();
    assert.deepEqual(after433Edit.campaign.customSlots, slots433);
    assert.deepEqual(after433Edit.campaign.customSlotsByShape['4-3-3 DM Wide'], slots433);

    // Switch to 4-2-3-1 DM AM Wide: starts empty, preserves 4-3-3 DM Wide draft
    after433Edit.setActiveShape('4-2-3-1 DM AM Wide');
    const afterSwitch4231 = harness.render();
    assert.equal(afterSwitch4231.campaign.activeShape, '4-2-3-1 DM AM Wide');
    assert.deepEqual(afterSwitch4231.campaign.customSlots, []);
    assert.deepEqual(afterSwitch4231.campaign.customSlotsByShape['4-3-3 DM Wide'], slots433);

    const slots4231 = [
      {
        slotId: 'AMC',
        playerId: 'p8',
        ipRole: 'Advanced Playmaker',
        oopRole: 'Tracking Attacking Midfielder',
      },
    ];
    afterSwitch4231.setCustomSlots(slots4231);
    const after4231Edit = harness.render();
    assert.deepEqual(after4231Edit.campaign.customSlots, slots4231);
    assert.deepEqual(after4231Edit.campaign.customSlotsByShape['4-2-3-1 DM AM Wide'], slots4231);

    // Switch back to 4-3-3 DM Wide: restores 4-3-3 DM Wide custom slots intact
    after4231Edit.setActiveShape('4-3-3 DM Wide');
    const backTo433 = harness.render();
    assert.equal(backTo433.campaign.activeShape, '4-3-3 DM Wide');
    assert.deepEqual(backTo433.campaign.customSlots, slots433);
    assert.deepEqual(backTo433.campaign.customSlotsByShape['4-2-3-1 DM AM Wide'], slots4231);
  } finally {
    harness.unmount();
  }
});

test('R333: Analyst Sandbox Only isolates edits in memory, keeps snapshot bound to committed state, and supports commit/discard/reset', () => {
  const harness = createHookHarness(() => useCampaignState());
  try {
    const initial = harness.render();
    initial.setClubName('Arsenal');
    initial.updateTacticPresetInstructions('home', {
      mentality: 'Positive',
      teamInstructions: {
        inPossession: ['Shorter Passing'],
        inTransition: ['Counter-Press'],
        outOfPossession: ['High Press'],
      },
    });
    const committed = harness.render();
    const committedSnapshot = committed.snapshot;
    const committedHome = committedSnapshot.customTacticPresets.find((p) => p.id === 'home');
    assert.equal(committedHome?.mentality, 'Positive');
    assert.equal(committed.sandboxDraftChangeCount, 0);

    // Enable Analyst Sandbox Only
    committed.setApplyToAnalystOnly(true);
    const sandboxStart = harness.render();
    assert.equal(sandboxStart.campaign.applyToAnalystOnly, true);
    assert.equal(sandboxStart.sandboxDraftChangeCount, 0);
    assert.equal(
      Object.is(sandboxStart.snapshot, committedSnapshot),
      true,
      'enabling sandbox mode must not alter persisted snapshot reference',
    );

    // Edit slots & preset instructions inside sandbox
    sandboxStart.setCustomSlots([
      {
        slotId: 'ST',
        playerId: 'p9',
        ipRole: 'Channel Forward',
        oopRole: 'Central Outlet Centre Forward',
      },
    ]);
    sandboxStart.updateTacticPresetInstructions('home', {
      mentality: 'Attacking',
      teamInstructions: {
        inPossession: ['More Direct Passing', 'Higher Tempo'],
        inTransition: ['Counter-Attack'],
        outOfPossession: ['Low Block'],
      },
    });
    const afterSandboxEdits = harness.render();
    assert.equal(afterSandboxEdits.sandboxDraftChangeCount, 2);
    assert.equal(afterSandboxEdits.campaign.customSlots.length, 1);
    const draftHome = afterSandboxEdits.campaign.customTacticPresets.find((p) => p.id === 'home');
    assert.equal(draftHome?.mentality, 'Attacking');
    assert.deepEqual(draftHome?.teamInstructions?.inPossession, [
      'More Direct Passing',
      'Higher Tempo',
    ]);

    // Persisted snapshot MUST stay unchanged (simulating page reload restores committed presets)
    assert.equal(
      Object.is(afterSandboxEdits.snapshot, committedSnapshot),
      true,
      'sandbox edits must never mutate persisted snapshot',
    );
    const persistedHome = afterSandboxEdits.snapshot.customTacticPresets.find(
      (p) => p.id === 'home',
    );
    assert.equal(persistedHome?.mentality, 'Positive');
    assert.deepEqual(persistedHome?.teamInstructions?.inPossession, ['Shorter Passing']);
    assert.deepEqual(afterSandboxEdits.snapshot.customSlots, []);

    // Discard Draft restores committed values immediately
    afterSandboxEdits.discardSandboxDraft();
    const afterDiscard = harness.render();
    assert.equal(afterDiscard.sandboxDraftChangeCount, 0);
    assert.deepEqual(afterDiscard.campaign.customSlots, []);
    assert.equal(
      afterDiscard.campaign.customTacticPresets.find((p) => p.id === 'home')?.mentality,
      'Positive',
    );

    // Make a new sandbox edit and Commit to Preset -> persists to snapshot
    afterDiscard.updateTacticPresetInstructions('home', { mentality: 'Cautious' });
    const afterSecondEdit = harness.render();
    assert.equal(afterSecondEdit.sandboxDraftChangeCount, 1);
    assert.equal(
      afterSecondEdit.snapshot.customTacticPresets.find((p) => p.id === 'home')?.mentality,
      'Positive',
    );

    afterSecondEdit.commitSandboxDraft();
    const afterCommit = harness.render();
    assert.equal(afterCommit.sandboxDraftChangeCount, 0);
    assert.equal(
      afterCommit.snapshot.customTacticPresets.find((p) => p.id === 'home')?.mentality,
      'Cautious',
    );

    // Switching clubs clears active sandbox draft and exits sandbox mode
    afterCommit.updateTacticPresetInstructions('home', { mentality: 'Very Attacking' });
    const dirtyBeforeSwitch = harness.render();
    assert.equal(dirtyBeforeSwitch.sandboxDraftChangeCount, 1);

    dirtyBeforeSwitch.setClubName('Brighton');
    const afterClubSwitch = harness.render();
    assert.equal(afterClubSwitch.campaign.applyToAnalystOnly, false);
    assert.equal(afterClubSwitch.sandboxDraftChangeCount, 0);
    assert.equal(
      afterClubSwitch.campaign.customTacticPresets.find((p) => p.id === 'home')?.mentality,
      'Cautious',
    );
  } finally {
    harness.unmount();
  }
});

test('R411: useCampaignState sandbox baseline deep-clones tactics, handles updater/no-op branches, and invalidates draft on hydrated save changes', () => {
  const harness = createHookHarness(() => useCampaignState());
  try {
    const initial = harness.render();

    // commitSandboxDraft and discardSandboxDraft are safe no-ops when sandbox mode is inactive
    initial.commitSandboxDraft();
    initial.discardSandboxDraft();
    const afterInactiveOps = harness.render();
    assert.equal(afterInactiveOps.campaign.applyToAnalystOnly, false);
    assert.equal(afterInactiveOps.sandboxDraftChangeCount, 0);

    // Seed committed shape, custom slots, customSlotsByShape, and preset instructions
    afterInactiveOps.setClubName('KVV Zelzate');
    afterInactiveOps.setCustomSlots([
      {
        slotId: 'ST',
        playerId: 'p1',
        ipRole: 'Poacher',
        oopRole: 'Pressing Centre Forward',
      },
    ]);
    afterInactiveOps.updateTacticPresetInstructions('home', {
      mentality: 'Balanced',
      teamInstructions: {
        inPossession: ['Play Out of Defence'],
        inTransition: ['Counter-Press'],
        outOfPossession: ['Mid Block'],
      },
    });
    const seeded = harness.render();

    // No-op when setting applyToAnalystOnly to its current value (false)
    seeded.setApplyToAnalystOnly(false);
    const stillOff = harness.render();
    assert.equal(stillOff.campaign.applyToAnalystOnly, false);

    // Functional updater toggles sandbox mode ON -> triggers buildSandboxBaseline deep clone
    stillOff.setApplyToAnalystOnly((prev) => !prev);
    const sandboxOn = harness.render();
    assert.equal(sandboxOn.campaign.applyToAnalystOnly, true);
    assert.equal(sandboxOn.sandboxDraftChangeCount, 0);
    assert.notEqual(
      sandboxOn.campaign.customSlots,
      sandboxOn.snapshot.customSlots,
      'buildSandboxBaseline must clone customSlots array',
    );
    assert.notEqual(
      sandboxOn.campaign.customSlots[0],
      sandboxOn.snapshot.customSlots[0],
      'buildSandboxBaseline must clone customSlot objects',
    );
    const draftHome = sandboxOn.campaign.customTacticPresets.find((p) => p.id === 'home');
    const committedHome = sandboxOn.snapshot.customTacticPresets.find((p) => p.id === 'home');
    assert.notEqual(
      draftHome?.teamInstructions?.inPossession,
      committedHome?.teamInstructions?.inPossession,
      'buildSandboxBaseline must clone preset teamInstructions arrays',
    );

    // Changing shape inside sandbox updates draft activeShape & editCount without altering snapshot
    sandboxOn.setActiveShape('4-2-3-1 DM AM Wide');
    const shaped = harness.render();
    assert.equal(shaped.campaign.activeShape, '4-2-3-1 DM AM Wide');
    assert.equal(shaped.snapshot.activeShape, '4-3-3 DM Wide');
    assert.equal(shaped.sandboxDraftChangeCount, 1);

    // Setting same clubName via functional updater preserves active sandbox draft
    shaped.setClubName((prev) => prev);
    const sameClub = harness.render();
    assert.equal(sameClub.campaign.applyToAnalystOnly, true);
    assert.equal(sameClub.sandboxDraftChangeCount, 1);

    // Toggling applyToAnalystOnly OFF via functional updater clears sandbox draft and restores committed shape
    sameClub.setApplyToAnalystOnly((prev) => !prev);
    const toggledOff = harness.render();
    assert.equal(toggledOff.campaign.applyToAnalystOnly, false);
    assert.equal(toggledOff.sandboxDraftChangeCount, 0);
    assert.equal(toggledOff.campaign.activeShape, '4-3-3 DM Wide');

    // Re-enable sandbox, edit shape, then load a new hydrated save -> must invalidate draft & exit sandbox
    toggledOff.setApplyToAnalystOnly(true);
    const reEnabled = harness.render();
    reEnabled.setActiveShape('4-2-3-1 DM AM Wide');
    const dirtyBeforeHydrate = harness.render();
    assert.equal(dirtyBeforeHydrate.sandboxDraftChangeCount, 1);

    const saveA = { saveDateLabel: '01/09/2027' } as unknown as HydratedSaveState;
    dirtyBeforeHydrate.setHydratedFmSave(saveA);
    const afterHydrateA = harness.render();
    assert.equal(afterHydrateA.campaign.hydratedFmSave, saveA);
    assert.equal(afterHydrateA.campaign.applyToAnalystOnly, false);
    assert.equal(afterHydrateA.sandboxDraftChangeCount, 0);
    assert.equal(afterHydrateA.campaign.activeShape, '4-3-3 DM Wide');

    // Re-enable sandbox, verify setting the same save reference preserves sandbox mode
    afterHydrateA.setApplyToAnalystOnly(true);
    const sandboxWithSaveA = harness.render();
    sandboxWithSaveA.setActiveShape('4-2-3-1 DM AM Wide');
    const dirtyWithSaveA = harness.render();
    dirtyWithSaveA.setHydratedFmSave((prev) => prev);
    const afterSameSave = harness.render();
    assert.equal(afterSameSave.campaign.applyToAnalystOnly, true);
    assert.equal(afterSameSave.sandboxDraftChangeCount, 1);

    // Clearing hydratedFmSave back to null must also invalidate sandbox draft & exit sandbox mode
    afterSameSave.setHydratedFmSave(null);
    const afterClearSave = harness.render();
    assert.equal(afterClearSave.campaign.hydratedFmSave, null);
    assert.equal(afterClearSave.campaign.applyToAnalystOnly, false);
    assert.equal(afterClearSave.sandboxDraftChangeCount, 0);
    assert.equal(afterClearSave.campaign.activeShape, '4-3-3 DM Wide');
  } finally {
    harness.unmount();
  }
});

test('R590: useCampaignState cross-tab trackedTargets listener syncs in normal mode and ignores events in Demo Mode', async () => {
  const storageMap = new Map<string, string>();
  const storageListeners = new Set<(event: StorageEvent) => void>();
  const feedbackEvents: FeedbackMessage[] = [];
  const unsubscribeFeedback = subscribeFeedback((msg) => {
    feedbackEvents.push(msg);
  });

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  resetCrossTabSyncForTests('tab-campaign-state-r590');

  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, val: string) => {
        storageMap.set(key, val);
      },
      removeItem: (key: string) => {
        storageMap.delete(key);
      },
      clear: () => {
        storageMap.clear();
      },
    },
    addEventListener: (type: string, listener: (event: StorageEvent) => void) => {
      if (type === 'storage') storageListeners.add(listener);
    },
    removeEventListener: (type: string, listener: (event: StorageEvent) => void) => {
      if (type === 'storage') storageListeners.delete(listener);
    },
  };

  const dispatchStorageUpdate = (key: string, newValue: string | null) => {
    const event = { key, newValue } as unknown as StorageEvent;
    for (const listener of [...storageListeners]) {
      listener(event);
    }
  };

  const harness = createHookHarness(() => useCampaignState());
  try {
    const initial = harness.render();
    assert.deepEqual(initial.campaign.trackedTargets, []);

    // Wait for dynamic import('../services/crossTabSync') inside useEffect to attach
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(storageListeners.size, 1, 'cross-tab storage listener must be attached');

    const incomingTarget: RecruitmentTarget = {
      uid: 4101,
      name: 'Kobe Peeters',
      age: 20,
      nationality: 'Belgium',
      primaryPosition: 'ST (C)',
      isFreeAgent: false,
      contractExpiryMonths: 14,
      demandedWageEur: 4200,
      attributes: { pace: 15, acceleration: 14, finishing: 15 },
    };
    const serializedTargets = JSON.stringify([incomingTarget]);
    storageMap.set(FM27_TRACKED_TARGETS_KEY, serializedTargets);

    // Normal mode: reloads trackedTargets and emits info notice
    dispatchStorageUpdate(FM27_TRACKED_TARGETS_KEY, serializedTargets);
    const afterNormalSync = harness.render();
    assert.equal(afterNormalSync.campaign.trackedTargets.length, 1);
    assert.equal(afterNormalSync.campaign.trackedTargets[0]?.name, 'Kobe Peeters');
    assert.equal(feedbackEvents.length, 1);
    assert.equal(feedbackEvents[0]?.tone, 'info');
    assert.equal(feedbackEvents[0]?.text, 'Shortlist updated from another tab.');

    // Enter Demo Mode: external trackedTargets updates must be ignored
    afterNormalSync.enterDemoMode({
      ...afterNormalSync.campaign,
      clubName: 'Sample FC',
      trackedTargets: [],
      isDemoMode: true,
    });
    const inDemoMode = harness.render();
    assert.equal(inDemoMode.campaign.isDemoMode, true);
    assert.deepEqual(inDemoMode.campaign.trackedTargets, []);

    const demoIgnoredTarget: RecruitmentTarget = {
      uid: 4102,
      name: 'Niels Vermeulen',
      age: 23,
      nationality: 'Belgium',
      primaryPosition: 'D (C)',
      isFreeAgent: true,
      contractExpiryMonths: 0,
      demandedWageEur: 3100,
      attributes: { pace: 13, acceleration: 13, tackling: 15 },
    };
    const serializedSecond = JSON.stringify([incomingTarget, demoIgnoredTarget]);
    storageMap.set(FM27_TRACKED_TARGETS_KEY, serializedSecond);
    dispatchStorageUpdate(FM27_TRACKED_TARGETS_KEY, serializedSecond);

    const stillDemoMode = harness.render();
    assert.deepEqual(
      stillDemoMode.campaign.trackedTargets,
      [],
      'Demo Mode must ignore external trackedTargets updates',
    );
    assert.equal(feedbackEvents.length, 1, 'Demo Mode must not emit cross-tab shortlist feedback');
  } finally {
    harness.unmount();
    unsubscribeFeedback();
    resetCrossTabSyncForTests();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R590: useCampaignState restoreSnapshot, restoreBackup, clearCampaign, and exitDemoMode update campaign state cleanly', () => {
  const harness = createHookHarness(() => useCampaignState());
  try {
    const initial = harness.render();

    // Seed an active sandbox draft to confirm restoreSnapshot clears it
    initial.setClubName('Pre-Restore FC');
    initial.setApplyToAnalystOnly(true);
    const inSandbox = harness.render();
    inSandbox.setActiveShape('4-2-3-1 DM AM Wide');
    const dirtySandbox = harness.render();
    assert.equal(dirtySandbox.sandboxDraftChangeCount, 1);

    const persistedSnapshot: FmHubPersistedState = {
      version: 3,
      lastSyncedAt: '2027-09-18T10:00:00.000Z',
      syncRevision: 3,
      clubName: 'KVV Zelzate',
      saveDate: '18/09/2027',
      nextFixture: 'vs Lokeren (H)',
      leagueStandingSub: '2nd · 19 pts',
      wageSpend: '£42k/wk',
      balance: '£1.4M',
      players: [
        { id: 'p-1', name: 'Sam Peeters', position: 'DM / M (C)' } as unknown as PlayerRecord,
      ],
      matches: [],
      staff: [],
      recruitmentCases: [],
      shortlists: [],
      hydratedFmSave: null,
      activeShape: '4-3-3 DM Wide',
      customSlots: [],
      customSlotsByShape: {},
    };

    const hydratedStub = { saveDateLabel: '18/09/2027' } as unknown as HydratedSaveState;
    dirtySandbox.restoreSnapshot({ ...persistedSnapshot, hydratedFmSave: hydratedStub });
    const afterRestore = harness.render();
    assert.equal(afterRestore.campaign.clubName, 'KVV Zelzate');
    assert.equal(afterRestore.campaign.saveDate, '18/09/2027');
    assert.equal(afterRestore.campaign.players.length, 1);
    assert.equal(afterRestore.campaign.hydratedFmSave, hydratedStub);
    assert.equal(afterRestore.campaign.activeShape, '4-3-3 DM Wide');
    assert.equal(afterRestore.sandboxDraftChangeCount, 0);

    // restoreSnapshot with replaceNullableFields clears hydratedFmSave while preserving omitted clubName
    afterRestore.restoreSnapshot(
      {
        ...persistedSnapshot,
        clubName: undefined,
        hydratedFmSave: null,
        saveDate: '25/09/2027',
      },
      { replaceNullableFields: true },
    );
    const afterNullableRestore = harness.render();
    assert.equal(afterNullableRestore.campaign.clubName, 'KVV Zelzate');
    assert.equal(afterNullableRestore.campaign.hydratedFmSave, null);
    assert.equal(afterNullableRestore.campaign.saveDate, '25/09/2027');

    // restoreBackup replaces squad, trackedTargets, and exits Demo Mode outright
    afterNullableRestore.enterDemoMode({
      ...afterNullableRestore.campaign,
      clubName: 'Demo Club',
      isDemoMode: true,
    });
    const demoBeforeBackup = harness.render();
    assert.equal(demoBeforeBackup.campaign.isDemoMode, true);

    const backupTarget: RecruitmentTarget = {
      uid: 7777,
      name: 'Bram De Smet',
      age: 22,
      nationality: 'Belgium',
      primaryPosition: 'D (L)',
      isFreeAgent: false,
      contractExpiryMonths: 10,
      demandedWageEur: 2800,
      attributes: { pace: 14, acceleration: 14 },
    };
    const backupState: FmHubPersistedState = {
      ...persistedSnapshot,
      clubName: 'Club Brugge',
      saveDate: '01/11/2027',
      players: [
        { id: 'p-10', name: 'Hans Vanaken', position: 'AM (C)' } as unknown as PlayerRecord,
        { id: 'p-11', name: 'Maxim De Cuyper', position: 'D (L)' } as unknown as PlayerRecord,
      ],
    };
    demoBeforeBackup.restoreBackup(backupState, [backupTarget]);
    const afterBackup = harness.render();
    assert.equal(afterBackup.campaign.isDemoMode, false);
    assert.equal(afterBackup.campaign.clubName, 'Club Brugge');
    assert.equal(afterBackup.campaign.saveDate, '01/11/2027');
    assert.equal(afterBackup.campaign.players.length, 2);
    assert.equal(afterBackup.campaign.trackedTargets.length, 1);
    assert.equal(afterBackup.campaign.trackedTargets[0]?.name, 'Bram De Smet');

    // clearCampaign resets all campaign fields and tracked targets
    afterBackup.clearCampaign();
    const afterClear = harness.render();
    assert.equal(afterClear.campaign.clubName, undefined);
    assert.equal(afterClear.campaign.players.length, 0);
    assert.equal(afterClear.campaign.trackedTargets.length, 0);
    assert.equal(afterClear.campaign.isDemoMode, false);

    // enterDemoMode followed by exitDemoMode clears demo state and resets isDemoMode
    afterClear.enterDemoMode({
      ...afterClear.campaign,
      clubName: 'Sample FC',
      players: [
        { id: 'demo-1', name: 'Demo Striker', position: 'ST (C)' } as unknown as PlayerRecord,
      ],
      isDemoMode: true,
    });
    const inDemo = harness.render();
    assert.equal(inDemo.campaign.isDemoMode, true);
    assert.equal(inDemo.campaign.players.length, 1);

    inDemo.exitDemoMode();
    const afterExitDemo = harness.render();
    assert.equal(afterExitDemo.campaign.isDemoMode, false);
    assert.equal(afterExitDemo.campaign.clubName, undefined);
    assert.equal(afterExitDemo.campaign.players.length, 0);
  } finally {
    harness.unmount();
  }
});

test('R643: setApplyToAnalystOnly skips undo on clean exit, emits idempotent undo on dirty exit, and blocks stale club/save undo', () => {
  const feedbackEvents: FeedbackMessage[] = [];
  const unsubscribeFeedback = subscribeFeedback((msg) => {
    feedbackEvents.push(msg);
  });

  const harness = createHookHarness(() => useCampaignState());
  try {
    const initial = harness.render();
    initial.setClubName('KVV Zelzate');
    const seeded = harness.render();
    assert.equal(seeded.campaign.activeShape, '4-3-3 DM Wide');

    // 1. Clean exit (0 unsaved edits) emits no undo toast
    seeded.setApplyToAnalystOnly(true);
    const cleanOn = harness.render();
    assert.equal(cleanOn.campaign.applyToAnalystOnly, true);
    assert.equal(cleanOn.sandboxDraftChangeCount, 0);

    feedbackEvents.length = 0;
    cleanOn.setApplyToAnalystOnly(false);
    const cleanOff = harness.render();
    assert.equal(cleanOff.campaign.applyToAnalystOnly, false);
    assert.equal(
      feedbackEvents.some((m) => m.action?.label === 'Undo'),
      false,
      'clean sandbox exit with zero edits must not emit an undo toast',
    );

    // 2. Dirty exit emits feedback.undo and restores sandbox mode + draft idempotently
    cleanOff.setApplyToAnalystOnly(true);
    const dirtyOn = harness.render();
    dirtyOn.setActiveShape('4-2-3-1 DM AM Wide');
    const edited = harness.render();
    assert.equal(edited.sandboxDraftChangeCount, 1);
    assert.equal(edited.campaign.activeShape, '4-2-3-1 DM AM Wide');

    feedbackEvents.length = 0;
    edited.setApplyToAnalystOnly(false);
    const dirtyOff = harness.render();
    assert.equal(dirtyOff.campaign.applyToAnalystOnly, false);
    assert.equal(dirtyOff.sandboxDraftChangeCount, 0);
    assert.equal(dirtyOff.campaign.activeShape, '4-3-3 DM Wide');

    const exitUndo = [...feedbackEvents].reverse().find((m) => m.action?.label === 'Undo');
    assert.ok(exitUndo?.action, 'dirty sandbox exit must emit a feedback.undo toast');

    exitUndo.action.run();
    exitUndo.action.run();
    const restored = harness.render();
    assert.equal(restored.campaign.applyToAnalystOnly, true);
    assert.equal(restored.sandboxDraftChangeCount, 1);
    assert.equal(restored.campaign.activeShape, '4-2-3-1 DM AM Wide');

    // 3. Stale club guard: switching club before clicking Undo blocks restoration
    feedbackEvents.length = 0;
    restored.setApplyToAnalystOnly(false);
    const exitedBeforeClubSwitch = harness.render();
    const clubStaleUndo = [...feedbackEvents].reverse().find((m) => m.action?.label === 'Undo');
    assert.ok(clubStaleUndo?.action);

    exitedBeforeClubSwitch.setClubName('Club Brugge');
    const afterClubSwitch = harness.render();
    assert.equal(afterClubSwitch.campaign.clubName, 'Club Brugge');

    clubStaleUndo.action.run();
    const afterStaleClubUndo = harness.render();
    assert.equal(afterStaleClubUndo.campaign.applyToAnalystOnly, false);
    assert.equal(afterStaleClubUndo.sandboxDraftChangeCount, 0);
    assert.equal(afterStaleClubUndo.campaign.activeShape, '4-3-3 DM Wide');

    // 4. Stale save guard: loading a different hydrated save before clicking Undo blocks restoration
    afterStaleClubUndo.setApplyToAnalystOnly(true);
    const beforeSaveEdit = harness.render();
    beforeSaveEdit.setActiveShape('4-2-3-1 DM AM Wide');
    const editedBeforeSave = harness.render();
    assert.equal(editedBeforeSave.sandboxDraftChangeCount, 1);

    feedbackEvents.length = 0;
    editedBeforeSave.setApplyToAnalystOnly(false);
    const exitedBeforeSaveLoad = harness.render();
    const saveStaleUndo = [...feedbackEvents].reverse().find((m) => m.action?.label === 'Undo');
    assert.ok(saveStaleUndo?.action);

    const newSave = { saveDateLabel: '12/10/2027' } as unknown as HydratedSaveState;
    exitedBeforeSaveLoad.setHydratedFmSave(newSave);
    const afterSaveLoad = harness.render();
    assert.equal(afterSaveLoad.campaign.hydratedFmSave, newSave);

    saveStaleUndo.action.run();
    const afterStaleSaveUndo = harness.render();
    assert.equal(afterStaleSaveUndo.campaign.applyToAnalystOnly, false);
    assert.equal(afterStaleSaveUndo.sandboxDraftChangeCount, 0);
    assert.equal(afterStaleSaveUndo.campaign.activeShape, '4-3-3 DM Wide');
  } finally {
    unsubscribeFeedback();
    harness.unmount();
  }
});

test('R888: useCampaignState catches crossTabSync dynamic import rejection silently with zero unhandled rejections', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);
  const harness = createHookHarness(() => useCampaignState());
  try {
    injectLazyModuleFault({
      kind: 'module',
      key: 'useCampaignState:crossTabSync',
      error: new Error('Offline crossTabSync chunk failure'),
      times: 1,
    });
    const state = harness.render();
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(Array.isArray(state.campaign.trackedTargets));
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    resetLazyModuleFaults();
    harness.unmount();
  }
});
