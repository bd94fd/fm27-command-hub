import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHook } from '../testUtils/hookTestHarness.ts';
import type { PlayerRecord } from '../types/fm27.ts';
import type { ClubGovernanceState, LastMatchTacticBlueprint } from '../types/fmSave.ts';
import type { HydratedSaveState } from '../utils/fmSaveHydrator.ts';
import { createMemoryStorage, type StorageLike } from '../utils/browserStorage.ts';
import {
  notifyGovernanceStoreUpdated,
  subscribeGovernanceStoreUpdates,
} from '../utils/governanceStoreSync.ts';
import {
  buildTacticOverrideKey,
  clearTacticRoleOverrides,
  restoreTacticRoleOverrides,
  saveTacticRoleOverride,
} from '../utils/fm27TacticRoleInference.ts';
import {
  createSeedFm27BinaryDictionary,
  saveFm27BinaryDictionary,
} from '../utils/fm27BinaryDictionary.ts';
import { clearAllCompanionStores, replaceCompanionStores } from '../services/companionStores.ts';
import { useLiveGovernance } from './useLiveGovernance.ts';

function makePersistedGovernance(clubName = 'Derby County'): ClubGovernanceState {
  return {
    clubName,
    managerName: 'Test Manager',
    boardConfidence: null,
    supporterConfidence: null,
    boardExpectations: [],
    squadPromises: [],
    clubVision: [],
    keyRisks: [],
  } as unknown as ClubGovernanceState;
}

function makePersistedTactic(formation = '4-2-3-1'): LastMatchTacticBlueprint {
  return {
    formation,
    slots: [],
  } as unknown as LastMatchTacticBlueprint;
}

test('useLiveGovernance returns nulls when hydratedFmSave is null and falls back to persisted save values without decodedPayload', (t) => {
  const persistedGovernance = makePersistedGovernance();
  const persistedTactic = makePersistedTactic();

  const { result, rerender, unmount } = renderHook(
    (props: {
      hydratedFmSave: HydratedSaveState | null;
      players: PlayerRecord[];
      dictionaryVersion: number;
    }) => useLiveGovernance(props),
    {
      initialProps: {
        hydratedFmSave: null as HydratedSaveState | null,
        players: [],
        dictionaryVersion: 0,
      },
    },
  );
  t.after(unmount);

  assert.equal(result.current.liveGovernance, null);
  assert.equal(result.current.liveLastMatchTactic, null);

  rerender({
    hydratedFmSave: {
      governance: persistedGovernance,
      lastMatchTactic: persistedTactic,
    } as unknown as HydratedSaveState,
    players: [],
    dictionaryVersion: 0,
  });

  assert.equal(result.current.liveGovernance, persistedGovernance);
  assert.equal(result.current.liveLastMatchTactic, persistedTactic);
});

test('useLiveGovernance dynamically derives governance and last-match tactic from decodedPayload and handles unmount cancellation', async (t) => {
  const persistedTactic = makePersistedTactic('4-3-3');
  const hydratedWithPayload = {
    governance: makePersistedGovernance('Fallback FC'),
    lastMatchTactic: persistedTactic,
    decodedPayload: {
      meta: { clubName: 'Derived FC', managerName: 'Boss', gameDate: '2026-08-01' },
      players: [],
      matches: [],
      savedTactics: [],
      boardObjectives: [],
      promises: [],
    },
  } as unknown as HydratedSaveState;

  // Preload dynamic import targets so Promise.all resolves deterministically inside act()
  await Promise.all([
    import('../utils/clubGovernanceAndTactics.ts'),
    import('../utils/fm27BinaryDictionary.ts'),
    import('../utils/fm27TacticRoleInference.ts'),
  ]);

  const { result, rerender, unmount, act, env } = renderHook(
    (props: {
      hydratedFmSave: HydratedSaveState | null;
      players: PlayerRecord[];
      dictionaryVersion: number;
    }) => useLiveGovernance(props),
    {
      initialProps: {
        hydratedFmSave: null as HydratedSaveState | null,
        players: [],
        dictionaryVersion: 1,
      },
    },
  );
  t.after(unmount);

  await act(async () => {
    rerender({
      hydratedFmSave: hydratedWithPayload,
      players: [],
      dictionaryVersion: 1,
    });
    await env.flushMicrotasks(12);
  });

  assert.ok(result.current.liveGovernance);
  // buildLastMatchTacticBlueprint returns null for empty savedTactics -> falls back to persistedTactic
  assert.equal(result.current.liveLastMatchTactic, persistedTactic);

  // Trigger re-run via dictionaryVersion and unmount immediately to exercise cancellation guard
  rerender({
    hydratedFmSave: hydratedWithPayload,
    players: [],
    dictionaryVersion: 2,
  });
  unmount();
  await env.flushMicrotasks(6);
});

