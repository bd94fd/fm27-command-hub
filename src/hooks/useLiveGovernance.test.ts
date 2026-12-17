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
