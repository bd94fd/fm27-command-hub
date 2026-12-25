import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHook } from '../testUtils/hookTestHarness.ts';
import type { PlayerAutoUpdate } from '../components/AutoSyncWorkspace.tsx';
import type { PlayerRecord } from '../types/fm27.ts';
import { useSquadDeltaUpdates } from './useSquadDeltaUpdates.ts';
import { __resetFeedbackBusForTests, dismissUndoFeedback, feedback } from '../utils/feedbackBus.ts';

function makePlayer(name: string, goals = 0): PlayerRecord {
  return {
    id: name.toLowerCase().replace(/\s+/g, '-'),
    name,
    position: 'ST',
    age: 23,
    goals,
    assists: 0,
    apps: '10',
    rating: 7.0,
    morale: 'Good',
    condition: 90,
    sharpness: 85,
  } as unknown as PlayerRecord;
}

test('useSquadDeltaUpdates merges parsed players, skips update when nothing matches, and exits demo mode', async (t) => {
  let squad: PlayerRecord[] = [makePlayer('Alex Striker', 4)];
  let setCalls = 0;
  let exitDemoCalls = 0;

  const setPlayers = (next: PlayerRecord[] | ((prev: PlayerRecord[]) => PlayerRecord[])) => {
    setCalls += 1;
    squad = typeof next === 'function' ? next(squad) : next;
  };

  const { result, rerender, unmount, act } = renderHook(
    (props: { players: PlayerRecord[]; isDemoMode: boolean }) =>
      useSquadDeltaUpdates({
        players: props.players,
        setPlayers,
        isDemoMode: props.isDemoMode,
        onExitDemoForRealImport: () => {
          exitDemoCalls += 1;
        },
      }),
    { initialProps: { players: squad, isDemoMode: false } },
  );
  t.after(unmount);

  // Empty delta -> matchedCount === 0 -> no setPlayers call
  const emptyRes = await act(async () => result.current.bulkMergePlayers([]));
  assert.equal(emptyRes.matchedCount, 0);
  assert.equal(setCalls, 0);

  // Normal merge into existing squad
  const merged = await act(async () =>
    result.current.bulkMergePlayers([{ name: 'Alex Striker', goals: 9 }]),
  );
  assert.equal(merged.matchedCount, 1);
  assert.equal(setCalls, 1);
  assert.equal(exitDemoCalls, 0);
  assert.equal(squad.find((p) => p.name === 'Alex Striker')?.goals, 9);

  // Demo mode replaces base squad with [] and triggers onExitDemoForRealImport without returning undo
  rerender({ players: squad, isDemoMode: true });
  const demoMerged = await act(async () =>
    result.current.bulkMergePlayers([{ name: 'Real Signing', position: 'MC', goals: 2 }]),
  );
  assert.equal(demoMerged.matchedCount, 1);
  assert.equal(exitDemoCalls, 1);
  assert.equal(squad.length, 1);
  assert.equal(squad[0]?.name, 'Real Signing');
  assert.equal(
    demoMerged.undo,
    undefined,
    'Replacing Demo Mode squad must not return an undo callback that restores Demo players',
  );
  assert.equal(demoMerged.previousSquad, undefined);
});

test('useSquadDeltaUpdates applyPlayerUpdates guards empty input and dynamically applies analyst updates', async (t) => {
  let squad: PlayerRecord[] = [makePlayer('Sam Midfielder', 1)];
  let setCalls = 0;

  const setPlayers = (next: PlayerRecord[] | ((prev: PlayerRecord[]) => PlayerRecord[])) => {
    setCalls += 1;
    squad = typeof next === 'function' ? next(squad) : next;
  };

  const { result, unmount, act } = renderHook(() =>
    useSquadDeltaUpdates({ players: squad, setPlayers }),
  );
  t.after(unmount);

  // Empty array should be a no-op and return []
  const emptyMatched = await act(async () => result.current.applyPlayerUpdates([]));
  assert.deepEqual(emptyMatched, []);
  assert.equal(setCalls, 0);

  await import('../utils/tacticalAnalystContext.ts');

  const updates: PlayerAutoUpdate[] = [
    {
      name: 'Sam Midfielder',
      goalsAdded: 2,
    } as unknown as PlayerAutoUpdate,
    {
      name: 'Ghost Striker',
      goalsAdded: 1,
    } as unknown as PlayerAutoUpdate,
  ];
  const matched = await act(async () => result.current.applyPlayerUpdates(updates));

  assert.deepEqual(matched, ['Sam Midfielder']);
  assert.equal(setCalls, 1);
  assert.equal(squad[0]?.goals, 3);

  // Fully unmatched updates return [] and do not call setPlayers
  const unmatched = await act(async () =>
    result.current.applyPlayerUpdates([
      { name: 'Unknown Player', goalsAdded: 1 } as unknown as PlayerAutoUpdate,
    ]),
  );
  assert.deepEqual(unmatched, []);
  assert.equal(setCalls, 1);
});