test('R386: useLiveGovernance derives selected saved tactic slot 2 and slot 3, avoids slot-0 fallback on non-zero multi-tactic slots, and clamps on smaller saves', async (t) => {
  const slot0Persisted = {
    tacticName: 'Slot 1 Persisted',
    inPossessionFormation: '4-3-3 DM Wide',
    outOfPossessionFormation: '4-4-2',
    mentality: 'Positive',
    styleName: 'Gegenpress',
    tacticalEffectivenessScore: 80,
    starters: [],
    substitutes: [],
    teamInstructions: { inPossession: [], inTransition: [], outOfPossession: [] },
    tacticalEffectivenessNotes: [],
  } as unknown as LastMatchTacticBlueprint;

  const makeTactic = (index: number, name: string, ip: string, oop: string, mentality: string) => ({
    index,
    name,
    inPossessionFormation: ip,
    outOfPossessionFormation: oop,
    mentality,
    styleName: 'Custom',
    teamInstructions: {
      inPossession: [`IP-${name}`],
      inTransition: [],
      outOfPossession: [`OOP-${name}`],
    },
    slots: [
      {
        slotIndex: 0,
        position: 'ST',
        playerName: `Striker ${index + 1}`,
        inPossessionRole: 'Channel Forward',
        outOfPossessionRole: 'Central Outlet Centre Forward',
      },
    ],
  });

  const threeTacticSave = {
    governance: makePersistedGovernance('Multi Tactic FC'),
    lastMatchTactic: slot0Persisted,
    decodedPayload: {
      meta: { clubName: 'Multi Tactic FC', managerName: 'Boss', gameDate: '2026-08-01' },
      players: [],
      matches: [],
      tactics: [
        makeTactic(0, 'Home Press', '4-3-3 DM Wide', '4-4-2', 'Positive'),
        makeTactic(1, 'Away Counter', '4-2-3-1 DM AM Wide', '4-4-1-1', 'Balanced'),
        makeTactic(2, 'Hold Lead Block', '3-4-2-1 DM', '5-4-1', 'Cautious'),
      ],
      boardObjectives: [],
      promises: [],
    },
  } as unknown as HydratedSaveState;

  const singleTacticSave = {
    governance: makePersistedGovernance('Single Tactic FC'),
    lastMatchTactic: slot0Persisted,
    decodedPayload: {
      meta: { clubName: 'Single Tactic FC', managerName: 'Boss', gameDate: '2026-08-01' },
      players: [],
      matches: [],
      tactics: [makeTactic(0, 'Only Shape', '4-4-2', '4-4-2', 'Balanced')],
      boardObjectives: [],
      promises: [],
    },
  } as unknown as HydratedSaveState;

  await Promise.all([
    import('../utils/clubGovernanceAndTactics.ts'),
    import('../utils/fm27BinaryDictionary.ts'),
    import('../utils/fm27TacticRoleInference.ts'),
    import('../utils/pitchTacticHelpers.ts'),
  ]);

  const { result, rerender, unmount, act, env } = renderHook(
    (props: {
      hydratedFmSave: HydratedSaveState | null;
      players: PlayerRecord[];
      dictionaryVersion: number;
      selectedSavedTacticIndex?: number;
    }) => useLiveGovernance(props),
    {
      initialProps: {
        hydratedFmSave: threeTacticSave,
        players: [],
        dictionaryVersion: 1,
        selectedSavedTacticIndex: 1,
      },
    },
  );
  t.after(unmount);

  // Before async derivation resolves, non-zero multi-tactic slot must NOT fall back to slot 0 persisted tactic
  assert.equal(result.current.liveLastMatchTactic, null);

  await act(async () => {
    await env.flushMicrotasks(16);
  });

  const readLiveTactic = (): LastMatchTacticBlueprint | null => result.current.liveLastMatchTactic;
  assert.equal(readLiveTactic()?.tacticName, 'Away Counter');
  assert.equal(readLiveTactic()?.inPossessionFormation, '4-2-3-1 DM AM Wide');
  assert.equal(readLiveTactic()?.outOfPossessionFormation, '4-4-1-1');

  // Switch to slot 3 (index 2)
  await act(async () => {
    rerender({
      hydratedFmSave: threeTacticSave,
      players: [],
      dictionaryVersion: 1,
      selectedSavedTacticIndex: 2,
    });
    await env.flushMicrotasks(16);
  });

  assert.equal(readLiveTactic()?.tacticName, 'Hold Lead Block');
  assert.equal(readLiveTactic()?.inPossessionFormation, '3-4-2-1 DM');
  assert.equal(readLiveTactic()?.outOfPossessionFormation, '5-4-1');

  // Switch to a save with only 1 tactic while index 2 is still passed -> clamps safely to slot 0
  await act(async () => {
    rerender({
      hydratedFmSave: singleTacticSave,
      players: [],
      dictionaryVersion: 1,
      selectedSavedTacticIndex: 2,
    });
    await env.flushMicrotasks(16);
  });

  assert.equal(readLiveTactic()?.tacticName, 'Only Shape');
  assert.equal(readLiveTactic()?.inPossessionFormation, '4-4-2');
});

