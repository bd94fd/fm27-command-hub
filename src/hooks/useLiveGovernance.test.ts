import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHook } from '../testUtils/hookTestHarness.ts';
import type { PlayerRecord } from '../types/fm27.ts';
import type { ClubGovernanceState, LastMatchTacticBlueprint } from '../types/fmSave.ts';
import type { HydratedSaveState } from '../utils/fmSaveHydrator.ts';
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