test('R384: useSquadDeltaUpdates commits zero-overlap replacements and upserts with undo rollback', async (t) => {
  const originalSquad: PlayerRecord[] = [
    makePlayer('Callum Mercer', 0),
    makePlayer('Tomasz Kowalski', 2),
    makePlayer('Matteo Conti', 7),
  ];
  let squad: PlayerRecord[] = originalSquad;
  let setCalls = 0;

  const setPlayers = (next: PlayerRecord[] | ((prev: PlayerRecord[]) => PlayerRecord[])) => {
    setCalls += 1;
    squad = typeof next === 'function' ? next(squad) : next;
  };

  const { result, rerender, unmount, act } = renderHook(
    (props: { players: PlayerRecord[] }) =>
      useSquadDeltaUpdates({
        players: props.players,
        setPlayers,
      }),
    { initialProps: { players: squad } },
  );
  t.after(unmount);

  // Zero-overlap import must commit even though matchedCount === 0
  const replaced = await act(async () =>
    result.current.bulkMergePlayers([
      { name: 'Kobe Wouters', position: 'M (C)', goals: 3 },
      { name: 'Sam Peeters', position: 'ST (C)', goals: 11 },
    ]),
  );
  assert.equal(replaced.mode, 'replace');
  assert.equal(replaced.matchedCount, 0);
  assert.equal(replaced.addedCount, 2);
  assert.equal(replaced.replacedCount, 3);
  assert.equal(setCalls, 1);
  assert.deepEqual(
    squad.map((p) => p.name),
    ['Kobe Wouters', 'Sam Peeters'],
  );
  assert.deepEqual(
    replaced.previousSquad?.map((p) => p.name),
    ['Callum Mercer', 'Tomasz Kowalski', 'Matteo Conti'],
  );

  // Clicking undo restores the prior squad snapshot
  act(() => {
    replaced.undo?.();
  });
  assert.equal(setCalls, 2);
  assert.deepEqual(
    squad.map((p) => p.name),
    ['Callum Mercer', 'Tomasz Kowalski', 'Matteo Conti'],
  );

  // Partial overlap updates matched players and appends new signings
  rerender({ players: squad });
  const upserted = await act(async () =>
    result.current.bulkMergePlayers([
      { name: 'Matteo Conti', position: 'ST (C)', goals: 12 },
      { name: 'New Signing', position: 'M (C)', goals: 1 },
    ]),
  );
  assert.equal(upserted.mode, 'merge');
  assert.equal(upserted.matchedCount, 1);
  assert.equal(upserted.addedCount, 1);
  assert.equal(squad.length, 4);
  assert.equal(squad.find((p) => p.name === 'Matteo Conti')?.goals, 12);
  assert.ok(squad.some((p) => p.name === 'New Signing'));
});

test('R793: stale squad replacement undo toast becomes a no-op after session epoch invalidation', async (t) => {
  __resetFeedbackBusForTests();
  t.after(() => __resetFeedbackBusForTests());

  let squad: PlayerRecord[] = [makePlayer('Old Club Striker', 5)];
  let setCalls = 0;
  const setPlayers = (next: PlayerRecord[] | ((prev: PlayerRecord[]) => PlayerRecord[])) => {
    setCalls += 1;
    squad = typeof next === 'function' ? next(squad) : next;
  };

  const { result, unmount, act } = renderHook(() =>
    useSquadDeltaUpdates({ players: squad, setPlayers }),
  );
  t.after(unmount);

  const replaced = await act(async () =>
    result.current.bulkMergePlayers([{ name: 'Imported Forward', position: 'ST', goals: 10 }]),
  );
  assert.equal(replaced.mode, 'replace');
  assert.ok(replaced.undo);

  const undoMsg = feedback.undo('Replaced squad', () => {
    replaced.undo?.();
  });

  // Session switch invalidates the undo epoch
  dismissUndoFeedback();
  const callsBeforeStaleUndo = setCalls;
  await undoMsg.action?.run();

  assert.equal(setCalls, callsBeforeStaleUndo);
  assert.deepEqual(
    squad.map((p) => p.name),
    ['Imported Forward'],
  );
});