test('R794: governanceStoreSync isolates storages, handles null/empty storeIds, and cleans up empty sets on unsubscribe', () => {
  const storageA = createMemoryStorage();
  const storageB = createMemoryStorage();
  let callsA = 0;
  let callsB = 0;

  const unsubEmpty = subscribeGovernanceStoreUpdates(
    [],
    () => {
      callsA += 10;
    },
    storageA,
  );
  unsubEmpty();

  const unsubNull = subscribeGovernanceStoreUpdates(
    ['tacticRoleOverrides'],
    () => {
      callsA += 10;
    },
    null,
  );
  unsubNull();
  notifyGovernanceStoreUpdated('tacticRoleOverrides', null);

  const unsubA = subscribeGovernanceStoreUpdates(
    ['tacticRoleOverrides', 'binaryDictionary', 'tacticRoleOverrides'],
    () => {
      callsA += 1;
    },
    storageA,
  );
  const unsubB = subscribeGovernanceStoreUpdates(
    ['tacticRoleOverrides'],
    () => {
      callsB += 1;
    },
    storageB,
  );

  notifyGovernanceStoreUpdated('tacticRoleOverrides', storageA);
  assert.equal(callsA, 1);
  assert.equal(callsB, 0);

  notifyGovernanceStoreUpdated('binaryDictionary', storageA);
  assert.equal(callsA, 2);
  assert.equal(callsB, 0);

  notifyGovernanceStoreUpdated('binaryDictionary', storageB);
  assert.equal(callsB, 0);

  unsubA();
  unsubA();
  notifyGovernanceStoreUpdated('tacticRoleOverrides', storageA);
  assert.equal(callsA, 2);

  unsubB();
  notifyGovernanceStoreUpdated('tacticRoleOverrides', storageB);
  assert.equal(callsB, 0);
});

