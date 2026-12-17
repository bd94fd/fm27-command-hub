import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHook } from '../testUtils/hookTestHarness.ts';
import type { PlayerAutoUpdate } from '../components/AutoSyncWorkspace.tsx';
import type { PlayerRecord } from '../types/fm27.ts';
import { useSquadDeltaUpdates } from './useSquadDeltaUpdates.ts';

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

  // Demo mode replaces base squad with [] and triggers onExitDemoForRealImport
  rerender({ players: squad, isDemoMode: true });
  const demoMerged = await act(async () =>
    result.current.bulkMergePlayers([{ name: 'Real Signing', position: 'MC', goals: 2 }]),
  );
  assert.equal(demoMerged.matchedCount, 1);
  assert.equal(exitDemoCalls, 1);
  assert.equal(squad.length, 1);
  assert.equal(squad[0]?.name, 'Real Signing');
});

test('useSquadDeltaUpdates applyPlayerUpdates guards empty input and dynamically applies analyst updates', async (t) => {
  let squad: PlayerRecord[] = [makePlayer('Sam Midfielder', 1)];
  let setCalls = 0;

  const setPlayers = (next: PlayerRecord[] | ((prev: PlayerRecord[]) => PlayerRecord[])) => {
    setCalls += 1;
    squad = typeof next === 'function' ? next(squad) : next;
  };

  const { result, unmount, act, env } = renderHook(() =>
    useSquadDeltaUpdates({ players: squad, setPlayers }),
  );
  t.after(unmount);

  // Empty array should be a no-op
  act(() => {
    result.current.applyPlayerUpdates([]);
  });
  await env.flushMicrotasks(6);
  assert.equal(setCalls, 0);

  await import('../utils/tacticalAnalystContext.ts');

  const updates: PlayerAutoUpdate[] = [
    {
      name: 'Sam Midfielder',
      goalsAdded: 2,
    } as unknown as PlayerAutoUpdate,
  ];
  await act(async () => {
    result.current.applyPlayerUpdates(updates);
    await env.flushMicrotasks(12);
  });

  assert.equal(setCalls, 1);
  assert.equal(squad[0]?.goals, 3);
});