test('R794: switching hydratedFmSave never returns Save A derivedGovernance while Save B imports are pending', async (t) => {
  const govA = makePersistedGovernance('Club A Persisted');
  const govB = makePersistedGovernance('Club B Persisted');
  const saveA = {
    governance: govA,
    lastMatchTactic: makePersistedTactic('4-3-3'),
    decodedPayload: {
      meta: { clubName: 'Club A Derived', managerName: 'Boss A', gameDate: '2026-08-01' },
      players: [],
      matches: [],
      tactics: [],
      boardObjectives: [{ title: 'Win League', status: 'On Track' }],
      promises: [],
    },
  } as unknown as HydratedSaveState;

  const saveB = {
    governance: govB,
    lastMatchTactic: makePersistedTactic('4-4-2'),
    decodedPayload: {
      meta: { clubName: 'Club B Derived', managerName: 'Boss B', gameDate: '2026-09-01' },
      players: [],
      matches: [],
      tactics: [],
      boardObjectives: [{ title: 'Avoid Relegation', status: 'On Track' }],
      promises: [],
    },
  } as unknown as HydratedSaveState;

  await Promise.all([
    import('../utils/clubGovernanceAndTactics.ts'),
    import('../utils/fm27BinaryDictionary.ts'),
    import('../utils/fm27TacticRoleInference.ts'),
    import('../utils/pitchTacticHelpers.ts'),
  ]);

  const storage = createMemoryStorage();
  const { result, rerender, unmount, act, env } = renderHook(
    (props: {
      hydratedFmSave: HydratedSaveState | null;
      players: PlayerRecord[];
      dictionaryVersion: number;
      storage?: StorageLike | null;
    }) => useLiveGovernance(props),
    {
      initialProps: {
        hydratedFmSave: saveA,
        players: [],
        dictionaryVersion: 0,
        storage,
      },
    },
  );
  t.after(unmount);

  await act(async () => {
    await env.flushMicrotasks(16);
  });

  const derivedA = result.current.liveGovernance;
  assert.ok(derivedA);
  assert.notEqual(derivedA, govA, 'Save A should resolve to derived governance');

  // Synchronously switch to Save B (before its async Promise.all resolves)
  rerender({
    hydratedFmSave: saveB,
    players: [],
    dictionaryVersion: 0,
    storage,
  });

  assert.equal(
    result.current.liveGovernance,
    govB,
    'Save B must immediately fall back to Save B persisted governance instead of leaking Save A derivedGovernance',
  );
  assert.notEqual(result.current.liveGovernance, derivedA);

  await act(async () => {
    await env.flushMicrotasks(16);
  });

  assert.notEqual(result.current.liveGovernance, derivedA);
  assert.notEqual(result.current.liveGovernance, govB);
});

test('R794: same-tab tacticRoleOverrides, binaryDictionary, and companionStores mutations refresh useLiveGovernance while isolating other storages', async (t) => {
  const tacticKey = buildTacticOverrideKey('Home Press', 0);
  const makeSave = (): HydratedSaveState =>
    ({
      governance: makePersistedGovernance('Sync FC'),
      lastMatchTactic: makePersistedTactic('4-3-3'),
      decodedPayload: {
        meta: { clubName: 'Sync FC', managerName: 'Boss', gameDate: '2026-08-01' },
        players: [],
        matches: [],
        tactics: [
          {
            index: 0,
            name: 'Home Press',
            inPossessionFormation: '4-3-3 DM Wide',
            outOfPossessionFormation: '4-4-2',
            mentality: 'Positive',
            styleName: 'Gegenpress',
            teamInstructions: { inPossession: [], inTransition: [], outOfPossession: [] },
            slots: [
              {
                slotIndex: 0,
                position: 'ST',
                playerName: 'Lead Striker',
                inPossessionRole: 'Channel Forward',
                outOfPossessionRole: 'Central Outlet Centre Forward',
              },
            ],
          },
        ],
        boardObjectives: [],
        promises: [],
      },
    }) as unknown as HydratedSaveState;

  await Promise.all([
    import('../utils/clubGovernanceAndTactics.ts'),
    import('../utils/fm27BinaryDictionary.ts'),
    import('../utils/fm27TacticRoleInference.ts'),
    import('../utils/pitchTacticHelpers.ts'),
  ]);

  const activeStorage = createMemoryStorage();
  const otherStorage = createMemoryStorage();
  const save = makeSave();

  const { result, unmount, act, env } = renderHook(
    (props: {
      hydratedFmSave: HydratedSaveState | null;
      players: PlayerRecord[];
      dictionaryVersion: number;
      storage?: StorageLike | null;
    }) => useLiveGovernance(props),
    {
      initialProps: {
        hydratedFmSave: save,
        players: [],
        dictionaryVersion: 0,
        storage: activeStorage,
      },
    },
  );
  t.after(unmount);

  await act(async () => {
    await env.flushMicrotasks(16);
  });
  const initialRole = result.current.liveLastMatchTactic?.starters[0]?.inPossessionRole;
  assert.equal(initialRole, 'Channel Forward');

  // 1. Mutation on an unrelated storage must NOT alter activeStorage state
  await act(async () => {
    saveTacticRoleOverride(
      {
        tacticKey,
        slotIndex: 0,
        phase: 'ip',
        roleName: 'Deep-Lying Forward',
        positionCode: 'ST',
      },
      otherStorage,
    );
    await env.flushMicrotasks(12);
  });
  assert.equal(
    result.current.liveLastMatchTactic?.starters[0]?.inPossessionRole,
    'Channel Forward',
  );

  // 2. saveTacticRoleOverride on activeStorage updates liveLastMatchTactic in the same tab
  await act(async () => {
    saveTacticRoleOverride(
      {
        tacticKey,
        slotIndex: 0,
        phase: 'ip',
        roleName: 'Poacher',
        positionCode: 'ST',
      },
      activeStorage,
    );
    await env.flushMicrotasks(16);
  });
  assert.equal(result.current.liveLastMatchTactic?.starters[0]?.inPossessionRole, 'Poacher');

  // 3. clearTacticRoleOverrides resets liveLastMatchTactic back to Channel Forward
  await act(async () => {
    clearTacticRoleOverrides(undefined, activeStorage);
    await env.flushMicrotasks(16);
  });
  assert.equal(
    result.current.liveLastMatchTactic?.starters[0]?.inPossessionRole,
    'Channel Forward',
  );

  // 4. restoreTacticRoleOverrides restores the confirmed role
  await act(async () => {
    restoreTacticRoleOverrides(
      { bySlot: { [`${tacticKey}::0`]: { ipRole: 'Target Forward' } }, byFingerprint: {} },
      undefined,
      activeStorage,
    );
    await env.flushMicrotasks(16);
  });
  assert.equal(result.current.liveLastMatchTactic?.starters[0]?.inPossessionRole, 'Target Forward');

  // 5. replaceCompanionStores updates overrides in the same tab
  await act(async () => {
    replaceCompanionStores(
      {
        tacticRoleOverrides: {
          bySlot: { [`${tacticKey}::0`]: { ipRole: 'False Nine' } },
          byFingerprint: {},
        },
      },
      activeStorage,
      { silentCrossTab: true },
    );
    await env.flushMicrotasks(16);
  });
  assert.equal(result.current.liveLastMatchTactic?.starters[0]?.inPossessionRole, 'False Nine');

  // 6. clearAllCompanionStores clears overrides and triggers recomputation
  await act(async () => {
    clearAllCompanionStores(activeStorage);
    await env.flushMicrotasks(16);
  });
  assert.equal(
    result.current.liveLastMatchTactic?.starters[0]?.inPossessionRole,
    'Channel Forward',
  );

  // 7. saveFm27BinaryDictionary triggers recomputation on activeStorage
  const beforeGov = result.current.liveGovernance;
  await act(async () => {
    saveFm27BinaryDictionary(createSeedFm27BinaryDictionary('27.2.1'), activeStorage);
    await env.flushMicrotasks(16);
  });
  assert.ok(result.current.liveGovernance);
  assert.notEqual(result.current.liveGovernance, beforeGov);
});

test('R794: cross-tab tacticRoleOverrides invalidations refresh persistent storage and are ignored for Demo Mode memory storage', async (t) => {
  const tacticKey = buildTacticOverrideKey('CrossTab Press', 0);
  const makeSave = (): HydratedSaveState =>
    ({
      governance: makePersistedGovernance('CrossTab FC'),
      lastMatchTactic: makePersistedTactic('4-3-3'),
      decodedPayload: {
        meta: { clubName: 'CrossTab FC', managerName: 'Boss', gameDate: '2026-08-01' },
        players: [],
        matches: [],
        tactics: [
          {
            index: 0,
            name: 'CrossTab Press',
            inPossessionFormation: '4-3-3 DM Wide',
            outOfPossessionFormation: '4-4-2',
            mentality: 'Positive',
            styleName: 'Gegenpress',
            teamInstructions: { inPossession: [], inTransition: [], outOfPossession: [] },
            slots: [
              {
                slotIndex: 0,
                position: 'ST',
                playerName: 'Lead Striker',
                inPossessionRole: 'Channel Forward',
                outOfPossessionRole: 'Central Outlet Centre Forward',
              },
            ],
          },
        ],
        boardObjectives: [],
        promises: [],
      },
    }) as unknown as HydratedSaveState;

  await Promise.all([
    import('../utils/clubGovernanceAndTactics.ts'),
    import('../utils/fm27BinaryDictionary.ts'),
    import('../utils/fm27TacticRoleInference.ts'),
    import('../utils/pitchTacticHelpers.ts'),
    import('../services/crossTabSync.ts'),
  ]);

  const { resetCrossTabSyncForTests } = await import('../services/crossTabSync.ts');
  resetCrossTabSyncForTests('tab-live-gov-a');
  t.after(() => resetCrossTabSyncForTests());

  // Persistent (non-memory) custom StorageLike
  const persistentMap = new Map<string, string>();
  const persistentStorage: StorageLike = {
    getItem: (k) => persistentMap.get(k) ?? null,
    setItem: (k, v) => void persistentMap.set(k, v),
    removeItem: (k) => void persistentMap.delete(k),
  };
  const demoStorage = createMemoryStorage();
  const save = makeSave();

  const persistentHook = renderHook(
    (props: {
      hydratedFmSave: HydratedSaveState | null;
      players: PlayerRecord[];
      dictionaryVersion: number;
      storage?: StorageLike | null;
    }) => useLiveGovernance(props),
    {
      initialProps: {
        hydratedFmSave: save,
        players: [],
        dictionaryVersion: 0,
        storage: persistentStorage,
      },
    },
  );
  t.after(persistentHook.unmount);

  const demoHook = renderHook(
    (props: {
      hydratedFmSave: HydratedSaveState | null;
      players: PlayerRecord[];
      dictionaryVersion: number;
      storage?: StorageLike | null;
    }) => useLiveGovernance(props),
    {
      initialProps: {
        hydratedFmSave: save,
        players: [],
        dictionaryVersion: 0,
        storage: demoStorage,
      },
    },
  );
  t.after(demoHook.unmount);

  await persistentHook.act(async () => {
    await persistentHook.env.flushMicrotasks(20);
  });
  await demoHook.act(async () => {
    await demoHook.env.flushMicrotasks(20);
  });

  // Simulate another tab writing tacticRoleOverrides directly to persistentStorage + demoStorage
  const rawOverride = JSON.stringify({
    bySlot: { [`${tacticKey}::0`]: { ipRole: 'Poacher' } },
    byFingerprint: {},
  });
  persistentMap.set('fm27_tactic_role_overrides_v1', rawOverride);
  demoStorage.setItem('fm27_tactic_role_overrides_v1', rawOverride);

  // Dispatch cross-tab storage event from a peer tab on globalThis.window (where crossTabSync listens)
  await persistentHook.act(async () => {
    const StorageEventCtor = globalThis.window.StorageEvent;
    globalThis.window.dispatchEvent(
      new StorageEventCtor('storage', {
        key: 'fm27_tactic_role_overrides_v1',
        newValue: rawOverride,
      }),
    );
    await persistentHook.env.flushMicrotasks(20);
  });
  await demoHook.act(async () => {
    await demoHook.env.flushMicrotasks(20);
  });

  assert.equal(
    persistentHook.result.current.liveLastMatchTactic?.starters[0]?.inPossessionRole,
    'Poacher',
    'Persistent storage must recompute on cross-tab tacticRoleOverrides invalidation',
  );
  assert.equal(
    demoHook.result.current.liveLastMatchTactic?.starters[0]?.inPossessionRole,
    'Channel Forward',
    'Demo Mode memory storage must ignore cross-tab tacticRoleOverrides invalidations',
  );
});
